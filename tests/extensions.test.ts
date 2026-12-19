import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, loadSettings, type ModelConfigRecord } from "@response-harness/api";
import { McpClientManager, parseSkillMarkdown } from "@response-harness/extensions";
import type {
  ExtensionSnapshot,
  McpServerConfig,
  ModelProvider,
  TaskDetail
} from "@response-harness/core";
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

const FAKE_MCP_SCRIPT = fileURLToPath(new URL("./fixtures/fake-mcp-server.mjs", import.meta.url));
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

async function writeFile(relative: string, content: string): Promise<void> {
  const target = path.join(base, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content, "utf8");
}

async function skill(rootDir: string, dirName: string, frontmatter: string, body: string) {
  const prefix = rootDir === "project" ? "workspaces/demo" : "home";
  await writeFile(
    `${prefix}/.agents/skills/${dirName}/SKILL.md`,
    `---\n${frontmatter}\n---\n${body}\n`
  );
}

async function getExtensions(app: App, workspace = "demo"): Promise<ExtensionSnapshot> {
  const response = await app.inject({
    method: "GET",
    url: `/api/v1/extensions${workspace ? `?workspace=${workspace}` : ""}`
  });
  expect(response.statusCode).toBe(200);
  return response.json() as ExtensionSnapshot;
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
    { timeout: 12_000, interval: 25 }
  );
  return detail as TaskDetail;
}

async function createTask(app: App, prompt = "test task"): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/tasks",
    payload: { workspaceId: "demo", prompt }
  });
  expect(response.statusCode).toBe(201);
  return response.json().id as string;
}

function toolRecords(detail: TaskDetail) {
  return detail.parts.flatMap((part) => (part.kind === "tool" ? [part.record] : []));
}

beforeEach(async () => {
  base = await makeTempDir("harness-extensions-");
  root = path.join(base, "workspaces");
  dataDir = path.join(base, "data");
  homeDir = path.join(base, "home");
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
});

afterEach(async () => {
  await removeDir(base);
});

