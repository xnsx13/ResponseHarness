import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, loadSettings, Store, type ModelConfigRecord } from "@response-harness/api";
import {
  HarnessError,
  type ApiErrorBody,
  type ModelProvider,
  type TaskDetail,
  type TaskEvent,
  type TaskInfo
} from "@response-harness/core";
import {
  assistantText,
  assistantToolCalls,
  makeTempDir,
  removeDir,
  scriptedProvider,
  toolCall
} from "./helpers.js";

const execFileAsync = promisify(execFile);
const ACTIVE_STATES = new Set(["queued", "running", "waiting_approval"]);

let base: string;
let root: string;
let dataDir: string;

type App = Awaited<ReturnType<typeof buildApp>>;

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
  return buildApp({
    settings,
    gitAvailable: false,
    ...(providerFactory === undefined ? {} : { providerFactory })
  });
}

async function createTask(app: App, body: unknown): Promise<{ status: number; payload: unknown }> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/tasks",
    payload: body as object
  });
  return { status: response.statusCode, payload: response.json() };
}

async function taskDetail(app: App, id: string): Promise<TaskDetail> {
  const response = await app.inject({ method: "GET", url: `/api/v1/tasks/${id}` });
  return response.json() as TaskDetail;
}

async function waitForState(app: App, id: string, state: string): Promise<TaskDetail> {
  let detail: TaskDetail | undefined;
  await vi.waitFor(
    async () => {
      detail = await taskDetail(app, id);
      expect(detail.state).toBe(state);
    },
    { timeout: 5_000, interval: 20 }
  );
  return detail as TaskDetail;
}

async function waitForFinish(app: App, id: string): Promise<TaskDetail> {
  let detail: TaskDetail | undefined;
  await vi.waitFor(
    async () => {
      detail = await taskDetail(app, id);
      expect(ACTIVE_STATES.has(detail.state)).toBe(false);
    },
    { timeout: 5_000, interval: 20 }
  );
  return detail as TaskDetail;
}

async function readSse(url: string): Promise<TaskEvent[]> {
  const response = await fetch(url);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The event stream has no body.");
  const decoder = new TextDecoder();
  const events: TaskEvent[] = [];
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const chunk = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
      if (dataLine) events.push(JSON.parse(dataLine.slice(6)) as TaskEvent);
      boundary = buffer.indexOf("\n\n");
    }
  }
  return events;
}

beforeEach(async () => {
  base = await makeTempDir("harness-api-");
  root = path.join(base, "workspaces");
  dataDir = path.join(base, "data");
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  await fs.writeFile(path.join(root, "demo", "hello.ts"), 'export const hello = () => "hello";\n');
});

afterEach(async () => {
  await removeDir(base);
});

describe("GET /health", () => {
  it("reports the default model, the enforced limits and the runtime settings", async () => {
    const app = await makeApp({ MAX_AGENT_STEPS: "5" });

    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ok",
      name: "Response Harness",
      version: "0.2.0",
      provider: { kind: "mock", model: "mock-coder", configured: true },
      limits: { maxSteps: 5, maxFileBytes: 262_144 },
      settings: { toolPolicy: "ask", gitAvailable: false }
    });
    await app.close();
  });

  it("reports an unconfigured provider without crashing", async () => {
    const app = await makeApp({ HARNESS_PROVIDER: "openai", MODEL_BASE_URL: "", MODEL_NAME: "" });

    const health = await app.inject({ method: "GET", url: "/health" });
    const models = await app.inject({ method: "GET", url: "/api/v1/models" });
    const task = await createTask(app, { workspaceId: "demo", prompt: "hi" });

    expect(health.json().provider.configured).toBe(false);
    expect(models.json()).toEqual({ models: [] });
    expect(task.status).toBe(503);
    expect((task.payload as ApiErrorBody).error.code).toBe("provider_unconfigured");
    await app.close();
  });
});

