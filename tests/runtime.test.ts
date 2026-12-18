import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildApp,
  canTransition,
  CheckpointStore,
  instrumentToolRegistry,
  loadSettings,
  normalizeToolExecutionResult,
  ProviderGateway,
  Store,
  type ModelConfigRecord
} from "@response-harness/api";
import {
  HarnessError,
  ToolRegistry,
  type ApiErrorBody,
  type ModelProvider,
  type TaskCheckpoint,
  type TaskDetail,
  type TaskEvent,
  type TaskInfo
} from "@response-harness/core";
import {
  assistantText,
  assistantToolCalls,
  makeTempDir,
  ok,
  removeDir,
  scriptedProvider,
  stubTool,
  testContext,
  toolCall,
  type ScriptedResponder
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
    { timeout: 5_000, interval: 20 }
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
    { timeout: 8_000, interval: 20 }
  );
  return detail as TaskDetail;
}

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(async () => {
  base = await makeTempDir("harness-runtime-");
  root = path.join(base, "workspaces");
  dataDir = path.join(base, "data");
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  await fs.writeFile(path.join(root, "demo", "hello.ts"), 'export const hello = () => "hello";\n');
});

afterEach(async () => {
  await removeDir(base);
});

describe("task lifecycle APIs", () => {
  it("creates a queued task when autoStart is false and starts it explicitly", async () => {
    const provider = scriptedProvider([assistantText("started later")]);
    const app = await makeApp({}, () => provider);

    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "run later",
      autoStart: false
    });
    expect(created.status).toBe(201);
    const task = created.body as TaskInfo;
    expect(task.state).toBe("queued");
    expect(provider.calls).toHaveLength(0);

    const started = await post(app, `/api/v1/tasks/${task.id}/start`);
    expect(started.status).toBe(200);
    expect((started.body as TaskInfo).state).toBe("running");

    const detail = await waitForFinish(app, task.id);
    expect(detail.state).toBe("completed");
    expect(detail.answer).toBe("started later");
    await app.close();
  });

  it("rejects invalid transitions with task_invalid_state", async () => {
    const app = await makeApp({}, () => scriptedProvider([assistantText("done")]));
    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "later",
      autoStart: false
    });
    const id = (created.body as TaskInfo).id;

    const pauseQueued = await post(app, `/api/v1/tasks/${id}/pause`);
    expect(pauseQueued.status).toBe(409);
    expect((pauseQueued.body as ApiErrorBody).error.code).toBe("task_invalid_state");

    const resumeQueued = await post(app, `/api/v1/tasks/${id}/resume`);
    expect(resumeQueued.status).toBe(409);
    expect((resumeQueued.body as ApiErrorBody).error.code).toBe("task_invalid_state");

    await post(app, `/api/v1/tasks/${id}/start`);
    await waitForFinish(app, id);

    const startFinished = await post(app, `/api/v1/tasks/${id}/start`);
    expect(startFinished.status).toBe(409);
    expect((startFinished.body as ApiErrorBody).error.code).toBe("task_invalid_state");

    const cancelFinished = await post(app, `/api/v1/tasks/${id}/cancel`);
    expect(cancelFinished.status).toBe(200);
    expect(cancelFinished.body).toMatchObject({ cancelled: false, state: "completed" });
    await app.close();
  });

  it("refuses to pause while waiting for approval, and approval still works", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([
        toolCall("call-1", "write_file", { path: "notes.md", content: "# Notes\n" })
      ]),
      assistantText("done")
    ]);
    const app = await makeApp({}, () => provider);

    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "write notes"
    });
    const id = (created.body as TaskInfo).id;
    const waiting = await waitForState(app, id, "waiting_approval");

    const pause = await post(app, `/api/v1/tasks/${id}/pause`);
    expect(pause.status).toBe(409);
    expect((pause.body as ApiErrorBody).error.code).toBe("task_invalid_state");

    const approvalId = waiting.approvals[0]?.id as string;
    const approved = await post(app, `/api/v1/tasks/${id}/approvals`, {
      approvalId,
      value: "allow"
    });
    expect(approved.status).toBe(200);
    const detail = await waitForFinish(app, id);
    expect(detail.state).toBe("completed");
    await expect(fs.readFile(path.join(root, "demo", "notes.md"), "utf8")).resolves.toBe(
      "# Notes\n"
    );
    await app.close();
  });
});