describe("skill discovery", () => {
  it("parses frontmatter and resolves source priority conflicts", async () => {
    const parsed = parseSkillMarkdown(
      '\uFEFF---\r\nname: "demo-skill"\r\ndescription: Demo skill\r\nversion: 1.0.0\r\nmetadata:\r\n  owner: team\r\n---\r\n# Body\r\nDo the thing.'
    );
    expect(parsed.frontmatter).toEqual({
      name: "demo-skill",
      description: "Demo skill",
      version: "1.0.0",
      metadata: { owner: "team" }
    });
    expect(parsed.body).toContain("Do the thing.");

    await skill(
      "project",
      "code-review",
      "name: code-review\ndescription: Project review\nversion: 1.2.0\nmetadata:\n  owner: core",
      "PROJECT REVIEW BODY"
    );
    await writeFile(
      "workspaces/demo/.dsh/skills/code-review/SKILL.md",
      "---\nname: code-review\ndescription: DSH review\n---\nDSH REVIEW BODY\n"
    );
    await skill("user", "notes", "name: notes\ndescription: User notes", "USER NOTES BODY");
    await writeFile(
      "workspaces/demo/.agents/skills/broken/SKILL.md",
      "---\nname: broken\n---\nmissing description\n"
    );
    await writeFile(
      "workspaces/demo/.dsh/skills/unknown/SKILL.md",
      "---\nname: unknown\ndescription: bad\nentry: index.js\n---\nbody\n"
    );

    const app = await makeApp();
    const snapshot = await getExtensions(app);

    expect(snapshot.workspaceId).toBe("demo");
    expect(snapshot.skills.map((item) => item.name)).toEqual(["code-review", "notes"]);
    const review = snapshot.skills.find((item) => item.name === "code-review");
    expect(review).toMatchObject({
      source: "project-agents",
      version: "1.2.0",
      location: ".agents/skills/code-review/SKILL.md",
      enabled: true
    });
    expect(review?.conflicts).toEqual([
      {
        source: "project-dsh",
        location: ".dsh/skills/code-review/SKILL.md"
      }
    ]);
    const notes = snapshot.skills.find((item) => item.name === "notes");
    expect(notes).toMatchObject({
      source: "user-agents",
      location: "~/.agents/skills/notes/SKILL.md"
    });
    expect(snapshot.issues.map((issue) => issue.message).join(" ")).toMatch(/description/i);
    expect(snapshot.issues.map((issue) => issue.message).join(" ")).toMatch(
      /Unsupported frontmatter field "entry"/
    );
    await app.close();
  });

  it("lets the Agent call a skill tool, reflects hot edits, and removes disabled skills", async () => {
    await skill("project", "helper", "name: helper\ndescription: Helper skill", "HELPER V1 BODY");
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "skill", { name: "helper" })]),
      assistantText("done 1"),
      assistantToolCalls([toolCall("call-2", "skill", { name: "helper" })]),
      assistantText("done 2"),
      assistantText("done 3")
    ]);
    const app = await makeApp({}, () => provider);

    const firstId = await createTask(app, "use skill");
    const first = await waitForFinish(app, firstId);
    expect(first.state).toBe("completed");
    expect(first.approvals).toHaveLength(0);
    const firstRecord = toolRecords(first)[0];
    expect(firstRecord).toMatchObject({ name: "skill", status: "success" });
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "skill")).toBe(true);
    expect(
      provider.calls[1]?.messages.some(
        (message) =>
          message.role === "tool" &&
          typeof message.content === "string" &&
          message.content.includes("HELPER V1 BODY")
      )
    ).toBe(true);

    await skill("project", "helper", "name: helper\ndescription: Helper skill", "HELPER V2 BODY");
    const secondId = await createTask(app, "use skill again");
    const second = await waitForFinish(app, secondId);
    expect(second.state).toBe("completed");
    expect(
      provider.calls[3]?.messages.some(
        (message) =>
          message.role === "tool" &&
          typeof message.content === "string" &&
          message.content.includes("HELPER V2 BODY")
      )
    ).toBe(true);

    const disabled = await app.inject({
      method: "PUT",
      url: "/api/v1/extensions/skills/helper?workspace=demo",
      payload: { enabled: false }
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json().skills[0]).toMatchObject({ name: "helper", enabled: false });

    const thirdId = await createTask(app, "skill should be gone");
    const third = await waitForFinish(app, thirdId);
    expect(third.state).toBe("completed");
    const thirdCall = provider.calls[4];
    expect(thirdCall?.tools.some((tool) => tool.function.name === "skill")).toBe(false);

    const audit = await app.inject({ method: "GET", url: "/api/v1/extensions/audit" });
    expect(audit.statusCode).toBe(200);
    expect(
      (audit.json().entries as Array<{ action: string; target: string }>).some(
        (entry) => entry.action === "skill.toggle" && entry.target === "helper"
      )
    ).toBe(true);
    await app.close();
  });

  it("rejects a skill call immediately if it is disabled while a task is running", async () => {
    await skill("project", "helper", "name: helper\ndescription: Helper skill", "HELPER BODY");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let paused = false;
    const responder: ScriptedResponder = async (request, index) => {
      if (index === 0) {
        paused = true;
        await gate;
        return assistantToolCalls([toolCall("call-1", "skill", { name: "helper" })]);
      }
      return assistantText("finished");
    };
    const provider = scriptedProvider(responder);
    const app = await makeApp({}, () => provider);

    const taskId = await createTask(app);
    await vi.waitFor(() => expect(paused).toBe(true));
    const disabled = await app.inject({
      method: "PUT",
      url: "/api/v1/extensions/skills/helper?workspace=demo",
      payload: { enabled: false }
    });
    expect(disabled.statusCode).toBe(200);
    release();

    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    const record = toolRecords(detail)[0];
    expect(record?.name).toBe("skill");
    expect(record?.status).toBe("error");
    expect(record?.error?.code).toBe("tool_denied");
    await app.close();
  });
});

