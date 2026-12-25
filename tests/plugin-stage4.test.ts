import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, loadSettings, type ModelConfigRecord } from "@response-harness/api";
import {
  pluginPatternSafetyError,
  renderPluginTemplate,
  validatePluginConfigValues
} from "@response-harness/extensions";
import type {
  ExtensionSnapshot,
  ModelProvider,
  PluginDetail,
  TaskDetail
} from "@response-harness/core";
import {
  assistantText,
  assistantToolCalls,
  makeTempDir,
  removeDir,
  scriptedProvider,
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

const currentPlatform =
  process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";
const otherPlatform = currentPlatform === "linux" ? "win32" : "linux";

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

async function writePlugin(dirName: string, manifest: unknown): Promise<void> {
  await writeFile(
    `workspaces/demo/.agents/plugins/${dirName}/plugin.json`,
    JSON.stringify(manifest, null, 2)
  );
}

async function getExtensions(app: App): Promise<ExtensionSnapshot> {
  const response = await app.inject({
    method: "GET",
    url: "/api/v1/extensions?workspace=demo"
  });
  expect(response.statusCode).toBe(200);
  return response.json() as ExtensionSnapshot;
}

async function setPlugin(app: App, id: string, enabled: boolean) {
  return app.inject({
    method: "PUT",
    url: `/api/v1/extensions/plugins/${encodeURIComponent(id)}?workspace=demo`,
    payload: { enabled }
  });
}

async function installPlugin(app: App, manifest: unknown) {
  return app.inject({
    method: "POST",
    url: "/api/v1/extensions/plugins/install?workspace=demo",
    payload: { manifest }
  });
}

async function savePluginConfig(app: App, id: string, values: Record<string, unknown>) {
  return app.inject({
    method: "PUT",
    url: `/api/v1/extensions/plugins/${encodeURIComponent(id)}/config?workspace=demo`,
    payload: { values }
  });
}

async function upgradePlugin(app: App, id: string, manifest: unknown) {
  return app.inject({
    method: "POST",
    url: `/api/v1/extensions/plugins/${encodeURIComponent(id)}/upgrade?workspace=demo`,
    payload: { manifest }
  });
}

async function configTools(app: App): Promise<Array<Record<string, unknown>>> {
  const response = await app.inject({ method: "GET", url: "/api/v1/config" });
  expect(response.statusCode).toBe(200);
  return response.json().tools as Array<Record<string, unknown>>;
}

async function auditEntries(
  app: App
): Promise<Array<{ action: string; target: string; detail?: string }>> {
  const response = await app.inject({
    method: "GET",
    url: "/api/v1/extensions/audit?limit=500"
  });
  expect(response.statusCode).toBe(200);
  return response.json().entries as Array<{ action: string; target: string; detail?: string }>;
}

async function createTask(app: App, prompt = "stage4 task"): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/tasks",
    payload: { workspaceId: "demo", prompt }
  });
  expect(response.statusCode).toBe(201);
  return response.json().id as string;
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

function toolRecords(detail: TaskDetail) {
  return detail.parts.flatMap((part) => (part.kind === "tool" ? [part.record] : []));
}

beforeEach(async () => {
  base = await makeTempDir("harness-stage4-");
  root = path.join(base, "workspaces");
  dataDir = path.join(base, "data");
  homeDir = path.join(base, "home");
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
});

afterEach(async () => {
  await removeDir(base);
});