describe("pause, checkpoint and resume", () => {
  it("pauses at a safe boundary, persists a checkpoint, then resumes without repeating work", async () => {
    const entered = deferred();
    const release = deferred();
    const responder: ScriptedResponder = async (_request, index) => {
      if (index === 0) {
        entered.resolve();
        await release.promise;
        return assistantToolCalls([toolCall("call-1", "read_file", { path: "hello.ts" })]);
      }
      return assistantText("resumed answer");
    };
    const provider = scriptedProvider(responder);
    const app = await makeApp({}, () => provider);

    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "read hello"
    });
    const id = (created.body as TaskInfo).id;
    await entered.promise;
    await waitForState(app, id, "running");

    const pause = await post(app, `/api/v1/tasks/${id}/pause`);
    expect(pause.status).toBe(200);
    expect((pause.body as TaskInfo).state).toBe("pausing");
    release.resolve();

    const paused = await waitForState(app, id, "paused");
    expect(provider.calls).toHaveLength(1);
    expect(paused.progress.phase).toBe("paused");
    expect(paused.steps).toBe(1);
    expect(paused.toolCalls).toBe(1);
    expect(paused.logs.some((entry) => entry.message.includes("paused"))).toBe(true);

    const checkpointFile = path.join(dataDir, "checkpoints", `${id}.json`);
    const checkpoint = JSON.parse(await fs.readFile(checkpointFile, "utf8")) as TaskCheckpoint;
    expect(checkpoint.state).toBe("paused");
    expect(checkpoint.agent.steps).toBe(1);
    expect(checkpoint.agent.messages.some((message) => message.role === "tool")).toBe(true);

    const resumed = await post(app, `/api/v1/tasks/${id}/resume`);
    expect(resumed.status).toBe(200);
    expect((resumed.body as TaskInfo).state).toBe("running");

    const detail = await waitForFinish(app, id);
    expect(detail.state).toBe("completed");
    expect(detail.answer).toBe("resumed answer");
    expect(provider.calls).toHaveLength(2);
    expect(detail.toolCalls).toBe(1);
    expect(detail.steps).toBe(2);
    expect(detail.logs.length).toBeGreaterThan(0);
    expect(detail.usageStats.byModel[0]?.requests).toBe(2);
    expect(detail.usageStats.unreportedRequests).toBe(2);
    expect(detail.usageStats.usageReported).toBe(false);
    await expect(fs.access(checkpointFile)).rejects.toThrow();

    const events = (await app.inject({ method: "GET", url: `/api/v1/tasks/${id}/log` })).json()
      .events as TaskEvent[];
    const types = events.map((event) => event.type);
    for (const expected of [
      "task.created",
      "task.queued",
      "task.progress",
      "task.paused",
      "task.checkpoint",
      "task.resumed",
      "task.log",
      "usage.updated"
    ]) {
      expect(types).toContain(expected);
    }
    const states = events
      .filter((event) => event.type === "task.state")
      .map((event) => event.payload.state);
    expect(states).toEqual(["running", "pausing", "paused", "running", "completed"]);
    await app.close();
  });

  it("redacts credentials before writing a checkpoint file", async () => {
    const secret = "sk-abcdefgh12345678";
    await fs.writeFile(
      path.join(root, "demo", "token.txt"),
      `${secret}
`
    );
    const entered = deferred();
    const release = deferred();
    const provider = scriptedProvider(async (_request, index) => {
      if (index === 0) {
        entered.resolve();
        await release.promise;
        return assistantToolCalls([toolCall("call-1", "read_file", { path: "token.txt" })]);
      }
      return assistantText("unused");
    });
    const app = await makeApp({}, () => provider);
    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "read a token then pause"
    });
    const id = (created.body as TaskInfo).id;
    await entered.promise;
    await waitForState(app, id, "running");
    await post(app, `/api/v1/tasks/${id}/pause`);
    release.resolve();
    await waitForState(app, id, "paused");

    const raw = await fs.readFile(path.join(dataDir, "checkpoints", `${id}.json`), "utf8");
    expect(raw).not.toContain(secret);
    expect(raw).toContain("[redacted]");
    await app.close();
  });

  it("does not return 409 when the boundary pause races with a slow pause state write", async () => {
    const entered = deferred();
    const release = deferred();
    const provider = scriptedProvider(async (_request, index) => {
      if (index === 0) {
        entered.resolve();
        await release.promise;
        return assistantToolCalls([toolCall("call-1", "read_file", { path: "hello.ts" })]);
      }
      return assistantText("resumed after race");
    });
    const app = await makeApp({}, () => provider);
    const originalUpdate = Store.prototype.updateTask;
    let delayed = false;
    const storeEntered = deferred();
    const storeRelease = deferred();
    const updateSpy = vi.spyOn(Store.prototype, "updateTask").mockImplementation(async function (
      this: Store,
      id: string,
      patch: Partial<TaskInfo>
    ): Promise<TaskInfo | undefined> {
      if (!delayed && patch.pauseRequested === true) {
        delayed = true;
        storeEntered.resolve();
        await storeRelease.promise;
      }
      return originalUpdate.call(this, id, patch);
    });
    try {
      const created = await post(app, "/api/v1/tasks", {
        workspaceId: "demo",
        prompt: "slow pause write"
      });
      const id = (created.body as TaskInfo).id;
      await entered.promise;
      await waitForState(app, id, "running");

      // Hold pauseTask inside store.updateTask({ pauseRequested: true }).
      const pausePromise = app.inject({
        method: "POST",
        url: `/api/v1/tasks/${id}/pause`
      });
      await storeEntered.promise;

      // Let the Agent finish its tool call and reach onBoundary while the
      // pause state write is still pending.
      release.resolve();
      await new Promise((resolve) => setTimeout(resolve, 100));

      // The task must still be running from the store's perspective; the
      // boundary pause must wait for pauseTask's lifecycle lock.
      expect((await taskDetail(app, id)).state).toBe("running");

      storeRelease.resolve();
      const pauseResponse = await pausePromise;
      expect(pauseResponse.statusCode).toBe(200);
      expect((pauseResponse.json() as TaskInfo).state).toBe("pausing");

      const paused = await waitForState(app, id, "paused");
      expect(paused.progress.phase).toBe("paused");
      const checkpointFile = path.join(dataDir, "checkpoints", `${id}.json`);
      await expect(fs.access(checkpointFile)).resolves.toBeUndefined();

      const events = (await app.inject({ method: "GET", url: `/api/v1/tasks/${id}/log` })).json()
        .events as TaskEvent[];
      const states = events
        .filter((event) => event.type === "task.state")
        .map((event) => event.payload.state);
      expect(states).toEqual(["running", "pausing", "paused"]);

      // A new pause request on an already paused task is still rejected and
      // must not corrupt the paused state or its checkpoint.
      const secondPause = await post(app, `/api/v1/tasks/${id}/pause`);
      expect(secondPause.status).toBe(409);
      expect((secondPause.body as ApiErrorBody).error.code).toBe("task_invalid_state");
      expect((await taskDetail(app, id)).state).toBe("paused");
      await expect(fs.access(checkpointFile)).resolves.toBeUndefined();

      const resumed = await post(app, `/api/v1/tasks/${id}/resume`);
      expect(resumed.status).toBe(200);
      const detail = await waitForFinish(app, id);
      expect(detail.state).toBe("completed");
      expect(detail.answer).toBe("resumed after race");
    } finally {
      updateSpy.mockRestore();
      await app.close();
    }
  });

  it("uses the latest Prompt when resuming while keeping the redacted history", async () => {
    const entered = deferred();
    const release = deferred();
    const provider = scriptedProvider(async (_request, index) => {
      if (index === 0) {
        entered.resolve();
        await release.promise;
        return assistantToolCalls([toolCall("call-1", "read_file", { path: "hello.ts" })]);
      }
      return assistantText("done with new prompt");
    });
    const app = await makeApp({}, () => provider);

    const promptResponse = await post(app, "/api/v1/config/prompts", {
      name: "Resume prompt",
      template: "V1 SYSTEM for {{task}}"
    });
    expect(promptResponse.status).toBe(201);
    const promptId = (promptResponse.body as { id: string }).id;
    const agentResponse = await post(app, "/api/v1/config/agents", {
      name: "Resume agent",
      promptId,
      enabled: true
    });
    expect(agentResponse.status).toBe(201);
    const agentId = (agentResponse.body as { id: string }).id;

    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "inspect hello",
      agentId
    });
    const id = (created.body as TaskInfo).id;
    await entered.promise;
    await waitForState(app, id, "running");
    const pause = await post(app, `/api/v1/tasks/${id}/pause`);
    expect(pause.status).toBe(200);
    release.resolve();
    await waitForState(app, id, "paused");

    const checkpointFile = path.join(dataDir, "checkpoints", `${id}.json`);
    const before = JSON.parse(await fs.readFile(checkpointFile, "utf8")) as TaskCheckpoint;
    expect(before.agent.messages[0]).toEqual({
      role: "system",
      content: "V1 SYSTEM for inspect hello"
    });

    const updated = await app.inject({
      method: "PUT",
      url: `/api/v1/config/prompts/${promptId}`,
      payload: { name: "Resume prompt", template: "V2 SYSTEM for {{task}}" }
    });
    expect(updated.statusCode).toBe(200);

    const resumed = await post(app, `/api/v1/tasks/${id}/resume`);
    expect(resumed.status).toBe(200);
    const detail = await waitForFinish(app, id);
    expect(detail.state).toBe("completed");
    expect(detail.answer).toBe("done with new prompt");
    expect(provider.calls).toHaveLength(2);

    const restoredMessages = provider.calls[1]?.messages ?? [];
    expect(restoredMessages.filter((message) => message.role === "system")).toEqual([
      { role: "system", content: "V2 SYSTEM for inspect hello" }
    ]);
    expect(restoredMessages[0]).toEqual({
      role: "system",
      content: "V2 SYSTEM for inspect hello"
    });
    expect(
      restoredMessages.some(
        (message) => message.role === "user" && message.content === "inspect hello"
      )
    ).toBe(true);
    expect(
      restoredMessages.some(
        (message) => message.role === "tool" && message.tool_call_id === "call-1"
      )
    ).toBe(true);
    expect(restoredMessages.some((message) => message.content?.includes("V1 SYSTEM"))).toBe(false);
    await app.close();
  });

  it("keeps a paused task across restart and resumes it from the checkpoint", async () => {
    const entered = deferred();
    const release = deferred();
    const firstProvider = scriptedProvider(async (_request, index) => {
      if (index === 0) {
        entered.resolve();
        await release.promise;
        return assistantToolCalls([toolCall("call-1", "read_file", { path: "hello.ts" })]);
      }
      return assistantText("should not be called in the first process");
    });
    const first = await makeApp({}, () => firstProvider);

    const created = await post(first, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "survive restart"
    });
    const id = (created.body as TaskInfo).id;
    await entered.promise;
    await waitForState(first, id, "running");
    await post(first, `/api/v1/tasks/${id}/pause`);
    release.resolve();
    await waitForState(first, id, "paused");
    await first.close();

    const secondProvider = scriptedProvider([assistantText("resumed after restart")]);
    const second = await makeApp({}, () => secondProvider);
    const before = await taskDetail(second, id);
    expect(before.state).toBe("paused");

    const resumed = await post(second, `/api/v1/tasks/${id}/resume`);
    expect(resumed.status).toBe(200);
    const detail = await waitForFinish(second, id);
    expect(detail.state).toBe("completed");
    expect(detail.answer).toBe("resumed after restart");
    expect(secondProvider.calls).toHaveLength(1);
    expect(secondProvider.calls[0]?.messages.some((message) => message.role === "tool")).toBe(true);
    expect(detail.toolCalls).toBe(1);
    await expect(fs.access(path.join(dataDir, "checkpoints", `${id}.json`))).rejects.toThrow();
    await second.close();
  });

  it("cancels a paused task and removes its checkpoint", async () => {
    const entered = deferred();
    const release = deferred();
    const provider = scriptedProvider(async (_request, index) => {
      if (index === 0) {
        entered.resolve();
        await release.promise;
        return assistantToolCalls([toolCall("call-1", "read_file", { path: "hello.ts" })]);
      }
      return assistantText("unused");
    });
    const app = await makeApp({}, () => provider);

    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "cancel paused"
    });
    const id = (created.body as TaskInfo).id;
    await entered.promise;
    await waitForState(app, id, "running");
    await post(app, `/api/v1/tasks/${id}/pause`);
    release.resolve();
    await waitForState(app, id, "paused");

    const cancelled = await post(app, `/api/v1/tasks/${id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ cancelled: true, state: "cancelled" });
    await expect(fs.access(path.join(dataDir, "checkpoints", `${id}.json`))).rejects.toThrow();
    await app.close();
  });

  it("reports a damaged or missing checkpoint as task_checkpoint_invalid", async () => {
    const app = await makeApp({}, () => scriptedProvider([assistantText("done")]));
    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "no checkpoint",
      autoStart: false
    });
    const id = (created.body as TaskInfo).id;
    const storeFile = path.join(dataDir, "store.json");
    const saved = JSON.parse(await fs.readFile(storeFile, "utf8")) as {
      tasks: Array<{ id: string; state: string }>;
    };
    const row = saved.tasks.find((task) => task.id === id);
    if (row) row.state = "paused";
    await fs.writeFile(storeFile, JSON.stringify(saved, null, 2));
    await app.close();

    const second = await makeApp({}, () => scriptedProvider([assistantText("done")]));
    const resumed = await post(second, `/api/v1/tasks/${id}/resume`);
    expect(resumed.status).toBe(409);
    expect((resumed.body as ApiErrorBody).error.code).toBe("task_checkpoint_invalid");
    await second.close();
  });
});

describe("timeouts, provider gateway and usage", () => {
  it("stops a task when its wall-clock budget expires", async () => {
    const provider: ModelProvider = {
      kind: "test",
      model: "slow-model",
      complete: (request) =>
        new Promise((_resolve, reject) => {
          request.signal?.addEventListener(
            "abort",
            () => reject(new HarnessError("provider_aborted", "aborted")),
            { once: true }
          );
        })
    };
    const app = await makeApp({}, () => provider);

    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "time out",
      options: { maxWallClockMs: 1000 }
    });
    const id = (created.body as TaskInfo).id;
    const finished = await waitForFinish(app, id);
    expect(finished.state).toBe("timed_out");
    expect(finished.stopReason).toContain("wall-clock");
    await app.close();
  }, 10_000);

  it("tracks reported usage and never invents tokens for unreported requests", async () => {
    const reported = scriptedProvider([
      {
        ...assistantText("reported"),
        usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 }
      }
    ]);
    const app = await makeApp({}, () => reported);
    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "usage"
    });
    const detail = await waitForFinish(app, (created.body as TaskInfo).id);
    expect(detail.usage).toEqual({ inputTokens: 12, outputTokens: 8, totalTokens: 20 });
    expect(detail.usageStats).toMatchObject({
      inputTokens: 12,
      outputTokens: 8,
      totalTokens: 20,
      modelRequests: 1,
      unreportedRequests: 0,
      usageReported: true
    });
    expect(detail.usageStats.byModel[0]).toMatchObject({
      modelId: expect.any(String),
      providerKind: "mock",
      requests: 1
    });
    await app.close();

    const unreported = scriptedProvider([assistantText("no usage")]);
    const second = await makeApp({}, () => unreported);
    const secondTask = await post(second, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "no usage"
    });
    const secondDetail = await waitForFinish(second, (secondTask.body as TaskInfo).id);
    expect(secondDetail.usage).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0 });
    expect(secondDetail.usageStats).toMatchObject({
      totalTokens: 0,
      modelRequests: 1,
      unreportedRequests: 1,
      usageReported: false
    });
    await second.close();
  });

  it("redacts credentials from task execution logs", async () => {
    const secret = "sk-abcdefgh12345678";
    const provider: ModelProvider = {
      kind: "test",
      model: "failing-model",
      complete: async () => {
        throw new HarnessError("provider_upstream", `upstream failed with ${secret}`);
      }
    };
    const app = await makeApp({}, () => provider);
    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "fail"
    });
    const id = (created.body as TaskInfo).id;
    const detail = await waitForFinish(app, id);
    expect(detail.state).toBe("failed");
    expect(detail.logs.some((entry) => entry.message.includes("[redacted]"))).toBe(true);
    for (const entry of detail.logs) expect(entry.message).not.toContain(secret);
    await app.close();
  });

  it("normalizes provider timeout, cancellation and errors in ProviderGateway", async () => {
    const hanging: ModelProvider = {
      kind: "test",
      model: "hang",
      complete: () => new Promise(() => undefined)
    };
    const timeoutGateway = new ProviderGateway(hanging, { timeoutMs: 25 });
    await expect(timeoutGateway.complete({ messages: [], tools: [] })).rejects.toMatchObject({
      code: "provider_timeout"
    });

    const controller = new AbortController();
    const abortGateway = new ProviderGateway(hanging, { timeoutMs: 5_000 });
    const pending = abortGateway.complete({ messages: [], tools: [], signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "provider_aborted" });

    const failing: ModelProvider = {
      kind: "test",
      model: "fail",
      complete: async () => {
        throw new Error("socket closed");
      }
    };
    const errorGateway = new ProviderGateway(failing, { timeoutMs: 1_000 });
    await expect(errorGateway.complete({ messages: [], tools: [] })).rejects.toMatchObject({
      code: "provider_upstream",
      message: "socket closed"
    });

    const rateLimited: ModelProvider = {
      kind: "test",
      model: "limit",
      complete: async () => {
        throw new HarnessError("provider_rate_limited", "slow down", { retryable: true });
      }
    };
    const passthrough = new ProviderGateway(rateLimited, { timeoutMs: 1_000 });
    await expect(passthrough.complete({ messages: [], tools: [] })).rejects.toMatchObject({
      code: "provider_rate_limited",
      retryable: true
    });
  });
});

describe("pause-aware wall-clock deadline and lifecycle helpers", () => {
  it("does not count paused time against the wall-clock budget", async () => {
    const entered = deferred();
    const release = deferred();
    const provider = scriptedProvider(async (_request, index) => {
      if (index === 0) {
        entered.resolve();
        await release.promise;
        return assistantToolCalls([toolCall("call-1", "read_file", { path: "hello.ts" })]);
      }
      return assistantText("finished after a long pause");
    });
    const app = await makeApp({}, () => provider);
    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "paused longer than the deadline",
      options: { maxWallClockMs: 1000 }
    });
    const id = (created.body as TaskInfo).id;
    await entered.promise;
    await waitForState(app, id, "running");
    await post(app, `/api/v1/tasks/${id}/pause`);
    release.resolve();
    await waitForState(app, id, "paused");

    // Sleep longer than the entire wall-clock budget while paused.
    await new Promise((resolve) => setTimeout(resolve, 1_150));
    expect((await taskDetail(app, id)).state).toBe("paused");

    await post(app, `/api/v1/tasks/${id}/resume`);
    const detail = await waitForFinish(app, id);
    expect(detail.state).toBe("completed");
    expect(detail.answer).toBe("finished after a long pause");
    await app.close();
  }, 10_000);

  it("cancels a queued task without starting it", async () => {
    const provider = scriptedProvider([assistantText("never")]);
    const app = await makeApp({}, () => provider);
    const created = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "queued cancel",
      autoStart: false
    });
    const id = (created.body as TaskInfo).id;
    const cancelled = await post(app, `/api/v1/tasks/${id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ cancelled: true, state: "cancelled" });
    expect(provider.calls).toHaveLength(0);
    const detail = await taskDetail(app, id);
    expect(detail.state).toBe("cancelled");
    expect(detail.stopReason).toContain("cancelled");
    await app.close();
  });

  it("enforces the lifecycle transition table", () => {
    expect(canTransition("queued", "running")).toBe(true);
    expect(canTransition("queued", "paused")).toBe(false);
    expect(canTransition("running", "pausing")).toBe(true);
    expect(canTransition("pausing", "paused")).toBe(true);
    expect(canTransition("paused", "running")).toBe(true);
    expect(canTransition("paused", "pausing")).toBe(false);
    expect(canTransition("completed", "running")).toBe(false);
    expect(canTransition("cancelled", "running")).toBe(false);
  });
});

