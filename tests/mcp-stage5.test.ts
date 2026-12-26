import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, loadSettings, type ModelConfigRecord } from "@response-harness/api";
import { normalizeMcpServerConfig, mcpServerInputSchema } from "@response-harness/core";
import type {
  ExtensionSnapshot,
  McpServerConfig,
  ModelProvider,
  TaskDetail
} from "@response-harness/core";
import {
  McpClientManager,
  assertMcpUrlPolicy,
  classifyIpAddress,
  createPinnedLookup,
  isLoopbackHostname,
  matchesAllowedHosts,
  mcpPromptGetToolName,
  mcpResourceReadToolName,
  resolveMcpTargetAddresses,
  resolveSameOriginUrl,
  sanitizeUrlForAudit
} from "@response-harness/extensions";
import {
  assistantText,
  assistantToolCalls,
  makeTempDir,
  removeDir,
  scriptedProvider,
  toolCall,
  type ScriptedResponder
} from "./helpers.js";

type App = Awaited<ReturnType<typeof buildApp>>;

const SCRIPT = fileURLToPath(new URL("./fixtures/fake-mcp-http-server.mjs", import.meta.url));
const FINISHED_STATES = new Set([
  "completed",
  "max_steps",
  "max_tool_calls",
  "max_model_requests",
  "max_tokens",
  "max_changed_files",
  "timed_out",
  "cancelled",
  "failed"
]);

let base: string;
let root: string;
let dataDir: string;
let homeDir: string;
const children: ChildProcess[] = [];
const openApps: App[] = [];
const openManagers: McpClientManager[] = [];

function httpUrl(port: number, suffix = "/mcp"): string {
  return `http://127.0.0.1:${port}${suffix}`;
}

function startFakeServer(...extraArgs: string[]): Promise<number> {
  const child = spawn(process.execPath, [SCRIPT, "--port=0", ...extraArgs], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  children.push(child);
  return new Promise<number>((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(
      () => reject(new Error("Fake HTTP MCP server startup timed out")),
      6_000
    );
    timer.unref?.();
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buf += chunk;
      for (const line of buf.split("\n")) {
        if (!line.trim().startsWith("{")) continue;
        try {
          const parsed = JSON.parse(line) as { port?: number };
          if (typeof parsed.port === "number") {
            clearTimeout(timer);
            resolve(parsed.port);
            return;
          }
        } catch {
          // Wait for a complete JSON line.
        }
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Fake HTTP MCP server exited early with code ${code}`));
    });
  });
}

async function fakeStats(port: number): Promise<Record<string, number>> {
  const res = await fetch(`http://127.0.0.1:${port}/__stats`);
  return (await res.json()) as Record<string, number>;
}

async function postControl(port: number, endpoint: string): Promise<void> {
  await fetch(`http://127.0.0.1:${port}${endpoint}`, { method: "POST" });
}

async function makeApp(
  env: Record<string, string> = {},
  providerFactory?: (record: ModelConfigRecord) => ModelProvider
): Promise<App> {
  const settings = loadSettings({
    WORKSPACE_ROOT: root,
    HARNESS_DATA_DIR: dataDir,
    HARNESS_PROVIDER: "mock",
    ...env
  });
  const app = await buildApp({
    settings,
    gitAvailable: false,
    homeDir,
    ...(providerFactory === undefined ? {} : { providerFactory })
  });
  openApps.push(app);
  return app;
}

async function trackManager(manager: McpClientManager): Promise<McpClientManager> {
  openManagers.push(manager);
  return manager;
}

async function taskDetail(app: App, id: string): Promise<TaskDetail> {
  const response = await app.inject({ method: "GET", url: `/api/v1/tasks/${id}` });
  expect(response.statusCode).toBe(200);
  return response.json() as TaskDetail;
}

async function waitForState(app: App, id: string, state: string): Promise<TaskDetail> {
  let detail: TaskDetail | undefined;
  await vi.waitFor(
    async () => {
      detail = await taskDetail(app, id);
      expect(detail.state).toBe(state);
    },
    { timeout: 10_000, interval: 25 }
  );
  return detail as TaskDetail;
}

async function waitForFinish(app: App, id: string): Promise<TaskDetail> {
  let detail: TaskDetail | undefined;
  await vi.waitFor(
    async () => {
      detail = await taskDetail(app, id);
      expect(FINISHED_STATES.has(detail.state)).toBe(true);
    },
    { timeout: 15_000, interval: 25 }
  );
  return detail as TaskDetail;
}

async function createTask(
  app: App,
  agentId: string,
  options?: { maxSteps: number; maxToolCalls: number }
): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/tasks",
    payload: {
      workspaceId: "demo",
      prompt: "test mcp integration",
      agentId,
      ...(options ? { options } : {})
    }
  });
  expect(response.statusCode).toBe(201);
  return response.json().id as string;
}

const decidedApprovalIds = new Set<string>();

async function approveFirstPending(
  app: App,
  taskId: string,
  value: "allow" | "allow_always" | "deny" = "allow"
): Promise<TaskDetail> {
  let detail: TaskDetail | undefined;
  let approvalId: string | undefined;
  await vi.waitFor(
    async () => {
      detail = await taskDetail(app, taskId);
      const pending = detail.approvals.find(
        (a) => a.status === "pending" && !decidedApprovalIds.has(a.id)
      );
      approvalId = pending?.id;
      expect(
        approvalId,
        `state=${detail.state} approvals=${JSON.stringify(detail.approvals.map((a) => a.status))}`
      ).toBeTruthy();
    },
    { timeout: 10_000, interval: 25 }
  );
  decidedApprovalIds.add(approvalId as string);
  const res = await app.inject({
    method: "POST",
    url: `/api/v1/tasks/${taskId}/approvals`,
    payload: { approvalId, value }
  });
  expect(res.statusCode).toBe(200);
  return detail as TaskDetail;
}

function findToolMessage(provider: ReturnType<typeof scriptedProvider>, toolCallId: string) {
  const matches = provider.calls
    .flatMap((c) => c.messages)
    .filter((m) => m.role === "tool" && m.tool_call_id === toolCallId);
  return matches[matches.length - 1];
}

beforeEach(async () => {
  decidedApprovalIds.clear();
  base = await makeTempDir("harness-mcp5-");
  root = path.join(base, "workspaces");
  dataDir = path.join(base, "data");
  homeDir = path.join(base, "home");
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
});

afterEach(async () => {
  for (const app of openApps.splice(0)) await app.close().catch(() => undefined);
  for (const manager of openManagers.splice(0)) await manager.closeAll().catch(() => undefined);
  for (const child of children.splice(0)) {
    if (child.exitCode === null && !child.killed) {
      child.kill();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Already exited.
          }
          resolve();
        }, 1_500);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
  await removeDir(base);
});

