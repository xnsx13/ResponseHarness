import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildApp,
  CheckpointStore,
  loadSettings,
  type ModelConfigRecord
} from "@response-harness/api";
import {
  buildTaskDetail,
  type ModelProvider,
  type TaskDetail,
  type TaskEvent,
  type TaskInfo,
  type WorkflowTaskCheckpoint
} from "@response-harness/core";
import {
  assistantText,
  assistantToolCalls,
  makeTempDir,
  removeDir,
  scriptedProvider,
  toolCall,
  type ScriptedResponder,
  type TestProvider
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

async function createWorkflow(
  app: App,
  payload: Record<string, unknown>
): Promise<{ id: string; [key: string]: unknown }> {
  const response = await post(app, "/api/v1/config/workflows", payload);
  expect(response.status).toBe(201);
  return response.body as { id: string; [key: string]: unknown };
}

async function createWorkflowTask(
  app: App,
  workflowId: string,
  prompt: string,
  extra: Record<string, unknown> = {}
): Promise<TaskInfo> {
  const response = await post(app, "/api/v1/tasks", {
    workspaceId: "demo",
    prompt,
    workflowId,
    ...extra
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
    { timeout: 8_000, interval: 20 }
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

beforeEach(async () => {
  base = await makeTempDir("harness-workflow-");
  root = path.join(base, "workspaces");
  dataDir = path.join(base, "data");
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  await fs.writeFile(path.join(root, "demo", "hello.ts"), 'export const hello = () => "hello";\n');
});

afterEach(async () => {
  await removeDir(base);
});

describe("Stage 6 workflow definitions", () => {
  it("accepts legacy chain definitions and validates mode rules, templates and conditions", async () => {
    const app = await makeApp();

    const legacy = await createWorkflow(app, {
      name: "Legacy chain",
      steps: [
        { id: "inspect", name: "Inspect", dependsOn: [] },
        { id: "verify", name: "Verify", dependsOn: ["inspect"] }
      ]
    });
    expect(legacy).toMatchObject({
      mode: "chain",
      failurePolicy: "fail_fast",
      maxConcurrency: 1,
      version: 1
    });

    const parallelInvalid = await post(app, "/api/v1/config/workflows", {
      name: "Not parallel",
      mode: "parallel",
      steps: [
        { id: "a", name: "A", dependsOn: [] },
        { id: "b", name: "B", dependsOn: ["a"] }
      ]
    });
    expect(parallelInvalid.status).toBe(400);
    expect(parallelInvalid.body.error.code).toBe("config_invalid");

    const routingInvalid = await post(app, "/api/v1/config/workflows", {
      name: "No conditions",
      mode: "routing",
      steps: [{ id: "a", name: "A", dependsOn: [] }]
    });
    expect(routingInvalid.status).toBe(400);

    const badTemplate = await post(app, "/api/v1/config/workflows", {
      name: "Bad template",
      steps: [
        {
          id: "a",
          name: "A",
          kind: "deterministic",
          template: "{{steps.missing.output}}",
          dependsOn: []
        }
      ]
    });
    expect(badTemplate.status).toBe(400);

    const badCondition = await post(app, "/api/v1/config/workflows", {
      name: "Bad condition",
      steps: [
        { id: "a", name: "A", dependsOn: [] },
        {
          id: "b",
          name: "B",
          dependsOn: ["a"],
          when: { source: "step", stepId: "a" }
        }
      ]
    });
    expect(badCondition.status).toBe(400);

    const badRequired = await post(app, "/api/v1/config/workflows", {
      name: "Bad required",
      requiredSteps: ["missing"],
      steps: [{ id: "a", name: "A", dependsOn: [] }]
    });
    expect(badRequired.status).toBe(400);

    const workersInvalid = await post(app, "/api/v1/config/workflows", {
      name: "Workers without orchestrator",
      mode: "orchestrator_workers",
      steps: [{ id: "w", name: "Worker", role: "worker", dependsOn: [] }]
    });
    expect(workersInvalid.status).toBe(400);

    const loopInvalid = await post(app, "/api/v1/config/workflows", {
      name: "Loop missing config",
      mode: "evaluator_optimizer",
      steps: [
        { id: "opt", name: "Optimizer", role: "optimizer", dependsOn: [] },
        { id: "eval", name: "Evaluator", role: "evaluator", dependsOn: ["opt"] }
      ]
    });
    expect(loopInvalid.status).toBe(400);

    const clearable = await createWorkflow(app, {
      name: "Clearable settings",
      mode: "parallel",
      maxConcurrency: 2,
      requiredSteps: ["a"],
      steps: [
        { id: "a", name: "A", dependsOn: [] },
        { id: "b", name: "B", dependsOn: [] }
      ]
    });
    const cleared = await app.inject({
      method: "PUT",
      url: `/api/v1/config/workflows/${clearable.id}`,
      payload: {
        name: "Clearable settings",
        mode: "chain",
        maxConcurrency: null,
        requiredSteps: null,
        loop: null,
        steps: [{ id: "a", name: "A", dependsOn: [] }]
      }
    });
    expect(cleared.statusCode).toBe(200);
    const clearedBody = cleared.json() as Record<string, unknown>;
    expect(clearedBody.mode).toBe("chain");
    expect(clearedBody.maxConcurrency).toBe(1);
    expect(clearedBody.requiredSteps).toBeUndefined();
    expect(clearedBody.loop).toBeUndefined();

    await app.close();
  });

  it("runs a prompt-chaining workflow with deterministic steps and one agent call", async () => {
    const provider = scriptedProvider([assistantText("agent answer")]);
    const app = await makeApp({}, () => provider);

    const workflow = await createWorkflow(app, {
      name: "Chain with deterministic steps",
      steps: [
        {
          id: "prepare",
          name: "Prepare",
          kind: "deterministic",
          template: "Prepare: {{input}}",
          dependsOn: []
        },
        {
          id: "work",
          name: "Work",
          kind: "agent",
          instruction: "Use context: {{steps.prepare.output}}",
          dependsOn: ["prepare"]
        },
        {
          id: "summary",
          name: "Summary",
          kind: "deterministic",
          template: "Final: {{steps.work.output}} ({{steps.prepare.status}})",
          dependsOn: ["work"]
        }
      ]
    });

    const task = await createWorkflowTask(app, workflow.id as string, "hello world");
    expect(task).toMatchObject({
      taskKind: "workflow",
      workflowId: workflow.id,
      workflowName: "Chain with deterministic steps",
      workflowVersion: 1
    });
    const detail = await waitForFinish(app, task.id);
    expect(detail.state).toBe("completed");
    expect(provider.calls).toHaveLength(1);
    const userMessage = provider.calls[0]?.messages.find((message) => message.role === "user");
    expect(userMessage?.content).toContain("Use context: Prepare: hello world");
    expect(detail.workflow).toMatchObject({
      workflowId: workflow.id,
      mode: "chain",
      phase: "completed",
      completion: { explicit: false, satisfied: true }
    });
    expect(detail.workflow?.steps.map((step) => [step.id, step.status])).toEqual([
      ["prepare", "completed"],
      ["work", "completed"],
      ["summary", "completed"]
    ]);
    expect(detail.workflow?.summary?.status).toBe("completed");
    expect(detail.workflow?.summary?.answer).toContain("Final: agent answer (completed)");
    expect(detail.workflow?.decisions.some((item) => item.kind === "completion")).toBe(true);

    const runs = await app.inject({
      method: "GET",
      url: `/api/v1/config/workflows/${workflow.id}/runs`
    });
    expect(runs.statusCode).toBe(200);
    const runList = runs.json() as { runs: Array<Record<string, unknown>> };
    expect(runList.runs).toHaveLength(1);
    expect(runList.runs[0]).toMatchObject({
      taskId: task.id,
      workflowId: workflow.id,
      mode: "chain",
      state: "completed",
      stepsCompleted: 3,
      stepsTotal: 3
    });

    const log = await app.inject({ method: "GET", url: `/api/v1/tasks/${task.id}/log` });
    const events = (log.json() as { events: TaskEvent[] }).events;
    const replayed = buildTaskDetail(task, events);
    expect(replayed.workflow).toEqual(detail.workflow);
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining([
        "workflow.planned",
        "workflow.phase",
        "workflow.step.started",
        "workflow.step.completed",
        "workflow.decision",
        "workflow.summary",
        "workflow.finished"
      ])
    );
    await app.close();
  });
});

function lastUserContent(request: {
  messages: Array<{ role: string; content: string | null }>;
}): string {
  const user = [...request.messages].reverse().find((message) => message.role === "user");
  return String(user?.content ?? "");
}

describe("Stage 6 workflow execution modes", () => {
  it("parallel mode runs independent steps concurrently and waits for dependencies", async () => {
    let active = 0;
    let maxActive = 0;
    const responder: ScriptedResponder = async (request) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 80));
        const text = lastUserContent(request);
        if (text.includes("First worker")) return assistantText("first done");
        if (text.includes("Second worker")) return assistantText("second done");
        return assistantText("unexpected");
      } finally {
        active -= 1;
      }
    };
    const provider = scriptedProvider(responder);
    const app = await makeApp({}, () => provider);

    const workflow = await createWorkflow(app, {
      name: "Parallel",
      mode: "parallel",
      maxConcurrency: 2,
      steps: [
        {
          id: "first",
          name: "First worker",
          instruction: "First worker: {{input}}",
          dependsOn: []
        },
        {
          id: "second",
          name: "Second worker",
          instruction: "Second worker: {{input}}",
          dependsOn: []
        },
        {
          id: "combine",
          name: "Combine",
          kind: "deterministic",
          template: "{{steps.first.output}} + {{steps.second.output}}",
          dependsOn: ["first", "second"]
        }
      ]
    });
    const task = await createWorkflowTask(app, workflow.id as string, "go");
    const detail = await waitForFinish(app, task.id);
    expect(detail.state).toBe("completed");
    expect(maxActive).toBe(2);
    expect(provider.calls).toHaveLength(2);
    expect(detail.workflow?.summary?.answer).toContain("first done + second done");
    expect(detail.workflow?.steps.map((step) => step.status)).toEqual([
      "completed",
      "completed",
      "completed"
    ]);
    await app.close();
  });

  it("routing mode skips non-matching branches with zero model calls", async () => {
    const provider = scriptedProvider([]);
    const app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Router",
      mode: "routing",
      steps: [
        { id: "gate", name: "Gate", kind: "deterministic", template: "{{input}}", dependsOn: [] },
        {
          id: "refund",
          name: "Refund",
          kind: "deterministic",
          template: "Refund path",
          dependsOn: ["gate"],
          when: { source: "input", contains: "refund" }
        },
        {
          id: "sales",
          name: "Sales",
          kind: "deterministic",
          template: "Sales path",
          dependsOn: ["gate"],
          when: { source: "input", notContains: "refund" }
        },
        {
          id: "result",
          name: "Result",
          kind: "deterministic",
          template:
            "{{steps.refund.status}}|{{steps.refund.output}}|{{steps.sales.status}}|{{steps.sales.output}}",
          dependsOn: ["refund", "sales"]
        }
      ]
    });

    const refundTask = await createWorkflowTask(app, workflow.id as string, "please refund order");
    const refundDetail = await waitForFinish(app, refundTask.id);
    expect(refundDetail.state).toBe("completed");
    expect(refundDetail.workflow?.summary?.answer).toContain("completed|Refund path|skipped|");
    expect(
      refundDetail.workflow?.decisions.filter((decision) => decision.kind === "route")
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stepId: "refund", decision: "run" }),
        expect.objectContaining({ stepId: "sales", decision: "skip" })
      ])
    );
    const refundSteps = new Map(refundDetail.workflow?.steps.map((step) => [step.id, step.status]));
    expect(refundSteps.get("refund")).toBe("completed");
    expect(refundSteps.get("sales")).toBe("skipped");
    expect(refundSteps.get("result")).toBe("completed");

    const salesTask = await createWorkflowTask(app, workflow.id as string, "I want to buy");
    const salesDetail = await waitForFinish(app, salesTask.id);
    expect(salesDetail.state).toBe("completed");
    expect(salesDetail.workflow?.summary?.answer).toContain("skipped||completed|Sales path");
    expect(provider.calls).toHaveLength(0);
    await app.close();
  });

  it("orchestrator_workers mode runs workers after the orchestrator", async () => {
    const provider = scriptedProvider((request) => {
      const text = lastUserContent(request);
      if (text.includes("Plan: solve it")) {
        return assistantText(text.includes("Worker one") ? "one" : "two");
      }
      return assistantText("unexpected");
    });
    const app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Orchestrated",
      mode: "orchestrator_workers",
      steps: [
        {
          id: "orch",
          name: "Orchestrator",
          role: "orchestrator",
          kind: "deterministic",
          template: "Plan: {{input}}",
          dependsOn: []
        },
        {
          id: "w1",
          name: "Worker one",
          role: "worker",
          instruction: "Worker one uses {{steps.orch.output}}",
          dependsOn: ["orch"]
        },
        {
          id: "w2",
          name: "Worker two",
          role: "worker",
          instruction: "Worker two uses {{steps.orch.output}}",
          dependsOn: ["orch"]
        },
        {
          id: "agg",
          name: "Aggregate",
          role: "aggregator",
          kind: "deterministic",
          template: "{{steps.w1.output}} + {{steps.w2.output}}",
          dependsOn: ["w1", "w2"]
        }
      ]
    });
    expect(workflow.maxConcurrency).toBe(2);
    const task = await createWorkflowTask(app, workflow.id as string, "solve it");
    const detail = await waitForFinish(app, task.id);
    expect(detail.state).toBe("completed");
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls.every((call) => lastUserContent(call).includes("Plan: solve it"))).toBe(
      true
    );
    expect(detail.workflow?.summary?.answer).toContain("one + two");
    expect(detail.workflow?.steps.find((step) => step.id === "orch")?.role).toBe("orchestrator");
    await app.close();
  });

  it("evaluator_optimizer mode retries with evaluator feedback until it passes", async () => {
    const prompts: string[] = [];
    const provider = scriptedProvider((request) => {
      const text = lastUserContent(request);
      prompts.push(text);
      if (text.includes("Draft using feedback")) {
        return assistantText(text.includes("needs detail") ? "draft v2" : "draft v1");
      }
      if (text.includes("Review draft")) {
        return assistantText(text.includes("draft v2") ? "PASS looks good" : "FAIL needs detail");
      }
      return assistantText("unexpected");
    });
    const app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Write and review",
      mode: "evaluator_optimizer",
      maxConcurrency: 1,
      loop: {
        optimizerStepId: "draft",
        evaluatorStepId: "review",
        maxIterations: 3,
        passContains: "PASS"
      },
      steps: [
        {
          id: "draft",
          name: "Draft",
          role: "optimizer",
          instruction: "Draft using feedback: {{feedback}} | input: {{input}}",
          dependsOn: []
        },
        {
          id: "review",
          name: "Review",
          role: "evaluator",
          instruction: "Review draft: {{steps.draft.output}}",
          dependsOn: ["draft"]
        },
        {
          id: "publish",
          name: "Publish",
          kind: "deterministic",
          template: "Result: {{steps.review.output}}",
          dependsOn: ["review"]
        }
      ]
    });
    const task = await createWorkflowTask(app, workflow.id as string, "write a poem");
    const detail = await waitForFinish(app, task.id);
    expect(detail.state).toBe("completed");
    expect(provider.calls).toHaveLength(4);
    expect(prompts[0]).toContain("feedback:  |");
    expect(prompts[2]).toContain("needs detail");
    expect(detail.workflow?.loop).toMatchObject({
      optimizerStepId: "draft",
      evaluatorStepId: "review",
      iteration: 2,
      maxIterations: 3,
      passed: true
    });
    expect(detail.workflow?.summary?.answer).toContain("Result: PASS looks good");
    const byId = new Map(detail.workflow?.steps.map((step) => [step.id, step]));
    expect(byId.get("draft")).toMatchObject({ status: "completed", attempts: 2 });
    expect(byId.get("review")).toMatchObject({ status: "completed", attempts: 2 });
    expect(byId.get("publish")?.status).toBe("completed");
    expect(
      detail.workflow?.decisions
        .filter((decision) => decision.kind === "loop")
        .map((d) => d.decision)
    ).toEqual(["retry", "pass"]);
    await app.close();
  });

  it("evaluator_optimizer mode fails after exhausting iterations", async () => {
    const provider = scriptedProvider((request) => {
      const text = lastUserContent(request);
      if (text.includes("Draft")) return assistantText("draft");
      if (text.includes("Review")) return assistantText("NOPE");
      return assistantText("unexpected");
    });
    const app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Never pass",
      mode: "evaluator_optimizer",
      loop: {
        optimizerStepId: "draft",
        evaluatorStepId: "review",
        maxIterations: 2,
        passContains: "PASS"
      },
      steps: [
        {
          id: "draft",
          name: "Draft",
          role: "optimizer",
          instruction: "Draft: {{input}}",
          dependsOn: []
        },
        {
          id: "review",
          name: "Review",
          role: "evaluator",
          instruction: "Review: {{steps.draft.output}}",
          dependsOn: ["draft"]
        },
        {
          id: "publish",
          name: "Publish",
          kind: "deterministic",
          template: "Result: {{steps.review.output}}",
          dependsOn: ["review"]
        }
      ]
    });
    const task = await createWorkflowTask(app, workflow.id as string, "task");
    const detail = await waitForFinish(app, task.id);
    expect(detail.state).toBe("failed");
    expect(detail.error?.code).toBe("workflow_step_failed");
    expect(provider.calls).toHaveLength(4);
    expect(detail.workflow?.loop).toMatchObject({ iteration: 2, maxIterations: 2, passed: false });
    const byId = new Map(detail.workflow?.steps.map((step) => [step.id, step]));
    expect(byId.get("draft")?.status).toBe("failed");
    expect(byId.get("review")?.status).toBe("failed");
    expect(byId.get("publish")?.status).toBe("skipped");
    expect(
      detail.workflow?.decisions.some(
        (decision) => decision.kind === "loop" && decision.decision === "exhausted"
      )
    ).toBe(true);
    await app.close();
  });
});