describe("runtime tool and provider helpers", () => {
  it("normalizes tool results and preserves validation in the instrumented registry", async () => {
    const normalizedFailure = normalizeToolExecutionResult({
      ok: false,
      output: 3 as unknown as string
    });
    expect(normalizedFailure).toEqual({
      ok: false,
      output: "",
      truncated: false,
      error: { code: "tool_failed", message: "The tool reported a failure." }
    });

    const normalizedSuccess = normalizeToolExecutionResult({
      ok: true,
      output: "text",
      truncated: true,
      changes: [
        {
          path: "a.txt",
          changeType: "created",
          bytesBefore: 0,
          bytesAfter: 4,
          before: null,
          after: "text",
          truncated: false
        }
      ]
    });
    expect(normalizedSuccess).toMatchObject({ ok: true, output: "text", truncated: true });
    expect(normalizedSuccess.changes).toHaveLength(1);

    const events: string[] = [];
    const registry = new ToolRegistry();
    registry.register(
      stubTool("echo", async (input) => ok(JSON.stringify(input)), {
        validate: (input) => {
          if (typeof input !== "object" || input === null) {
            throw new HarnessError("tool_invalid_input", "object required");
          }
          return input;
        }
      })
    );
    const wrapped = instrumentToolRegistry(registry, {
      started: (name) => events.push(`start:${name}`),
      finished: (name, outcome) => events.push(`end:${name}:${outcome.ok}`)
    });
    const tool = wrapped.get("echo");
    expect(tool).toBeDefined();
    expect(() => tool!.validate("bad")).toThrow(HarnessError);
    const result = await tool!.execute({ value: 1 }, testContext());
    expect(result).toEqual({ ok: true, output: '{"value":1}', truncated: false });
    expect(events).toEqual(["start:echo", "end:echo:true"]);
  });

  it("normalizes streaming provider cancellation and passes events through", async () => {
    const streaming: ModelProvider = {
      kind: "stream-test",
      model: "stream-model",
      complete: async () => ({
        message: { role: "assistant", content: "unused" },
        finishReason: "stop"
      }),
      async *stream() {
        yield { type: "text", delta: "hello" };
        yield { type: "finish", finishReason: "stop" };
      }
    };
    const gateway = new ProviderGateway(streaming, { timeoutMs: 1_000 });
    expect(gateway.stream).toBeDefined();
    const events = [];
    for await (const event of gateway.stream!({ messages: [], tools: [] })) events.push(event);
    expect(events.map((event) => event.type)).toEqual(["text", "finish"]);

    const controller = new AbortController();
    const hangingStream: ModelProvider = {
      kind: "stream-test",
      model: "hang",
      complete: async () => ({ message: { role: "assistant", content: "" }, finishReason: "stop" }),
      async *stream() {
        yield { type: "text", delta: "first" };
        await new Promise<void>((resolve) => {
          controller.signal.addEventListener("abort", () => resolve(), { once: true });
        });
        if (controller.signal.aborted) throw new Error("aborted by caller");
      }
    };
    const abortGateway = new ProviderGateway(hangingStream, { timeoutMs: 5_000 });
    const iterator = abortGateway.stream!({ messages: [], tools: [], signal: controller.signal })[
      Symbol.asyncIterator
    ]();
    const first = await iterator.next();
    expect(first.value).toEqual({ type: "text", delta: "first" });
    controller.abort();
    await expect(iterator.next()).rejects.toMatchObject({ code: "provider_aborted" });
  });
});

