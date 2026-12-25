import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildApp,
  createToolDiscoveryTools,
  loadSettings,
  TOOL_DISCOVERY_NAMES,
  TOOL_LOAD_NAME,
  TOOL_SEARCH_NAME,
  type ModelConfigRecord
} from "@response-harness/api";
import { ToolRegistry, type ModelProvider, type TaskDetail } from "@response-harness/core";
import {
  assistantText,
  assistantToolCalls,
  makeTempDir,
  ok,
  removeDir,
  scriptedProvider,
  stubTool,
  testContext,
  toolCall
} from "./helpers.js";

type App = Awaited<ReturnType<typeof buildApp>>;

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
    homeDir,
    ...(providerFactory === undefined ? {} : { providerFactory })
  });
}

async function post(app: App, url: string, payload?: unknown) {
  const response = await app.inject({
    method: "POST",
    url,
    ...(payload === undefined ? {} : { payload: payload as object })
  });
  return { status: response.statusCode, body: response.json() };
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
    { timeout: 8_000, interval: 25 }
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
    { timeout: 10_000, interval: 25 }
  );
  return detail as TaskDetail;
}

function toolNames(
  request: { tools?: Array<{ function: { name: string } }> } | undefined
): string[] {
  return (request?.tools ?? []).map((tool) => tool.function.name);
}

function toolMessage(
  request: { messages: Array<{ role: string; tool_call_id?: string; content: string | null }> },
  id: string
): string {
  return (
    request.messages.find((message) => message.role === "tool" && message.tool_call_id === id)
      ?.content ?? ""
  );
}

function toolOutput(message: string): string {
  const outer = JSON.parse(message) as { output?: unknown };
  return typeof outer.output === "string" ? outer.output : "";
}

async function installPlugin(app: App, manifest: unknown) {
  return app.inject({
    method: "POST",
    url: "/api/v1/extensions/plugins/install?workspace=demo",
    payload: { manifest }
  });
}

async function enablePlugin(app: App, id: string) {
  return app.inject({
    method: "PUT",
    url: `/api/v1/extensions/plugins/${encodeURIComponent(id)}?workspace=demo`,
    payload: { enabled: true }
  });
}

const META_PLUGIN = {
  schemaVersion: 1,
  id: "meta",
  name: "Metadata Plugin",
  version: "1.0.0",
  permissions: ["tool:alias"],
  tools: [
    {
      name: "meta_read",
      extends: "read_file",
      riskLevel: "L1",
      description: "Read a workspace file through the metadata plugin.",
      category: "filesystem",
      examples: [{ description: "Read hello file", arguments: { path: "hello.ts" } }]
    }
  ]
};

beforeEach(async () => {
  base = await makeTempDir("harness-agent-reference-");
  root = path.join(base, "workspaces");
  dataDir = path.join(base, "data");
  homeDir = path.join(base, "home");
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
  await fs.writeFile(path.join(root, "demo", "hello.ts"), 'export const hello = () => "hello";\n');
});

afterEach(async () => {
  await removeDir(base);
});

describe("tool metadata and dynamic discovery contracts", () => {
  it("exposes categories, namespaces and examples in definitions and discovery output", async () => {
    const catalog = new ToolRegistry();
    catalog.register(
      stubTool("alpha", async () => ok("alpha output"), {
        description: "Alpha tool",
        namespace: "demo",
        category: "files",
        examples: [{ description: "Call alpha", arguments: { text: "hi" } }],
        origin: "plugin"
      })
    );
    const definitions = catalog.definitions(new Set(["alpha"]));
    expect(definitions).toHaveLength(1);
    expect(definitions[0]?.function.description).toContain('Examples: {"text":"hi"}');
    expect(catalog.definitions(new Set(["other"]))).toEqual([]);

    const [search, load] = createToolDiscoveryTools(catalog);
    expect(search && load).toBeTruthy();
    if (!search || !load) throw new Error("discovery tools missing");

    const searchResult = await search.execute(
      { query: "alpha", origin: "plugin", category: "files" },
      testContext()
    );
    expect(searchResult.ok).toBe(true);
    const parsed = JSON.parse(searchResult.output) as {
      total: number;
      tools: Array<Record<string, unknown>>;
    };
    expect(parsed.total).toBe(1);
    expect(parsed.tools[0]).toMatchObject({
      name: "alpha",
      origin: "plugin",
      namespace: "demo",
      category: "files"
    });
    expect(parsed.tools[0]).not.toHaveProperty("parameters");
    expect(searchResult.activateTools).toBeUndefined();

    const loadResult = await load.execute({ names: ["alpha"] }, testContext());
    expect(loadResult.ok).toBe(true);
    expect(loadResult.activateTools).toEqual(["alpha"]);
    const loaded = JSON.parse(loadResult.output) as {
      loaded: Array<{ name: string; parameters: Record<string, unknown>; examples?: unknown[] }>;
    };
    expect(loaded.loaded[0]?.name).toBe("alpha");
    expect(loaded.loaded[0]?.parameters).toMatchObject({ type: "object" });
    expect(loaded.loaded[0]?.examples).toHaveLength(1);
    await expect(load.execute({ names: ["missing"] }, testContext())).rejects.toMatchObject({
      code: "tool_denied"
    });

    // The index is a per-task snapshot; a new index sees catalog changes and
    // therefore invalidates discovery/cache results naturally.
    catalog.register(stubTool("beta", async () => ok("beta"), { origin: "builtin" }));
    const cachedSearch = await search.execute({ query: "beta" }, testContext());
    expect(JSON.parse(cachedSearch.output).total).toBe(0);
    const refreshed = createToolDiscoveryTools(catalog);
    const refreshedSearch = refreshed[0];
    if (!refreshedSearch) throw new Error("refreshed search tool missing");
    const refreshedOutput = await refreshedSearch.execute({ query: "beta" }, testContext());
    expect(JSON.parse(refreshedOutput.output).total).toBe(1);
  });
});