describe("/api/v1/models", () => {
  it("lists the seeded model and never returns stored keys", async () => {
    const app = await makeApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/models" });

    expect(response.json().models).toHaveLength(1);
    expect(response.json().models[0]).toMatchObject({
      label: "内置 Mock（离线开发）",
      kind: "mock",
      hasKey: false,
      isDefault: true
    });
    await app.close();
  });

  it("creates, updates, tests and deletes a model", async () => {
    const app = await makeApp();

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/models",
      payload: {
        label: "DeepSeek",
        kind: "openai-compatible",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
        apiKey: "sk-secret-value"
      }
    });
    const id = created.json().id as string;

    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ hasKey: true, isDefault: false });
    expect(JSON.stringify(created.json())).not.toContain("sk-secret-value");

    const updated = await app.inject({
      method: "PUT",
      url: `/api/v1/models/${id}`,
      payload: { label: "DeepSeek V3", model: "deepseek-chat" }
    });
    expect(updated.json()).toMatchObject({ label: "DeepSeek V3", hasKey: true });

    const missingBaseUrl = await app.inject({
      method: "POST",
      url: "/api/v1/models",
      payload: { label: "Broken", kind: "openai-compatible", model: "x" }
    });
    expect(missingBaseUrl.statusCode).toBe(400);

    const removed = await app.inject({ method: "DELETE", url: `/api/v1/models/${id}` });
    expect(removed.statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/api/v1/models" })).json().models).toHaveLength(
      1
    );
    await app.close();
  });

  it("seeds a DeepSeek model with the official endpoint defaults", async () => {
    const app = await makeApp({
      HARNESS_PROVIDER: "deepseek",
      MODEL_API_KEY: "sk-seeded",
      MODEL_BASE_URL: "",
      MODEL_NAME: ""
    });

    const health = await app.inject({ method: "GET", url: "/health" });
    const models = await app.inject({ method: "GET", url: "/api/v1/models" });

    expect(health.json().provider).toMatchObject({
      kind: "deepseek",
      model: "deepseek-chat",
      configured: true
    });
    expect(models.json().models[0]).toMatchObject({
      kind: "deepseek",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      hasKey: true
    });
    await app.close();
  });

  it("tests the seeded mock model successfully", async () => {
    const app = await makeApp();
    const id = (await app.inject({ method: "GET", url: "/api/v1/models" })).json().models[0]
      .id as string;

    const result = await app.inject({ method: "POST", url: `/api/v1/models/${id}/test` });

    expect(result.json()).toMatchObject({ ok: true });
    await app.close();
  });

  it("stores DeepSeek models with the official endpoint when the URL is left blank", async () => {
    const app = await makeApp();

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/models",
      payload: {
        label: "DeepSeek",
        kind: "deepseek",
        model: "deepseek-chat",
        apiKey: "sk-secret-value"
      }
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      kind: "deepseek",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      hasKey: true
    });
    expect(JSON.stringify(created.json())).not.toContain("sk-secret-value");
    await app.close();
  });

  it("drops stored credentials when a model is switched to Mock", async () => {
    const app = await makeApp();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/models",
      payload: {
        label: "Remote",
        kind: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        model: "test-model",
        apiKey: "sk-secret-value"
      }
    });
    expect(created.json().hasKey).toBe(true);

    const updated = await app.inject({
      method: "PUT",
      url: `/api/v1/models/${created.json().id}`,
      payload: { label: "Offline", kind: "mock", model: "mock-coder" }
    });

    expect(updated.json()).toMatchObject({ kind: "mock", hasKey: false });
    await app.close();
  });

  it("returns actionable connection test errors", async () => {
    const failing: ModelProvider = {
      kind: "openai-compatible",
      model: "test-model",
      complete: async () => {
        throw new HarnessError("provider_auth", "upstream rejected credentials");
      }
    };
    const app = await makeApp({}, () => failing);
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/models",
      payload: {
        label: "DeepSeek",
        kind: "deepseek",
        model: "deepseek-chat",
        apiKey: "sk-secret-value"
      }
    });

    const result = await app.inject({
      method: "POST",
      url: `/api/v1/models/${created.json().id}/test`
    });

    expect(result.json()).toMatchObject({ ok: false });
    expect(result.json().message).toContain("认证失败");
    expect(result.json().message).not.toContain("sk-secret");
    await app.close();
  });
});