describe("Stage 6 failure handling, retries, timeouts, budgets and permissions", () => {
  it("retries a transient step failure and completes the workflow", async () => {
    const provider = scriptedProvider((_request, index) => {
      if (index === 0) throw new Error("transient upstream failure");
      return assistantText("recovered");
    });
    const app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Retry chain",
      steps: [
        {
          id: "flaky",
          name: "Flaky",
          maxRetries: 1,
          instruction: "Run {{input}}",
          dependsOn: []
        },
        {
          id: "after",
          name: "After",
          kind: "deterministic",
          template: "After {{steps.flaky.output}}",
          dependsOn: ["flaky"]
        }
      ]
    });
    const task = await createWorkflowTask(app, workflow.id as string, "job");
    const detail = await waitForFinish(app, task.id);
    expect(detail.state).toBe("completed");
    expect(provider.calls).toHaveLength(2);
    const flaky = detail.workflow?.steps.find((step) => step.id === "flaky");
    expect(flaky).toMatchObject({ status: "completed", attempts: 2 });
    expect(detail.workflow?.summary?.answer).toContain("After recovered");
    expect(detail.steps).toBe(2);

    const log = await app.inject({ method: "GET", url: `/api/v1/tasks/${task.id}/log` });
    const events = (log.json() as { events: TaskEvent[] }).events;
    expect(events.some((event) => event.type === "workflow.step.retrying")).toBe(true);
    await app.close();
  });

  it("fail_fast stops the workflow and skips dependents", async () => {
    const provider = scriptedProvider(() => {
      throw new Error("permanent failure");
    });
    const app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Fail fast",
      failurePolicy: "fail_fast",
      steps: [
        { id: "bad", name: "Bad", maxRetries: 0, instruction: "{{input}}", dependsOn: [] },
        {
          id: "dependent",
          name: "Dependent",
          kind: "deterministic",
          template: "never",
          dependsOn: ["bad"]
        }
      ]
    });
    const task = await createWorkflowTask(app, workflow.id as string, "do it");
    const detail = await waitForFinish(app, task.id);
    expect(detail.state).toBe("failed");
    expect(detail.error?.code).toBe("workflow_step_failed");
    expect(detail.workflow?.phase).toBe("failed");
    expect(detail.workflow?.completion.satisfied).toBe(false);
    const byId = new Map(detail.workflow?.steps.map((step) => [step.id, step]));
    expect(byId.get("bad")?.status).toBe("failed");
    expect(byId.get("dependent")?.status).toBe("skipped");
    expect(byId.get("dependent")?.decision).toBe("failure_policy");
    expect(
      detail.workflow?.decisions.some(
        (decision) => decision.kind === "failure_policy" && decision.decision === "abort"
      )
    ).toBe(true);
    await app.close();
  });

  it("continue policy honors explicit requiredSteps and reports completion failures", async () => {
    const provider = scriptedProvider(() => {
      throw new Error("optional failed");
    });
    const app = await makeApp({}, () => provider);
    const optionalFailure = await createWorkflow(app, {
      name: "Continue with required must",
      failurePolicy: "continue",
      requiredSteps: ["must"],
      steps: [
        {
          id: "optional",
          name: "Optional",
          maxRetries: 0,
          instruction: "{{input}}",
          dependsOn: []
        },
        {
          id: "after-optional",
          name: "After optional",
          kind: "deterministic",
          template: "never",
          dependsOn: ["optional"]
        },
        { id: "must", name: "Must", kind: "deterministic", template: "must ran", dependsOn: [] }
      ]
    });
    const completedTask = await createWorkflowTask(
      app,
      optionalFailure.id as string,
      "run optional"
    );
    const completedDetail = await waitForFinish(app, completedTask.id);
    expect(completedDetail.state).toBe("completed");
    expect(completedDetail.error).toBeUndefined();
    expect(completedDetail.workflow?.completion).toMatchObject({
      explicit: true,
      requiredSteps: ["must"],
      satisfied: true
    });
    expect(completedDetail.workflow?.summary?.failedSteps).toEqual(["optional"]);
    expect(completedDetail.workflow?.summary?.skippedSteps).toEqual(["after-optional"]);
    expect(completedDetail.workflow?.summary?.answer).toContain("must ran");
    expect(provider.calls).toHaveLength(1);

    const missingRequired = await createWorkflow(app, {
      name: "Required branch skipped",
      failurePolicy: "continue",
      requiredSteps: ["branch"],
      steps: [
        {
          id: "branch",
          name: "Branch",
          kind: "deterministic",
          template: "branch ran",
          dependsOn: [],
          when: { source: "input", contains: "never-match" }
        },
        {
          id: "fallback",
          name: "Fallback",
          kind: "deterministic",
          template: "fallback ran",
          dependsOn: ["branch"]
        }
      ]
    });
    const failedTask = await createWorkflowTask(app, missingRequired.id as string, "no match");
    const failedDetail = await waitForFinish(app, failedTask.id);
    expect(failedDetail.state).toBe("failed");
    expect(failedDetail.error?.code).toBe("workflow_completion_failed");
    expect(failedDetail.workflow?.completion.satisfied).toBe(false);
    const byId = new Map(failedDetail.workflow?.steps.map((step) => [step.id, step]));
    expect(byId.get("branch")?.status).toBe("skipped");
    expect(byId.get("fallback")?.status).toBe("completed");
    expect(provider.calls).toHaveLength(1);
    await app.close();
  });

  it("enforces per-step timeouts and the shared wall-clock deadline", async () => {
    const responder: ScriptedResponder = (request) =>
      new Promise((_resolve, reject) => {
        const signal = request.signal;
        if (signal?.aborted) {
          reject(new Error("aborted"));
          return;
        }
        const timer = setTimeout(() => reject(new Error("test timeout")), 5_000);
        timer.unref?.();
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("aborted"));
          },
          { once: true }
        );
      });
    const provider = scriptedProvider(responder);
    const app = await makeApp({}, () => provider);
    const stepTimeoutWorkflow = await createWorkflow(app, {
      name: "Step timeout",
      steps: [
        {
          id: "slow",
          name: "Slow",
          timeoutMs: 120,
          maxRetries: 0,
          instruction: "{{input}}",
          dependsOn: []
        }
      ]
    });
    const stepTask = await createWorkflowTask(app, stepTimeoutWorkflow.id as string, "slow step");
    const stepDetail = await waitForFinish(app, stepTask.id);
    expect(stepDetail.state).toBe("failed");
    expect(stepDetail.error?.code).toBe("workflow_step_failed");
    expect(stepDetail.workflow?.steps[0]?.status).toBe("failed");
    expect(stepDetail.workflow?.steps[0]?.error?.code).toBe("task_timeout");

    const deadlineWorkflow = await createWorkflow(app, {
      name: "Global deadline",
      steps: [{ id: "slow", name: "Slow", instruction: "{{input}}", dependsOn: [] }]
    });
    const deadlineTask = await createWorkflowTask(app, deadlineWorkflow.id as string, "slow task", {
      options: { maxWallClockMs: 1_000 }
    });
    const deadlineDetail = await waitForFinish(app, deadlineTask.id);
    expect(deadlineDetail.state).toBe("timed_out");
    expect(deadlineDetail.stopReason).toContain("wall-clock");
    expect(deadlineDetail.workflow?.phase).toBe("failed");
    expect(deadlineDetail.workflow?.summary?.status).toBe("timed_out");
    expect(deadlineDetail.workflow?.steps[0]?.status).toBe("failed");
    await app.close();
  });

  it("enforces the shared task budget across workflow steps", async () => {
    const provider = scriptedProvider([
      assistantText("first answer"),
      assistantText("second answer")
    ]);
    const app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Budgeted chain",
      steps: [
        { id: "first", name: "First", instruction: "first {{input}}", dependsOn: [] },
        { id: "second", name: "Second", instruction: "second {{input}}", dependsOn: ["first"] }
      ]
    });
    const task = await createWorkflowTask(app, workflow.id as string, "go", {
      options: { maxSteps: 1 }
    });
    const detail = await waitForFinish(app, task.id);
    expect(detail.state).toBe("max_steps");
    expect(provider.calls).toHaveLength(1);
    const byId = new Map(detail.workflow?.steps.map((step) => [step.id, step]));
    expect(byId.get("first")?.status).toBe("completed");
    expect(byId.get("second")?.status).toBe("skipped");
    expect(byId.get("second")?.decision).toBe("budget");
    expect(detail.workflow?.summary?.status).toBe("max_steps");
    expect(detail.stopReason).toBeTruthy();
    await app.close();
  });

  it("reuses tool allowlists and mandatory approvals inside workflow steps", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([
        toolCall("denied-1", "write_file", { path: "workflow-denied.txt", content: "nope" })
      ]),
      assistantText("handled denial"),
      assistantToolCalls([
        toolCall("approved-1", "write_file", { path: "workflow-approved.txt", content: "approved" })
      ]),
      assistantText("wrote file")
    ]);
    const app = await makeApp({}, () => provider);
    const snapshotResponse = await app.inject({ method: "GET", url: "/api/v1/config" });
    const snapshot = snapshotResponse.json() as { defaults: { promptId: string } };
    const restricted = await post(app, "/api/v1/config/agents", {
      name: "Reader only",
      promptId: snapshot.defaults.promptId,
      allowedTools: ["read_file"]
    });
    expect(restricted.status).toBe(201);

    const deniedWorkflow = await createWorkflow(app, {
      name: "Denied tool",
      steps: [
        {
          id: "denied",
          name: "Denied",
          agentId: restricted.body.id,
          instruction: "Try writing {{input}}",
          dependsOn: []
        }
      ]
    });
    const deniedTask = await createWorkflowTask(app, deniedWorkflow.id as string, "a file");
    const deniedDetail = await waitForFinish(app, deniedTask.id);
    expect(deniedDetail.state).toBe("completed");
    await expect(
      fs.readFile(path.join(root, "demo", "workflow-denied.txt"), "utf8")
    ).rejects.toThrow();
    const deniedPart = deniedDetail.parts.find(
      (part) => part.kind === "tool" && part.id === "denied:denied-1"
    );
    expect(deniedPart).toBeDefined();
    if (deniedPart && deniedPart.kind === "tool") {
      // Tools outside the allowlist are filtered from the step registry (or
      // denied by the Agent guard); either way the call must fail closed.
      expect(["tool_unknown", "tool_denied"]).toContain(deniedPart.record.error?.code);
    }
    expect(deniedDetail.approvals).toHaveLength(0);

    const approvalWorkflow = await createWorkflow(app, {
      name: "Approval flow",
      steps: [{ id: "writer", name: "Writer", instruction: "Write {{input}}", dependsOn: [] }]
    });
    const approvalTask = await createWorkflowTask(app, approvalWorkflow.id as string, "notes");
    const waiting = await waitForState(app, approvalTask.id, "waiting_approval");
    const approvalId = waiting.approvals[0]?.id as string;
    expect(waiting.approvals[0]?.toolCallId).toBe("writer:approved-1");
    const approved = await post(app, `/api/v1/tasks/${approvalTask.id}/approvals`, {
      approvalId,
      value: "allow"
    });
    expect(approved.status).toBe(200);
    const finished = await waitForFinish(app, approvalTask.id);
    expect(finished.state).toBe("completed");
    await expect(
      fs.readFile(path.join(root, "demo", "workflow-approved.txt"), "utf8")
    ).resolves.toBe("approved");
    const approvedPart = finished.parts.find(
      (part) => part.kind === "tool" && part.id === "writer:approved-1"
    );
    expect(approvedPart).toBeDefined();
    expect(finished.approvals[0]).toMatchObject({ status: "resolved", value: "allow" });
    await app.close();
  });

  it("rejects unknown and disabled workflows when creating tasks", async () => {
    const app = await makeApp({}, () => scriptedProvider([]));
    const unknown = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "run",
      workflowId: "missing-workflow"
    });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("not_found");

    const disabledWorkflow = await createWorkflow(app, {
      name: "Disabled workflow",
      enabled: false,
      steps: [{ id: "a", name: "A", dependsOn: [] }]
    });
    const disabled = await post(app, "/api/v1/tasks", {
      workspaceId: "demo",
      prompt: "run",
      workflowId: disabledWorkflow.id
    });
    expect(disabled.status).toBe(503);
    expect(disabled.body.error.code).toBe("config_unavailable");

    const missingRuns = await app.inject({
      method: "GET",
      url: "/api/v1/config/workflows/missing-workflow/runs"
    });
    expect(missingRuns.statusCode).toBe(404);
    await app.close();
  });
});