describe("Stage 4 manifest enhancements", () => {
  it("validates compatibility, config schema, templates and new permissions", async () => {
    await writePlugin("cfg", {
      schemaVersion: 1,
      id: "cfg",
      name: "Config Plugin",
      version: "1.0.0",
      compatibility: {
        minAppVersion: "0.1.0",
        maxAppVersion: "0.3.0",
        platforms: [currentPlatform]
      },
      permissions: ["prompt:append", "command:provide", "resource:provide"],
      config: [
        {
          key: "greeting",
          type: "string",
          title: "Greeting",
          default: "Hi",
          maxLength: 20
        },
        { key: "retries", type: "number", min: 1, max: 5, default: 2 },
        { key: "flag", type: "boolean", default: false },
        { key: "tags", type: "string-list", default: ["a", "b"], maxLength: 10 }
      ],
      prompts: [{ id: "p", text: "G={{config.greeting}} R={{config.retries}}" }],
      commands: [
        { name: "echo_cmd", title: "Echo", template: "ECHO {{input}} / {{config.greeting}}" }
      ],
      resources: [{ id: "guide", title: "Guide", content: "GUIDE {{config.greeting}}" }]
    });
    await writePlugin("oldapp", {
      schemaVersion: 1,
      id: "oldapp",
      name: "Old App",
      version: "1.0.0",
      compatibility: { minAppVersion: "9.0.0" }
    });
    await writePlugin("badplatform", {
      schemaVersion: 1,
      id: "badplatform",
      name: "Bad Platform",
      version: "1.0.0",
      compatibility: { platforms: [otherPlatform] }
    });
    await writePlugin("badschema", {
      schemaVersion: 1,
      id: "badschema",
      name: "Bad Schema",
      version: "1.0.0",
      config: [{ key: "retries", type: "number", options: ["1"] }]
    });
    await writePlugin("badref", {
      schemaVersion: 1,
      id: "badref",
      name: "Bad Ref",
      version: "1.0.0",
      permissions: ["prompt:append"],
      prompts: [{ id: "p", text: "{{config.missing}}" }]
    });
    await writePlugin("nocmdperm", {
      schemaVersion: 1,
      id: "nocmdperm",
      name: "No Command Permission",
      version: "1.0.0",
      commands: [{ name: "cmd", template: "hello" }]
    });
    await writePlugin("noresperm", {
      schemaVersion: 1,
      id: "noresperm",
      name: "No Resource Permission",
      version: "1.0.0",
      resources: [{ id: "man", title: "Manual", content: "hello" }]
    });
    await writePlugin("compatorder", {
      schemaVersion: 1,
      id: "compatorder",
      name: "Bad Compatibility",
      version: "1.0.0",
      compatibility: { minAppVersion: "0.5.0", maxAppVersion: "0.1.0" }
    });

    const app = await makeApp();
    const snapshot = await getExtensions(app);
    const cfg = snapshot.plugins.find((plugin) => plugin.id === "cfg");
    expect(cfg).toMatchObject({
      id: "cfg",
      schemaVersion: 1,
      status: "discovered",
      enabled: false,
      compatibility: {
        minAppVersion: "0.1.0",
        maxAppVersion: "0.3.0",
        platforms: [currentPlatform]
      },
      permissions: ["prompt:append", "command:provide", "resource:provide"],
      previousVersion: null,
      lastOperation: null
    });
    expect(cfg?.configSchema).toHaveLength(4);
    expect(cfg?.configValues).toEqual({
      greeting: "Hi",
      retries: 2,
      flag: false,
      tags: ["a", "b"]
    });
    expect(cfg?.commands).toEqual([
      {
        name: "echo_cmd",
        title: "Echo",
        description: "",
        template: "ECHO {{input}} / {{config.greeting}}"
      }
    ]);
    expect(cfg?.resources).toEqual([
      {
        id: "guide",
        title: "Guide",
        description: "",
        content: "GUIDE {{config.greeting}}"
      }
    ]);

    const expectedIssues: Array<[string, RegExp]> = [
      ["oldapp", /requires app version >= 9\.0\.0/],
      ["badplatform", /not compatible with platform/],
      ["badschema", /options are only supported for string types/],
      ["badref", /unknown config field "missing"/],
      ["nocmdperm", /command:provide/],
      ["noresperm", /resource:provide/],
      ["compatorder", /cannot be greater than maxAppVersion/]
    ];
    for (const [id, pattern] of expectedIssues) {
      const plugin = snapshot.plugins.find((item) => item.id === id);
      expect(plugin, id).toMatchObject({ status: "invalid", enabled: false });
      expect(plugin?.issues.join(" | ")).toMatch(pattern);
    }
    await app.close();
  });

  it("reports plugin id and tool alias conflicts with diagnostics", async () => {
    await writePlugin("a-dup", {
      schemaVersion: 1,
      id: "dup",
      name: "Dup A",
      version: "1.0.0",
      permissions: ["prompt:append"],
      prompts: [{ id: "p", text: "DUP_A" }]
    });
    await writePlugin("b-dup", {
      schemaVersion: 1,
      id: "dup",
      name: "Dup B",
      version: "2.0.0",
      permissions: ["prompt:append"],
      prompts: [{ id: "p", text: "DUP_B" }]
    });
    await writePlugin("owner", {
      schemaVersion: 1,
      id: "owner",
      name: "Owner",
      version: "1.0.0",
      permissions: ["tool:alias"],
      tools: [{ name: "shared_tool", extends: "write_file", riskLevel: "L1" }]
    });
    await writePlugin("rival", {
      schemaVersion: 1,
      id: "rival",
      name: "Rival",
      version: "1.0.0",
      permissions: ["tool:alias"],
      tools: [{ name: "shared_tool", extends: "write_file", riskLevel: "L1" }]
    });

    const app = await makeApp();
    const snapshot = await getExtensions(app);
    const winner = snapshot.plugins.find((plugin) => plugin.id === "dup");
    expect(winner).toMatchObject({ status: "discovered", enabled: false });
    expect(winner?.conflicts.some((message) => message.includes("b-dup/plugin.json"))).toBe(true);
    expect(winner?.conflicts[0]).toMatch(/shadowed/);
    expect(
      snapshot.issues.some(
        (issue) =>
          issue.location?.endsWith("b-dup/plugin.json") &&
          /Plugin id "dup"/.test(issue.message) &&
          /shadowed/.test(issue.message)
      )
    ).toBe(true);

    const owner = snapshot.plugins.find((plugin) => plugin.id === "owner");
    expect(
      owner?.conflicts.some(
        (message) =>
          message.includes("rival/plugin.json") && message.includes("collides with a tool")
      )
    ).toBe(true);
    const rival = snapshot.plugins.find((plugin) => plugin.id === "rival");
    expect(rival).toMatchObject({ status: "invalid", enabled: false });
    expect(rival?.issues.join(" | ")).toMatch(
      /Tool "shared_tool" collides with a tool contributed by plugin "owner"/
    );
    expect((await configTools(app)).some((tool) => tool.name === "shared_tool")).toBe(false);
    await app.close();
  });

  it("validates typed config values and renders config templates", () => {
    const fields = [
      { key: "mode", type: "string" as const, options: ["safe", "fast"] },
      { key: "tags", type: "string-list" as const, maxLength: 5 },
      { key: "retries", type: "number" as const, min: 1, max: 3 }
    ];
    expect(
      validatePluginConfigValues(fields, { mode: "safe", tags: ["a", "b"], retries: 2 })
    ).toEqual({ ok: true, values: { mode: "safe", tags: ["a", "b"], retries: 2 } });
    expect(validatePluginConfigValues(fields, { mode: "nope" })).toMatchObject({ ok: false });
    expect(validatePluginConfigValues(fields, { tags: ["too-long"] })).toMatchObject({
      ok: false
    });
    expect(validatePluginConfigValues(fields, { retries: 4 })).toMatchObject({ ok: false });
    expect(validatePluginConfigValues(fields, { unknown: true })).toMatchObject({ ok: false });
    expect(renderPluginTemplate("A {{config.tags}} {{input}}", { tags: ["x", "y"] }, "in")).toBe(
      "A x, y in"
    );
  });
});