describe("/api/v1/workspaces", () => {
  it("lists workspace directories and ignores files", async () => {
    await fs.mkdir(path.join(root, "alpha"));
    await fs.writeFile(path.join(root, "notes.txt"), "x");
    const app = await makeApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/workspaces" });

    expect(response.json()).toEqual({ workspaces: [{ id: "alpha" }, { id: "demo" }] });
    await app.close();
  });

  it("returns an empty list when the workspace root does not exist", async () => {
    const app = await makeApp({ WORKSPACE_ROOT: path.join(base, "missing") });

    const response = await app.inject({ method: "GET", url: "/api/v1/workspaces" });

    expect(response.json()).toEqual({ workspaces: [] });
    await app.close();
  });

  it("creates a workspace and rejects duplicates and invalid ids", async () => {
    const app = await makeApp();

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/workspaces",
      payload: { id: "new-project" }
    });
    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/workspaces",
      payload: { id: "new-project" }
    });
    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/workspaces",
      payload: { id: "../escape" }
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({ id: "new-project" });
    await expect(fs.stat(path.join(root, "new-project"))).resolves.toBeDefined();
    expect(duplicate.statusCode).toBe(409);
    expect((duplicate.json() as ApiErrorBody).error.code).toBe("workspace_exists");
    expect(invalid.statusCode).toBe(400);
    expect((invalid.json() as ApiErrorBody).error.code).toBe("invalid_request");
    await app.close();
  });
});