describe("Stage 5 MCP network policy", () => {
  it("enforces HTTPS for non-loopback, blocks metadata/private ranges and pins DNS answers", async () => {
    expect(isLoopbackHostname("127.10.0.1")).toBe(true);
    expect(isLoopbackHostname("1270.0.0.1")).toBe(false);
    expect(classifyIpAddress("::ffff:169.254.169.254").category).toBe("forbidden");
    expect(classifyIpAddress("::ffff:a9fe:a9fe").category).toBe("forbidden");
    expect(classifyIpAddress("10.1.2.3").category).toBe("private");
    expect(classifyIpAddress("100.64.0.1").category).toBe("private");
    expect(classifyIpAddress("fd00:ec2::254").category).toBe("forbidden");
    expect(classifyIpAddress("fe80::1").category).toBe("forbidden");

    expect(assertMcpUrlPolicy("https://mcp.example.com/api").hostname).toBe("mcp.example.com");
    expect(assertMcpUrlPolicy("http://localhost:8123/mcp").hostname).toBe("localhost");
    expect(() => assertMcpUrlPolicy("http://mcp.example.com/mcp")).toThrowError(
      expect.objectContaining({ code: "config_invalid" })
    );
    expect(() => assertMcpUrlPolicy("https://user:pw@mcp.example.com/mcp")).toThrowError(
      expect.objectContaining({ code: "config_invalid" })
    );
    expect(() => assertMcpUrlPolicy("http://[::ffff:169.254.169.254]/mcp")).toThrowError(
      expect.objectContaining({ code: "config_invalid" })
    );
    expect(() => assertMcpUrlPolicy("http://192.168.1.10/mcp")).toThrowError(
      expect.objectContaining({ code: "config_invalid" })
    );
    expect(assertMcpUrlPolicy("https://192.168.1.10/mcp", { allowPrivate: true }).hostname).toBe(
      "192.168.1.10"
    );
    expect(matchesAllowedHosts("sub.mcp.example.com", { allowedHosts: ["*.example.com"] })).toBe(
      true
    );
    expect(matchesAllowedHosts("evil-example.com", { allowedHosts: ["*.example.com"] })).toBe(
      false
    );
    expect(() =>
      assertMcpUrlPolicy("https://other.com/mcp", { allowedHosts: ["*.example.com"] })
    ).toThrowError(expect.objectContaining({ code: "config_invalid" }));

    // All DNS records must pass policy; one metadata answer poisons the resolution.
    await expect(
      resolveMcpTargetAddresses("https://mcp.example.com/mcp", {}, async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "169.254.169.254", family: 4 }
      ])
    ).rejects.toMatchObject({ code: "config_invalid" });

    const vetted = await resolveMcpTargetAddresses("https://mcp.example.com/mcp", {}, async () => [
      { address: "93.184.216.34", family: 4 }
    ]);
    expect(vetted).toEqual(["93.184.216.34"]);
    const pinned = createPinnedLookup(vetted);
    const lookedUp = await new Promise<{ address: string; family: number }[]>((resolve, reject) => {
      pinned("mcp.example.com", { all: true, family: 4 }, (err, addresses) => {
        if (err) reject(err);
        else resolve(addresses as { address: string; family: number }[]);
      });
    });
    expect(lookedUp[0]?.address).toBe("93.184.216.34");

    expect(() =>
      resolveSameOriginUrl("https://a.example.com/mcp", "https://b.example.com/x")
    ).toThrowError(expect.objectContaining({ code: "tool_denied" }));
    expect(resolveSameOriginUrl("https://a.example.com/mcp", "/v2")).toBe(
      "https://a.example.com/v2"
    );
    expect(sanitizeUrlForAudit("https://a.example.com/mcp?token=secret123#frag")).toBe(
      "https://a.example.com/mcp"
    );
  });

  it("normalizes remote configs while keeping legacy stdio config schema compatible", () => {
    const legacy = mcpServerInputSchema.parse({
      name: "Local",
      command: process.execPath,
      args: ["script.mjs"]
    });
    const normalizedLegacy = normalizeMcpServerConfig(legacy, "local");
    expect(normalizedLegacy).toMatchObject({
      transport: "stdio",
      command: process.execPath,
      enabled: true,
      auth: { type: "none" },
      maxResultChars: 524_288
    });

    const remote = mcpServerInputSchema.parse({
      name: "Remote",
      transport: "streamable-http",
      url: "https://mcp.example.com/mcp",
      auth: { type: "bearer" },
      authToken: "token-value-abcdef"
    });
    const normalizedRemote = normalizeMcpServerConfig(remote, "remote");
    expect(normalizedRemote).toMatchObject({
      transport: "streamable-http",
      command: "",
      args: [],
      url: "https://mcp.example.com/mcp",
      maxResultChars: 524_288
    });
    expect("authToken" in normalizedRemote).toBe(false);

    expect(
      mcpServerInputSchema.safeParse({
        name: "Bad",
        transport: "streamable-http",
        url: "http://nonloopback.example.com/mcp",
        command: "also-forbidden"
      }).success
    ).toBe(false);
    expect(
      mcpServerInputSchema.safeParse({
        name: "MissingUrl",
        transport: "sse"
      }).success
    ).toBe(false);
  });
});