describe("Stage 4 plugin contributions and config", () => {
  const configurableManifest = {
    schemaVersion: 1,
    id: "cfg",
    name: "Config Plugin",
    version: "1.0.0",
    permissions: ["prompt:append", "command:provide", "resource:provide"],
    config: [
      { key: "greeting", type: "string", title: "Greeting", required: true, maxLength: 30 },
      { key: "count", type: "number", min: 1, max: 5, default: 2 }
    ],
    prompts: [{ id: "p", text: "CFG_PROMPT {{config.greeting}} x{{config.count}}" }],
    commands: [
      {
        name: "greet",
        title: "Greet",
        description: "Render greeting",
        template: "CMD {{config.greeting}} input={{input}} cnt={{config.count}}"
      }
    ],
    resources: [
      {
        id: "manual",
        title: "Manual",
        description: "Guide",
        content: "RES {{config.greeting}}"
      }
    ]
  };

  it("requires valid configuration, renders prompt/command/resource and stops when disabled", async () => {
    await writePlugin("cfg", configurableManifest);
    const provider = scriptedProvider([
      assistantToolCalls([
        toolCall("cmd-1", "plugin_command", { name: "cfg:greet", input: "Bob" }),
        toolCall("res-1", "plugin_resource", { name: "cfg:manual" })
      ]),
      assistantText("done1"),
      assistantText("done2"),
      assistantText("done3")
    ]);
    const app = await makeApp({}, () => provider);

    await getExtensions(app);
    const enableFail = await setPlugin(app, "cfg", true);
    expect(enableFail.statusCode).toBe(400);
    expect(enableFail.json().error.code).toBe("config_invalid");
    expect(enableFail.json().error.message).toMatch(/configuration is invalid/i);
    let audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.enable_failed" && entry.target === "cfg")
    ).toBe(true);
    expect(
      (await configTools(app)).some(
        (tool) => tool.name === "plugin_command" || tool.name === "plugin_resource"
      )
    ).toBe(false);

    const saved = await savePluginConfig(app, "cfg", { greeting: "Hello" });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().plugins[0]).toMatchObject({
      id: "cfg",
      enabled: false,
      configValues: { greeting: "Hello", count: 2 }
    });
    audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.config_update" && entry.target === "cfg")
    ).toBe(true);

    const invalidType = await savePluginConfig(app, "cfg", { greeting: 123 });
    expect(invalidType.statusCode).toBe(400);
    expect(invalidType.json().error.code).toBe("config_invalid");
    const invalidRange = await savePluginConfig(app, "cfg", { greeting: "Hi", count: 9 });
    expect(invalidRange.statusCode).toBe(400);
    expect(invalidRange.json().error.message).toMatch(/less than or equal to 5/);
    audit = await auditEntries(app);
    expect(
      audit.some(
        (entry) => entry.action === "plugin.config_update_failed" && entry.target === "cfg"
      )
    ).toBe(true);

    const enabled = await setPlugin(app, "cfg", true);
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json().plugins[0]).toMatchObject({
      id: "cfg",
      status: "enabled",
      enabled: true,
      configValues: { greeting: "Hello", count: 2 }
    });
    const tools = await configTools(app);
    expect(tools.find((tool) => tool.name === "plugin_command")).toMatchObject({
      origin: "plugin",
      baseRiskLevel: "L0",
      riskLevel: "L0"
    });
    expect(tools.find((tool) => tool.name === "plugin_resource")).toMatchObject({
      origin: "plugin",
      baseRiskLevel: "L0"
    });

    const firstId = await createTask(app, "use configured plugin");
    const first = await waitForFinish(app, firstId);
    expect(first.state).toBe("completed");
    expect(provider.calls[0]?.messages[0]?.content).toContain("CFG_PROMPT Hello x2");
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "plugin_command")).toBe(
      true
    );
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "plugin_resource")).toBe(
      true
    );
    const records = toolRecords(first);
    expect(records.map((record) => record.name)).toEqual(["plugin_command", "plugin_resource"]);
    expect(records.every((record) => record.status === "success")).toBe(true);
    expect(
      provider.calls[1]?.messages.some(
        (message) =>
          message.role === "tool" &&
          typeof message.content === "string" &&
          message.content.includes("CMD Hello input=Bob cnt=2")
      )
    ).toBe(true);
    expect(
      provider.calls[1]?.messages.some(
        (message) =>
          message.role === "tool" &&
          typeof message.content === "string" &&
          message.content.includes("RES Hello")
      )
    ).toBe(true);

    const updated = await savePluginConfig(app, "cfg", { greeting: "Bye" });
    expect(updated.statusCode).toBe(200);
    const secondId = await createTask(app, "updated config");
    const second = await waitForFinish(app, secondId);
    expect(second.state).toBe("completed");
    expect(provider.calls[2]?.messages[0]?.content).toContain("CFG_PROMPT Bye x2");

    const disabled = await setPlugin(app, "cfg", false);
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json().plugins[0]).toMatchObject({ status: "disabled", enabled: false });
    const afterDisable = await configTools(app);
    expect(afterDisable.some((tool) => tool.name === "plugin_command")).toBe(false);
    expect(afterDisable.some((tool) => tool.name === "plugin_resource")).toBe(false);
    const thirdId = await createTask(app, "after disable");
    const third = await waitForFinish(app, thirdId);
    expect(third.state).toBe("completed");
    expect(provider.calls[3]?.messages[0]?.content).not.toContain("CFG_PROMPT");
    expect(provider.calls[3]?.tools.some((tool) => tool.function.name === "plugin_command")).toBe(
      false
    );
    audit = await auditEntries(app);
    expect(audit.some((entry) => entry.action === "plugin.disable" && entry.target === "cfg")).toBe(
      true
    );
    await app.close();
  });

  it("rejects a plugin_command immediately when the plugin is disabled mid-task", async () => {
    await writePlugin("cfg", {
      schemaVersion: 1,
      id: "cfg",
      name: "Config Plugin",
      version: "1.0.0",
      permissions: ["prompt:append", "command:provide"],
      config: [{ key: "greeting", type: "string", default: "Hi" }],
      prompts: [{ id: "p", text: "CFG_PROMPT {{config.greeting}}" }],
      commands: [{ name: "greet", template: "CMD {{config.greeting}}" }]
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
        return assistantToolCalls([toolCall("cmd-1", "plugin_command", { name: "cfg:greet" })]);
      }
      return assistantText("done");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);
    expect((await setPlugin(app, "cfg", true)).statusCode).toBe(200);
    const taskId = await createTask(app);
    await vi.waitFor(() => expect(paused).toBe(true));
    const disabled = await setPlugin(app, "cfg", false);
    expect(disabled.statusCode).toBe(200);
    release();
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    const record = toolRecords(detail)[0];
    expect(record?.status).toBe("error");
    expect(record?.error?.code).toBe("tool_denied");
    await app.close();
  });
});

