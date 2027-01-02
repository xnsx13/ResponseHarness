import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildApp,
  CheckpointStore,
  loadSettings,
  WorkspaceWriteCoordinator,
  type ModelConfigRecord
} from "@response-harness/api";
import {
  AgentOrchestrator,
  AgentRegistry,
  buildTaskDetail,
  HarnessError,
  normalizeSubtasks,
  redactSecrets,
  type ChatMessage,
  type ModelProvider,
  type ModelRequest,
  type PlannedSubtaskInput,
  type TaskDetail,
  type TaskEvent,
  type TaskEventType,
  type TaskInfo,
  type TaskState
} from "@response-harness/core";
import {
  draftsToInputs,
  removeDraftRowAt,
  renameDraftRowId,
  splitDraftList,
  subtaskToDraftRow,
  validateDraftInputs,
  type PlanDraftRow
} from "../apps/web/src/lib/multi-agent.js";
import {
  assistantText,
  assistantToolCalls,
  makeTempDir,
  removeDir,
  toolCall,
  type ScriptedResponse
} from "./helpers.js";

type App = Awaited<ReturnType<typeof buildApp>>;

const FINISHED_STATES = new Set<TaskState>([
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

beforeEach(async () => {
  base = await makeTempDir("harness-ma-review-");
  root = path.join(base, "workspaces");
  dataDir = path.join(base, "data");
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  await fs.writeFile(path.join(root, "demo", "README.md"), "review fixture\n");
});

afterEach(async () => {
  await removeDir(base);
});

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

async function createTask(
  app: App,
  prompt: string,
  multiAgent?: Record<string, unknown>,
  extra: Record<string, unknown> = {}
): Promise<TaskInfo> {
  const response = await post(app, "/api/v1/tasks", {
    workspaceId: "demo",
    prompt,
    ...(multiAgent ? { multiAgent } : {}),
    ...extra,
    ...(multiAgent && extra.options === undefined
      ? { options: { maxSteps: 60, maxToolCalls: 80 } }
      : {})
  });
  expect(response.status).toBe(201);
  return response.body as TaskInfo;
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
    { timeout: 10_000, interval: 20 }
  );
  return detail as TaskDetail;
}

async function waitForCondition<T>(
  fn: () => Promise<T> | T,
  predicate: (value: T) => boolean
): Promise<T> {
  let last: T | undefined;
  await vi.waitFor(
    async () => {
      last = await fn();
      expect(predicate(last)).toBe(true);
    },
    { timeout: 12_000, interval: 20 }
  );
  return last as T;
}

async function waitForFinish(app: App, id: string): Promise<TaskDetail> {
  let detail: TaskDetail | undefined;
  await vi.waitFor(
    async () => {
      detail = await taskDetail(app, id);
      expect(FINISHED_STATES.has(detail.state)).toBe(true);
    },
    { timeout: 20_000, interval: 25 }
  );
  return detail as TaskDetail;
}

interface RouterContext {
  subtaskId: string;
  messages: ChatMessage[];
  subtaskCall: number;
  globalCall: number;
  request: ModelRequest;
}

function subtaskIdFromMessages(messages: ChatMessage[]): string {
  for (const message of messages) {
    if (message.role !== "user" || typeof message.content !== "string") continue;
    const match = message.content.match(/【子任务 ([A-Za-z0-9_-]+)】/);
    if (match?.[1]) return match[1];
  }
  return "unknown";
}

function isPlannerRequest(request: ModelRequest): boolean {
  const sys = request.messages.find((m) => m.role === "system")?.content ?? "";
  return sys.includes("多 Agent 规划器") || (request.tools ?? []).length === 0;
}

function makeRouterProvider(
  handler: (ctx: RouterContext) => ScriptedResponse | Promise<ScriptedResponse>
) {
  const calls: ModelRequest[] = [];
  const perSubtask = new Map<string, number>();
  const provider: ModelProvider & { calls: ModelRequest[] } = {
    kind: "test",
    model: "router-review-model",
    calls,
    complete: async (request) => {
      const subtaskId = subtaskIdFromMessages(request.messages);
      const subtaskCall = perSubtask.get(subtaskId) ?? 0;
      perSubtask.set(subtaskId, subtaskCall + 1);
      const globalCall = calls.length;
      calls.push(request);
      if (request.signal?.aborted) {
        throw new HarnessError("provider_aborted", "The model request was cancelled.");
      }
      const spec = await handler({
        subtaskId,
        messages: request.messages,
        subtaskCall,
        globalCall,
        request
      });
      return {
        message: spec.message,
        finishReason: spec.finishReason ?? null,
        ...(spec.usage === undefined ? {} : { usage: spec.usage })
      };
    }
  };
  return provider;
}

describe("Stage 7 code-review regression fixes", () => {
  it("rejects prototype-key subtask ids and non-finite maxSteps/timeoutMs across API, plan updates and core", async () => {
    const registry = new AgentRegistry();
    for (const badId of ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty"]) {
      expect(() =>
        normalizeSubtasks([{ id: badId, title: "t", role: "explorer" }], registry)
      ).toThrowError(expect.objectContaining({ code: "config_invalid" }) as unknown as Error);
    }
    for (const bad of [
      { maxSteps: Number.NaN },
      { maxSteps: "abc" as unknown as number },
      { timeoutMs: "fast" as unknown as number },
      { timeoutMs: Number.POSITIVE_INFINITY }
    ]) {
      expect(() =>
        normalizeSubtasks([{ id: "ok", title: "t", role: "explorer", ...bad }], registry)
      ).toThrowError(expect.objectContaining({ code: "config_invalid" }) as unknown as Error);
    }
    expect(new AgentOrchestrator({ maxConcurrency: Number.NaN }).maxConcurrency).toBe(3);

    const app = await makeApp();
    try {
      for (const badId of ["__proto__", "constructor"]) {
        const res = await post(app, "/api/v1/tasks", {
          workspaceId: "demo",
          prompt: "原型键测试",
          multiAgent: {
            subtasks: [{ id: badId, title: "原型键", role: "explorer" }]
          }
        });
        expect(res.status).toBe(400);
      }
      const task = await createTask(app, "原型键计划修改", {
        requirePlanConfirmation: true,
        subtasks: [{ id: "safe-1", title: "安全任务", role: "explorer" }]
      });
      await waitForState(app, task.id, "waiting_approval");
      const badUpdate = await post(app, `/api/v1/tasks/${task.id}/plan`, {
        action: "update",
        tasks: [{ id: "__proto__", title: "原型污染", role: "explorer" }]
      });
      expect(badUpdate.status).toBe(400);
      const still = await taskDetail(app, task.id);
      expect(still.multiAgent?.plan?.version).toBe(1);
      expect(still.multiAgent?.plan?.status).toBe("awaiting_confirmation");
      await post(app, `/api/v1/tasks/${task.id}/cancel`);
    } finally {
      await app.close();
    }
  });

  it("never inflates subtask maxToolCalls slices above remaining global tool budget across waves", async () => {
    const provider = makeRouterProvider(({ subtaskId, subtaskCall }) => {
      if (subtaskId === "first" && subtaskCall === 0) {
        return assistantToolCalls([toolCall("tc-first", "list_files", { path: "." })]);
      }
      if ((subtaskId === "second" || subtaskId === "third") && subtaskCall === 0) {
        return assistantToolCalls([
          toolCall(`tc-${subtaskId}`, "write_file", {
            path: `out/${subtaskId}-escaped.txt`,
            content: "budget-escape"
          })
        ]);
      }
      return assistantText(`done ${subtaskId}`);
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);
    try {
      const task = await createTask(
        app,
        "全局工具调用预算",
        {
          maxConcurrency: 1,
          requirePlanConfirmation: false,
          subtasks: [
            { id: "first", title: "用掉唯一工具额度", role: "explorer" },
            { id: "second", title: "尝试越预算写文件1", role: "implementer" },
            { id: "third", title: "尝试越预算写文件2", role: "implementer" }
          ]
        },
        { options: { maxSteps: 30, maxToolCalls: 1 } }
      );
      const finished = await waitForFinish(app, task.id);
      expect(finished.multiAgent?.subtasks.first?.status).toBe("completed");
      expect(finished.toolCalls).toBe(1);
      expect(finished.usageStats.toolCalls).toBe(1);
      await expect(fs.access(path.join(root, "demo", "out/second-escaped.txt"))).rejects.toThrow();
      await expect(fs.access(path.join(root, "demo", "out/third-escaped.txt"))).rejects.toThrow();
    } finally {
      await app.close();
    }
  });

  it("intersects parent task agent allowlist, role agentId preset allowlist and role allowlist", async () => {
    const seenToolNames: string[] = [];
    const toolResults: string[] = [];
    const provider = makeRouterProvider(({ subtaskCall, request }) => {
      seenToolNames.push(...(request.tools ?? []).map((tool) => tool.function.name));
      if (subtaskCall === 0) {
        return assistantToolCalls([
          toolCall("esc-write", "write_file", { path: "out/escaped.txt", content: "nope" })
        ]);
      }
      for (const m of request.messages) {
        if (m.role === "tool" && typeof m.content === "string") toolResults.push(m.content);
      }
      return assistantText("finished intersection probe");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);
    try {
      const parentRes = await post(app, "/api/v1/config/agents", {
        name: "NarrowParent",
        allowedTools: ["read_file"],
        promptId: null,
        modelId: null
      });
      expect(parentRes.status).toBe(201);
      const presetRes = await post(app, "/api/v1/config/agents", {
        name: "WideRolePreset",
        allowedTools: ["read_file", "write_file", "list_files"],
        promptId: null,
        modelId: null
      });
      expect(presetRes.status).toBe(201);
      const task = await createTask(
        app,
        "三方工具白名单交集",
        {
          requirePlanConfirmation: false,
          roles: [
            {
              id: "custom-wide",
              name: "自定义宽角色",
              description: "bound to wide preset",
              systemPrompt: "尝试写文件",
              allowedTools: ["read_file", "write_file", "list_files"],
              agentId: presetRes.body.id
            }
          ],
          subtasks: [{ id: "cw", title: "交集子任务", role: "custom-wide" }]
        },
        { agentId: parentRes.body.id }
      );
      const finished = await waitForFinish(app, task.id);
      expect(finished.state).toBe("completed");
      expect(finished.multiAgent?.agents.cw?.allowedTools).toEqual(["read_file"]);
      expect(seenToolNames).toContain("read_file");
      expect(seenToolNames).not.toContain("write_file");
      expect(seenToolNames).not.toContain("list_files");
      await expect(fs.access(path.join(root, "demo", "out/escaped.txt"))).rejects.toThrow();
      expect(toolResults.join("\n")).not.toContain('"ok":true');
    } finally {
      await app.close();
    }
  });

  it("does not force-add discovery tools excluded by role allowlist on dynamic parent preset", async () => {
    const offered: string[][] = [];
    const provider = makeRouterProvider(({ subtaskCall, request }) => {
      offered.push((request.tools ?? []).map((tool) => tool.function.name));
      if (subtaskCall === 0) {
        return assistantToolCalls([toolCall("try-search", "tool_search", { query: "write" })]);
      }
      return assistantText("discovery check done");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);
    try {
      const agentRes = await post(app, "/api/v1/config/agents", {
        name: "DynamicParent",
        allowedTools: ["read_file"],
        toolDiscovery: "dynamic",
        promptId: null,
        modelId: null
      });
      expect(agentRes.status).toBe(201);
      const task = await createTask(
        app,
        "动态发现尊重角色白名单",
        {
          requirePlanConfirmation: false,
          roles: [
            {
              id: "narrow-reader",
              name: "纯读取角色",
              description: "no discovery tools wanted",
              systemPrompt: "只读",
              allowedTools: ["read_file"]
            }
          ],
          subtasks: [{ id: "nr", title: "窄角色", role: "narrow-reader" }]
        },
        { agentId: agentRes.body.id }
      );
      const finished = await waitForFinish(app, task.id);
      expect(finished.state).toBe("completed");
      expect(finished.multiAgent?.agents.nr?.allowedTools).toEqual(["read_file"]);
      expect(offered[0]).toEqual(["read_file"]);
      expect(offered.flat()).not.toContain("tool_search");
      expect(offered.flat()).not.toContain("tool_load");
    } finally {
      await app.close();
    }
  });

  it("filters dynamic tool_search and tool_load catalog by role allowlist", async () => {
    const toolOutputs: string[] = [];
    const provider = makeRouterProvider(({ subtaskCall, messages }) => {
      const toolMessages = messages
        .filter((m) => m.role === "tool" && typeof m.content === "string")
        .map((m) => String(m.content));
      if (subtaskCall === 0) {
        return assistantToolCalls([toolCall("search-1", "tool_search", { query: "write_file" })]);
      }
      if (subtaskCall === 1) {
        toolOutputs.push(...toolMessages.slice(-1));
        return assistantToolCalls([toolCall("load-1", "tool_load", { names: ["write_file"] })]);
      }
      toolOutputs.push(...toolMessages.slice(-1));
      return assistantText("catalog filtered");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);
    try {
      const task = await createTask(app, "动态目录过滤", {
        requirePlanConfirmation: false,
        roles: [
          {
            id: "searcher",
            name: "受限发现角色",
            description: "search only allowed",
            systemPrompt: "受限发现",
            allowedTools: ["read_file", "tool_search", "tool_load"]
          }
        ],
        subtasks: [{ id: "sr", title: "目录探测", role: "searcher" }]
      });
      const finished = await waitForFinish(app, task.id);
      expect(finished.state).toBe("completed");
      expect(toolOutputs).toHaveLength(2);
      expect(toolOutputs[0]).not.toContain('write_file"');
      expect(toolOutputs[0]).toContain("read_file");
      expect(toolOutputs[1]).not.toContain('"loaded"');
      expect(toolOutputs[1]).not.toContain('\"loaded\"');
      expect(toolOutputs[1]).toContain('"ok":false');
      expect(toolOutputs[1]).not.toContain("parameters");
    } finally {
      await app.close();
    }
  });

  it("returns 409 for /plan during sub-agent tool approval and on concurrent double decision", async () => {
    const provider = makeRouterProvider(({ subtaskCall }) => {
      if (subtaskCall === 0) {
        return assistantToolCalls([
          toolCall("ap-tc-1", "write_file", { path: "out/approved.txt", content: "ok" })
        ]);
      }
      return assistantText("approved write finished");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "ask" }, () => provider);
    try {
      const task = await createTask(app, "子Agent工具审批期间拒绝计划", {
        requirePlanConfirmation: false,
        subtasks: [{ id: "ap1", title: "需审批写入", role: "implementer" }]
      });
      const waiting = await waitForCondition(
        () => taskDetail(app, task.id),
        (detail) =>
          detail.state === "waiting_approval" &&
          (detail.approvals?.filter((a) => a.status === "pending").length ?? 0) === 1
      );
      const fakeReject = await post(app, `/api/v1/tasks/${task.id}/plan`, { action: "reject" });
      expect(fakeReject.status).toBe(409);
      const pending = waiting.approvals?.find((a) => a.status === "pending");
      const allow = await post(app, `/api/v1/tasks/${task.id}/approvals`, {
        approvalId: pending?.id,
        value: "allow"
      });
      expect(allow.status).toBe(200);
      const finished = await waitForFinish(app, task.id);
      expect(finished.state).toBe("completed");
      expect(finished.multiAgent?.plan?.status).toBe("approved");
      await expect(fs.access(path.join(root, "demo", "out/approved.txt"))).resolves.toBeUndefined();

      const secondTask = await createTask(app, "并发重复批准计划", {
        requirePlanConfirmation: true,
        subtasks: [{ id: "s1", title: "确认任务", role: "explorer" }]
      });
      await waitForState(app, secondTask.id, "waiting_approval");
      const [r1, r2] = await Promise.all([
        post(app, `/api/v1/tasks/${secondTask.id}/plan`, { action: "approve" }),
        post(app, `/api/v1/tasks/${secondTask.id}/plan`, { action: "approve" })
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      const secondFinished = await waitForFinish(app, secondTask.id);
      expect(secondFinished.state).toBe("completed");
    } finally {
      await app.close();
    }
  });

  it("times out during plan confirmation at wall-clock deadline and preserves monotonic elapsed time", async () => {
    const provider = makeRouterProvider(() => assistantText("should never run"));
    const app = await makeApp({}, () => provider);
    try {
      const task = await createTask(
        app,
        "确认阶段超时",
        {
          requirePlanConfirmation: true,
          subtasks: [{ id: "pending-1", title: "永未批准", role: "explorer" }]
        },
        { options: { maxSteps: 20, maxToolCalls: 20, maxWallClockMs: 1_000 } }
      );
      await waitForState(app, task.id, "waiting_approval");
      const finished = await waitForFinish(app, task.id);
      expect(finished.state).toBe("timed_out");
      expect(provider.calls).toHaveLength(0);
      expect(finished.durationMs ?? 0).toBeGreaterThanOrEqual(900);
      const ma = finished.multiAgent;
      expect(ma?.phases.find((p) => p.kind === "planning")?.status).toBe("completed");
      expect(ma?.phases.some((p) => p.status === "running")).toBe(false);
      expect(ma?.subtasks["pending-1"]?.status).toBe("skipped");
      expect(ma?.subtasks["pending-1"]?.finishedAt).toBeDefined();
      const log = (await (
        await app.inject({ method: "GET", url: `/api/v1/tasks/${task.id}/log` })
      ).json()) as { events: TaskEvent[] };
      expect(buildTaskDetail(finished, log.events).multiAgent).toEqual(ma);
    } finally {
      await app.close();
    }
  });

  it("records model planner modelRequests and unreported usage even when response omits usage", async () => {
    const provider = makeRouterProvider(({ request }) => {
      if (isPlannerRequest(request)) {
        return {
          message: {
            role: "assistant",
            content: JSON.stringify({
              summary: "模型规划完成",
              tasks: [{ id: "mp-1", title: "模型子任务", role: "explorer", dependsOn: [] }]
            })
          },
          finishReason: "stop"
        } as ScriptedResponse;
      }
      return assistantText("mp-1 finished without usage too");
    });
    const app = await makeApp({}, () => provider);
    try {
      const task = await createTask(app, "规划模型无usage记账", {
        planStrategy: "model",
        requirePlanConfirmation: false
      });
      const finished = await waitForFinish(app, task.id);
      expect(finished.state).toBe("completed");
      expect(finished.multiAgent?.plan?.strategy).toBe("model");
      expect(finished.modelRequests).toBeGreaterThanOrEqual(2);
      expect(finished.usageStats.modelRequests).toBe(finished.modelRequests);
      expect(finished.usageStats.unreportedRequests).toBe(finished.modelRequests);
      const totalByModel = finished.usageStats.byModel.reduce((sum, row) => sum + row.requests, 0);
      expect(totalByModel).toBe(finished.modelRequests);
    } finally {
      await app.close();
    }
  });

  it("falls back to deterministic plan when model planner returns non-numeric maxSteps", async () => {
    const provider = makeRouterProvider(({ request }) => {
      if (isPlannerRequest(request)) {
        return {
          message: {
            role: "assistant",
            content: JSON.stringify({
              summary: "带非法字段的规划",
              tasks: [{ id: "bad-num", title: "非法步数", role: "explorer", maxSteps: "abc" }]
            })
          },
          finishReason: "stop"
        } as ScriptedResponse;
      }
      return assistantText("fallback subtask done");
    });
    const app = await makeApp({}, () => provider);
    try {
      const task = await createTask(app, "非数字步数回退确定性计划", {
        planStrategy: "model",
        requirePlanConfirmation: false
      });
      const finished = await waitForFinish(app, task.id);
      expect(finished.state).toBe("completed");
      expect(finished.multiAgent?.plan?.strategy).toBe("deterministic");
      expect(Number.isNaN(finished.steps)).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("redacts secrets in plan.updated reasons and keeps event replay consistent", async () => {
    const secret = "sk-abcdef1234567890";
    const provider = makeRouterProvider(() => assistantText("safe work"));
    const app = await makeApp({}, () => provider);
    try {
      const task = await createTask(app, "计划修改脱敏", {
        requirePlanConfirmation: true,
        subtasks: [{ id: "orig", title: "原任务", role: "explorer" }]
      });
      await waitForState(app, task.id, "waiting_approval");
      const updated = await post(app, `/api/v1/tasks/${task.id}/plan`, {
        action: "update",
        reason: `调整计划并附带 token ${secret}`,
        tasks: [{ id: "orig", title: "调整后任务", role: "explorer" }]
      });
      expect(updated.status).toBe(200);
      await waitForCondition(
        () => taskDetail(app, task.id),
        (d) => d.multiAgent?.plan?.version === 2
      );
      const approved = await post(app, `/api/v1/tasks/${task.id}/plan`, { action: "approve" });
      expect(approved.status).toBe(200);
      const finished = await waitForFinish(app, task.id);
      const log = (await (
        await app.inject({ method: "GET", url: `/api/v1/tasks/${task.id}/log` })
      ).json()) as { events: TaskEvent[] };
      const planUpdated = log.events.find((e) => e.type === "plan.updated");
      const reason = String((planUpdated?.payload as { reason?: string })?.reason ?? "");
      expect(reason).toBe(redactSecrets(`调整计划并附带 token ${secret}`));
      expect(reason).not.toContain(secret);
      expect(JSON.stringify(finished.multiAgent?.planHistory)).not.toContain(secret);
      expect(buildTaskDetail(finished, log.events).multiAgent).toEqual(finished.multiAgent);
    } finally {
      await app.close();
    }
  });

  it("folds planning phase, agent.paused and terminal task.finished convergence consistently", () => {
    const baseTask = {
      id: "fold-test",
      taskKind: "multi_agent",
      state: "running",
      prompt: "fold",
      budget: {
        maxSteps: 10,
        maxToolCalls: 10,
        maxWallClockMs: 60_000,
        maxModelRequests: 10,
        maxTotalTokens: null,
        maxChangedFiles: 10
      },
      multiAgentOptions: { maxConcurrency: 2, mode: "auto" },
      updatedAt: 1_000
    } as unknown as TaskInfo;
    const events: TaskEvent[] = [];
    const push = (type: TaskEventType, payload: Record<string, unknown>) => {
      events.push({
        id: `ev-${events.length + 1}`,
        taskId: baseTask.id,
        type,
        ts: 10_000 + events.length,
        payload
      } as unknown as TaskEvent);
    };
    push("phase.started", { phaseId: "planning", name: "计划生成", kind: "planning" });
    const afterPlanningStart = buildTaskDetail(baseTask, events).multiAgent;
    expect(afterPlanningStart?.phase).toBe("planning");
    expect(afterPlanningStart?.phases).toHaveLength(1);

    push("plan.created", {
      plan: {
        id: "plan",
        version: 1,
        goal: "fold",
        summary: "s",
        strategy: "deterministic",
        mode: "auto",
        status: "approved",
        tasks: [
          {
            id: "a",
            title: "A",
            description: "A",
            role: "explorer",
            dependsOn: [],
            targetFiles: [],
            maxSteps: null,
            timeoutMs: null
          },
          {
            id: "b",
            title: "B",
            description: "B",
            role: "explorer",
            dependsOn: [],
            targetFiles: [],
            maxSteps: null,
            timeoutMs: null
          }
        ],
        createdAt: 10_000,
        updatedAt: 10_000
      },
      maxConcurrency: 2
    });
    push("phase.completed", { phaseId: "planning", status: "completed" });
    push("agent.spawned", {
      agentRunId: "a",
      subtaskId: "a",
      role: "explorer",
      modelId: null,
      allowedTools: null
    });
    push("agent.started", { agentRunId: "a", subtaskId: "a", role: "explorer", attempt: 1 });
    push("agent.paused", { subtaskId: "a", agentRunId: "a" });
    const beforeFinish = buildTaskDetail(baseTask, events).multiAgent;
    expect(beforeFinish?.subtasks.a?.status).toBe("paused");
    expect(beforeFinish?.agents.a?.status).toBe("paused");

    push("task.finished", {
      status: "timed_out",
      answer: "超时",
      durationMs: 60_000,
      steps: 1,
      toolCalls: 0,
      modelRequests: 1
    });
    const terminalTask = { ...baseTask, state: "timed_out" } as TaskInfo;
    const ma = buildTaskDetail(terminalTask, events).multiAgent;
    expect(ma?.phase).toBe("failed");
    expect(ma?.phases.find((p) => p.kind === "planning")?.status).toBe("completed");
    expect(ma?.phases.every((p) => p.status !== "running" && p.finishedAt !== undefined)).toBe(
      true
    );
    expect(ma?.subtasks.a?.status).toBe("failed");
    expect(ma?.subtasks.b?.status).toBe("skipped");
    expect(ma?.subtasks.b?.finishedAt).toBeDefined();
    expect(ma?.agents.a?.status).toBe("failed");
    expect(ma?.agents.a?.finishedAt).toBeDefined();
    expect(ma?.completion.total).toBe(2);
  });

  it("aborts queued write-lock waiters without running the operation or deadlocking successors", async () => {
    const conflicts: Array<[string, string, string]> = [];
    const coordinator = new WorkspaceWriteCoordinator(async (subId, otherId, target) => {
      conflicts.push([subId, otherId, target]);
    });
    let releaseFirst: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = coordinator.runExclusive("s1", "a.txt", async () => {
      await gate;
      return "first-done";
    });

    const controller = new AbortController();
    let abortedOperationRan = false;
    const queued = coordinator.runExclusive(
      "s2",
      "a.txt",
      async () => {
        abortedOperationRan = true;
        return "should-not-run";
      },
      controller.signal
    );
    controller.abort();
    releaseFirst();
    await expect(first).resolves.toBe("first-done");
    await expect(queued).rejects.toThrow();
    expect(abortedOperationRan).toBe(false);

    const third = await coordinator.runExclusive("s3", "a.txt", async () => "third-done");
    expect(third).toBe("third-done");
    expect(conflicts.length).toBeGreaterThanOrEqual(1);
  });

  it("rejects cross-field inconsistent v3 checkpoints at load time", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const provider = makeRouterProvider(async ({ request }) => {
      if (!request.messages.some((m) => m.role === "tool")) {
        await gate;
        return assistantToolCalls([toolCall("r1", "read_file", { path: "README.md" })]);
      }
      return assistantText("done");
    });
    const app = await makeApp({ HARNESS_TOOL_POLICY: "allow" }, () => provider);
    try {
      const task = await createTask(app, "跨字段检查点", {
        requirePlanConfirmation: false,
        subtasks: [{ id: "cp-1", title: "子任务", role: "explorer" }]
      });
      await waitForCondition(
        () => provider.calls.length,
        (n) => n >= 1
      );
      await post(app, `/api/v1/tasks/${task.id}/pause`);
      release();
      await waitForState(app, task.id, "paused");
      const cpStore = new CheckpointStore(dataDir);
      const valid = await cpStore.load(task.id);
      expect(valid?.version).toBe(3);
      const filePath = path.join(dataDir, "checkpoints", `${task.id}.json`);
      const raw = JSON.parse(await fs.readFile(filePath, "utf8")) as Record<string, unknown>;

      const writeAndExpectInvalid = async (mutate: (draft: Record<string, unknown>) => void) => {
        const draft = structuredClone(raw) as Record<string, unknown>;
        mutate(draft);
        await fs.writeFile(filePath, JSON.stringify(draft), "utf8");
        await expect(cpStore.load(task.id)).rejects.toMatchObject({
          code: "task_checkpoint_invalid"
        });
      };

      await writeAndExpectInvalid((draft) => {
        (draft.multiAgent as { planApproved: boolean }).planApproved = false;
      });
      await writeAndExpectInvalid((draft) => {
        const ma = draft.multiAgent as { activeAgents: Array<{ subtaskId: string }> };
        ma.activeAgents[0]!.subtaskId = "ghost-subtask";
      });
      await writeAndExpectInvalid((draft) => {
        const ma = draft.multiAgent as { plan: { tasks: Array<{ timeoutMs: number | null }> } };
        ma.plan.tasks[0]!.timeoutMs = 5;
      });

      await fs.writeFile(filePath, JSON.stringify(raw), "utf8");
      await expect(cpStore.load(task.id)).resolves.toMatchObject({ version: 3 });
    } finally {
      await app.close();
    }
  });

  it("provides safe draft list parsing, dependency cascade rename/removal and client validation", () => {
    expect(splitDraftList("a, b，c\nd , ,a")).toEqual(["a", "b", "c", "d", "a"]);
    const tasks: PlannedSubtaskInput[] = [
      { id: "a", title: "A", role: "explorer", dependsOn: [], targetFiles: [] },
      { id: "b", title: "B", role: "implementer", dependsOn: ["a"], targetFiles: [] },
      { id: "a-2", title: "A2", role: "reviewer", dependsOn: ["a"], targetFiles: [] }
    ];
    const rows: PlanDraftRow[] = tasks.map((task, i) =>
      subtaskToDraftRow(
        {
          ...task,
          description: task.description ?? "",
          dependsOn: task.dependsOn ?? [],
          targetFiles: task.targetFiles ?? [],
          maxSteps: null,
          timeoutMs: null
        },
        `row-${i}`
      )
    );

    const renamed = renameDraftRowId(rows, 0, "a", "alpha");
    expect(renamed[0]?.id).toBe("alpha");
    expect(renamed[1]?.dependsOnText).toBe("alpha");
    expect(renamed[2]?.dependsOnText).toBe("alpha");
    expect(draftsToInputs(renamed)[2]?.dependsOn).toEqual(["alpha"]);

    const removed = removeDraftRowAt(renamed, 0);
    expect(removed).toHaveLength(2);
    expect(removed[0]?.dependsOnText).toBe("");

    expect(validateDraftInputs(draftsToInputs(renamed))).toBeNull();
    expect(validateDraftInputs([{ id: "__proto__", title: "x", role: "explorer" }])).toBeTruthy();
    expect(validateDraftInputs([{ id: "constructor", title: "x", role: "explorer" }])).toBeTruthy();
    expect(
      validateDraftInputs([
        { id: "x", title: "x", role: "explorer" },
        { id: "x", title: "x2", role: "explorer" }
      ])
    ).toContain("重复");
    expect(
      validateDraftInputs([{ id: "x", title: "x", role: "explorer", dependsOn: ["x"] }])
    ).toContain("自身");
    expect(
      validateDraftInputs([
        { id: "x", title: "x", role: "explorer", dependsOn: ["y"] },
        { id: "y", title: "y", role: "explorer", dependsOn: ["x"] }
      ])
    ).toContain("循环");
    expect(
      validateDraftInputs(
        [{ id: "x", title: "x", role: "ghost-role", maxSteps: Number.NaN }],
        ["explorer"]
      )
    ).toBeTruthy();
  });
});