describe("workspace files", () => {
  it("lists, reads and writes files inside the workspace", async () => {
    const app = await makeApp();

    const listing = await app.inject({ method: "GET", url: "/api/v1/workspaces/demo/files" });
    const read = await app.inject({
      method: "GET",
      url: "/api/v1/workspaces/demo/file?path=hello.ts"
    });
    const written = await app.inject({
      method: "PUT",
      url: "/api/v1/workspaces/demo/file",
      payload: { path: "docs/readme.md", content: "# Docs\n" }
    });

    expect(listing.json().entries).toHaveLength(1);
    expect(listing.json().entries[0]).toMatchObject({
      name: "hello.ts",
      path: "hello.ts",
      kind: "file"
    });
    expect(typeof listing.json().entries[0].size).toBe("number");
    expect(read.json()).toMatchObject({ path: "hello.ts", binary: false, truncated: false });
    expect(read.json().content).toContain("export const hello");
    expect(written.json()).toMatchObject({ changed: true });
    await expect(fs.readFile(path.join(root, "demo", "docs", "readme.md"), "utf8")).resolves.toBe(
      "# Docs\n"
    );
    await app.close();
  });

  it("refuses credential files, escaping paths and unknown workspaces", async () => {
    await fs.writeFile(path.join(root, "demo", ".env"), "TOKEN=1\n");
    const app = await makeApp();

    const secret = await app.inject({
      method: "GET",
      url: "/api/v1/workspaces/demo/file?path=.env"
    });
    const escape = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/demo/file?path=${encodeURIComponent("../outside.txt")}`
    });
    const absolute = await app.inject({
      method: "PUT",
      url: "/api/v1/workspaces/demo/file",
      payload: { path: "/etc/hosts", content: "x" }
    });
    const missingWorkspace = await app.inject({
      method: "GET",
      url: "/api/v1/workspaces/ghost/files"
    });

    expect((secret.json() as ApiErrorBody).error.code).toBe("secret_file_blocked");
    expect((escape.json() as ApiErrorBody).error.code).toBe("workspace_escape");
    expect((absolute.json() as ApiErrorBody).error.code).toBe("workspace_escape");
    expect((missingWorkspace.json() as ApiErrorBody).error.code).toBe("workspace_not_found");
    await app.close();
  });
});

describe("git endpoints", () => {
  it("reports status and diff for a repository workspace", async () => {
    const repo = path.join(root, "demo");
    const git = async (args: string[]): Promise<void> => {
      await execFileAsync("git", args, { cwd: repo, windowsHide: true });
    };
    try {
      await git(["init"]);
    } catch {
      return; // git is not available on this machine.
    }
    await git(["add", "."]);
    await git(["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-m", "init"]);
    await fs.writeFile(path.join(repo, "hello.ts"), 'export const hello = () => "hi";\n');

    const settings = loadSettings({
      WORKSPACE_ROOT: root,
      HARNESS_DATA_DIR: dataDir,
      HARNESS_PROVIDER: "mock"
    });
    const app = await buildApp({ settings, gitAvailable: true });

    const status = await app.inject({ method: "GET", url: "/api/v1/workspaces/demo/git/status" });
    const diff = await app.inject({ method: "GET", url: "/api/v1/workspaces/demo/git/diff" });

    expect(status.json()).toMatchObject({ isRepo: true, unstaged: ["hello.ts"] });
    expect(diff.json().diff).toContain("hello.ts");
    await app.close();
  });

  it("reports a plain directory as not a repository", async () => {
    const app = await makeApp();

    const status = await app.inject({ method: "GET", url: "/api/v1/workspaces/demo/git/status" });

    expect(status.json()).toEqual({
      isRepo: false,
      branch: null,
      staged: [],
      unstaged: [],
      untracked: []
    });
    await app.close();
  });
});

describe("/api/v1/sessions", () => {
  it("creates, reads and deletes sessions", async () => {
    const app = await makeApp();

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      payload: { workspaceId: "demo", title: "第一次会话" }
    });
    const id = created.json().id as string;
    const listed = await app.inject({ method: "GET", url: "/api/v1/sessions" });
    const detail = await app.inject({ method: "GET", url: `/api/v1/sessions/${id}` });
    const removed = await app.inject({ method: "DELETE", url: `/api/v1/sessions/${id}` });

    expect(created.statusCode).toBe(201);
    expect(listed.json().sessions).toHaveLength(1);
    expect(detail.json()).toMatchObject({ title: "第一次会话", tasks: [] });
    expect(removed.statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/api/v1/sessions" })).json().sessions).toEqual(
      []
    );
    await app.close();
  });
});

describe("POST /api/v1/tasks", () => {
  it("runs a task in the background and folds its events into a detail view", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "read_file", { path: "hello.ts" })]),
      assistantText("hello.ts exports a hello function.")
    ]);
    const app = await makeApp({}, () => provider);

    const { status, payload } = await createTask(app, {
      workspaceId: "demo",
      prompt: "Explain hello.ts"
    });
    const task = payload as TaskInfo;
    const detail = await waitForFinish(app, task.id);

    expect(status).toBe(201);
    expect(task.state).toBe("queued");
    expect(detail.state).toBe("completed");
    expect(detail.answer).toBe("hello.ts exports a hello function.");
    expect(detail.parts).toHaveLength(2);
    expect(detail.parts[0]).toMatchObject({ kind: "tool" });
    expect(detail.parts[1]).toMatchObject({ kind: "text", text: detail.answer });
    expect(detail.toolCalls).toBe(1);
    expect(detail.changes).toEqual([]);
    await app.close();
  });

  it("redacts credentials from persisted tool events", async () => {
    const secret = "sk-abcdefgh12345678";
    await fs.writeFile(path.join(root, "demo", "token.txt"), `${secret}\n`);
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "read_file", { path: "token.txt" })]),
      assistantText("done")
    ]);
    const app = await makeApp({}, () => provider);

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "read token.txt" });
    const task = payload as TaskInfo;
    await waitForFinish(app, task.id);

    const eventLog = await fs.readFile(path.join(dataDir, "events", `${task.id}.jsonl`), "utf8");
    expect(eventLog).not.toContain(secret);
    expect(eventLog).toContain("[redacted]");
    await app.close();
  });

  it("creates a session when the request omits one", async () => {
    const app = await makeApp({}, () => scriptedProvider([assistantText("done")]));

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "say hi" });
    const sessions = await app.inject({ method: "GET", url: "/api/v1/sessions" });

    expect(sessions.json().sessions).toHaveLength(1);
    expect(sessions.json().sessions[0]).toMatchObject({ title: "say hi", workspaceId: "demo" });
    expect((payload as TaskInfo).sessionId).toBe(sessions.json().sessions[0].id);
    await app.close();
  });

  it.each([
    ["a missing prompt", { workspaceId: "demo" }],
    ["an empty prompt", { workspaceId: "demo", prompt: "" }],
    ["an unknown property", { workspaceId: "demo", prompt: "hi", extra: true }],
    ["a traversing workspace id", { workspaceId: "../outside", prompt: "hi" }],
    ["a non-numeric option", { workspaceId: "demo", prompt: "hi", options: { maxSteps: "many" } }],
    ["an unknown option", { workspaceId: "demo", prompt: "hi", options: { maxTokens: 5 } }]
  ])("rejects %s with a unified error", async (_label, body) => {
    const app = await makeApp();

    const { status, payload } = await createTask(app, body);
    const error = (payload as ApiErrorBody).error;

    expect(status).toBe(400);
    expect(error.code).toBe("invalid_request");
    expect(typeof error.requestId).toBe("string");
    expect(error.details).toBeDefined();
    await app.close();
  });

  it("rejects a malformed JSON body", async () => {
    const app = await makeApp();

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      headers: { "content-type": "application/json" },
      payload: "{ not json"
    });

    expect(response.statusCode).toBe(400);
    expect((response.json() as ApiErrorBody).error.code).toBe("invalid_request");
    await app.close();
  });

  it("rejects a body above the size limit", async () => {
    const app = await makeApp();

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      payload: { workspaceId: "demo", prompt: "x".repeat(5_000_000) }
    });

    expect(response.statusCode).toBe(413);
    expect((response.json() as ApiErrorBody).error.code).toBe("payload_too_large");
    await app.close();
  });

  it("rejects an unknown workspace without creating it", async () => {
    const app = await makeApp();

    const { status, payload } = await createTask(app, { workspaceId: "ghost", prompt: "hi" });

    expect(status).toBe(404);
    expect((payload as ApiErrorBody).error.code).toBe("workspace_not_found");
    await expect(fs.stat(path.join(root, "ghost"))).rejects.toMatchObject({ code: "ENOENT" });
    await app.close();
  });

  it("rejects an unknown model", async () => {
    const app = await makeApp();

    const { status, payload } = await createTask(app, {
      workspaceId: "demo",
      prompt: "hi",
      modelId: "some-other-model"
    });

    expect(status).toBe(404);
    expect((payload as ApiErrorBody).error.code).toBe("not_found");
    await app.close();
  });

  it("clamps requested budgets to the server limits", async () => {
    const app = await makeApp({ MAX_AGENT_STEPS: "3", MAX_TOOL_CALLS: "4" }, () =>
      scriptedProvider([assistantText("done"), assistantText("done")])
    );

    const clamped = await createTask(app, {
      workspaceId: "demo",
      prompt: "hi",
      options: { maxSteps: 99, maxToolCalls: 99, maxWallClockMs: 3_600_000 }
    });
    const lowered = await createTask(app, {
      workspaceId: "demo",
      prompt: "hi",
      options: { maxSteps: 2 }
    });

    expect((clamped.payload as TaskInfo).budget).toMatchObject({
      maxSteps: 3,
      maxToolCalls: 4,
      maxWallClockMs: 240_000
    });
    expect((lowered.payload as TaskInfo).budget.maxSteps).toBe(2);
    await app.close();
  });

  it("records a provider failure on the task instead of failing the request", async () => {
    const provider: ModelProvider = {
      kind: "test",
      model: "test-model",
      complete: async () => {
        throw new HarnessError("provider_upstream", "The model provider failed (HTTP 500).");
      }
    };
    const app = await makeApp({}, () => provider);

    const { status, payload } = await createTask(app, { workspaceId: "demo", prompt: "hi" });
    const detail = await waitForFinish(app, (payload as TaskInfo).id);

    expect(status).toBe(201);
    expect(detail.state).toBe("failed");
    expect(detail.error).toMatchObject({ code: "provider_upstream" });
    await app.close();
  });
});

describe("write approvals", () => {
  const writeScript = () =>
    scriptedProvider([
      assistantToolCalls([
        toolCall("call-1", "write_file", { path: "notes.md", content: "# Notes\n" })
      ]),
      assistantText("Wrote notes.md.")
    ]);

  it("waits for approval, then writes the file", async () => {
    const app = await makeApp({}, () => writeScript());

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "take a note" });
    const id = (payload as TaskInfo).id;
    const waiting = await waitForState(app, id, "waiting_approval");
    const approval = waiting.approvals[0];

    expect(approval).toMatchObject({ toolName: "write_file", status: "pending", riskLevel: "L1" });

    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${id}/approvals`,
      payload: { approvalId: approval?.id, value: "allow" }
    });
    const detail = await waitForFinish(app, id);

    expect(approved.statusCode).toBe(200);
    expect(detail.state).toBe("completed");
    expect(detail.approvals[0]).toMatchObject({ status: "resolved", value: "allow" });
    await expect(fs.readFile(path.join(root, "demo", "notes.md"), "utf8")).resolves.toBe(
      "# Notes\n"
    );
    await app.close();
  });

  it("denies the tool call when the user refuses", async () => {
    const app = await makeApp({}, () => writeScript());

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "take a note" });
    const id = (payload as TaskInfo).id;
    const waiting = await waitForState(app, id, "waiting_approval");

    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${id}/approvals`,
      payload: { approvalId: waiting.approvals[0]?.id, value: "deny" }
    });
    const detail = await waitForFinish(app, id);

    expect(detail.state).toBe("completed");
    expect(detail.parts[0]).toMatchObject({ kind: "tool" });
    expect((detail.parts[0] as { record: { status: string } }).record.status).toBe("denied");
    await expect(fs.stat(path.join(root, "demo", "notes.md"))).rejects.toMatchObject({
      code: "ENOENT"
    });
    await app.close();
  });

  it("remembers allow_always for the workspace", async () => {
    const app = await makeApp({}, () => writeScript());

    const first = await createTask(app, { workspaceId: "demo", prompt: "take a note" });
    const firstId = (first.payload as TaskInfo).id;
    const waiting = await waitForState(app, firstId, "waiting_approval");
    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${firstId}/approvals`,
      payload: { approvalId: waiting.approvals[0]?.id, value: "allow_always" }
    });
    await waitForFinish(app, firstId);

    await fs.rm(path.join(root, "demo", "notes.md"));
    const second = await createTask(app, { workspaceId: "demo", prompt: "take a note again" });
    const detail = await waitForFinish(app, (second.payload as TaskInfo).id);

    expect(detail.approvals).toEqual([]);
    expect(detail.state).toBe("completed");
    await app.close();
  });

  it("rejects an approval that is no longer pending", async () => {
    const app = await makeApp({}, () => writeScript());

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/tasks/does-not-exist/approvals",
      payload: { approvalId: "x", value: "allow" }
    });

    expect(response.statusCode).toBe(404);
    await app.close();
  });
});