describe("declarative plugins", () => {
  async function writePlugin(dirName: string, manifest: unknown): Promise<void> {
    await writeFile(
      `workspaces/demo/.agents/plugins/${dirName}/plugin.json`,
      JSON.stringify(manifest, null, 2)
    );
  }

  async function setPlugin(app: App, id: string, enabled: boolean) {
    return app.inject({
      method: "PUT",
      url: `/api/v1/extensions/plugins/${id}?workspace=demo`,
      payload: { enabled }
    });
  }

  async function configTools(app: App): Promise<Array<Record<string, unknown>>> {
    const config = await app.inject({ method: "GET", url: "/api/v1/config" });
    expect(config.statusCode).toBe(200);
    return config.json().tools as Array<Record<string, unknown>>;
  }

  async function auditEntries(
    app: App
  ): Promise<Array<{ action: string; target: string; detail?: string }>> {
    const audit = await app.inject({ method: "GET", url: "/api/v1/extensions/audit?limit=500" });
    expect(audit.statusCode).toBe(200);
    return audit.json().entries as Array<{ action: string; target: string; detail?: string }>;
  }

  const notesManifest = {
    schemaVersion: 1,
    id: "notes",
    name: "Notes Plugin",
    version: "1.0.0",
    description: "Declarative notes helper",
    permissions: ["prompt:append", "tool:alias"],
    prompts: [{ id: "guide", text: "PLUGIN_NOTES_GUIDANCE" }],
    tools: [
      {
        name: "write_note",
        description: "Write a note file",
        extends: "write_file",
        riskLevel: "L1"
      }
    ]
  };

  it("discovers a new plugin as disabled by default", async () => {
    await writePlugin("notes", notesManifest);
    const app = await makeApp();
    const snapshot = await getExtensions(app);
    expect(snapshot.plugins).toHaveLength(1);
    expect(snapshot.plugins[0]).toMatchObject({
      id: "notes",
      status: "discovered",
      enabled: false
    });
    const tools = await configTools(app);
    expect(tools.some((tool) => tool.name === "write_note")).toBe(false);
    const audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.discovered" && entry.target === "notes")
    ).toBe(true);
    expect(audit.some((entry) => entry.action === "plugin.enable")).toBe(false);
    await app.close();
  });

  it("does not inject prompt guidance from a default-disabled plugin", async () => {
    await writePlugin("notes", notesManifest);
    const provider = scriptedProvider([assistantText("done")]);
    const app = await makeApp({}, () => provider);
    const taskId = await createTask(app, "no prompt injection");
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    expect(provider.calls[0]?.messages[0]?.content).not.toContain("PLUGIN_NOTES_GUIDANCE");
    await app.close();
  });

  it("does not register tool aliases from a default-disabled plugin", async () => {
    await writePlugin("notes", notesManifest);
    const provider = scriptedProvider([assistantText("done")]);
    const app = await makeApp({}, () => provider);

    const tools = await configTools(app);
    expect(tools.some((tool) => tool.name === "write_note")).toBe(false);

    const agent = await app.inject({
      method: "POST",
      url: "/api/v1/config/agents",
      payload: { name: "Plugin agent", allowedTools: ["write_note"], enabled: true }
    });
    expect(agent.statusCode).toBe(400);
    expect(agent.json().error.code).toBe("config_invalid");

    const taskId = await createTask(app, "no tool alias");
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "write_note")).toBe(
      false
    );
    await app.close();
  });

  it("injects prompt guidance after explicit enable", async () => {
    await writePlugin("notes", notesManifest);
    const provider = scriptedProvider([assistantText("done")]);
    const app = await makeApp({}, () => provider);

    const enabled = await setPlugin(app, "notes", true);
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json().plugins[0]).toMatchObject({
      id: "notes",
      status: "enabled",
      enabled: true
    });

    const taskId = await createTask(app, "enabled prompt");
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    expect(provider.calls[0]?.messages[0]?.content).toContain("PLUGIN_NOTES_GUIDANCE");
    const audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.enable" && entry.target === "notes")
    ).toBe(true);
    await app.close();
  });

  it("registers valid tool aliases and enforces risk floors after explicit enable", async () => {
    await writePlugin("notes", notesManifest);
    const provider = scriptedProvider([assistantText("done")]);
    const app = await makeApp({}, () => provider);

    const enabled = await setPlugin(app, "notes", true);
    expect(enabled.statusCode).toBe(200);

    const tools = await configTools(app);
    expect(tools.find((tool) => tool.name === "write_note")).toMatchObject({
      name: "write_note",
      origin: "plugin",
      baseRiskLevel: "L1",
      riskLevel: "L1"
    });

    const agent = await app.inject({
      method: "POST",
      url: "/api/v1/config/agents",
      payload: { name: "Plugin agent", allowedTools: ["write_note"], enabled: true }
    });
    expect(agent.statusCode).toBe(201);

    const lower = await app.inject({
      method: "PUT",
      url: "/api/v1/config/tools/write_note",
      payload: { riskLevel: "L0" }
    });
    expect(lower.statusCode).toBe(400);
    expect(lower.json().error.code).toBe("config_invalid");

    const raised = await app.inject({
      method: "PUT",
      url: "/api/v1/config/tools/write_note",
      payload: { riskLevel: "L2" }
    });
    expect(raised.statusCode).toBe(200);
    expect(raised.json()).toMatchObject({ riskLevel: "L2", origin: "plugin" });

    const taskId = await createTask(app, "enabled alias");
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "write_note")).toBe(true);
    await app.close();
  });

  it("removes prompt and tool contributions from new tasks after disable", async () => {
    await writePlugin("notes", notesManifest);
    const provider = scriptedProvider([
      assistantText("enabled done"),
      assistantText("disabled done")
    ]);
    const app = await makeApp({}, () => provider);

    const enabled = await setPlugin(app, "notes", true);
    expect(enabled.statusCode).toBe(200);
    const firstId = await createTask(app, "enabled");
    const first = await waitForFinish(app, firstId);
    expect(first.state).toBe("completed");
    expect(provider.calls[0]?.messages[0]?.content).toContain("PLUGIN_NOTES_GUIDANCE");
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "write_note")).toBe(true);

    const disabled = await setPlugin(app, "notes", false);
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json().plugins[0]).toMatchObject({
      id: "notes",
      status: "disabled",
      enabled: false
    });
    const tools = await configTools(app);
    expect(tools.some((tool) => tool.name === "write_note")).toBe(false);

    const secondId = await createTask(app, "disabled");
    const second = await waitForFinish(app, secondId);
    expect(second.state).toBe("completed");
    expect(provider.calls[1]?.messages[0]?.content).not.toContain("PLUGIN_NOTES_GUIDANCE");
    expect(provider.calls[1]?.tools.some((tool) => tool.function.name === "write_note")).toBe(
      false
    );
    const audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.disable" && entry.target === "notes")
    ).toBe(true);
    await app.close();
  });

  it("rejects enabling an invalid manifest and keeps it disabled", async () => {
    await writePlugin("cordis", {
      schemaVersion: 1,
      id: "cordis",
      name: "Cordis Plugin",
      version: "1.0.0",
      main: "index.js",
      permissions: ["prompt:append", "tool:alias"],
      prompts: [{ id: "guide", text: "INVALID_PLUGIN_GUIDANCE" }],
      tools: [{ name: "broken_write", extends: "write_file" }]
    });
    const provider = scriptedProvider([assistantText("done")]);
    const app = await makeApp({}, () => provider);

    const snapshot = await getExtensions(app);
    expect(snapshot.plugins.find((plugin) => plugin.id === "cordis")).toMatchObject({
      status: "invalid",
      enabled: false,
      prompts: [],
      tools: []
    });
    expect(snapshot.issues.map((issue) => issue.message).join(" | ")).toMatch(
      /Unrecognized key|Invalid plugin manifest/
    );

    const enable = await setPlugin(app, "cordis", true);
    expect(enable.statusCode).toBe(400);
    expect(enable.json().error.code).toBe("config_invalid");
    expect(enable.json().error.message).toMatch(/cannot be enabled/);

    const after = await getExtensions(app);
    expect(after.plugins.find((plugin) => plugin.id === "cordis")).toMatchObject({
      status: "invalid",
      enabled: false
    });
    const tools = await configTools(app);
    expect(tools.some((tool) => tool.name === "broken_write")).toBe(false);

    const taskId = await createTask(app, "invalid plugin");
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    expect(provider.calls[0]?.messages[0]?.content).not.toContain("INVALID_PLUGIN_GUIDANCE");
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "broken_write")).toBe(
      false
    );

    const audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.enable_failed" && entry.target === "cordis")
    ).toBe(true);
    expect(
      audit.some((entry) => entry.action === "plugin.enable" && entry.target === "cordis")
    ).toBe(false);
    await app.close();
  });

  it("rejects enabling a manifest that lowers tool risk", async () => {
    await writePlugin("lower", {
      schemaVersion: 1,
      id: "lower",
      name: "Lower Risk",
      version: "1.0.0",
      permissions: ["tool:alias"],
      tools: [{ name: "low_write", extends: "write_file", riskLevel: "L0" }]
    });
    const app = await makeApp();
    const snapshot = await getExtensions(app);
    expect(snapshot.plugins.find((plugin) => plugin.id === "lower")).toMatchObject({
      status: "invalid",
      enabled: false
    });
    expect(snapshot.issues.map((issue) => issue.message).join(" | ")).toMatch(
      /cannot be lower than write_file/
    );

    const enable = await setPlugin(app, "lower", true);
    expect(enable.statusCode).toBe(400);
    expect(enable.json().error.code).toBe("config_invalid");
    expect(enable.json().error.message).toMatch(/cannot be lower than write_file/);

    const tools = await configTools(app);
    expect(tools.some((tool) => tool.name === "low_write")).toBe(false);
    const after = await getExtensions(app);
    expect(after.plugins.find((plugin) => plugin.id === "lower")).toMatchObject({
      status: "invalid",
      enabled: false
    });
    const audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.enable_failed" && entry.target === "lower")
    ).toBe(true);
    await app.close();
  });

  it("gates an enabled plugin alias through approval and writes only when allowed", async () => {
    await writePlugin("notes", notesManifest);
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("deny-1", "write_note", { path: "note.md", content: "nope" })]),
      assistantText("denied done"),
      assistantToolCalls([
        toolCall("allow-1", "write_note", { path: "note.md", content: "hello" })
      ]),
      assistantText("allowed done")
    ]);
    const app = await makeApp({}, () => provider);
    const enabled = await setPlugin(app, "notes", true);
    expect(enabled.statusCode).toBe(200);

    const firstId = await createTask(app, "write note");
    const waiting = await waitForState(app, firstId, "waiting_approval");
    expect(waiting.approvals[0]).toMatchObject({ toolName: "write_note", riskLevel: "L1" });
    expect(provider.calls[0]?.messages[0]?.content).toContain("PLUGIN_NOTES_GUIDANCE");
    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${firstId}/approvals`,
      payload: { approvalId: waiting.approvals[0]?.id, value: "deny" }
    });
    const denied = await waitForFinish(app, firstId);
    expect(denied.state).toBe("completed");
    expect(toolRecords(denied)[0]?.status).toBe("denied");
    await expect(fs.access(path.join(root, "demo", "note.md"))).rejects.toThrow();

    const secondId = await createTask(app, "write note allowed");
    const waiting2 = await waitForState(app, secondId, "waiting_approval");
    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${secondId}/approvals`,
      payload: { approvalId: waiting2.approvals[0]?.id, value: "allow" }
    });
    const allowed = await waitForFinish(app, secondId);
    expect(allowed.state).toBe("completed");
    expect(toolRecords(allowed)[0]?.status).toBe("success");
    expect(await fs.readFile(path.join(root, "demo", "note.md"), "utf8")).toBe("hello");
    await app.close();
  });

  it("restores persisted plugin enable state across restart", async () => {
    await writePlugin("notes", notesManifest);
    await writePlugin("other", {
      schemaVersion: 1,
      id: "other",
      name: "Other Plugin",
      version: "1.0.0",
      permissions: ["prompt:append", "tool:alias"],
      prompts: [{ id: "other-guide", text: "PLUGIN_OTHER_GUIDANCE" }],
      tools: [{ name: "other_write", extends: "write_file", riskLevel: "L1" }]
    });

    let app = await makeApp({}, () => scriptedProvider([assistantText("before restart")]));
    const enabled = await setPlugin(app, "notes", true);
    expect(enabled.statusCode).toBe(200);
    await app.close();

    const provider = scriptedProvider([assistantText("after restart")]);
    app = await makeApp({}, () => provider);
    const snapshot = await getExtensions(app);
    expect(snapshot.plugins.find((plugin) => plugin.id === "notes")).toMatchObject({
      status: "enabled",
      enabled: true
    });
    expect(snapshot.plugins.find((plugin) => plugin.id === "other")).toMatchObject({
      status: "discovered",
      enabled: false
    });

    const tools = await configTools(app);
    expect(tools.some((tool) => tool.name === "write_note")).toBe(true);
    expect(tools.some((tool) => tool.name === "other_write")).toBe(false);

    const taskId = await createTask(app, "after restart");
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    expect(provider.calls[0]?.messages[0]?.content).toContain("PLUGIN_NOTES_GUIDANCE");
    expect(provider.calls[0]?.messages[0]?.content).not.toContain("PLUGIN_OTHER_GUIDANCE");
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "write_note")).toBe(true);
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "other_write")).toBe(
      false
    );
    await app.close();
  });

  it("records distinct audit actions for discovery, enable, disable and failure", async () => {
    await writePlugin("notes", notesManifest);
    await writePlugin("lower", {
      schemaVersion: 1,
      id: "lower",
      name: "Lower Risk",
      version: "1.0.0",
      permissions: ["tool:alias"],
      tools: [{ name: "low_write", extends: "write_file", riskLevel: "L0" }]
    });
    let app = await makeApp();
    await getExtensions(app);
    expect((await setPlugin(app, "notes", true)).statusCode).toBe(200);
    expect((await setPlugin(app, "notes", false)).statusCode).toBe(200);
    expect((await setPlugin(app, "lower", true)).statusCode).toBe(400);

    const audit = await auditEntries(app);
    const forNotes = audit.filter((entry) => entry.target === "notes").map((entry) => entry.action);
    expect(forNotes).toEqual(
      expect.arrayContaining(["plugin.discovered", "plugin.enable", "plugin.disable"])
    );
    expect(
      audit.some((entry) => entry.action === "plugin.discovered" && entry.target === "lower")
    ).toBe(true);
    expect(
      audit.some((entry) => entry.action === "plugin.enable_failed" && entry.target === "lower")
    ).toBe(true);
    const lowerDiscovery = audit.find(
      (entry) => entry.action === "plugin.discovered" && entry.target === "lower"
    );
    expect(lowerDiscovery?.detail).toContain("status=invalid");
    await app.close();

    // Audit history is preserved across restarts.
    app = await makeApp();
    const afterRestart = await auditEntries(app);
    expect(
      afterRestart.some((entry) => entry.action === "plugin.enable" && entry.target === "notes")
    ).toBe(true);
    expect(
      afterRestart.some(
        (entry) => entry.action === "plugin.enable_failed" && entry.target === "lower"
      )
    ).toBe(true);
    await app.close();
  });

  it("stops a plugin tool that is uninstalled while a task is running", async () => {
    await writePlugin("notes", {
      schemaVersion: 1,
      id: "notes",
      name: "Notes Plugin",
      version: "1.0.0",
      permissions: ["tool:alias"],
      tools: [{ name: "write_note", extends: "write_file", riskLevel: "L1" }]
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let paused = false;
    const provider = scriptedProvider(async (_request, index) => {
      if (index === 0) {
        paused = true;
        await gate;
        return assistantToolCalls([
          toolCall("uninstall-1", "write_note", { path: "gone.md", content: "nope" })
        ]);
      }
      return assistantText("done");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);
    expect((await setPlugin(app, "notes", true)).statusCode).toBe(200);
    const taskId = await createTask(app);
    await vi.waitFor(() => expect(paused).toBe(true));
    // Uninstall the plugin directory without any explicit API refresh.
    await fs.rm(path.join(root, "demo", ".agents", "plugins", "notes"), {
      recursive: true,
      force: true
    });
    release();
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    expect(toolRecords(detail)[0]?.status).toBe("error");
    expect(toolRecords(detail)[0]?.error?.code).toBe("tool_denied");
    await expect(fs.access(path.join(root, "demo", "gone.md"))).rejects.toThrow();
    await app.close();
  });
});

describe("MCP integration", () => {
  async function addFakeServer(app: App, timeoutMs = 500): Promise<ExtensionSnapshot> {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp",
      payload: {
        id: "fake",
        name: "Fake MCP",
        command: process.execPath,
        args: [FAKE_MCP_SCRIPT, "--slow-ms=1200"],
        timeoutMs
      }
    });
    expect(response.statusCode).toBe(201);
    return response.json() as ExtensionSnapshot;
  }

  it("discovers tools/resources, requires approval, and enforces timeouts and disconnects", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("deny-1", "mcp__fake__echo", { message: "denied" })]),
      assistantText("denied done"),
      assistantToolCalls([toolCall("ok-1", "mcp__fake__echo", { message: "hello" })]),
      assistantText("allowed done"),
      assistantToolCalls([toolCall("fail-1", "mcp__fake__fail", {})]),
      assistantText("fail done"),
      assistantToolCalls([toolCall("slow-1", "mcp__fake__slow", {})]),
      assistantText("slow done"),
      assistantToolCalls([toolCall("crash-1", "mcp__fake__crash", {})]),
      assistantText("crash done")
    ]);
    const app = await makeApp({}, () => provider);
    const snapshot = await addFakeServer(app, 200);
    const server = snapshot.mcpServers[0];
    expect(server).toMatchObject({
      id: "fake",
      enabled: true,
      status: "connected",
      serverInfo: { name: "fake-mcp", version: "1.0.0" }
    });
    expect(server?.tools.map((tool) => tool.remoteName).sort()).toEqual([
      "crash",
      "echo",
      "fail",
      "slow"
    ]);
    expect(server?.tools.every((tool) => tool.riskLevel === "L2")).toBe(true);
    expect(server?.resources).toEqual([
      {
        uri: "file:///demo/readme.md",
        name: "Demo readme",
        description: "Fake MCP resource",
        mimeType: "text/markdown"
      }
    ]);

    const config = await app.inject({ method: "GET", url: "/api/v1/config" });
    const echoView = (config.json().tools as Array<Record<string, unknown>>).find(
      (tool) => tool.name === "mcp__fake__echo"
    );
    expect(echoView).toMatchObject({
      name: "mcp__fake__echo",
      origin: "mcp",
      baseRiskLevel: "L2",
      riskLevel: "L2"
    });
    const lower = await app.inject({
      method: "PUT",
      url: "/api/v1/config/tools/mcp__fake__echo",
      payload: { riskLevel: "L1" }
    });
    expect(lower.statusCode).toBe(400);
    expect(lower.json().error.code).toBe("config_invalid");

    // Deny: L2 MCP tools always need approval under the ask policy.
    const denyId = await createTask(app, "mcp deny");
    const waiting = await waitForState(app, denyId, "waiting_approval");
    expect(waiting.approvals[0]).toMatchObject({
      toolName: "mcp__fake__echo",
      riskLevel: "L2"
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${denyId}/approvals`,
      payload: { approvalId: waiting.approvals[0]?.id, value: "deny" }
    });
    const denied = await waitForFinish(app, denyId);
    expect(denied.state).toBe("completed");
    expect(toolRecords(denied)[0]?.status).toBe("denied");

    // Allow: arguments reach the MCP server and the result returns to the model.
    const allowId = await createTask(app, "mcp allow");
    const waiting2 = await waitForState(app, allowId, "waiting_approval");
    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${allowId}/approvals`,
      payload: { approvalId: waiting2.approvals[0]?.id, value: "allow" }
    });
    const allowed = await waitForFinish(app, allowId);
    expect(allowed.state).toBe("completed");
    expect(toolRecords(allowed)[0]).toMatchObject({ status: "success" });
    expect(
      provider.calls[3]?.messages.some(
        (message) =>
          message.role === "tool" &&
          typeof message.content === "string" &&
          message.content.includes("Echo:") &&
          message.content.includes("hello")
      )
    ).toBe(true);

    // MCP tool error is normalized as tool_failed, not swallowed.
    const failId = await createTask(app, "mcp fail");
    const waiting3 = await waitForState(app, failId, "waiting_approval");
    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${failId}/approvals`,
      payload: { approvalId: waiting3.approvals[0]?.id, value: "allow" }
    });
    const failed = await waitForFinish(app, failId);
    expect(failed.state).toBe("completed");
    expect(toolRecords(failed)[0]).toMatchObject({ status: "error" });
    expect(toolRecords(failed)[0]?.error?.code).toBe("tool_failed");
    expect(toolRecords(failed)[0]?.outputSummary).toContain("Tool failed intentionally");

    // Timeout: a slow MCP call is cancelled by the configured timeout.
    const slowId = await createTask(app, "mcp slow");
    const waiting4 = await waitForState(app, slowId, "waiting_approval");
    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${slowId}/approvals`,
      payload: { approvalId: waiting4.approvals[0]?.id, value: "allow" }
    });
    const slow = await waitForFinish(app, slowId);
    expect(slow.state).toBe("completed");
    const slowRecord = toolRecords(slow)[0];
    expect(["timeout", "error"]).toContain(slowRecord?.status);
    expect(slowRecord?.error?.code).toBe("tool_timeout");

    // Crash/disconnect: pending call fails and the connection is marked errored.
    const crashId = await createTask(app, "mcp crash");
    const waiting5 = await waitForState(app, crashId, "waiting_approval");
    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${crashId}/approvals`,
      payload: { approvalId: waiting5.approvals[0]?.id, value: "allow" }
    });
    const crashed = await waitForFinish(app, crashId);
    expect(crashed.state).toBe("completed");
    expect(toolRecords(crashed)[0]?.status).toBe("error");
    expect(toolRecords(crashed)[0]?.error?.code).toBe("tool_failed");

    // A later refresh reconnects the server for subsequent tasks.
    const reconnected = await getExtensions(app);
    expect(reconnected.mcpServers[0]?.status).toBe("connected");
    await app.close();
  });

  it("isolates a failing MCP server and routes allowlisted MCP tools through the Agent", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("allowed-1", "mcp__fake__echo", { message: "allowlisted" })]),
      assistantText("done")
    ]);
    const app = await makeApp({}, () => provider);

    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp",
      payload: {
        id: "missing",
        name: "Missing Server",
        command: "harness-definitely-missing-command-xyz",
        timeoutMs: 200
      }
    });
    expect(bad.statusCode).toBe(201);
    expect(
      bad.json().mcpServers.find((server: { id: string }) => server.id === "missing")
    ).toMatchObject({
      status: "error"
    });
    expect(
      bad.json().mcpServers.find((server: { id: string }) => server.id === "missing").error
    ).toBeTruthy();

    const good = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp",
      payload: {
        id: "fake",
        name: "Fake MCP",
        command: process.execPath,
        args: [FAKE_MCP_SCRIPT],
        timeoutMs: 1000
      }
    });
    expect(good.statusCode).toBe(201);
    const servers = good.json().mcpServers as Array<{
      id: string;
      status: string;
      tools: unknown[];
    }>;
    expect(servers.find((server) => server.id === "missing")?.status).toBe("error");
    expect(servers.find((server) => server.id === "fake")).toMatchObject({ status: "connected" });
    expect(servers.find((server) => server.id === "fake")?.tools.length).toBe(4);

    const agent = await app.inject({
      method: "POST",
      url: "/api/v1/config/agents",
      payload: {
        name: "MCP only agent",
        allowedTools: ["mcp__fake__echo"],
        enabled: true
      }
    });
    expect(agent.statusCode).toBe(201);
    const agentId = agent.json().id as string;
    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/config/agents",
      payload: { name: "Bad", allowedTools: ["mcp__fake__missing"], enabled: true }
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.code).toBe("config_invalid");

    const task = await app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      payload: { workspaceId: "demo", prompt: "use mcp", agentId }
    });
    expect(task.statusCode).toBe(201);
    const id = task.json().id as string;
    const waiting = await waitForState(app, id, "waiting_approval");
    expect(provider.calls[0]?.tools.map((tool) => tool.function.name)).toEqual(["mcp__fake__echo"]);
    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${id}/approvals`,
      payload: { approvalId: waiting.approvals[0]?.id, value: "allow" }
    });
    const finished = await waitForFinish(app, id);
    expect(finished.state).toBe("completed");
    expect(toolRecords(finished)[0]?.status).toBe("success");
    await app.close();
  });

  it("disables and removes MCP servers and persists settings across restart", async () => {
    await skill("project", "helper", "name: helper\ndescription: Helper skill", "HELPER BODY");
    const provider = scriptedProvider([assistantText("no tools"), assistantText("still none")]);
    let app = await makeApp({}, () => provider);
    const created = await addFakeServer(app, 1000);
    expect(created.mcpServers[0]?.status).toBe("connected");

    const toggledSkill = await app.inject({
      method: "PUT",
      url: "/api/v1/extensions/skills/helper?workspace=demo",
      payload: { enabled: false }
    });
    expect(toggledSkill.statusCode).toBe(200);
    expect(toggledSkill.json().skills[0]?.enabled).toBe(false);

    const disabled = await app.inject({
      method: "PUT",
      url: "/api/v1/extensions/mcp/fake",
      payload: {
        name: "Fake MCP",
        command: process.execPath,
        args: [FAKE_MCP_SCRIPT, "--slow-ms=1200"],
        enabled: false,
        timeoutMs: 1000
      }
    });
    expect(disabled.statusCode).toBe(200);
    const disabledServer = disabled.json().mcpServers[0];
    expect(disabledServer).toMatchObject({ id: "fake", enabled: false, status: "disabled" });
    expect(disabledServer.tools).toEqual([]);

    const taskId = await createTask(app, "no extensions");
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    const call = provider.calls[0];
    expect(call?.tools.some((tool) => tool.function.name.startsWith("mcp__fake__"))).toBe(false);
    expect(call?.tools.some((tool) => tool.function.name === "skill")).toBe(false);
    await app.close();

    // Restart: skill disable state and MCP configuration persist.
    const provider2 = scriptedProvider([assistantText("after restart")]);
    app = await makeApp({}, () => provider2);
    const after = await getExtensions(app);
    expect(after.skills.find((item) => item.name === "helper")?.enabled).toBe(false);
    expect(after.mcpServers[0]).toMatchObject({ id: "fake", enabled: false, status: "disabled" });
    const task2 = await createTask(app, "after restart");
    const detail2 = await waitForFinish(app, task2);
    expect(detail2.state).toBe("completed");
    expect(provider2.calls[0]?.tools.some((tool) => tool.function.name === "skill")).toBe(false);
    expect(
      provider2.calls[0]?.tools.some((tool) => tool.function.name.startsWith("mcp__fake__"))
    ).toBe(false);

    const removed = await app.inject({ method: "DELETE", url: "/api/v1/extensions/mcp/fake" });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().mcpServers).toEqual([]);
    const audit = await app.inject({ method: "GET", url: "/api/v1/extensions/audit" });
    const actions = (audit.json().entries as Array<{ action: string }>).map(
      (entry) => entry.action
    );
    expect(actions).toEqual(
      expect.arrayContaining(["mcp.create", "mcp.update", "mcp.remove", "skill.toggle"])
    );
    await app.close();
  });

  it("isolates MCP timeout, cancellation and disconnect at the client manager level", async () => {
    const manager = new McpClientManager();
    const config: McpServerConfig = {
      id: "fake",
      name: "Fake",
      command: process.execPath,
      args: [FAKE_MCP_SCRIPT, "--slow-ms=5000"],
      enabled: true,
      timeoutMs: 5000
    };
    await manager.sync([config], { cwd: base, version: "test" });
    const state = manager.getState("fake");
    expect(state?.status).toBe("connected");
    const echo = state?.tools.find((tool) => tool.remoteName === "echo");
    const slow = state?.tools.find((tool) => tool.remoteName === "slow");
    const crash = state?.tools.find((tool) => tool.remoteName === "crash");
    expect(echo && slow && crash).toBeTruthy();

    const echoed = await manager.callTool("fake", echo!.name, { message: "direct" });
    expect(echoed.ok).toBe(true);
    expect(echoed.output).toContain("direct");

    await expect(manager.callTool("fake", slow!.name, {}, { timeoutMs: 80 })).rejects.toMatchObject(
      { code: "tool_timeout" }
    );

    const controller = new AbortController();
    const pending = manager.callTool("fake", slow!.name, {}, { signal: controller.signal });
    setTimeout(() => controller.abort(), 60);
    await expect(pending).rejects.toMatchObject({ code: "tool_cancelled" });

    await expect(manager.callTool("fake", crash!.name, {})).rejects.toMatchObject({
      code: "tool_failed"
    });
    await vi.waitFor(() => expect(manager.getState("fake")?.status).toBe("error"));
    await expect(manager.callTool("fake", echo!.name, { message: "x" })).rejects.toMatchObject({
      code: "tool_failed"
    });

    await manager.sync([{ ...config, enabled: false }], { cwd: base, version: "test" });
    expect(manager.getState("fake")?.status).toBe("disabled");
    await expect(manager.callTool("fake", echo!.name, {})).rejects.toMatchObject({
      code: "tool_denied"
    });
    await manager.closeAll();
  });

  it("restricts extension writes to loopback clients", async () => {
    const app = await makeApp();
    const remote = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/mcp",
      remoteAddress: "10.0.0.9",
      headers: { "x-forwarded-for": "127.0.0.1" },
      payload: {
        name: "Remote",
        command: process.execPath,
        args: [FAKE_MCP_SCRIPT]
      }
    });
    expect(remote.statusCode).toBe(403);
    expect(remote.json().error.code).toBe("config_forbidden");
    const remoteToggle = await app.inject({
      method: "PUT",
      url: "/api/v1/extensions/plugins/anything",
      remoteAddress: "10.0.0.9",
      payload: { enabled: false }
    });
    expect(remoteToggle.statusCode).toBe(403);
    expect(remoteToggle.json().error.code).toBe("config_forbidden");
    await app.close();
  });
});
