import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildApp,
  isLoopbackAddress,
  loadSettings,
  type ModelConfigRecord
} from "@response-harness/api";
import { type ConfigSnapshot, type ModelProvider, type TaskDetail } from "@response-harness/core";
import {
  assistantText,
  assistantToolCalls,
  makeTempDir,
  removeDir,
  scriptedProvider,
  toolCall
} from "./helpers.js";

type App = Awaited<ReturnType<typeof buildApp>>;

let base: string;
let root: string;
let dataDir: string;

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

async function config(app: App): Promise<ConfigSnapshot> {
  const response = await app.inject({ method: "GET", url: "/api/v1/config" });
  expect(response.statusCode).toBe(200);
  return response.json() as ConfigSnapshot;
}

async function waitForState(app: App, id: string, state: string): Promise<TaskDetail> {
  let detail: TaskDetail | undefined;
  await vi.waitFor(
    async () => {
      const response = await app.inject({ method: "GET", url: `/api/v1/tasks/${id}` });
      detail = response.json() as TaskDetail;
      expect(detail.state).toBe(state);
    },
    { timeout: 10_000, interval: 30 }
  );
  return detail as TaskDetail;
}

async function waitForFinish(app: App, id: string): Promise<TaskDetail> {
  let detail: TaskDetail | undefined;
  await vi.waitFor(
    async () => {
      const response = await app.inject({ method: "GET", url: `/api/v1/tasks/${id}` });
      detail = response.json() as TaskDetail;
      expect(["queued", "running", "waiting_approval"]).not.toContain(detail.state);
    },
    { timeout: 15_000, interval: 50 }
  );
  return detail as TaskDetail;
}

beforeEach(async () => {
  base = await makeTempDir("harness-config-");
  root = path.join(base, "workspaces");
  dataDir = path.join(base, "data");
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  await fs.writeFile(path.join(root, "demo", "hello.ts"), "export const hello = 1;\n");
});

afterEach(async () => {
  await removeDir(base);
});