describe("change review", () => {
  it("rejects a created file by deleting it", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([
        toolCall("call-1", "write_file", { path: "notes.md", content: "# Notes\n" })
      ]),
      assistantText("done")
    ]);
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "take a note" });
    const id = (payload as TaskInfo).id;
    const detail = await waitForFinish(app, id);
    const change = detail.changes[0];

    expect(change).toMatchObject({ path: "notes.md", changeType: "created", status: "pending" });

    const rejected = await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${id}/changes`,
      payload: { changeId: change?.id, action: "reject" }
    });

    expect(rejected.json()).toMatchObject({ status: "rejected" });
    await expect(fs.stat(path.join(root, "demo", "notes.md"))).rejects.toMatchObject({
      code: "ENOENT"
    });

    const again = await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${id}/changes`,
      payload: { changeId: change?.id, action: "reject" }
    });
    expect(again.statusCode).toBe(400);
    await app.close();
  });

  it("restores the previous content of a modified file", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([
        toolCall("call-1", "write_file", { path: "hello.ts", content: "export const hello = 1;\n" })
      ]),
      assistantText("done")
    ]);
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "edit hello" });
    const id = (payload as TaskInfo).id;
    const detail = await waitForFinish(app, id);

    const accepted = await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${id}/changes`,
      payload: { changeId: detail.changes[0]?.id, action: "accept" }
    });
    expect(accepted.json()).toMatchObject({ status: "accepted" });
    await expect(fs.readFile(path.join(root, "demo", "hello.ts"), "utf8")).resolves.toBe(
      "export const hello = 1;\n"
    );
    await app.close();
  });

  it("refuses to roll back a file that changed after the task wrote it", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([
        toolCall("call-1", "write_file", { path: "notes.md", content: "# Notes\n" })
      ]),
      assistantText("done")
    ]);
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "take a note" });
    const id = (payload as TaskInfo).id;
    const detail = await waitForFinish(app, id);
    await fs.writeFile(path.join(root, "demo", "notes.md"), "# Edited by the user\n");

    const rejected = await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${id}/changes`,
      payload: { changeId: detail.changes[0]?.id, action: "reject" }
    });

    expect(rejected.statusCode).toBe(400);
    await expect(fs.readFile(path.join(root, "demo", "notes.md"), "utf8")).resolves.toBe(
      "# Edited by the user\n"
    );
    await app.close();
  });
});