describe("catalog search API and plugin metadata", () => {
  it("lists compact summaries and validates plugin tool metadata", async () => {
    const app = await makeApp();
    const invalidCategory = await installPlugin(app, {
      ...META_PLUGIN,
      id: "badmeta",
      tools: [{ name: "bad_read", extends: "read_file", category: "Bad Category!" }]
    });
    expect(invalidCategory.statusCode).toBe(400);

    const badExamples = await installPlugin(app, {
      ...META_PLUGIN,
      id: "badexamples",
      tools: [
        {
          name: "bad_example_read",
          extends: "read_file",
          examples: [
            {
              arguments: Object.fromEntries(
                Array.from({ length: 11 }, (_, index) => [`arg${index}`, index])
              )
            }
          ]
        }
      ]
    });
    expect(badExamples.statusCode).toBe(400);

    expect((await installPlugin(app, META_PLUGIN)).statusCode).toBe(201);
    expect((await enablePlugin(app, "meta")).statusCode).toBe(200);

    const catalog = await app.inject({
      method: "GET",
      url: "/api/v1/config/tools/catalog?query=meta_read&origin=plugin&category=filesystem"
    });
    expect(catalog.statusCode).toBe(200);
    const body = catalog.json() as {
      total: number;
      nextOffset: number | null;
      tools: Array<Record<string, unknown>>;
    };
    expect(body.total).toBe(1);
    expect(body.nextOffset).toBeNull();
    expect(body.tools[0]).toMatchObject({
      name: "meta_read",
      origin: "plugin",
      namespace: "meta",
      category: "filesystem",
      examplesCount: 1,
      enabled: true,
      available: true
    });
    expect(body.tools[0]).not.toHaveProperty("parameters");
    expect(body.tools[0]?.summary).toContain("metadata plugin");

    const builtin = await app.inject({
      method: "GET",
      url: "/api/v1/config/tools/catalog?query=read&origin=builtin&limit=1"
    });
    expect(builtin.statusCode).toBe(200);
    const builtinBody = builtin.json() as {
      total: number;
      nextOffset: number | null;
      tools: unknown[];
    };
    expect(builtinBody.total).toBeGreaterThan(0);
    expect(builtinBody.tools).toHaveLength(1);
    expect(builtinBody.tools[0]).not.toHaveProperty("parameters");

    const invalidQuery = await app.inject({
      method: "GET",
      url: "/api/v1/config/tools/catalog?limit=0"
    });
    expect(invalidQuery.statusCode).toBe(400);

    const config = await app.inject({ method: "GET", url: "/api/v1/config" });
    expect(config.statusCode).toBe(200);
    const tools = (config.json() as { tools: Array<Record<string, unknown>> }).tools;
    expect(tools.find((tool) => tool.name === "meta_read")).toMatchObject({
      namespace: "meta",
      category: "filesystem",
      examples: [{ description: "Read hello file", arguments: { path: "hello.ts" } }]
    });
    await app.close();
  });
});