describe("Stage 6 pause, resume, restart and cancellation", () => {
  it("pauses between steps, persists a version 2 checkpoint and cancels a paused workflow", async () => {
    let app!: App;
    let currentTaskId = "";
    const provider = scriptedProvider(async (request) => {
      const text = lastUserContent(request);
      if (text.includes("PAUSE")) {
        const paused = await post(app, `/api/v1/tasks/${currentTaskId}/pause`);
        expect(paused.status).toBe(200);
        return assistantText("paused step done");
      }
      return assistantText("normal done");
    });
    app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Pause between steps",
      steps: [
        { id: "work", name: "Work", maxRetries: 0, instruction: "{{input}}", dependsOn: [] },
        {
          id: "second",
          name: "Second",
          kind: "deterministic",
          template: "second: {{steps.work.output}}",
          dependsOn: ["work"]
        }
      ]
    });

    const task = await createWorkflowTask(app, workflow.id as string, "PAUSE now", {
      autoStart: false
    });
    currentTaskId = task.id;
    const started = await post(app, `/api/v1/tasks/${task.id}/start`);
    expect(started.status).toBe(200);
    const paused = await waitForState(app, task.id, "paused");
    expect(provider.calls).toHaveLength(1);
    expect(paused.workflow?.phase).toBe("paused");
    const pausedById = new Map(paused.workflow?.steps.map((step) => [step.id, step]));
    expect(pausedById.get("work")?.status).toBe("completed");
    expect(pausedById.get("second")?.status).toBe("pending");

    const checkpointFile = path.join(dataDir, "checkpoints", `${task.id}.json`);
    const rawCheckpoint = JSON.parse(await fs.readFile(checkpointFile, "utf8")) as Record<
      string,
      unknown
    >;
    expect(rawCheckpoint).toMatchObject({
      version: 2,
      taskId: task.id,
      state: "paused",
      kind: "workflow"
    });
    const checkpointStore = new CheckpointStore(dataDir);
    const loaded = await checkpointStore.load(task.id);
    expect(loaded?.version).toBe(2);
    if (loaded && loaded.version === 2) {
      expect(loaded.workflow.activeSteps).toHaveLength(0);
      expect(loaded.workflow.steps.work?.status).toBe("completed");
      expect(loaded.workflow.steps.second?.status).toBe("pending");
    }

    const cancelled = await post(app, `/api/v1/tasks/${task.id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ cancelled: true, state: "cancelled" });
    const cancelledDetail = await taskDetail(app, task.id);
    expect(cancelledDetail.state).toBe("cancelled");
    expect(cancelledDetail.workflow?.phase).toBe("cancelled");
    const cancelledById = new Map(cancelledDetail.workflow?.steps.map((step) => [step.id, step]));
    expect(cancelledById.get("work")?.status).toBe("completed");
    expect(cancelledById.get("second")?.status).toBe("skipped");
    expect(cancelledById.get("second")?.decision).toBe("cancelled");
    await expect(fs.access(checkpointFile)).rejects.toThrow();

    const normalTask = await createWorkflowTask(app, workflow.id as string, "RUN normal", {
      autoStart: false
    });
    currentTaskId = normalTask.id;
    const normalStarted = await post(app, `/api/v1/tasks/${normalTask.id}/start`);
    expect(normalStarted.status).toBe(200);
    const normalDetail = await waitForFinish(app, normalTask.id);
    expect(normalDetail.state).toBe("completed");
    expect(normalDetail.workflow?.summary?.answer).toContain("second: normal done");
    expect(provider.calls).toHaveLength(2);
    await app.close();
  });

  it("pauses inside an agent step at a tool boundary and resumes from disk after a restart", async () => {
    let app!: App;
    let currentTaskId = "";
    const provider = scriptedProvider(async () => {
      if (provider.calls.length === 1) {
        const paused = await post(app, `/api/v1/tasks/${currentTaskId}/pause`);
        expect(paused.status).toBe(200);
        return assistantToolCalls([toolCall("read-1", "read_file", { path: "hello.ts" })]);
      }
      return assistantText("work complete");
    });
    app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Pause mid step",
      steps: [
        {
          id: "prepared",
          name: "Prepare",
          kind: "deterministic",
          template: "{{input}}",
          dependsOn: []
        },
        {
          id: "work",
          name: "Work",
          instruction: "Use {{steps.prepared.output}}",
          dependsOn: ["prepared"]
        },
        {
          id: "final",
          name: "Final",
          kind: "deterministic",
          template: "Done: {{steps.work.output}}",
          dependsOn: ["work"]
        }
      ]
    });
    const task = await createWorkflowTask(app, workflow.id as string, "inspect hello", {
      autoStart: false
    });
    currentTaskId = task.id;
    const started = await post(app, `/api/v1/tasks/${task.id}/start`);
    expect(started.status).toBe(200);
    const paused = await waitForState(app, task.id, "paused");
    expect(provider.calls).toHaveLength(1);
    expect(paused.workflow?.phase).toBe("paused");
    const pausedById = new Map(paused.workflow?.steps.map((step) => [step.id, step]));
    expect(pausedById.get("prepared")?.status).toBe("completed");
    expect(pausedById.get("work")?.status).toBe("paused");
    expect(pausedById.get("final")?.status).toBe("pending");

    const checkpointFile = path.join(dataDir, "checkpoints", `${task.id}.json`);
    const rawCheckpoint = JSON.parse(await fs.readFile(checkpointFile, "utf8")) as {
      version: number;
      kind: string;
      workflow: {
        activeSteps: Array<{
          stepId: string;
          attempt: number;
          agent: { steps: number; toolCalls: number };
        }>;
      };
    };
    expect(rawCheckpoint.version).toBe(2);
    expect(rawCheckpoint.kind).toBe("workflow");
    expect(rawCheckpoint.workflow.activeSteps).toHaveLength(1);
    expect(rawCheckpoint.workflow.activeSteps[0]).toMatchObject({
      stepId: "work",
      attempt: 1,
      agent: { steps: 1, toolCalls: 1 }
    });
    const checkpointStore = new CheckpointStore(dataDir);
    const loaded = await checkpointStore.load(task.id);
    expect(loaded?.version).toBe(2);
    if (loaded && loaded.version === 2) {
      expect(loaded.workflow.activeSteps[0]?.stepId).toBe("work");
    }
    await app.close();

    const provider2 = scriptedProvider([assistantText("work complete after restart")]);
    const restarted = await makeApp({}, () => provider2);
    const resumed = await post(restarted, `/api/v1/tasks/${task.id}/resume`);
    expect(resumed.status).toBe(200);
    const finished = await waitForFinish(restarted, task.id);
    expect(finished.state).toBe("completed");
    expect(finished.taskKind).toBe("workflow");
    expect(finished.workflowName).toBe("Pause mid step");
    expect(finished.workflow?.phase).toBe("completed");
    expect(provider2.calls).toHaveLength(1);
    expect(finished.workflow?.summary?.answer).toContain("Done: work complete after restart");
    const byId = new Map(finished.workflow?.steps.map((step) => [step.id, step]));
    expect(byId.get("work")).toMatchObject({ status: "completed", attempts: 1 });
    expect(byId.get("final")?.status).toBe("completed");
    expect(finished.steps).toBe(2);

    const log = await restarted.inject({ method: "GET", url: `/api/v1/tasks/${task.id}/log` });
    const events = (log.json() as { events: TaskEvent[] }).events;
    expect(events.filter((event) => event.type === "workflow.planned")).toHaveLength(1);
    expect(events.some((event) => event.type === "task.resumed")).toBe(true);
    expect(events.some((event) => event.type === "workflow.step.paused")).toBe(true);
    expect(events.some((event) => event.type === "workflow.summary")).toBe(true);
    await expect(fs.access(checkpointFile)).rejects.toThrow();

    const runs = await restarted.inject({
      method: "GET",
      url: `/api/v1/config/workflows/${workflow.id}/runs`
    });
    expect(runs.statusCode).toBe(200);
    expect(
      (runs.json() as { runs: Array<{ taskId: string; state: string }> }).runs[0]
    ).toMatchObject({
      taskId: task.id,
      state: "completed"
    });
    await restarted.close();
  });

  it("cancel propagates to all active parallel steps", async () => {
    const responder: ScriptedResponder = (request) =>
      new Promise((_resolve, reject) => {
        const signal = request.signal;
        if (signal?.aborted) {
          reject(new Error("aborted"));
          return;
        }
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    const provider = scriptedProvider(responder);
    const app = await makeApp({}, () => provider);
    const workflow = await createWorkflow(app, {
      name: "Cancel parallel",
      mode: "parallel",
      maxConcurrency: 2,
      steps: [
        { id: "slow1", name: "Slow one", instruction: "slow one {{input}}", dependsOn: [] },
        { id: "slow2", name: "Slow two", instruction: "slow two {{input}}", dependsOn: [] },
        {
          id: "final",
          name: "Final",
          kind: "deterministic",
          template: "never",
          dependsOn: ["slow1", "slow2"]
        }
      ]
    });
    const task = await createWorkflowTask(app, workflow.id as string, "long running");
    await vi.waitFor(() => expect(provider.calls).toHaveLength(2), {
      timeout: 5_000,
      interval: 20
    });
    const cancelled = await post(app, `/api/v1/tasks/${task.id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ cancelled: true, state: "cancelled" });
    const detail = await taskDetail(app, task.id);
    expect(detail.state).toBe("cancelled");
    expect(detail.workflow?.phase).toBe("cancelled");
    expect(detail.workflow?.summary?.status).toBe("cancelled");
    const byId = new Map(detail.workflow?.steps.map((step) => [step.id, step]));
    expect(byId.get("slow1")?.status).toBe("cancelled");
    expect(byId.get("slow2")?.status).toBe("cancelled");
    expect(byId.get("final")?.status).toBe("skipped");
    expect(byId.get("final")?.decision).toBe("cancelled");
    const log = await app.inject({ method: "GET", url: `/api/v1/tasks/${task.id}/log` });
    const events = (log.json() as { events: TaskEvent[] }).events;
    expect(
      events.filter(
        (event) => event.type === "workflow.step.cancelled" && event.payload.stepId !== undefined
      )
    ).toHaveLength(2);
    expect(
      events.some(
        (event) =>
          event.type === "workflow.finished" &&
          (event.payload as { status?: string }).status === "cancelled"
      )
    ).toBe(true);
    await app.close();
  });

  it("validates version 2 workflow checkpoints and rejects malformed files", async () => {
    const checkpointDataDir = path.join(base, "checkpoint-validation");
    const store = new CheckpointStore(checkpointDataDir);
    const checkpoint: WorkflowTaskCheckpoint = {
      version: 2,
      taskId: "wf-task",
      savedAt: 123,
      state: "paused",
      kind: "workflow",
      workflow: {
        plan: {
          workflowId: "wf",
          name: "WF",
          version: 1,
          mode: "chain",
          failurePolicy: "fail_fast",
          maxConcurrency: 1,
          requiredSteps: null,
          loop: null,
          steps: [
            {
              id: "a",
              name: "A",
              kind: "deterministic",
              agentId: null,
              promptId: null,
              modelId: null,
              dependsOn: [],
              maxRetries: 0,
              timeoutMs: null,
              maxSteps: null
            }
          ]
        },
        steps: {
          a: {
            status: "completed",
            attempts: 1,
            output: "x",
            usage: {
              steps: 0,
              toolCalls: 0,
              modelRequests: 0,
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0
            }
          }
        },
        activeSteps: [],
        decisions: [{ ts: 1, kind: "completion", decision: "completed", reason: "ok" }],
        ledger: {
          steps: 0,
          toolCalls: 0,
          modelRequests: 0,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          changedFiles: ["a.txt"]
        },
        elapsedMs: 10,
        completionSatisfied: true
      },
      progress: {
        phase: "paused",
        percent: 100,
        currentStep: 0,
        maxSteps: 8,
        toolCalls: 0,
        modelRequests: 0,
        updatedAt: 123,
        workflowStepIndex: 1,
        workflowTotalSteps: 1
      },
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        steps: 0,
        modelRequests: 0,
        toolCalls: 0,
        unreportedRequests: 0,
        usageReported: true,
        byModel: []
      }
    };
    await store.save("wf-task", checkpoint);
    const loaded = await store.load("wf-task");
    expect(loaded).toMatchObject({ version: 2, kind: "workflow", taskId: "wf-task" });
    if (loaded && loaded.version === 2) {
      expect(loaded.workflow.steps.a?.status).toBe("completed");
      expect(loaded.workflow.ledger.changedFiles).toEqual(["a.txt"]);
    }
    const dir = path.join(checkpointDataDir, "checkpoints");
    await fs.writeFile(path.join(dir, "bad-json.json"), "{not json", "utf8");
    await expect(store.load("bad-json")).rejects.toMatchObject({
      code: "task_checkpoint_invalid"
    });
    await fs.writeFile(
      path.join(dir, "bad-shape.json"),
      JSON.stringify({ version: 2, taskId: "bad-shape" }),
      "utf8"
    );
    await expect(store.load("bad-shape")).rejects.toMatchObject({
      code: "task_checkpoint_invalid"
    });
  });
});