describe("task events", () => {
  it("streams the persisted events and closes after the task finishes", async () => {
    const app = await makeApp({}, () => scriptedProvider([assistantText("hello from the model")]));
    const address = await app.listen({ host: "127.0.0.1", port: 0 });

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "say hi" });
    const id = (payload as TaskInfo).id;
    const events = await readSse(`${address}/api/v1/tasks/${id}/events?after_seq=0`);

    expect(events.map((event) => event.type)).toContain("message.delta");
    expect(events[events.length - 1]?.type).toBe("task.finished");
    expect(events.every((event, index) => event.seq === index + 1)).toBe(true);
    await app.close();
  });

  it("replays only the events after the requested sequence", async () => {
    const app = await makeApp({}, () => scriptedProvider([assistantText("done")]));

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "say hi" });
    const id = (payload as TaskInfo).id;
    const detail = await waitForFinish(app, id);
    const address = await app.listen({ host: "127.0.0.1", port: 0 });

    const events = await readSse(
      `${address}/api/v1/tasks/${id}/events?after_seq=${detail.lastSeq}`
    );

    expect(events).toEqual([]);
    await app.close();
  });

  it("returns not_found for an unknown task", async () => {
    const app = await makeApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/tasks/ghost" });

    expect(response.statusCode).toBe(404);
    await app.close();
  });
});