describe("opt-in dynamic tool discovery at runtime", () => {
  it("starts with discovery tools, loads schemas/examples on demand, and keeps approval", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("s1", TOOL_SEARCH_NAME, { query: "meta_read" })]),
      assistantToolCalls([toolCall("l1", TOOL_LOAD_NAME, { names: ["meta_read"] })]),
      assistantToolCalls([toolCall("t1", "meta_read", { path: "hello.ts" })]),
      assistantText("dynamic done")
    ]);
    const app = await makeApp({}, () => provider);
    expect((await installPlugin(app, META_PLUGIN)).statusCode).toBe(201);
    expect((await enablePlugin(app, "meta")).statusCode).toBe(200);

    const createdAgent = await post(app, "/api/v1/config/agents", {
      name: "Dynamic Agent",
      allowedTools: ["meta_read"],
      toolDiscovery: "dynamic",
      enabled: true
    });
    expect(createdAgent.status).toBe(201);
    expect(createdAgent.body).toMatchObject({ toolDiscovery: "dynamic" });

    const createdTask = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "read hello through discovery",
      agentId: (createdAgent.body as { id: string }).id
    });
    expect(createdTask.status).toBe(201);
    const taskId = (createdTask.body as { id: string }).id;
    const waiting = await waitForState(app, taskId, "waiting_approval");
    expect(waiting.approvals[0]?.toolName).toBe("meta_read");
    expect(provider.calls).toHaveLength(3);

    expect(toolNames(provider.calls[0])).toEqual([TOOL_SEARCH_NAME, TOOL_LOAD_NAME]);
    expect(toolNames(provider.calls[1])).toEqual([TOOL_SEARCH_NAME, TOOL_LOAD_NAME]);
    expect([...toolNames(provider.calls[2])].sort()).toEqual(
      ["meta_read", TOOL_SEARCH_NAME, TOOL_LOAD_NAME].sort()
    );
    const loadedDefinition = provider.calls[2]?.tools?.find(
      (tool) => tool.function.name === "meta_read"
    );
    expect(loadedDefinition?.function.description).toContain("metadata plugin");
    expect(loadedDefinition?.function.description).toContain('Examples: {"path":"hello.ts"}');

    const searchMessage = toolMessage(provider.calls[1] ?? { messages: [] }, "s1");
    const searchOutput = toolOutput(searchMessage);
    expect(searchOutput).toContain("meta_read");
    expect(searchOutput).not.toContain('"parameters"');
    const loadMessage = toolMessage(provider.calls[2] ?? { messages: [] }, "l1");
    const loadOutput = toolOutput(loadMessage);
    expect(loadOutput).toContain('"parameters"');
    expect(loadOutput).toContain("Read hello file");
    expect(loadOutput).toContain("hello.ts");

    const approved = await post(app, `/api/v1/tasks/${taskId}/approvals`, {
      approvalId: waiting.approvals[0]?.id,
      value: "allow"
    });
    expect(approved.status).toBe(200);
    const finished = await waitForFinish(app, taskId);
    expect(finished.state).toBe("completed");
    const toolPart = finished.parts.find(
      (part) => part.kind === "tool" && part.record.name === "meta_read"
    );
    expect(toolPart?.kind).toBe("tool");
    if (toolPart?.kind === "tool") {
      expect(toolPart.record.status).toBe("success");
      expect(toolPart.record.outputSummary).toContain("export const hello");
    }
    await app.close();
  });

  it("denies unloaded tools and excludes allowlisted-out tools from the discovery catalog", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([
        toolCall("direct", "write_file", { path: "blocked.txt", content: "nope" })
      ]),
      assistantToolCalls([toolCall("load", TOOL_LOAD_NAME, { names: ["write_file"] })]),
      assistantText("stopped")
    ]);
    const app = await makeApp({}, () => provider);
    const createdAgent = await post(app, "/api/v1/config/agents", {
      name: "Restricted Dynamic Agent",
      allowedTools: ["read_file"],
      toolDiscovery: "dynamic",
      enabled: true
    });
    expect(createdAgent.status).toBe(201);
    const createdTask = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "try write",
      agentId: (createdAgent.body as { id: string }).id
    });
    expect(createdTask.status).toBe(201);
    const finished = await waitForFinish(app, (createdTask.body as { id: string }).id);
    expect(finished.state).toBe("completed");
    expect(toolNames(provider.calls[1])).toEqual([TOOL_SEARCH_NAME, TOOL_LOAD_NAME]);
    expect(toolNames(provider.calls[2])).toEqual([TOOL_SEARCH_NAME, TOOL_LOAD_NAME]);
    const directMessage = toolMessage(provider.calls[1] ?? { messages: [] }, "direct");
    expect(directMessage).toContain('"code":"tool_unknown"');
    expect(directMessage).toContain("Available tools: tool_search, tool_load");
    const loadMessage = toolMessage(provider.calls[2] ?? { messages: [] }, "load");
    expect(loadMessage).toContain('"code":"tool_denied"');
    expect(loadMessage).toContain("not available in this task's tool catalog");
    await expect(fs.stat(path.join(root, "demo", "blocked.txt"))).rejects.toThrow();
    expect(TOOL_DISCOVERY_NAMES).toEqual([TOOL_SEARCH_NAME, TOOL_LOAD_NAME]);
    await app.close();
  });
});