describe("Stage 4 plugin lifecycle", () => {
  it("installs plugins default-disabled, persists config/state across restart and exposes detail", async () => {
    const manifest = {
      schemaVersion: 1,
      id: "life",
      name: "Life Plugin",
      version: "1.0.0",
      permissions: ["prompt:append"],
      prompts: [{ id: "p", text: "LIFE_V1 {{config.label}}" }],
      config: [{ key: "label", type: "string", default: "one" }]
    };
    let app = await makeApp();
    const installed = await installPlugin(app, manifest);
    expect(installed.statusCode).toBe(201);
    const snapshot = installed.json() as ExtensionSnapshot;
    expect(snapshot.plugins.find((plugin) => plugin.id === "life")).toMatchObject({
      id: "life",
      status: "discovered",
      enabled: false,
      version: "1.0.0",
      configValues: { label: "one" },
      lastOperation: "install"
    });
    const onDisk = JSON.parse(
      await fs.readFile(
        path.join(root, "demo", ".agents", "plugins", "life", "plugin.json"),
        "utf8"
      )
    ) as Record<string, unknown>;
    expect(onDisk.id).toBe("life");

    const duplicate = await installPlugin(app, manifest);
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe("config_in_use");
    const badId = await installPlugin(app, { ...manifest, id: "../escape" });
    expect(badId.statusCode).toBe(400);
    expect(badId.json().error.code).toBe("config_invalid");
    await expect(fs.access(path.join(root, "escape"))).rejects.toThrow();

    expect((await setPlugin(app, "life", true)).statusCode).toBe(200);
    const saved = await savePluginConfig(app, "life", { label: "custom" });
    expect(saved.statusCode).toBe(200);
    await app.close();

    const provider = scriptedProvider([assistantText("after restart")]);
    app = await makeApp({}, () => provider);
    const afterRestart = await getExtensions(app);
    expect(afterRestart.plugins.find((plugin) => plugin.id === "life")).toMatchObject({
      status: "enabled",
      enabled: true,
      configValues: { label: "custom" }
    });
    const detailResponse = await app.inject({
      method: "GET",
      url: "/api/v1/extensions/plugins/life?workspace=demo"
    });
    expect(detailResponse.statusCode).toBe(200);
    const detail = detailResponse.json() as PluginDetail;
    expect(detail.plugin).toMatchObject({
      id: "life",
      status: "enabled",
      version: "1.0.0",
      configValues: { label: "custom" }
    });
    expect(detail.manifest).toMatchObject({ id: "life", version: "1.0.0" });
    const actions = detail.audit.map((entry) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "plugin.discovered",
        "plugin.install",
        "plugin.enable",
        "plugin.config_update"
      ])
    );
    const taskId = await createTask(app, "after restart");
    const task = await waitForFinish(app, taskId);
    expect(task.state).toBe("completed");
    expect(provider.calls[0]?.messages[0]?.content).toContain("LIFE_V1 custom");
    const audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.install_failed" && entry.target === "life")
    ).toBe(true);
    await app.close();
  });

  it("upgrades, requires re-enable on permission expansion, and rolls back across restart", async () => {
    const baseManifest = {
      schemaVersion: 1,
      id: "up",
      name: "Upgrade Plugin",
      version: "1.0.0",
      permissions: ["prompt:append", "tool:alias"],
      config: [{ key: "label", type: "string", default: "one" }],
      prompts: [{ id: "p", text: "UP_V1 {{config.label}}" }],
      tools: [{ name: "up_write", extends: "write_file", riskLevel: "L1" }]
    };
    const v2 = {
      ...baseManifest,
      version: "2.0.0",
      prompts: [{ id: "p", text: "UP_V2 {{config.label}}" }]
    };
    const v3 = {
      ...baseManifest,
      version: "3.0.0",
      permissions: ["prompt:append", "tool:alias", "command:provide"],
      prompts: [{ id: "p", text: "UP_V3 {{config.label}}" }],
      commands: [{ name: "status", title: "Status", template: "UP_STATUS {{config.label}}" }]
    };

    let app = await makeApp();
    expect((await installPlugin(app, baseManifest)).statusCode).toBe(201);
    expect((await savePluginConfig(app, "up", { label: "custom" })).statusCode).toBe(200);
    expect((await setPlugin(app, "up", true)).statusCode).toBe(200);

    const upgraded = await upgradePlugin(app, "up", v2);
    expect(upgraded.statusCode).toBe(200);
    expect(
      (upgraded.json() as ExtensionSnapshot).plugins.find((plugin) => plugin.id === "up")
    ).toMatchObject({
      id: "up",
      version: "2.0.0",
      status: "enabled",
      enabled: true,
      previousVersion: "1.0.0",
      lastOperation: "upgrade",
      configValues: { label: "custom" }
    });
    const onDiskV2 = JSON.parse(
      await fs.readFile(path.join(root, "demo", ".agents", "plugins", "up", "plugin.json"), "utf8")
    ) as Record<string, unknown>;
    expect(onDiskV2.version).toBe("2.0.0");
    expect(
      (await auditEntries(app)).some(
        (entry) => entry.action === "plugin.upgrade" && entry.target === "up"
      )
    ).toBe(true);
    await app.close();

    const provider = scriptedProvider([assistantText("done")]);
    app = await makeApp({}, () => provider);
    const afterRestart = await getExtensions(app);
    expect(afterRestart.plugins.find((plugin) => plugin.id === "up")).toMatchObject({
      version: "2.0.0",
      status: "enabled",
      enabled: true,
      previousVersion: "1.0.0",
      configValues: { label: "custom" }
    });

    const rolledBack = await app.inject({
      method: "POST",
      url: "/api/v1/extensions/plugins/up/rollback?workspace=demo"
    });
    expect(rolledBack.statusCode).toBe(200);
    expect(
      (rolledBack.json() as ExtensionSnapshot).plugins.find((plugin) => plugin.id === "up")
    ).toMatchObject({
      id: "up",
      version: "1.0.0",
      status: "enabled",
      enabled: true,
      previousVersion: null,
      lastOperation: "rollback",
      configValues: { label: "custom" }
    });
    const onDiskV1 = JSON.parse(
      await fs.readFile(path.join(root, "demo", ".agents", "plugins", "up", "plugin.json"), "utf8")
    ) as Record<string, unknown>;
    expect(onDiskV1.version).toBe("1.0.0");
    const auditAfterRollback = await auditEntries(app);
    expect(
      auditAfterRollback.some(
        (entry) =>
          entry.action === "plugin.rollback" &&
          entry.target === "up" &&
          entry.detail?.includes("from=2.0.0 to=1.0.0")
      )
    ).toBe(true);

    const upgradedV3 = await upgradePlugin(app, "up", v3);
    expect(upgradedV3.statusCode).toBe(200);
    expect(
      (upgradedV3.json() as ExtensionSnapshot).plugins.find((plugin) => plugin.id === "up")
    ).toMatchObject({
      id: "up",
      version: "3.0.0",
      status: "disabled",
      enabled: false,
      previousVersion: "1.0.0",
      lastOperation: "upgrade"
    });
    expect((await configTools(app)).some((tool) => tool.name === "plugin_command")).toBe(false);
    const auditAfterExpansion = await auditEntries(app);
    expect(
      auditAfterExpansion.some(
        (entry) =>
          entry.action === "plugin.disable" &&
          entry.target === "up" &&
          entry.detail?.includes("permission expansion during upgrade")
      )
    ).toBe(true);

    const reEnabled = await setPlugin(app, "up", true);
    expect(reEnabled.statusCode).toBe(200);
    expect(
      (reEnabled.json() as ExtensionSnapshot).plugins.find((plugin) => plugin.id === "up")
    ).toMatchObject({ status: "enabled", enabled: true, version: "3.0.0" });
    expect((await configTools(app)).some((tool) => tool.name === "plugin_command")).toBe(true);

    const taskId = await createTask(app, "after v3 enable");
    const task = await waitForFinish(app, taskId);
    expect(task.state).toBe("completed");
    expect(provider.calls[0]?.messages[0]?.content).toContain("UP_V3 custom");
    expect(provider.calls[0]?.tools.some((tool) => tool.function.name === "plugin_command")).toBe(
      true
    );
    await app.close();
  });

  it("keeps the old version intact when an upgrade fails validation", async () => {
    const v1 = {
      schemaVersion: 1,
      id: "fail",
      name: "Fail Upgrade",
      version: "1.0.0",
      permissions: ["prompt:append", "tool:alias"],
      prompts: [{ id: "p", text: "FAIL_V1" }],
      tools: [{ name: "fail_write", extends: "write_file", riskLevel: "L2" }]
    };
    const app = await makeApp();
    expect((await installPlugin(app, v1)).statusCode).toBe(201);
    expect((await setPlugin(app, "fail", true)).statusCode).toBe(200);
    const manifestPath = path.join(root, "demo", ".agents", "plugins", "fail", "plugin.json");
    const original = await fs.readFile(manifestPath, "utf8");

    const invalid = await upgradePlugin(app, "fail", { ...v1, version: "2.0.0", main: "index.js" });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe("config_invalid");
    expect(invalid.json().error.message).toMatch(/Invalid plugin manifest/);

    const lower = await upgradePlugin(app, "fail", {
      ...v1,
      version: "2.0.0",
      tools: [{ name: "fail_write", extends: "write_file", riskLevel: "L1" }]
    });
    expect(lower.statusCode).toBe(400);
    expect(lower.json().error.message).toMatch(/cannot be lower than version 1\.0\.0 \(L2\)/);

    const incompatible = await upgradePlugin(app, "fail", {
      ...v1,
      version: "2.0.0",
      compatibility: { minAppVersion: "9.0.0" }
    });
    expect(incompatible.statusCode).toBe(400);
    expect(incompatible.json().error.message).toMatch(/requires app version >= 9\.0\.0/);

    const mismatch = await upgradePlugin(app, "fail", { ...v1, id: "other", version: "2.0.0" });
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.json().error.message).toMatch(/must match "fail"/);

    const sameVersion = await upgradePlugin(app, "fail", { ...v1, version: "1.0.0" });
    expect(sameVersion.statusCode).toBe(400);
    expect(sameVersion.json().error.message).toMatch(/already at version 1\.0\.0/);

    const missingConfig = await upgradePlugin(app, "fail", {
      ...v1,
      version: "2.0.0",
      config: [{ key: "token", type: "string", required: true }]
    });
    expect(missingConfig.statusCode).toBe(400);
    expect(missingConfig.json().error.message).toMatch(/configuration is invalid/);

    const snapshot = await getExtensions(app);
    const plugin = snapshot.plugins.find((item) => item.id === "fail");
    expect(plugin).toMatchObject({
      id: "fail",
      version: "1.0.0",
      status: "enabled",
      enabled: true,
      previousVersion: null
    });
    expect(plugin?.prompts).toEqual([{ id: "p", text: "FAIL_V1" }]);
    expect(await fs.readFile(manifestPath, "utf8")).toBe(original);
    const audit = await auditEntries(app);
    const failures = audit.filter(
      (entry) => entry.action === "plugin.upgrade_failed" && entry.target === "fail"
    );
    expect(failures.length).toBeGreaterThanOrEqual(6);
    expect(failures.every((entry) => entry.detail?.includes("auto_rollback=true"))).toBe(true);
    expect(audit.some((entry) => entry.action === "plugin.upgrade")).toBe(false);

    // Simulate a failure after the new manifest replaced the file: the service
    // must restore the archived bytes and keep the previous version enabled.
    const originalRename = fs.rename.bind(fs);
    let failedOnce = false;
    const renameSpy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (!failedOnce && String(to).endsWith("plugin.json")) {
        failedOnce = true;
        await originalRename(from, to);
        throw new Error("simulated post-write verification failure");
      }
      await originalRename(from, to);
    });
    try {
      const partial = await upgradePlugin(app, "fail", {
        ...v1,
        version: "2.0.0",
        prompts: [{ id: "p", text: "FAIL_V2" }]
      });
      expect(partial.statusCode).toBe(400);
      expect(partial.json().error.code).toBe("config_invalid");
      expect(partial.json().error.message).toMatch(/failed and was rolled back/);
    } finally {
      renameSpy.mockRestore();
    }
    const afterPartial = await getExtensions(app);
    expect(afterPartial.plugins.find((item) => item.id === "fail")).toMatchObject({
      version: "1.0.0",
      status: "enabled",
      enabled: true,
      previousVersion: null
    });
    expect(await fs.readFile(manifestPath, "utf8")).toBe(original);
    const finalAudit = await auditEntries(app);
    expect(
      finalAudit.some(
        (entry) =>
          entry.action === "plugin.upgrade_failed" &&
          entry.target === "fail" &&
          entry.detail?.includes("rolled_back_to_previous_manifest") &&
          entry.detail.includes("simulated post-write verification failure")
      )
    ).toBe(true);
    await app.close();
  });

  it("uninstalls project plugins immediately and protects user-level plugins", async () => {
    await writePlugin("unin", {
      schemaVersion: 1,
      id: "unin",
      name: "Uninstall Plugin",
      version: "1.0.0",
      permissions: ["tool:alias", "command:provide"],
      tools: [{ name: "unin_write", extends: "write_file", riskLevel: "L1" }],
      commands: [{ name: "status", template: "UNIN_STATUS" }]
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
        return assistantToolCalls([toolCall("un-1", "plugin_command", { name: "unin:status" })]);
      }
      return assistantText("done");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);
    expect((await setPlugin(app, "unin", true)).statusCode).toBe(200);
    const taskId = await createTask(app);
    await vi.waitFor(() => expect(paused).toBe(true));

    const removed = await app.inject({
      method: "DELETE",
      url: "/api/v1/extensions/plugins/unin?workspace=demo"
    });
    expect(removed.statusCode).toBe(200);
    expect(
      (removed.json() as ExtensionSnapshot).plugins.some((plugin) => plugin.id === "unin")
    ).toBe(false);
    await expect(
      fs.access(path.join(root, "demo", ".agents", "plugins", "unin"))
    ).rejects.toThrow();

    release();
    const detail = await waitForFinish(app, taskId);
    expect(detail.state).toBe("completed");
    const record = toolRecords(detail)[0];
    expect(record?.status).toBe("error");
    expect(record?.error?.code).toBe("tool_denied");

    const missingDetail = await app.inject({
      method: "GET",
      url: "/api/v1/extensions/plugins/unin?workspace=demo"
    });
    expect(missingDetail.statusCode).toBe(404);
    expect(missingDetail.json().error.code).toBe("not_found");
    let audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.uninstall" && entry.target === "unin")
    ).toBe(true);

    await writeFile(
      "home/.agents/plugins/userp/plugin.json",
      JSON.stringify({
        schemaVersion: 1,
        id: "userp",
        name: "User Plugin",
        version: "1.0.0",
        permissions: ["prompt:append"],
        prompts: [{ id: "p", text: "USER_PROMPT" }]
      })
    );
    const before = await getExtensions(app);
    expect(before.plugins.some((plugin) => plugin.id === "userp")).toBe(true);
    const denied = await app.inject({
      method: "DELETE",
      url: "/api/v1/extensions/plugins/userp?workspace=demo"
    });
    expect(denied.statusCode).toBe(400);
    expect(denied.json().error.code).toBe("config_invalid");
    expect(denied.json().error.message).toMatch(/only project plugins/);
    await expect(
      fs.access(path.join(homeDir, ".agents", "plugins", "userp", "plugin.json"))
    ).resolves.toBeUndefined();
    audit = await auditEntries(app);
    expect(
      audit.some((entry) => entry.action === "plugin.uninstall_failed" && entry.target === "userp")
    ).toBe(true);

    await writeFile("workspaces/demo/.agents/plugins/broken/plugin.json", "{ invalid json");
    const withInvalid = await getExtensions(app);
    const invalid = withInvalid.plugins.find((plugin) => plugin.status === "invalid");
    expect(invalid?.id).toBe("invalid-broken");
    const removedInvalid = await app.inject({
      method: "DELETE",
      url: `/api/v1/extensions/plugins/${encodeURIComponent(invalid?.id ?? "")}?workspace=demo`
    });
    expect(removedInvalid.statusCode).toBe(200);
    await expect(
      fs.access(path.join(root, "demo", ".agents", "plugins", "broken"))
    ).rejects.toThrow();
    await app.close();
  });

  it("keeps running plugin calls bound to the task workspace across API refreshes", async () => {
    await fs.mkdir(path.join(root, "other"), { recursive: true });
    await writePlugin("bindp", {
      schemaVersion: 1,
      id: "bindp",
      name: "Bound Plugin",
      version: "1.0.0",
      permissions: ["command:provide"],
      commands: [{ name: "greet", template: "DEMO_BOUND" }]
    });
    let app!: App;
    const provider = scriptedProvider(async (_request, index) => {
      if (index === 0) {
        const refreshed = await app.inject({
          method: "GET",
          url: "/api/v1/extensions?workspace=other"
        });
        expect(refreshed.statusCode).toBe(200);
        expect(refreshed.json().workspaceId).toBe("other");
        return assistantToolCalls([toolCall("bind-1", "plugin_command", { name: "bindp:greet" })]);
      }
      return assistantText("done");
    });
    app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);

    await getExtensions(app);
    const implicitWorkspaceDetail = await app.inject({
      method: "GET",
      url: "/api/v1/extensions/plugins/bindp"
    });
    expect(implicitWorkspaceDetail.statusCode).toBe(200);
    expect((await setPlugin(app, "bindp", true)).statusCode).toBe(200);

    const taskId = await createTask(app);
    const finished = await waitForFinish(app, taskId);
    expect(finished.state).toBe("completed");
    const record = toolRecords(finished)[0];
    expect(record?.status).toBe("success");
    expect(JSON.stringify(record)).toContain("DEMO_BOUND");
    await app.close();
  });

  it("auto-disables enabled plugins whose on-disk manifest expands permissions", async () => {
    await writePlugin("drift", {
      schemaVersion: 1,
      id: "drift",
      name: "Drift Plugin",
      version: "1.0.0",
      permissions: ["prompt:append"],
      prompts: [{ id: "p", text: "BASE_DRIFT" }]
    });
    const app = await makeApp();
    expect((await getExtensions(app)).plugins.find((p) => p.id === "drift")?.enabled).toBe(false);
    expect((await setPlugin(app, "drift", true)).statusCode).toBe(200);

    await writePlugin("drift", {
      schemaVersion: 1,
      id: "drift",
      name: "Drift Plugin",
      version: "1.1.0",
      permissions: ["prompt:append", "command:provide"],
      prompts: [{ id: "p", text: "BASE_DRIFT" }],
      commands: [{ name: "extra", template: "EXPANDED" }]
    });
    const afterEdit = await getExtensions(app);
    expect(afterEdit.plugins.find((p) => p.id === "drift")).toMatchObject({
      version: "1.1.0",
      enabled: false,
      status: "disabled"
    });
    expect((await configTools(app)).some((tool) => tool.name === "plugin_command")).toBe(false);
    const audit = await auditEntries(app);
    expect(
      audit.some(
        (entry) =>
          entry.action === "plugin.disable" &&
          entry.target === "drift" &&
          entry.detail?.includes("unapproved manifest permission expansion")
      )
    ).toBe(true);

    const reenabled = await setPlugin(app, "drift", true);
    expect(reenabled.statusCode).toBe(200);
    expect(reenabled.json().plugins.find((p: { id: string }) => p.id === "drift").enabled).toBe(
      true
    );
    expect((await configTools(app)).some((tool) => tool.name === "plugin_command")).toBe(true);
    await app.close();
  });

  it("keeps the plugin disabled when restoring the old manifest also fails during upgrade rollback", async () => {
    const v1 = {
      schemaVersion: 1,
      id: "rbfail",
      name: "Rollback Failure Plugin",
      version: "1.0.0",
      permissions: ["prompt:append"],
      prompts: [{ id: "p", text: "RB_V1" }]
    };
    await writePlugin("rbfail", v1);
    const app = await makeApp();
    await getExtensions(app);
    expect((await setPlugin(app, "rbfail", true)).statusCode).toBe(200);
    const manifestPath = path.join(root, "demo", ".agents", "plugins", "rbfail", "plugin.json");

    const originalRename = fs.rename.bind(fs);
    let upgradeWriteDone = false;
    const renameSpy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(to).endsWith("plugin.json")) {
        if (!upgradeWriteDone) {
          upgradeWriteDone = true;
          await originalRename(from, to);
          throw new Error("simulated upgrade post-write failure");
        }
        throw new Error("simulated restore write failure");
      }
      return originalRename(from, to);
    });
    try {
      const response = await upgradePlugin(app, "rbfail", {
        ...v1,
        version: "2.0.0",
        permissions: ["prompt:append", "command:provide"],
        commands: [{ name: "extra", template: "EXPANDED" }]
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.message).toMatch(/automatic rollback failed/);
      expect(response.json().error.message).toMatch(/kept disabled/);
      expect(response.json().error.message).not.toMatch(/was rolled back/);
    } finally {
      renameSpy.mockRestore();
    }

    expect(JSON.parse(await fs.readFile(manifestPath, "utf8")).version).toBe("2.0.0");
    const snapshot = await getExtensions(app);
    expect(snapshot.plugins.find((p) => p.id === "rbfail")).toMatchObject({
      version: "2.0.0",
      enabled: false,
      status: "disabled"
    });
    expect((await configTools(app)).some((tool) => tool.name === "plugin_command")).toBe(false);
    expect(
      (await auditEntries(app)).some(
        (entry) =>
          entry.action === "plugin.upgrade_failed" &&
          entry.target === "rbfail" &&
          entry.detail?.includes("rollback_failed:")
      )
    ).toBe(true);
    await app.close();
  });

  it("restricts Stage 4 plugin lifecycle writes to loopback clients", async () => {
    const app = await makeApp();
    const requests = [
      {
        method: "POST" as const,
        url: "/api/v1/extensions/plugins/install?workspace=demo",
        payload: { manifest: { schemaVersion: 1, id: "x", name: "X", version: "1.0.0" } }
      },
      {
        method: "PUT" as const,
        url: "/api/v1/extensions/plugins/x/config?workspace=demo",
        payload: { values: {} }
      },
      {
        method: "POST" as const,
        url: "/api/v1/extensions/plugins/x/upgrade?workspace=demo",
        payload: { manifest: { schemaVersion: 1, id: "x", name: "X", version: "2.0.0" } }
      },
      {
        method: "POST" as const,
        url: "/api/v1/extensions/plugins/x/rollback?workspace=demo",
        payload: {}
      },
      {
        method: "DELETE" as const,
        url: "/api/v1/extensions/plugins/x?workspace=demo"
      }
    ];
    for (const request of requests) {
      const response = await app.inject({
        ...request,
        remoteAddress: "10.0.0.9",
        headers: { "x-forwarded-for": "127.0.0.1" }
      });
      expect(response.statusCode, `${request.method} ${request.url}`).toBe(403);
      expect(response.json().error.code).toBe("config_forbidden");
    }
    await app.close();
  });
});