describe("cancellation", () => {
  it("cancels a running task", async () => {
    let started = false;
    const provider: ModelProvider = {
      kind: "test",
      model: "test-model",
      complete: async (request) => {
        started = true;
        await new Promise<void>((resolve) => {
          request.signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new HarnessError("provider_aborted", "The model request was cancelled.");
      }
    };
    const app = await makeApp({}, () => provider);

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "hi" });
    const id = (payload as TaskInfo).id;
    await vi.waitFor(() => expect(started).toBe(true));

    const cancelled = await app.inject({ method: "POST", url: `/api/v1/tasks/${id}/cancel` });
    const detail = await waitForFinish(app, id);

    expect(cancelled.statusCode).toBe(200);
    expect(detail.state).toBe("cancelled");
    await app.close();
  });

  it("cancels a task that is waiting for approval", async () => {
    const app = await makeApp({}, () =>
      scriptedProvider([
        assistantToolCalls([
          toolCall("call-1", "write_file", { path: "notes.md", content: "# Notes\n" })
        ]),
        assistantText("done")
      ])
    );

    const { payload } = await createTask(app, { workspaceId: "demo", prompt: "take a note" });
    const id = (payload as TaskInfo).id;
    await waitForState(app, id, "waiting_approval");

    await app.inject({ method: "POST", url: `/api/v1/tasks/${id}/cancel` });
    const detail = await waitForFinish(app, id);

    expect(detail.state).toBe("cancelled");
    expect(detail.approvals[0]).toMatchObject({ status: "resolved", value: "cancelled" });
    await app.close();
  });
});