describe("CheckpointStore", () => {
  function sampleCheckpoint(taskId: string): TaskCheckpoint {
    return {
      version: 1,
      taskId,
      savedAt: Date.now(),
      state: "paused",
      agent: {
        messages: [{ role: "user", content: "hi" }],
        steps: 1,
        toolCalls: 0,
        modelRequests: 1,
        totalTokens: 0,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        usageReportedRequests: 0,
        toolCallRecords: [],
        changes: [],
        answer: "",
        finishReason: "tool_calls",
        activeElapsedMs: 10
      },
      progress: {
        phase: "paused",
        percent: 20,
        currentStep: 1,
        maxSteps: 8,
        toolCalls: 0,
        modelRequests: 1,
        updatedAt: Date.now()
      },
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        steps: 1,
        modelRequests: 1,
        toolCalls: 0,
        unreportedRequests: 1,
        usageReported: false,
        byModel: []
      }
    };
  }

  it("round-trips a checkpoint atomically and rejects malformed files", async () => {
    const dir = await makeTempDir("harness-checkpoint-");
    const store = new CheckpointStore(dir);
    const checkpoint = sampleCheckpoint("task-1");
    await store.save("task-1", checkpoint);
    expect(await store.load("task-1")).toEqual(checkpoint);

    const file = path.join(dir, "checkpoints", "task-1.json");
    await fs.writeFile(file, "{ broken", "utf8");
    await expect(store.load("task-1")).rejects.toMatchObject({
      code: "task_checkpoint_invalid"
    });

    await fs.writeFile(file, JSON.stringify({ ...checkpoint, taskId: "other" }), "utf8");
    await expect(store.load("task-1")).rejects.toMatchObject({
      code: "task_checkpoint_invalid"
    });

    await expect(store.load("../escape")).rejects.toMatchObject({
      code: "task_checkpoint_invalid"
    });
    await store.remove("task-1");
    expect(await store.load("task-1")).toBeNull();
    await removeDir(dir);
  });
});