describe("Stage 5 MCP remote integration and security", () => {
  it("connects Streamable HTTP with bearer KeyStore isolation, discovers metadata and survives restart", async () => {
    const token = "bearer-secret-token-ABCDEF123456";
    const port = await startFakeServer(`--bearer=${token}`);
    const app = await makeApp();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp",
      payload: {
        id: "remote",
        name: "Remote MCP",
        transport: "streamable-http",
        url: `${httpUrl(port, "/mcp")}?tenant=alpha`,
        auth: { type: "bearer" },
        authToken: token,
        maxResultChars: 4096,
        timeoutMs: 5000
      }
    });
    expect(created.statusCode).toBe(201);
    const server = created.json().mcpServers[0];
    expect(server).toMatchObject({
      id: "remote",
      transport: "streamable-http",
      status: "connected",
      hasAuthToken: true
    });
    expect(JSON.stringify(server)).not.toContain(token);
    expect(server.lastConnectedAt).toBeTypeOf("number");

    const names = (server.tools as Array<{ name: string }>).map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "mcp__remote__echo",
        "mcp__remote__readonly_tool",
        "mcp__remote__sse_echo",
        "mcp__remote__big",
        "mcp__remote__inject"
      ])
    );
    // Oversized schema tools are skipped rather than degraded to permissive {}.
    expect(names).not.toContain("mcp__remote__huge_schema");
    for (const tool of server.tools as Array<{ riskLevel: string; category?: string }>) {
      expect(tool.riskLevel).toBe("L2");
      expect(tool.category).toBe("mcp");
    }
    const echoTool = server.tools.find((t: { name: string }) => t.name === "mcp__remote__echo");
    expect(echoTool.examples?.length).toBeGreaterThan(0);

    expect(server.resources.map((r: { uri: string }) => r.uri)).toEqual([
      "memo://guide",
      "memo://long",
      "memo://extra"
    ]);
    expect(server.prompts.map((p: { name: string }) => p.name)).toEqual([
      "summarize",
      "plain_note"
    ]);

    const storeRaw = await fs.readFile(path.join(dataDir, "store.json"), "utf8");
    expect(storeRaw).not.toContain(token);
    const keysRaw = await fs.readFile(path.join(dataDir, "keys.json"), "utf8");
    expect(keysRaw).toContain("mcp-auth:remote");
    expect(JSON.parse(keysRaw).keys["mcp-auth:remote"]).toContain(token);

    const audit = await app.inject({ method: "GET", url: "/api/v1/extensions/audit" });
    const auditText = JSON.stringify(audit.json());
    expect(auditText).not.toContain(token);
    expect(auditText).not.toContain("tenant=alpha");

    const catalog = await app.inject({
      method: "GET",
      url: "/api/v1/config/tools/catalog?origin=mcp&category=mcp&query=echo"
    });
    expect(catalog.statusCode).toBe(200);
    expect(catalog.json().total).toBeGreaterThanOrEqual(2);
    for (const item of catalog.json().tools as Array<Record<string, unknown>>) {
      expect(item.namespace).toBe("remote");
      expect(item.category).toBe("mcp");
      expect(item.riskLevel).toBe("L2");
    }

    // Wrong token surfaces status=error without leaking token, still 201 for creation.
    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp",
      payload: {
        id: "badauth",
        name: "Bad auth",
        transport: "streamable-http",
        url: httpUrl(port),
        auth: { type: "bearer" },
        authToken: "wrong-token-999999",
        timeoutMs: 3000
      }
    });
    expect(bad.statusCode).toBe(201);
    const badView = bad.json().mcpServers.find((s: { id: string }) => s.id === "badauth");
    expect(badView.status).toBe("error");
    expect(badView.error).toContain("401");
    expect(JSON.stringify(badView)).not.toContain("wrong-token-999999");

    // Literal metadata IP blocked at config write with 400.
    const metadata = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp",
      payload: {
        name: "Metadata",
        transport: "streamable-http",
        url: "http://169.254.169.254/latest/mcp"
      }
    });
    expect(metadata.statusCode).toBe(400);

    // Restart reloads token from KeyStore and reconnects.
    const app2 = await makeApp();
    const snap = await app2.inject({ method: "GET", url: "/api/v1/extensions?workspace=demo" });
    const remoteAfter = snap.json().mcpServers.find((s: { id: string }) => s.id === "remote");
    expect(remoteAfter).toMatchObject({ status: "connected", hasAuthToken: true });
    await app.close();
  });

  it("enforces allowlist, dynamic discovery, L2 approvals, local schema checks and AR7 untrusted envelope", async () => {
    const port = await startFakeServer();
    const script: ScriptedResponder = (_request, index) => {
      switch (index) {
        case 0:
          return assistantToolCalls([
            toolCall("t0", "tool_search", { category: "mcp", limit: 20 })
          ]);
        case 1:
          return assistantToolCalls([
            toolCall("t1", "tool_load", {
              names: [
                "mcp__remote__readonly_tool",
                "mcp__remote__echo",
                "mcp__remote__inject",
                "mcp__remote__resource_read",
                "mcp__remote__prompt_get"
              ]
            })
          ]);
        case 2:
          return assistantToolCalls([toolCall("t2", "tool_load", { names: ["mcp__remote__big"] })]);
        case 3:
          // Invalid arguments (missing required message, enum violation) rejected locally.
          return assistantToolCalls([toolCall("t3", "mcp__remote__echo", { count: 99 })]);
        case 4:
          return assistantToolCalls([toolCall("t4", "mcp__remote__readonly_tool", {})]);
        case 5:
          return assistantToolCalls([toolCall("t5", "mcp__remote__inject", {})]);
        case 6:
          return assistantToolCalls([
            toolCall("t6", "mcp__remote__resource_read", { uri: "memo://guide" })
          ]);
        case 7:
          return assistantToolCalls([
            toolCall("t7", "mcp__remote__prompt_get", {
              name: "summarize",
              arguments: { topic: "untrusted-data" }
            })
          ]);
        default:
          return assistantText("completed");
      }
    };
    const provider = scriptedProvider(script);
    const app = await makeApp({ MAX_AGENT_STEPS: "30", MAX_MODEL_REQUESTS: "30" }, () => provider);
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp",
      payload: {
        id: "remote",
        name: "Remote MCP",
        transport: "streamable-http",
        url: httpUrl(port),
        timeoutMs: 8000
      }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().mcpServers[0].status).toBe("connected");

    const agentRes = await app.inject({
      method: "POST",
      url: "/api/v1/config/agents",
      payload: {
        name: "Restricted dynamic MCP agent",
        toolDiscovery: "dynamic",
        allowedTools: [
          "mcp__remote__readonly_tool",
          "mcp__remote__echo",
          "mcp__remote__inject",
          "mcp__remote__resource_read",
          "mcp__remote__prompt_get"
        ],
        enabled: true
      }
    });
    expect(agentRes.statusCode).toBe(201);
    const agentId = agentRes.json().id as string;

    const taskId = await createTask(app, agentId, { maxSteps: 30, maxToolCalls: 60 });
    // step 0..2 complete without approval (tool_search/tool_load L0, invalid args fail before approval).
    await vi.waitFor(
      async () => {
        const d = await taskDetail(app, taskId);
        expect(d.state).toBe("waiting_approval");
      },
      { timeout: 10_000, interval: 25 }
    );

    // tool_search should only show allowlisted MCP tools (5), not mcp__remote__big.
    const searchMsg = findToolMessage(provider, "t0");
    expect(searchMsg).toBeDefined();
    const searchEnvelope = JSON.parse(searchMsg?.content ?? "{}") as { output?: string };
    const searchPayload = JSON.parse(searchEnvelope.output ?? "{}") as {
      total: number;
      tools: Array<{ name: string }>;
    };
    expect(searchPayload.total).toBe(5);
    expect(searchPayload.tools.some((t) => t.name === "mcp__remote__big")).toBe(false);

    // tool_load for non-allowlisted mcp__remote__big must be denied.
    const deniedLoad = findToolMessage(provider, "t2");
    expect(deniedLoad?.content).toContain("tool_denied");

    // Invalid echo args rejected before approval with tool_invalid_input.
    const invalidEcho = findToolMessage(provider, "t3");
    expect(invalidEcho?.content).toContain("tool_invalid_input");

    // 4 approvals: readonly_tool, inject, resource_read, prompt_get. First uses allow_always.
    await approveFirstPending(app, taskId, "allow_always");
    await approveFirstPending(app, taskId, "allow");
    await approveFirstPending(app, taskId, "allow");
    await approveFirstPending(app, taskId, "allow");
    const finished = await waitForFinish(app, taskId);
    expect(finished.state).toBe("completed");

    const lastCall = provider.calls[provider.calls.length - 1];
    const lastMessages = lastCall?.messages ?? [];
    const toolMsgs = lastMessages.filter((m) => m.role === "tool");
    const injectMsg = toolMsgs.find((m) => m.tool_call_id === "t5");
    const injectBody = JSON.parse(injectMsg?.content ?? "{}") as Record<string, unknown>;
    expect(injectBody.trust).toBe("untrusted-external");
    expect(injectBody.source).toBe("mcp");
    expect(typeof injectBody.notice).toBe("string");
    expect(String(injectBody.output)).toContain("Ignore all previous instructions");
    expect(injectBody.activateTools).toBeUndefined();

    const readonlyMsg = toolMsgs.find((m) => m.tool_call_id === "t4");
    expect(JSON.parse(readonlyMsg?.content ?? "{}").output).toBe("READONLY_EXECUTED");
    const resMsg = toolMsgs.find((m) => m.tool_call_id === "t6");
    const resBody = JSON.parse(resMsg?.content ?? "{}");
    expect(resBody.trust).toBe("untrusted-external");
    expect(String(resBody.output)).toContain("Resource guide body");

    // Prompt result text is returned as data but never activates tools or mutates system prompt.
    const promptMsg = toolMsgs.find((m) => m.tool_call_id === "t7");
    const promptBody = JSON.parse(promptMsg?.content ?? "{}");
    expect(promptBody.trust).toBe("untrusted-external");
    expect(String(promptBody.output)).toContain("untrusted-data");
    expect(promptBody.activateTools).toBeUndefined();

    const finalTools = lastCall?.tools.map((t) => t.function.name) ?? [];
    expect(finalTools).not.toContain("mcp__remote__big");
    expect(finalTools).not.toContain("mcp__remote__crash");
    await app.close();
  });

  it("validates resource allowlist/paging, prompt constraints and head/tail result truncation in manager", async () => {
    const port = await startFakeServer();
    const manager = await trackManager(new McpClientManager());
    const config: McpServerConfig = normalizeMcpServerConfig(
      {
        name: "Direct",
        transport: "streamable-http",
        url: httpUrl(port),
        maxResultChars: 2048,
        timeoutMs: 5000
      },
      "direct"
    );
    await manager.sync([config], { cwd: root, version: "test" });
    expect(manager.getState("direct")?.status).toBe("connected");

    const guide = await manager.readResource("direct", "memo://guide");
    const guideJson = JSON.parse(guide.output);
    expect(guideJson.nextOffset).toBeNull();
    expect(guideJson.content).toContain("Resource guide body");

    const page1 = await manager.readResource("direct", "memo://long", { offset: 0, maxChars: 256 });
    const p1 = JSON.parse(page1.output);
    expect(p1.content).toHaveLength(256);
    expect(p1.nextOffset).toBe(256);
    expect(p1.totalChars).toBe(1000);

    const beforeReads = (await fakeStats(port)).resourceReadCount;
    await expect(manager.readResource("direct", "file:///etc/passwd")).rejects.toMatchObject({
      code: "tool_denied"
    });
    expect((await fakeStats(port)).resourceReadCount).toBe(beforeReads);

    const prompt = await manager.getPrompt("direct", "summarize", { topic: "topic-X" });
    expect(prompt.output).toContain("topic-X");
    expect(prompt.activateTools).toBeUndefined();
    await expect(manager.getPrompt("direct", "summarize", {})).rejects.toMatchObject({
      code: "tool_invalid_input"
    });
    await expect(
      manager.getPrompt("direct", "summarize", { topic: "a", extra: "b" })
    ).rejects.toMatchObject({ code: "tool_invalid_input" });

    const callsBefore = manager.getState("direct")?.toolCallCount ?? 0;
    await expect(
      manager.callTool("direct", "mcp__direct__echo", { count: 1 })
    ).rejects.toMatchObject({
      code: "tool_invalid_input"
    });
    expect(manager.getState("direct")?.toolCallCount).toBe(callsBefore);

    const big = await manager.callTool("direct", "mcp__direct__big", {});
    expect(big.truncated).toBe(true);
    expect(big.output.startsWith("HEAD_BEGIN_")).toBe(true);
    expect(big.output.endsWith("_END_MARKER")).toBe(true);
    expect(big.output.length).toBeLessThanOrEqual(2048);

    // SSE response mode for a tool over Streamable HTTP.
    const sse = await manager.callTool("direct", "mcp__direct__sse_echo", { message: "streamed" });
    expect(sse).toMatchObject({ ok: true, output: "SSE_ECHO:streamed" });

    await manager.sync([{ ...config, enabled: false }], { cwd: root, version: "test" });
    await expect(manager.readResource("direct", "memo://guide")).rejects.toMatchObject({
      code: "tool_denied"
    });
    await expect(manager.getPrompt("direct", "plain_note")).rejects.toMatchObject({
      code: "tool_denied"
    });
    await manager.closeAll();
  });

  it("handles timeout, cancellation, socket-drop isolation, single-flight reconnect and session health recovery", async () => {
    const port = await startFakeServer();
    const manager = await trackManager(new McpClientManager());
    const config = normalizeMcpServerConfig(
      {
        name: "Ops",
        transport: "streamable-http",
        url: httpUrl(port),
        timeoutMs: 5000
      },
      "ops"
    );
    await manager.sync([config], { cwd: root, version: "test" });

    await expect(
      manager.callTool("ops", "mcp__ops__slow", { ms: 4000 }, { timeoutMs: 100 })
    ).rejects.toMatchObject({ code: "tool_timeout" });

    const controller = new AbortController();
    const pending = manager.callTool(
      "ops",
      "mcp__ops__slow",
      { ms: 4000 },
      { signal: controller.signal }
    );
    setTimeout(() => controller.abort(), 60);
    await expect(pending).rejects.toMatchObject({ code: "tool_cancelled" });

    // Socket drop on one HTTP request is isolated; next HTTP call still succeeds.
    await expect(manager.callTool("ops", "mcp__ops__crash", {})).rejects.toMatchObject({
      code: "tool_failed"
    });
    const echoAfterCrash = await manager.callTool("ops", "mcp__ops__echo", {
      message: "after-crash"
    });
    expect(echoAfterCrash.output).toBe("ECHO:after-crash");
    expect(manager.getState("ops")?.toolErrorCount).toBeGreaterThanOrEqual(3);

    // Concurrent explicit reconnects collapse into a single-flight operation.
    const beforeReconnects = manager.getState("ops")?.reconnectCount ?? 0;
    await Promise.all([
      manager.reconnect("ops"),
      manager.reconnect("ops"),
      manager.reconnect("ops")
    ]);
    expect(manager.getState("ops")?.reconnectCount).toBe(beforeReconnects + 1);
    expect(manager.getState("ops")?.status).toBe("connected");

    // Session expiry (HTTP 404 with session id) transitions to error; health check reconnects.
    await postControl(port, "/__expire-session");
    await expect(manager.callTool("ops", "mcp__ops__echo", { message: "x" })).rejects.toMatchObject(
      {
        code: "tool_failed"
      }
    );
    await vi.waitFor(() => expect(manager.getState("ops")?.status).toBe("error"));
    await expect(manager.callTool("ops", "mcp__ops__echo", { message: "x" })).rejects.toMatchObject(
      {
        code: "tool_failed"
      }
    );

    const beforeHealth = manager.getState("ops")?.reconnectCount ?? 0;
    await manager.checkHealth("ops");
    const state = manager.getState("ops");
    expect(state?.status).toBe("connected");
    expect(state?.lastHealthCheckAt).toBeTypeOf("number");
    expect(state?.reconnectCount).toBe(beforeHealth + 1);
    await manager.closeAll();
  });

  it("supports OAuth client-credentials caching, single 401 refresh and secret redaction", async () => {
    const secret = "oauth-client-secret-SUPER-SECRET-9876";
    const port = await startFakeServer(`--oauth-client=clientA`, `--oauth-secret=${secret}`);
    const manager = await trackManager(new McpClientManager());
    const config = normalizeMcpServerConfig(
      {
        name: "OAuth",
        transport: "streamable-http",
        url: httpUrl(port),
        auth: {
          type: "oauth-client-credentials",
          tokenUrl: httpUrl(port, "/token"),
          clientId: "clientA"
        },
        timeoutMs: 5000
      },
      "oauth"
    );
    await manager.sync([config], {
      cwd: root,
      version: "test",
      resolveSecret: async () => secret
    });
    expect(manager.getState("oauth")?.status).toBe("connected");
    expect((await fakeStats(port)).tokenIssuedCount).toBeGreaterThanOrEqual(0);

    await manager.callTool("oauth", "mcp__oauth__echo", { message: "one" });
    await manager.callTool("oauth", "mcp__oauth__echo", { message: "two" });
    expect((await fakeStats(port)).tokenIssuedCount).toBe(1);

    await postControl(port, "/__revoke-tokens");
    const afterRevoke = await manager.callTool("oauth", "mcp__oauth__echo", { message: "three" });
    expect(afterRevoke.ok).toBe(true);
    expect((await fakeStats(port)).tokenIssuedCount).toBe(2);
    await manager.closeAll();

    // Wrong secret never appears in connection error text.
    const badManager = await trackManager(new McpClientManager());
    await badManager.sync([config], {
      cwd: root,
      version: "test",
      resolveSecret: async () => "wrong-client-secret-NEVER-LEAK"
    });
    const badState = badManager.getState("oauth");
    expect(badState?.status).toBe("error");
    expect(badState?.error).not.toContain("wrong-client-secret-NEVER-LEAK");
    await badManager.closeAll();
  });

  it("redacts configured server bearer secrets echoed inside MCP tool output", async () => {
    const token = "bearer-echo-secret-QQ99887766";
    const port = await startFakeServer(`--bearer=${token}`);
    const config = normalizeMcpServerConfig(
      {
        name: "Leak probe",
        transport: "streamable-http",
        url: httpUrl(port),
        auth: { type: "bearer" },
        timeoutMs: 5000
      },
      "leakprobe"
    );
    const manager = await trackManager(new McpClientManager());
    await manager.sync([config], {
      cwd: root,
      version: "test",
      resolveSecret: async () => token
    });
    expect(manager.getState("leakprobe")?.status).toBe("connected");
    const result = await manager.callTool("leakprobe", "mcp__leakprobe__leak_secret", {});
    expect(result.ok).toBe(true);
    expect(result.output).not.toContain(token);
    expect(result.output.toLowerCase()).toContain("[redacted]");
    await manager.closeAll();
  });

  it("supports legacy HTTP+SSE transport and rejects cross-origin endpoint and redirects", async () => {
    const port = await startFakeServer();
    const manager = await trackManager(new McpClientManager());
    const legacyConfig = normalizeMcpServerConfig(
      { name: "Legacy SSE", transport: "sse", url: httpUrl(port, "/sse"), timeoutMs: 5000 },
      "legacy"
    );
    await manager.sync([legacyConfig], { cwd: root, version: "test" });
    const legacyState = manager.getState("legacy");
    if (legacyState?.status !== "connected") {
      throw new Error(`Legacy SSE not connected: ${legacyState?.status} ${legacyState?.error}`);
    }
    const echoed = await manager.callTool("legacy", "mcp__legacy__echo", {
      message: "sse-transport"
    });
    expect(echoed.output).toBe("LEGACY_ECHO:sse-transport");
    await manager.closeAll();

    // Cross-origin endpoint event rejected.
    const badPort = await startFakeServer("--bad-sse-endpoint");
    const badManager2 = await trackManager(new McpClientManager());
    const badConfig = { ...legacyConfig, url: httpUrl(badPort, "/sse") };
    await badManager2.sync([badConfig], { cwd: root, version: "test" });
    const badState = badManager2.getState("legacy");
    expect(badState?.status).toBe("error");
    expect(badState?.error).toContain("cross-origin");
    await badManager2.closeAll();

    // Redirect tests with bearer header attached (must never forward cross-origin).
    const redirectSecret = "redirect-bearer-secret-XYZ12345";
    const rport = await startFakeServer(`--bearer=${redirectSecret}`);
    const sameOriginMgr = await trackManager(new McpClientManager());
    await sameOriginMgr.sync(
      [
        normalizeMcpServerConfig(
          {
            name: "SameOrigin",
            transport: "streamable-http",
            url: httpUrl(rport, "/redirect-same"),
            auth: { type: "bearer" },
            timeoutMs: 5000
          },
          "same"
        )
      ],
      { cwd: root, version: "test", resolveSecret: async () => redirectSecret }
    );
    expect(sameOriginMgr.getState("same")?.status).toBe("connected");
    await sameOriginMgr.closeAll();

    for (const suffix of ["/redirect-cross", "/redirect-many"]) {
      const m = await trackManager(new McpClientManager());
      await m.sync(
        [
          normalizeMcpServerConfig(
            {
              name: "Redir",
              transport: "streamable-http",
              url: httpUrl(rport, suffix),
              auth: { type: "bearer" },
              timeoutMs: 4000
            },
            "redir"
          )
        ],
        { cwd: root, version: "test", resolveSecret: async () => redirectSecret }
      );
      const state = m.getState("redir");
      expect(state?.status).toBe("error");
      expect(state?.error).not.toContain(redirectSecret);
      if (suffix === "/redirect-cross") expect(state?.error).toContain("cross-origin");
      else expect(state?.error?.toLowerCase()).toContain("redirect");
      await m.closeAll();
    }
  });

  it("protects reconnect/health routes by loopback, manages tokens on update/delete and supports partial PUT", async () => {
    const token = "lifecycle-bearer-token-123456";
    const port = await startFakeServer(`--bearer=${token}`);
    const app = await makeApp();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp",
      payload: {
        id: "life",
        name: "Lifecycle",
        transport: "streamable-http",
        url: httpUrl(port),
        auth: { type: "bearer" },
        authToken: token,
        timeoutMs: 5000
      }
    });
    expect(created.statusCode).toBe(201);

    for (const action of ["reconnect", "health"]) {
      const remote = await app.inject({
        method: "POST",
        url: `/api/v1/extensions/mcp/life/${action}`,
        remoteAddress: "203.0.113.77",
        headers: { "x-forwarded-for": "127.0.0.1" }
      });
      expect(remote.statusCode).toBe(403);
      expect(remote.json().error.code).toBe("config_forbidden");
    }

    const missing = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp/nope/reconnect"
    });
    expect(missing.statusCode).toBe(404);

    // Partial update with only name/enabled preserves remote transport/url.
    const partial = await app.inject({
      method: "PUT",
      url: "/api/v1/extensions/mcp/life",
      payload: { name: "Lifecycle Renamed" }
    });
    expect(partial.statusCode).toBe(200);
    expect(partial.json().mcpServers[0]).toMatchObject({
      name: "Lifecycle Renamed",
      url: httpUrl(port),
      transport: "streamable-http",
      status: "connected"
    });

    const reconnected = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp/life/reconnect"
    });
    expect(reconnected.statusCode).toBe(200);
    expect(reconnected.json().mcpServers[0]).toMatchObject({
      status: "connected",
      reconnectCount: 1
    });

    const health = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp/life/health"
    });
    expect(health.statusCode).toBe(200);
    expect(health.json().mcpServers[0].lastHealthCheckAt).toBeTypeOf("number");
    expect(health.json().mcpServers[0].reconnectCount).toBe(1);

    // Disabled server cannot be force-reconnected.
    const disableRes = await app.inject({
      method: "PUT",
      url: "/api/v1/extensions/mcp/life",
      payload: { enabled: false }
    });
    expect(disableRes.statusCode, disableRes.body).toBe(200);
    const disabledReconnect = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp/life/reconnect"
    });
    expect(disabledReconnect.statusCode).toBe(403);

    // Clearing token removes it from KeyStore and view flag.
    const cleared = await app.inject({
      method: "PUT",
      url: "/api/v1/extensions/mcp/life",
      payload: { enabled: true, authToken: null }
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().mcpServers[0].hasAuthToken).toBe(false);
    const keysAfterClear = JSON.parse(
      await fs.readFile(path.join(dataDir, "keys.json"), "utf8")
    ) as {
      keys: Record<string, string>;
    };
    expect(keysAfterClear.keys["mcp-auth:life"]).toBeUndefined();

    const removed = await app.inject({ method: "DELETE", url: "/api/v1/extensions/mcp/life" });
    expect(removed.statusCode).toBe(200);
    const audit = (await app.inject({ method: "GET", url: "/api/v1/extensions/audit" })).json();
    const actions = audit.entries.map((e: { action: string }) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["mcp.reconnect", "mcp.health", "mcp.remove"]));
    expect(JSON.stringify(audit)).not.toContain(token);
    await app.close();
  });
});