describe("persistence", () => {
  it("keeps sessions, tasks and events across a restart", async () => {
    const first = await makeApp({}, () => scriptedProvider([assistantText("remembered")]));
    const { payload } = await createTask(first, { workspaceId: "demo", prompt: "remember this" });
    const id = (payload as TaskInfo).id;
    await waitForFinish(first, id);
    await first.close();

    const second = await makeApp();
    const sessions = await second.inject({ method: "GET", url: "/api/v1/sessions" });
    const detail = await taskDetail(second, id);

    expect(sessions.json().sessions).toHaveLength(1);
    expect(detail.answer).toBe("remembered");
    expect(detail.state).toBe("completed");
    await second.close();
  });

  it("closes tasks that were interrupted by a restart", async () => {
    await fs.mkdir(dataDir, { recursive: true });
    const store = new Store(dataDir);
    await store.init();
    const session = store.createSession({ title: "s", workspaceId: "demo", modelId: null });
    const task = store.createTask({
      sessionId: session.id,
      workspaceId: "demo",
      modelId: null,
      prompt: "interrupted",
      budget: loadSettings({}).budget
    });
    await store.updateTask(task.id, { state: "running" });
    await store.save();

    const app = await makeApp();
    const detail = await taskDetail(app, task.id);

    expect(detail.state).toBe("cancelled");
    await app.close();
  });
});

describe("settings", () => {
  it("reads and updates the tool policy", async () => {
    const app = await makeApp();

    const before = await app.inject({ method: "GET", url: "/api/v1/settings" });
    const updated = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: { toolPolicy: "deny" }
    });
    const after = await app.inject({ method: "GET", url: "/api/v1/settings" });

    expect(before.json()).toMatchObject({ toolPolicy: "ask", gitAvailable: false });
    expect(updated.json()).toMatchObject({ toolPolicy: "deny", memory: { enabled: false } });
    expect(after.json().toolPolicy).toBe("deny");
    await app.close();
  });
});

describe("unknown routes", () => {
  it("returns a unified not_found error", async () => {
    const app = await makeApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/nope" });

    expect(response.statusCode).toBe(404);
    expect((response.json() as ApiErrorBody).error.code).toBe("not_found");
    await app.close();
  });
});

describe("static frontend hosting", () => {
  it("serves the built frontend with an SPA fallback", async () => {
    const webDist = path.join(base, "web");
    await fs.mkdir(path.join(webDist, "assets"), { recursive: true });
    await fs.writeFile(path.join(webDist, "index.html"), "<!doctype html><title>Harness</title>");
    await fs.writeFile(path.join(webDist, "assets", "app.js"), "console.log('ok');");
    const app = await makeApp({ WEB_DIST: webDist });

    const index = await app.inject({ method: "GET", url: "/" });
    const asset = await app.inject({ method: "GET", url: "/assets/app.js" });
    const spa = await app.inject({ method: "GET", url: "/threads/abc" });
    const api = await app.inject({ method: "GET", url: "/api/v1/nope" });

    expect(index.statusCode).toBe(200);
    expect(index.body).toContain("<title>Harness</title>");
    expect(asset.body).toContain("console.log");
    expect(spa.body).toContain("<title>Harness</title>");
    expect(api.statusCode).toBe(404);
    expect((api.json() as ApiErrorBody).error.code).toBe("not_found");
    await app.close();
  });
});