describe("configuration center", () => {
  it("seeds a default prompt, agent and DeepSeek model without inventing a key", async () => {
    const settings = loadSettings({ WORKSPACE_ROOT: root, HARNESS_DATA_DIR: dataDir });
    const app = await buildApp({ settings, gitAvailable: false });

    const snapshot = await config(app);
    expect(snapshot.version).toBe(1);
    expect(snapshot.prompts).toHaveLength(1);
    expect(snapshot.agents).toHaveLength(1);
    expect(snapshot.models).toHaveLength(1);
    expect(snapshot.models[0]).toMatchObject({
      kind: "deepseek",
      model: "deepseek-chat",
      enabled: true,
      isDefault: true,
      hasKey: false
    });
    expect(snapshot.defaults.promptId).toBe(snapshot.prompts[0]?.id);
    expect(snapshot.defaults.agentId).toBe(snapshot.agents[0]?.id);
    expect(snapshot.providers.map((provider) => provider.kind)).toEqual(
      expect.arrayContaining(["deepseek", "openai-compatible", "mock"])
    );
    expect(JSON.stringify(snapshot)).not.toContain("sk-");

    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.json().provider).toMatchObject({
      kind: "deepseek",
      model: "deepseek-chat",
      configured: true,
      hasKey: false
    });
    await app.close();
  });

  it("persists configuration across a restart", async () => {
    let app = await makeApp();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/config/prompts",
      payload: { name: "Persisted", template: "Persist {{task}}" }
    });
    expect(created.statusCode).toBe(201);
    await app.close();

    app = await makeApp();
    const snapshot = await config(app);
    expect(snapshot.prompts.some((prompt) => prompt.name === "Persisted")).toBe(true);
    await app.close();
  });

  it("creates, versions, validates and deletes prompts", async () => {
    const app = await makeApp();

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/config/prompts",
      payload: {
        name: "Review prompt",
        description: "review",
        template: "Workspace {{workspace}} task {{task}}",
        enabled: true
      }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      version: 1,
      variables: ["task", "workspace"]
    });
    const id = created.json().id as string;

    const updated = await app.inject({
      method: "PUT",
      url: `/api/v1/config/prompts/${id}`,
      payload: {
        name: "Review prompt v2",
        template: "Workspace {{workspace}} task {{task}} model {{model}}"
      }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ version: 2 });

    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/config/prompts",
      payload: { name: "Bad", template: "Hello {{unknown}}" }
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe("config_invalid");

    const validation = await app.inject({
      method: "POST",
      url: "/api/v1/config/validate",
      payload: { section: "prompt", value: { name: "Bad", template: "Hello {{unknown}}" } }
    });
    expect(validation.statusCode).toBe(200);
    expect(validation.json().ok).toBe(false);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/config/prompts/${id}`
    });
    expect(removed.statusCode).toBe(204);
    await app.close();
  });

  it("applies the selected agent prompt to a task and rejects unknown references", async () => {
    const provider = scriptedProvider([assistantText("done")]);
    const app = await makeApp({}, () => provider);
    const snapshot = await config(app);

    const prompt = await app.inject({
      method: "POST",
      url: "/api/v1/config/prompts",
      payload: { name: "Custom", template: "CUSTOM PROMPT for {{task}}" }
    });
    const promptId = prompt.json().id as string;

    const invalidAgent = await app.inject({
      method: "POST",
      url: "/api/v1/config/agents",
      payload: { name: "Bad agent", promptId: "missing" }
    });
    expect(invalidAgent.statusCode).toBe(400);
    expect(invalidAgent.json().error.code).toBe("config_invalid");

    const agent = await app.inject({
      method: "POST",
      url: "/api/v1/config/agents",
      payload: {
        name: "Custom agent",
        promptId,
        enabled: true
      }
    });
    expect(agent.statusCode).toBe(201);
    const agentId = agent.json().id as string;

    const task = await app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      payload: { workspaceId: "demo", prompt: "inspect", agentId }
    });
    expect(task.statusCode).toBe(201);
    const detail = await waitForFinish(app, task.json().id as string);
    expect(detail.state).toBe("completed");
    expect(detail.agentId).toBe(agentId);
    expect(provider.calls[0]?.messages[0]).toEqual({
      role: "system",
      content: "CUSTOM PROMPT for inspect"
    });
    expect(snapshot.prompts.length).toBeGreaterThan(0);
    await app.close();
  });

  it("raises tool risk but never lowers it, and keeps approval mandatory", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "run_command", { command: "echo stage1" })]),
      assistantText("done")
    ]);
    const app = await makeApp({}, () => provider);

    const lower = await app.inject({
      method: "PUT",
      url: "/api/v1/config/tools/run_command",
      payload: { riskLevel: "L1" }
    });
    expect(lower.statusCode).toBe(400);
    expect(lower.json().error.code).toBe("config_invalid");

    const raised = await app.inject({
      method: "PUT",
      url: "/api/v1/config/tools/run_command",
      payload: { riskLevel: "L3" }
    });
    expect(raised.statusCode).toBe(200);
    expect(raised.json()).toMatchObject({
      name: "run_command",
      baseRiskLevel: "L2",
      riskLevel: "L3",
      enabled: true
    });

    const task = await app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      payload: { workspaceId: "demo", prompt: "run" }
    });
    const id = task.json().id as string;
    const waiting = await waitForState(app, id, "waiting_approval");
    const approval = waiting.approvals[0];
    expect(approval?.riskLevel).toBe("L3");

    await app.inject({
      method: "POST",
      url: `/api/v1/tasks/${id}/approvals`,
      payload: { approvalId: approval?.id, value: "allow" }
    });
    const finished = await waitForFinish(app, id);
    expect(finished.state).toBe("completed");
    await app.close();
  });

  it("validates workflow dependencies and cycles, and versions updates", async () => {
    const app = await makeApp();

    const valid = await app.inject({
      method: "POST",
      url: "/api/v1/config/workflows",
      payload: {
        name: "Inspect and verify",
        steps: [
          { id: "inspect", name: "Inspect", dependsOn: [] },
          { id: "verify", name: "Verify", dependsOn: ["inspect"] }
        ]
      }
    });
    expect(valid.statusCode).toBe(201);
    expect(valid.json()).toMatchObject({ version: 1, enabled: true });
    const id = valid.json().id as string;

    const updated = await app.inject({
      method: "PUT",
      url: `/api/v1/config/workflows/${id}`,
      payload: {
        name: "Inspect and verify",
        steps: [
          { id: "inspect", name: "Inspect", dependsOn: [] },
          { id: "verify", name: "Verify", dependsOn: ["inspect"] }
        ]
      }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().version).toBe(2);

    const cyclic = await app.inject({
      method: "POST",
      url: "/api/v1/config/workflows",
      payload: {
        name: "Broken",
        steps: [
          { id: "a", name: "A", dependsOn: ["b"] },
          { id: "b", name: "B", dependsOn: ["a"] }
        ]
      }
    });
    expect(cyclic.statusCode).toBe(400);
    expect(cyclic.json().error.code).toBe("config_invalid");
    await app.close();
  });

  it("refuses to delete prompts or agents still referenced by other configuration", async () => {
    const app = await makeApp();
    const prompt = await app.inject({
      method: "POST",
      url: "/api/v1/config/prompts",
      payload: { name: "Referenced", template: "Referenced {{task}}" }
    });
    const promptId = prompt.json().id as string;
    const agent = await app.inject({
      method: "POST",
      url: "/api/v1/config/agents",
      payload: { name: "Referencing agent", promptId }
    });
    const agentId = agent.json().id as string;

    const promptDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/config/prompts/${promptId}`
    });
    expect(promptDelete.statusCode).toBe(409);
    expect(promptDelete.json().error.code).toBe("config_in_use");

    const workflow = await app.inject({
      method: "POST",
      url: "/api/v1/config/workflows",
      payload: {
        name: "References agent",
        steps: [{ id: "one", name: "One", agentId, dependsOn: [] }]
      }
    });
    expect(workflow.statusCode).toBe(201);
    const agentDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/config/agents/${agentId}`
    });
    expect(agentDelete.statusCode).toBe(409);
    expect(agentDelete.json().error.code).toBe("config_in_use");
    await app.close();
  });

  it("validates model defaults, capabilities and disabled providers", async () => {
    const app = await makeApp();
    const snapshot = await config(app);
    const seeded = snapshot.models[0];

    const invalidDefault = await app.inject({
      method: "POST",
      url: "/api/v1/models",
      payload: {
        label: "Disabled default",
        kind: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        model: "x",
        enabled: false,
        isDefault: true
      }
    });
    expect(invalidDefault.statusCode).toBe(400);
    expect(invalidDefault.json().error.code).toBe("config_invalid");

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/models",
      payload: {
        label: "Configured",
        kind: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        model: "configured-model",
        enabled: true,
        capabilities: ["chat"],
        maxRetries: 2,
        topP: 0.5,
        maxOutputTokens: 1000
      }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      enabled: true,
      capabilities: ["chat"],
      maxRetries: 2,
      topP: 0.5,
      maxOutputTokens: 1000
    });

    if (seeded) {
      const disabled = await app.inject({
        method: "PUT",
        url: `/api/v1/models/${seeded.id}`,
        payload: {
          label: seeded.label,
          kind: seeded.kind,
          baseUrl: seeded.baseUrl,
          model: seeded.model,
          enabled: false
        }
      });
      expect(disabled.statusCode).toBe(200);
      expect(disabled.json().enabled).toBe(false);

      const task = await app.inject({
        method: "POST",
        url: "/api/v1/tasks",
        payload: { workspaceId: "demo", prompt: "hi", modelId: seeded.id }
      });
      expect(task.statusCode).toBe(503);
      expect(task.json().error.code).toBe("config_unavailable");
    }
    await app.close();
  });

  it("treats only explicit loopback addresses as trusted config writers", () => {
    expect(isLoopbackAddress(undefined)).toBe(false);
    expect(isLoopbackAddress(null)).toBe(false);
    expect(isLoopbackAddress("")).toBe(false);
    expect(isLoopbackAddress("   ")).toBe(false);
    expect(isLoopbackAddress("not-an-ip")).toBe(false);
    expect(isLoopbackAddress("10.0.0.9")).toBe(false);
    expect(isLoopbackAddress("192.168.1.10")).toBe(false);
    expect(isLoopbackAddress("::ffff:10.0.0.9")).toBe(false);
    expect(isLoopbackAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("127.1.2.3")).toBe(true);
    expect(isLoopbackAddress("::1")).toBe(true);
    expect(isLoopbackAddress("::ffff:127.0.0.1")).toBe(true);
  });

  it("ignores spoofable forwarding headers for config writes", async () => {
    const app = await makeApp();

    const spoofedRemote = await app.inject({
      method: "POST",
      url: "/api/v1/config/prompts",
      remoteAddress: "10.0.0.9",
      headers: { "x-forwarded-for": "127.0.0.1", "x-real-ip": "127.0.0.1" },
      payload: { name: "Spoofed", template: "Spoofed {{task}}" }
    });
    expect(spoofedRemote.statusCode).toBe(403);
    expect(spoofedRemote.json().error.code).toBe("config_forbidden");

    const encodedRemote = await app.inject({
      method: "POST",
      url: "/api/v1/%63onfig/prompts",
      remoteAddress: "10.0.0.9",
      payload: { name: "Encoded", template: "Encoded {{task}}" }
    });
    expect(encodedRemote.statusCode).toBe(403);
    expect(encodedRemote.json().error.code).toBe("config_forbidden");

    const spoofedLocal = await app.inject({
      method: "POST",
      url: "/api/v1/config/prompts",
      headers: { "x-forwarded-for": "10.0.0.9", "x-real-ip": "10.0.0.9" },
      payload: { name: "Local", template: "Local {{task}}" }
    });
    expect(spoofedLocal.statusCode).toBe(201);
    await app.close();
  });

  it("does not expose API keys through configuration and blocks remote writes", async () => {
    const app = await makeApp();

    const model = await app.inject({
      method: "POST",
      url: "/api/v1/models",
      payload: {
        label: "Remote",
        kind: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        model: "test",
        apiKey: "sk-stage1-secret"
      }
    });
    expect(model.statusCode).toBe(201);
    expect(model.json().hasKey).toBe(true);

    const snapshot = await app.inject({ method: "GET", url: "/api/v1/config" });
    expect(snapshot.statusCode).toBe(200);
    expect(snapshot.body).not.toContain("sk-stage1-secret");

    const remote = await app.inject({
      method: "PUT",
      url: "/api/v1/config/prompts/anything",
      remoteAddress: "10.0.0.9",
      headers: { "x-forwarded-for": "127.0.0.1" },
      payload: { name: "Remote", template: "nope" }
    });
    expect(remote.statusCode).toBe(403);
    expect(remote.json().error.code).toBe("config_forbidden");
    await app.close();
  });
});