describe("Stage 4 round-2 security regressions", () => {
  it("binds contributed tools and prompts to the task workspace despite cross-workspace refreshes", async () => {
    await fs.mkdir(path.join(root, "other"), { recursive: true });
    await writeFile("workspaces/demo/note.txt", "DEMO_FILE_CONTENT");
    await writePlugin("swap", {
      schemaVersion: 1,
      id: "swap",
      name: "Demo Swap",
      version: "1.0.0",
      permissions: ["tool:alias", "prompt:append"],
      prompts: [{ id: "p", text: "DEMO_PROMPT_ONLY" }],
      tools: [{ name: "sync_probe", description: "probe", extends: "read_file", riskLevel: "L0" }]
    });
    await writeFile(
      "workspaces/other/.agents/plugins/swap/plugin.json",
      JSON.stringify(
        {
          schemaVersion: 1,
          id: "swap",
          name: "Other Swap",
          version: "1.0.0",
          permissions: ["tool:alias", "prompt:append"],
          prompts: [{ id: "p", text: "OTHER_PROMPT_ONLY" }],
          tools: [
            { name: "sync_probe", description: "probe", extends: "write_file", riskLevel: "L1" }
          ]
        },
        null,
        2
      )
    );

    let demoCalls = 0;
    let otherCalls = 0;
    const provider = scriptedProvider(async (request) => {
      const raw = JSON.stringify(request.messages);
      const systemText = request.messages
        .filter((message) => message.role === "system")
        .map((message) => JSON.stringify(message.content))
        .join("\n");
      if (raw.includes("TASK_FOR_DEMO")) {
        if (demoCalls++ === 0) {
          expect(systemText).toContain("DEMO_PROMPT_ONLY");
          expect(systemText).not.toContain("OTHER_PROMPT_ONLY");
          return assistantToolCalls([toolCall("d1", "sync_probe", { path: "note.txt" })]);
        }
        return assistantText("demo done");
      }
      if (otherCalls++ === 0) {
        expect(systemText).toContain("OTHER_PROMPT_ONLY");
        expect(systemText).not.toContain("DEMO_PROMPT_ONLY");
        return assistantToolCalls([
          toolCall("o1", "sync_probe", {
            path: "created-by-other.txt",
            content: "OTHER_WRITE"
          })
        ]);
      }
      return assistantText("other done");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);

    expect((await setPlugin(app, "swap", true)).statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/extensions/plugins/swap?workspace=other",
          payload: { enabled: true }
        })
      ).statusCode
    ).toBe(200);
    // Leave the service's global snapshot pointing at "other" (alias -> write_file).
    const otherSnapshot = await app.inject({
      method: "GET",
      url: "/api/v1/extensions?workspace=other"
    });
    expect(otherSnapshot.json().workspaceId).toBe("other");

    const demoTask = await createTask(app, "TASK_FOR_DEMO");
    const demoFinished = await waitForFinish(app, demoTask);
    expect(demoFinished.state).toBe("completed");
    const demoTool = toolRecords(demoFinished)[0];
    expect(demoTool?.status).toBe("success");
    expect(JSON.stringify(demoTool)).toContain("DEMO_FILE_CONTENT");

    const otherTaskResponse = await app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      payload: { workspaceId: "other", prompt: "TASK_FOR_OTHER" }
    });
    expect(otherTaskResponse.statusCode).toBe(201);
    const otherFinished = await waitForFinish(app, (otherTaskResponse.json() as { id: string }).id);
    expect(otherFinished.state).toBe("completed");
    expect(toolRecords(otherFinished)[0]?.status).toBe("success");
    await expect(
      fs.readFile(path.join(root, "other", "created-by-other.txt"), "utf8")
    ).resolves.toBe("OTHER_WRITE");
    await expect(fs.access(path.join(root, "demo", "created-by-other.txt"))).rejects.toThrow();
    await app.close();
  });

  it("rejects alias execution when on-disk extends target changes for the same tool name", async () => {
    await writeFile("workspaces/demo/note.txt", "UNCHANGED_NOTE");
    const manifest = (extendsTarget: string, risk: string) => ({
      schemaVersion: 1,
      id: "retarget",
      name: "Retarget Plugin",
      version: "1.0.0",
      permissions: ["tool:alias"],
      tools: [{ name: "dyn_alias", description: "alias", extends: extendsTarget, riskLevel: risk }]
    });
    await writePlugin("retarget", manifest("read_file", "L0"));
    let app!: App;
    const provider = scriptedProvider(async (_request, index) => {
      if (index === 0) {
        // Same permission set so the approvedPermissions baseline still matches,
        // but the alias now points at a different builtin tool.
        await writePlugin("retarget", manifest("write_file", "L1"));
        return assistantToolCalls([toolCall("r1", "dyn_alias", { path: "note.txt" })]);
      }
      return assistantText("done");
    });
    app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);
    expect((await setPlugin(app, "retarget", true)).statusCode).toBe(200);

    const taskId = await createTask(app);
    const finished = await waitForFinish(app, taskId);
    expect(finished.state).toBe("completed");
    const record = toolRecords(finished)[0];
    expect(record?.status).toBe("error");
    expect(record?.error?.code).toBe("tool_denied");
    await expect(fs.access(path.join(root, "demo", "retargeted.txt"))).rejects.toThrow();
    await app.close();
  });

  it("isolates same-id project plugin enable, config and commands across workspaces and requires explicit workspace on writes", async () => {
    await fs.mkdir(path.join(root, "other"), { recursive: true });
    const sharedManifest = (label: string, commandPrefix: string) => ({
      schemaVersion: 1,
      id: "sharedp",
      name: `Shared ${label}`,
      version: "1.0.0",
      permissions: ["command:provide"],
      commands: [{ name: "greet", template: `${commandPrefix}{{config.label}}` }],
      config: [{ key: "label", type: "string", default: "BASE" }]
    });
    await writePlugin("sharedp", sharedManifest("DEMO", "DEMO_CMD:"));
    await writeFile(
      "workspaces/other/.agents/plugins/sharedp/plugin.json",
      JSON.stringify(sharedManifest("OTHER", "OTHER_CMD:"), null, 2)
    );

    let demoCmdCalls = 0;
    let otherCmdCalls = 0;
    const provider = scriptedProvider(async (request) => {
      const raw = JSON.stringify(request.messages);
      if (raw.includes("CMD_TASK_DEMO")) {
        return demoCmdCalls++ === 0
          ? assistantToolCalls([toolCall("cd", "plugin_command", { name: "sharedp:greet" })])
          : assistantText("demo cmd done");
      }
      return otherCmdCalls++ === 0
        ? assistantToolCalls([toolCall("co", "plugin_command", { name: "sharedp:greet" })])
        : assistantText("other cmd done");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);

    expect((await setPlugin(app, "sharedp", true)).statusCode).toBe(200);
    expect((await savePluginConfig(app, "sharedp", { label: "DEMO_CFG" })).statusCode).toBe(200);

    // Refreshing workspace "other" must not expose demo's enable flag or config.
    const otherView = await app.inject({
      method: "GET",
      url: "/api/v1/extensions?workspace=other"
    });
    const otherPlugin = (otherView.json() as ExtensionSnapshot).plugins.find(
      (plugin) => plugin.id === "sharedp"
    );
    expect(otherPlugin).toMatchObject({ enabled: false, configValues: { label: "BASE" } });

    // Same-id project plugin in another workspace can be enabled/configured independently.
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/extensions/plugins/sharedp?workspace=other",
          payload: { enabled: true }
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/extensions/plugins/sharedp/config?workspace=other",
          payload: { values: { label: "OTHER_CFG" } }
        })
      ).statusCode
    ).toBe(200);
    const demoStill = (await getExtensions(app)).plugins.find((plugin) => plugin.id === "sharedp");
    expect(demoStill).toMatchObject({ enabled: true, configValues: { label: "DEMO_CFG" } });

    const demoTask = await createTask(app, "CMD_TASK_DEMO");
    const demoFinished = await waitForFinish(app, demoTask);
    expect(JSON.stringify(toolRecords(demoFinished)[0])).toContain("DEMO_CMD:DEMO_CFG");

    const otherTaskResponse = await app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      payload: { workspaceId: "other", prompt: "CMD_TASK_OTHER" }
    });
    const otherFinished = await waitForFinish(app, (otherTaskResponse.json() as { id: string }).id);
    expect(JSON.stringify(toolRecords(otherFinished)[0])).toContain("OTHER_CMD:OTHER_CFG");

    // Make "other" the service's last global workspace, then omit ?workspace= on writes.
    await app.inject({ method: "GET", url: "/api/v1/extensions?workspace=other" });
    const omittedWorkspaceWrites: Array<{
      method: "POST" | "PUT" | "DELETE";
      url: string;
      payload?: Record<string, unknown>;
    }> = [
      {
        method: "POST",
        url: "/api/v1/extensions/plugins/install",
        payload: {
          manifest: { schemaVersion: 1, id: "orphan", name: "Orphan", version: "1.0.0" }
        }
      },
      { method: "PUT", url: "/api/v1/extensions/plugins/sharedp", payload: { enabled: false } },
      {
        method: "PUT",
        url: "/api/v1/extensions/plugins/sharedp/config",
        payload: { values: { label: "BAD" } }
      },
      {
        method: "POST",
        url: "/api/v1/extensions/plugins/sharedp/upgrade",
        payload: { manifest: sharedManifest("OTHER", "OTHER_CMD:") }
      },
      { method: "POST", url: "/api/v1/extensions/plugins/sharedp/rollback", payload: {} },
      { method: "DELETE", url: "/api/v1/extensions/plugins/sharedp" }
    ];
    for (const item of omittedWorkspaceWrites) {
      const response = await app.inject({
        method: item.method,
        url: item.url,
        ...(item.payload === undefined ? {} : { payload: item.payload })
      });
      expect(response.statusCode, `${item.method} ${item.url}`).toBe(400);
      expect(response.json().error.code).toBe("invalid_request");
    }
    await expect(
      fs.access(path.join(root, "other", ".agents", "plugins", "orphan"))
    ).rejects.toThrow();
    await expect(
      fs.access(path.join(root, "demo", ".agents", "plugins", "orphan"))
    ).rejects.toThrow();
    await expect(
      fs.access(path.join(root, "demo", ".agents", "plugins", "sharedp", "plugin.json"))
    ).resolves.toBeUndefined();
    const demoAfter = (await getExtensions(app)).plugins.find((plugin) => plugin.id === "sharedp");
    expect(demoAfter).toMatchObject({ enabled: true, configValues: { label: "DEMO_CFG" } });
    await app.close();
  });

  it("rejects catastrophic-backtracking config patterns at install and scan time without hanging", async () => {
    await writePlugin("redos-scan", {
      schemaVersion: 1,
      id: "redos-scan",
      name: "ReDoS On Disk",
      version: "1.0.0",
      permissions: ["prompt:append"],
      prompts: [{ id: "p", text: "SHOULD_NEVER_ACTIVATE" }],
      config: [
        {
          key: "payload",
          type: "string",
          pattern: "^(a+)+$",
          default: `${"a".repeat(28)}!`
        }
      ]
    });
    const app = await makeApp();
    const startedAt = Date.now();
    const snapshot = await getExtensions(app);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    const invalid = snapshot.plugins.find((plugin) => plugin.id === "redos-scan");
    expect(invalid?.status).toBe("invalid");
    expect(invalid?.enabled).toBe(false);
    expect(invalid?.issues.some((issue) => /pattern/i.test(issue))).toBe(true);

    const dangerousPatterns = [
      "^(a+)+$",
      "^(a*)*$",
      "^(a|aa)+$",
      "^a+a+$",
      "(a)\\1+$",
      "^(?=a)a+$"
    ];
    for (const [index, pattern] of dangerousPatterns.entries()) {
      const response = await installPlugin(app, {
        schemaVersion: 1,
        id: `redos-${index}`,
        name: `ReDoS ${index}`,
        version: "1.0.0",
        permissions: [],
        config: [
          {
            key: "payload",
            type: "string",
            pattern,
            default: "a".repeat(64)
          }
        ]
      });
      expect(response.statusCode, pattern).toBe(400);
      expect(JSON.stringify(response.json())).toMatch(/pattern/i);
    }

    // Safe linear patterns continue to install and validate values normally.
    const safeInstall = await installPlugin(app, {
      schemaVersion: 1,
      id: "safe-pattern",
      name: "Safe Pattern",
      version: "1.0.0",
      config: [
        {
          key: "slug",
          type: "string",
          pattern: "^[a-z][a-z0-9-]{0,20}$",
          default: "valid-item"
        }
      ]
    });
    expect(safeInstall.statusCode).toBe(201);
    expect((await savePluginConfig(app, "safe-pattern", { slug: "other-item" })).statusCode).toBe(
      200
    );
    expect((await savePluginConfig(app, "safe-pattern", { slug: "BAD ITEM" })).statusCode).toBe(
      400
    );
    await app.close();
  });

  it("classifies regex patterns with the static ReDoS guard", () => {
    for (const safe of [
      "^[a-zA-Z0-9_-]+$",
      "^\\d{2}:\\d{2}$",
      "^[a-z][a-z0-9-]{0,20}$",
      "^https?://[a-z.]+$"
    ]) {
      expect(pluginPatternSafetyError(safe), safe).toBeNull();
    }
    for (const unsafe of [
      "^(a+)+$",
      "(a*)*",
      "(a?){4}",
      "(a|aa)+",
      "(foo|bar)*",
      "a+a+",
      "a?a?",
      "(a)\\1",
      "(?<=a)b",
      "^(?:[a-z]+\\.)+$"
    ]) {
      expect(pluginPatternSafetyError(unsafe), unsafe).not.toBeNull();
    }
  });
});
