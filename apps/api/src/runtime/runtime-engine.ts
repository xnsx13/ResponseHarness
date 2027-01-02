import {
  Agent,
  AgentPausedSignal,
  buildHandoffPackage,
  buildWorkflowRunPlan,
  AgentOrchestrator,
  errorInfo,
  HarnessError,
  redactSecrets,
  selectMemoriesForInjection,
  ToolRegistry,
  type AgentCheckpointState,
  type ChatMessage,
  type MultiAgentPlan,
  type MultiAgentTaskCheckpoint,
  type MultiAgentTaskOptions,
  type PlanDecision,
  type AgentEvent,
  type AgentResult,
  type AnyTaskCheckpoint,
  type ApprovalDecision,
  type ApprovalValue,
  type ModelProvider,
  type RuntimeProgress,
  type TaskEventType,
  type TaskCheckpoint,
  type TaskInfo,
  type TaskLogEntry,
  type TaskState,
  type UsageStats,
  type WorkflowRunPlan,
  type WorkflowTaskCheckpoint
} from "@response-harness/core";
import { createCommandTool, createGitTools, createWorkspaceTools } from "@response-harness/tools";
import type { ConfigService } from "../config-service.js";
import type { ExtensionService } from "../extension-service.js";
import type { EventHub } from "../events.js";
import type { MemoryService } from "../memory-service.js";
import type { ModelRegistry } from "../models.js";
import type { ApiSettings } from "../settings.js";
import type { Store } from "../store.js";
import { assertWorkspaceDirectory, workspacePath } from "../workspaces.js";
import { CheckpointStore } from "./checkpoint-store.js";
import { ProviderGateway } from "./provider-gateway.js";
import { instrumentToolRegistry } from "./tool-executor.js";
import { createMemoryTools } from "./memory-tools.js";
import { createToolDiscoveryTools, TOOL_DISCOVERY_NAMES } from "./tool-discovery.js";
import { ACTIVE_TASK_STATES, TERMINAL_TASK_STATES } from "./task-lifecycle.js";
import {
  emptyUsageStats,
  usageStatsFromResult,
  usageStatsFromState,
  type UsageModelInfo
} from "./usage-tracker.js";
import { WorkflowTaskExecutor, type WorkflowHost } from "./workflow-runner.js";
import { MultiAgentTaskExecutor, type MultiAgentHost } from "./multi-agent-runner.js";

export interface RuntimeEngineDeps {
  settings: ApiSettings;
  store: Store;
  hub: EventHub;
  models: ModelRegistry;
  config: ConfigService;
  gitAvailable: boolean;
  extensions?: ExtensionService;
  memory?: MemoryService;
}

interface ActiveTask {
  controller: AbortController;
  approvals: Map<string, (decision: ApprovalDecision) => void>;
  planDecision: { resolve: (decision: PlanDecision) => void } | null;
  pendingPlan: MultiAgentPlan | null;
  done: Promise<void>;
  ready: Promise<void>;
  resolveReady: () => void;
  pauseRequested: boolean;
  deadline: TaskDeadline;
  modelInfo: UsageModelInfo | null;
  lastProgress: RuntimeProgress | null;
  lastProgressAt: number;
  /** Set on shutdown for paused tasks so their checkpoint and paused state survive. */
  detached: boolean;
}

/**
 * Wall-clock deadline for one active execution segment. Paused time is excluded
 * by creating a new deadline from the checkpoint's activeElapsedMs on resume.
 */
class TaskDeadline {
  private readonly controller = new AbortController();
  private timer: NodeJS.Timeout | null = null;
  private remainingMs: number;
  private startedAt = 0;
  private running = false;

  constructor(totalMs: number) {
    this.remainingMs = Math.max(1, totalMs);
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  start(): void {
    if (this.controller.signal.aborted || this.running) return;
    this.running = true;
    this.startedAt = Date.now();
    this.arm();
  }

  abort(): void {
    this.clear();
    this.running = false;
    if (!this.controller.signal.aborted) {
      this.controller.abort(
        new HarnessError("task_timeout", "Maximum wall-clock task time was reached.")
      );
    }
  }

  dispose(): void {
    this.clear();
    this.running = false;
  }

  private arm(): void {
    this.clear();
    const wait = Math.max(1, this.remainingMs);
    this.timer = setTimeout(() => {
      this.running = false;
      this.remainingMs = 0;
      if (!this.controller.signal.aborted) {
        this.controller.abort(
          new HarnessError("task_timeout", "Maximum wall-clock task time was reached.")
        );
      }
    }, wait);
    this.timer.unref?.();
  }

  private clear(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

function sanitizeError(error: AgentResult["error"]): AgentResult["error"] {
  if (!error) return error;
  return { code: error.code, message: redactSecrets(error.message) };
}

function summarizeResult(result: AgentResult): Record<string, unknown> {
  const error = sanitizeError(result.error);
  return {
    status: result.status,
    answer: result.answer,
    ...(result.stopReason === undefined ? {} : { stopReason: result.stopReason }),
    ...(error === undefined ? {} : { error }),
    usage: result.usage,
    steps: result.steps,
    toolCalls: result.toolCalls,
    modelRequests: result.modelRequests,
    durationMs: result.durationMs
  };
}

/** Redacts known credential shapes before state is written to a checkpoint file. */
function sanitizeCheckpointState(state: AgentCheckpointState): AgentCheckpointState {
  return {
    ...state,
    messages: state.messages.map((message) => ({
      ...message,
      content: message.content === null ? null : redactSecrets(message.content),
      ...(message.tool_calls
        ? {
            tool_calls: message.tool_calls.map((call) => ({
              ...call,
              function: { ...call.function, arguments: redactSecrets(call.function.arguments) }
            }))
          }
        : {})
    })),
    usage: { ...state.usage },
    toolCallRecords: state.toolCallRecords.map((record) => ({
      ...record,
      argsPreview: redactSecrets(record.argsPreview),
      outputSummary: redactSecrets(record.outputSummary),
      ...(record.error
        ? { error: { ...record.error, message: redactSecrets(record.error.message) } }
        : {})
    })),
    changes: state.changes.map((change) => ({
      ...change,
      before: change.before === null ? null : redactSecrets(change.before),
      after: change.after === null ? null : redactSecrets(change.after)
    })),
    answer: redactSecrets(state.answer)
  };
}

function progressFor(
  task: TaskInfo,
  phase: RuntimeProgress["phase"],
  counts: { steps: number; toolCalls: number; modelRequests: number },
  message?: string
): RuntimeProgress {
  const maxSteps = Math.max(1, task.budget.maxSteps);
  const rawPercent =
    phase === "queued"
      ? 0
      : phase === "starting"
        ? 5
        : phase === "finalizing"
          ? 100
          : Math.max(10, Math.min(95, 10 + Math.floor((counts.steps / maxSteps) * 85)));
  return {
    phase,
    percent: phase === "paused" ? Math.max(5, rawPercent) : rawPercent,
    currentStep: counts.steps,
    maxSteps: task.budget.maxSteps,
    toolCalls: counts.toolCalls,
    modelRequests: counts.modelRequests,
    ...(message === undefined ? {} : { message }),
    updatedAt: Date.now()
  };
}

/**
 * Unified task execution entry point. Owns task lifecycle transitions
 * (start/pause/resume/cancel), checkpointed pausing, provider calls through
 * the unified gateway, tool lifecycle instrumentation, progress/log events
 * and usage statistics. Security policies (approvals, allowlists, risk levels,
 * loopback configuration guard) stay in their existing layers.
 */
export class RuntimeEngine {
  private readonly active = new Map<string, ActiveTask>();
  private readonly lifecycleLocks = new Map<string, Promise<void>>();
  private readonly terminalizing = new Set<string>();
  private readonly resuming = new Set<string>();
  private readonly checkpoints: CheckpointStore;

  constructor(private readonly deps: RuntimeEngineDeps) {
    this.checkpoints = new CheckpointStore(deps.settings.dataDir);
  }

  isActive(taskId: string): boolean {
    return this.active.has(taskId);
  }

  /** Appends the task.created and task.queued events for a newly created task. */
  async announceCreated(task: TaskInfo): Promise<void> {
    await this.record(task.id, "task.created", { prompt: task.prompt });
    await this.record(task.id, "task.queued", { prompt: task.prompt });
  }

  /** Starts execution in the background; returns before the first async state write. */
  start(task: TaskInfo): void {
    if (this.active.has(task.id)) {
      throw new HarnessError("task_invalid_state", "The task is already active.");
    }
    const entry = this.createEntry(task.budget.maxWallClockMs);
    this.launch(task, entry);
  }

  /** Starts a queued task and waits until its state has transitioned to running. */
  async startTask(taskId: string): Promise<TaskInfo> {
    const task = this.requireTask(taskId);
    if (this.active.has(taskId) || task.state !== "queued") {
      throw new HarnessError(
        "task_invalid_state",
        `Task cannot be started from state "${task.state}".`
      );
    }
    const entry = this.createEntry(task.budget.maxWallClockMs);
    this.launch(task, entry);
    await entry.ready;
    return this.requireTask(taskId);
  }

  async pauseTask(taskId: string): Promise<TaskInfo> {
    // Serialize the running -> pausing transition with the boundary pause flow
    // and finish(). Without this lock the Agent could reach onBoundary while
    // store.updateTask is still pending, enter `paused`, and make this call
    // report task_invalid_state even though its own pause succeeded.
    return this.withTaskLock(taskId, async () => {
      const task = this.requireTask(taskId);
      const entry = this.active.get(taskId);
      if (!entry || task.state !== "running" || this.terminalizing.has(taskId)) {
        throw new HarnessError(
          "task_invalid_state",
          `Task cannot be paused from state "${task.state}".`
        );
      }
      if (entry.pauseRequested) {
        throw new HarnessError("task_invalid_state", "The task is already pausing.");
      }
      entry.pauseRequested = true;
      try {
        await this.setState(taskId, "pausing", { pauseRequested: true });
      } catch (error) {
        entry.pauseRequested = false;
        throw error;
      }
      if (
        this.terminalizing.has(taskId) ||
        !this.active.has(taskId) ||
        this.requireTask(taskId).state !== "pausing"
      ) {
        entry.pauseRequested = false;
        throw new HarnessError(
          "task_invalid_state",
          `Task cannot be paused from state "${this.requireTask(taskId).state}".`
        );
      }
      this.fireLog(taskId, "info", "Pause requested; waiting for the next safe boundary.");
      return this.requireTask(taskId);
    });
  }

  async resumeTask(taskId: string): Promise<TaskInfo> {
    const task = this.requireTask(taskId);
    if (task.state !== "paused") {
      throw new HarnessError(
        "task_invalid_state",
        `Task cannot be resumed from state "${task.state}".`
      );
    }
    if (this.resuming.has(taskId)) {
      throw new HarnessError("task_invalid_state", "The task is already being resumed.");
    }
    this.resuming.add(taskId);
    try {
      // A pause boundary may flip the task to `paused` just before the old
      // execution unwinds. Wait for that cleanup, then always rebuild the
      // execution context from the checkpoint so the latest Prompt/model/tools
      // configuration is used on resume.
      const previous = this.active.get(taskId);
      if (previous) await previous.done;

      const current = this.requireTask(taskId);
      if (current.state !== "paused") {
        throw new HarnessError(
          "task_invalid_state",
          `Task cannot be resumed from state "${current.state}".`
        );
      }
      const checkpoint = await this.checkpoints.load(taskId);
      if (!checkpoint) {
        throw new HarnessError(
          "task_checkpoint_invalid",
          "The paused task has no checkpoint to resume from."
        );
      }
      const priorElapsed =
        checkpoint.version === 1
          ? checkpoint.agent.activeElapsedMs
          : checkpoint.version === 2
            ? checkpoint.workflow.elapsedMs
            : checkpoint.multiAgent.elapsedMs;
      const remainingMs = Math.max(1, current.budget.maxWallClockMs - priorElapsed);
      const resumed = this.createEntry(remainingMs);
      resumed.lastProgress = { ...checkpoint.progress };
      this.launch(current, resumed, checkpoint);
      await resumed.ready;
      return this.requireTask(taskId);
    } finally {
      this.resuming.delete(taskId);
    }
  }

  async cancelTask(taskId: string): Promise<{ cancelled: boolean; state: TaskState }> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const task = this.requireTask(taskId);
      const entry = this.active.get(taskId);
      if (entry) {
        if (task.state === "paused") {
          // Pause teardown is still unwinding; wait for it before deciding.
          await entry.done;
          continue;
        }
        if (!ACTIVE_TASK_STATES.has(task.state)) {
          return { cancelled: false, state: task.state };
        }
        this.requestCancel(entry);
        await entry.done;
        return { cancelled: true, state: this.requireTask(taskId).state };
      }
      if (ACTIVE_TASK_STATES.has(task.state)) {
        const wasPaused = task.state === "paused";
        await this.checkpoints.remove(taskId).catch(() => undefined);
        await this.log(
          taskId,
          "info",
          wasPaused ? "Task cancelled while paused." : "Task cancelled before execution."
        );
        await this.finish(taskId, {
          status: "cancelled",
          answer: "",
          stopReason: "Stopped: the task was cancelled.",
          usage: ZERO_USAGE,
          usageStats: emptyUsageStats(),
          steps: 0,
          toolCalls: 0,
          modelRequests: 0,
          durationMs: 0
        });
        return { cancelled: true, state: this.requireTask(taskId).state };
      }
      return { cancelled: false, state: task.state };
    }
    throw new HarnessError(
      "task_invalid_state",
      "The task is changing state; retry the cancellation."
    );
  }

  /** Legacy helper kept for callers that only need to signal cancellation. */
  cancel(taskId: string): boolean {
    const entry = this.active.get(taskId);
    if (!entry) return false;
    this.requestCancel(entry);
    return true;
  }

  respondApproval(taskId: string, approvalId: string, value: ApprovalValue): boolean {
    const entry = this.active.get(taskId);
    const resolve = entry?.approvals.get(approvalId);
    if (!entry || !resolve) return false;
    entry.approvals.delete(approvalId);
    resolve({ value });
    return true;
  }

  /** Confirms, edits or rejects a pending multi-agent plan. */
  async respondPlan(
    taskId: string,
    decision: PlanDecision
  ): Promise<{ ok: true; plan: MultiAgentPlan }> {
    const task = this.requireTask(taskId);
    if (task.taskKind !== "multi_agent") {
      throw new HarnessError("task_invalid_state", "Only multi-agent tasks accept plan decisions.");
    }
    const entry = this.active.get(taskId);
    const currentPlan = entry?.pendingPlan ?? null;
    if (
      !entry ||
      !currentPlan ||
      currentPlan.status !== "awaiting_confirmation" ||
      task.state !== "waiting_approval" ||
      !entry.planDecision
    ) {
      throw new HarnessError("task_invalid_state", "No multi-agent plan is awaiting confirmation.");
    }
    if (decision.action === "update" && !decision.tasks) {
      throw new HarnessError("invalid_request", "Plan update requires tasks.");
    }
    let nextPlan: MultiAgentPlan = currentPlan;
    if ((decision.action === "update" || decision.action === "approve") && decision.tasks) {
      const orchestrator = new AgentOrchestrator({
        ...(task.multiAgentOptions?.maxConcurrency !== undefined
          ? { maxConcurrency: task.multiAgentOptions.maxConcurrency }
          : {}),
        ...(task.multiAgentOptions?.mode !== undefined
          ? { mode: task.multiAgentOptions.mode }
          : {}),
        ...(task.multiAgentOptions?.roles !== undefined
          ? { roles: task.multiAgentOptions.roles }
          : {})
      });
      const rebuilt = orchestrator.buildPlan({
        goal: task.prompt,
        tasks: decision.tasks,
        summary: decision.summary ?? currentPlan.summary,
        strategy: currentPlan.strategy,
        mode: currentPlan.mode,
        version: currentPlan.version + 1,
        previousCreatedAt: currentPlan.createdAt
      });
      nextPlan = {
        ...rebuilt.plan,
        status: decision.action === "approve" ? "approved" : "awaiting_confirmation"
      };
    } else if (decision.action === "approve") {
      nextPlan = { ...currentPlan, status: "approved" };
    } else if (decision.action === "reject") {
      nextPlan = { ...currentPlan, status: "rejected" };
    }
    // Clear the slot synchronously so a double click cannot resolve the same wait twice.
    const pending = entry.planDecision;
    entry.planDecision = null;
    pending.resolve(decision);
    return { ok: true, plan: nextPlan };
  }

  /** Stops every active task and waits for its event log to settle. Paused tasks keep their checkpoint. */
  async shutdown(): Promise<void> {
    const entries = [...this.active.entries()];
    for (const [taskId, entry] of entries) {
      const task = this.deps.store.getTask(taskId);
      if (task?.state === "paused") {
        entry.detached = true;
        entry.deadline.dispose();
        entry.controller.abort();
        continue;
      }
      entry.controller.abort();
      entry.deadline.dispose();
      for (const resolve of [...entry.approvals.values()]) resolve({ value: "cancelled" });
      entry.approvals.clear();
      entry.planDecision?.resolve({ action: "reject", reason: "cancelled" });
      entry.planDecision = null;
    }
    await Promise.allSettled(entries.map(([, entry]) => entry.done));
  }

  /**
   * Running tasks interrupted by a restart are closed as cancelled to avoid
   * duplicate side effects. Paused tasks stay paused with their checkpoint and
   * queued (autoStart=false) tasks stay queued so they can be started later.
   */
  async recoverInterrupted(): Promise<void> {
    for (const task of this.deps.store.listAllTasks()) {
      if (task.state === "paused" || task.state === "queued") continue;
      if (!ACTIVE_TASK_STATES.has(task.state)) continue;
      await this.log(task.id, "warn", "Task interrupted by server restart; closing as cancelled.");
      await this.finish(task.id, {
        status: "cancelled",
        answer: "",
        stopReason: "Stopped: the server restarted while the task was running.",
        usage: ZERO_USAGE,
        usageStats: emptyUsageStats(),
        steps: 0,
        toolCalls: 0,
        modelRequests: 0,
        durationMs: 0
      });
    }
  }

  private requireTask(taskId: string): TaskInfo {
    const task = this.deps.store.getTask(taskId);
    if (!task) throw new HarnessError("not_found", "The task does not exist.");
    return task;
  }

  /** Serializes state-changing task operations per task id (pause, boundary pause, finish). */
  private withTaskLock<T>(taskId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.lifecycleLocks.get(taskId) ?? Promise.resolve();
    const run = previous.then(operation, operation);
    const settled = run.then(
      () => undefined,
      () => undefined
    );
    this.lifecycleLocks.set(taskId, settled);
    void settled.then(() => {
      if (this.lifecycleLocks.get(taskId) === settled) this.lifecycleLocks.delete(taskId);
    });
    return run;
  }

  private createEntry(remainingMs: number): ActiveTask {
    let resolveReady = (): void => {};
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    return {
      controller: new AbortController(),
      approvals: new Map(),
      planDecision: null,
      pendingPlan: null,
      done: Promise.resolve(),
      ready,
      resolveReady,
      pauseRequested: false,
      deadline: new TaskDeadline(remainingMs),
      modelInfo: null,
      lastProgress: null,
      lastProgressAt: 0,
      detached: false
    };
  }

  private launch(task: TaskInfo, entry: ActiveTask, checkpoint?: AnyTaskCheckpoint): void {
    this.active.set(task.id, entry);
    entry.done = this.runTask(task, entry, checkpoint).finally(() => {
      if (this.active.get(task.id) === entry) this.active.delete(task.id);
      entry.deadline.dispose();
      for (const resolve of [...entry.approvals.values()]) resolve({ value: "cancelled" });
      entry.approvals.clear();
      entry.planDecision?.resolve({ action: "reject", reason: "cancelled" });
      entry.planDecision = null;
      entry.resolveReady();
    });
  }

  private requestCancel(entry: ActiveTask): void {
    entry.pauseRequested = false;
    entry.deadline.dispose();
    entry.controller.abort();
    for (const resolve of [...entry.approvals.values()]) resolve({ value: "cancelled" });
    entry.approvals.clear();
    entry.planDecision?.resolve({ action: "reject", reason: "cancelled" });
    entry.planDecision = null;
  }

  private record(
    taskId: string,
    type: TaskEventType,
    payload: Record<string, unknown>
  ): Promise<void> {
    const { store, hub } = this.deps;
    const entry = this.active.get(taskId);
    if (entry) {
      if (type === "plan.created" || type === "plan.updated") {
        entry.pendingPlan = payload.plan as MultiAgentPlan;
      } else if (type === "plan.approved" || type === "plan.rejected") {
        entry.pendingPlan = null;
      }
    }
    return store.appendEvent(taskId, type, payload).then((event) => {
      hub.publish(event);
    });
  }

  private fire(taskId: string, type: TaskEventType, payload: Record<string, unknown>): void {
    void this.record(taskId, type, payload).catch((error: unknown) => {
      console.error(`[harness] failed to persist ${type} for task ${taskId}`, error);
    });
  }

  private async setState(
    taskId: string,
    state: TaskState,
    patch: Partial<TaskInfo> = {}
  ): Promise<void> {
    if (this.terminalizing.has(taskId) && !TERMINAL_TASK_STATES.has(state)) return;
    const current = this.deps.store.getTask(taskId);
    if (current && TERMINAL_TASK_STATES.has(current.state) && !TERMINAL_TASK_STATES.has(state)) {
      return;
    }
    await this.record(taskId, "task.state", { state });
    await this.deps.store.updateTask(taskId, { state, ...patch });
  }

  private fireState(taskId: string, state: TaskState): void {
    void this.setState(taskId, state).catch((error: unknown) => {
      console.error(`[harness] failed to persist task state for ${taskId}`, error);
    });
  }

  private async log(
    taskId: string,
    level: TaskLogEntry["level"],
    message: string,
    step?: number
  ): Promise<void> {
    const entry: TaskLogEntry = {
      ts: Date.now(),
      level,
      message: redactSecrets(message),
      ...(step === undefined ? {} : { step })
    };
    await this.record(taskId, "task.log", { entry });
  }

  private fireLog(taskId: string, level: TaskLogEntry["level"], message: string): void {
    void this.log(taskId, level, message).catch((error: unknown) => {
      console.error(`[harness] failed to persist task log for ${taskId}`, error);
    });
  }

  private fireProgress(taskId: string, phase: RuntimeProgress["phase"], message?: string): void {
    const entry = this.active.get(taskId);
    const task = this.deps.store.getTask(taskId);
    if (!entry || !task) return;
    const base =
      entry.lastProgress ??
      progressFor(task, phase, {
        steps: 0,
        toolCalls: 0,
        modelRequests: 0
      });
    const now = Date.now();
    // Throttle same-phase updates that arrive within 100 ms; phase changes and
    // step transitions are always emitted.
    if (
      entry.lastProgress &&
      entry.lastProgress.phase === phase &&
      entry.lastProgress.currentStep === base.currentStep &&
      now - entry.lastProgressAt < 100
    ) {
      return;
    }
    const next: RuntimeProgress = {
      ...base,
      phase,
      ...(message === undefined ? {} : { message }),
      updatedAt: now
    };
    entry.lastProgress = next;
    entry.lastProgressAt = now;
    this.fire(taskId, "task.progress", { progress: next });
  }

  private async finish(taskId: string, summary: Record<string, unknown>): Promise<void> {
    const state = summary.status as TaskState;
    this.terminalizing.add(taskId);
    try {
      await this.withTaskLock(taskId, async () => {
        // Both events are appended before the stored state changes, so a client
        // that observes a terminal state can always fold the full event log.
        await this.record(taskId, "task.state", { state });
        await this.record(taskId, "task.finished", summary);
        await this.checkpoints.remove(taskId).catch((error: unknown) => {
          console.error(`[harness] failed to remove checkpoint for task ${taskId}`, error);
        });
        await this.deps.store.updateTask(taskId, {
          state,
          finishedAt: Date.now(),
          pauseRequested: false
        });
      });
    } finally {
      this.terminalizing.delete(taskId);
    }
  }

  private async persistAutoApproval(workspaceId: string, toolName: string): Promise<void> {
    const { store } = this.deps;
    const current = store.settings.autoApproved[workspaceId] ?? [];
    if (current.includes(toolName)) return;
    await store.updateSettings({
      autoApproved: { ...store.settings.autoApproved, [workspaceId]: [...current, toolName] }
    });
  }

  private handleAgentEvent(taskId: string, event: AgentEvent, stepId?: string): void {
    // Workflow steps share one task event log; namespace per-step ids so tool
    // records, messages and approvals never collide across steps.
    const prefix = (id: string): string => (stepId === undefined ? id : `${stepId}:${id}`);
    const extra = stepId === undefined ? {} : { stepId };
    switch (event.type) {
      case "message.delta":
        this.fire(taskId, "message.delta", {
          messageId: prefix(event.messageId),
          delta: event.delta,
          ...extra
        });
        break;
      case "message.completed":
        this.fire(taskId, "message.completed", {
          messageId: prefix(event.messageId),
          text: event.text,
          ...extra
        });
        break;
      case "tool.created":
        this.fire(taskId, "tool.created", {
          record:
            stepId === undefined ? event.record : { ...event.record, id: prefix(event.record.id) },
          ...extra
        });
        break;
      case "tool.updated":
        this.fire(taskId, "tool.updated", {
          record:
            stepId === undefined ? event.record : { ...event.record, id: prefix(event.record.id) },
          ...extra
        });
        break;
      case "approval.requested":
        this.fire(taskId, "approval.requested", {
          approvalId: event.approvalId,
          toolCallId: prefix(event.toolCallId),
          toolName: event.toolName,
          riskLevel: event.riskLevel,
          argsPreview: event.argsPreview,
          ...extra
        });
        const currentBefore = this.deps.store.getTask(taskId)?.state;
        if (currentBefore === "running" || currentBefore === "waiting_approval") {
          this.fireState(taskId, "waiting_approval");
          this.fireProgress(taskId, "waiting_approval", `Waiting for approval: ${event.toolName}`);
        }
        break;
      case "approval.resolved":
        this.fire(taskId, "approval.resolved", {
          approvalId: event.approvalId,
          value: event.value,
          ...extra
        });
        // Multiple sub-agents may have parallel pending approvals; only return to
        // running once none remain and the task is still in waiting_approval.
        if (
          (this.active.get(taskId)?.approvals.size ?? 0) === 0 &&
          this.deps.store.getTask(taskId)?.state === "waiting_approval"
        ) {
          this.fireState(taskId, "running");
          this.fireProgress(taskId, "model", "Approval resolved.");
        }
        break;
      case "file.changed":
        this.fire(taskId, "file.changed", { change: event.change, ...extra });
        break;
    }
  }

  private async onBoundary(
    task: TaskInfo,
    entry: ActiveTask,
    state: AgentCheckpointState
  ): Promise<"paused" | void> {
    if (entry.controller.signal.aborted) return;
    const modelInfo: UsageModelInfo = entry.modelInfo ?? {
      modelId: task.modelId,
      providerKind: "unknown",
      model: ""
    };
    const usage = usageStatsFromState(state, modelInfo);
    const progress = progressFor(task, "model", state, "Preparing the next model request.");
    entry.lastProgress = progress;
    entry.lastProgressAt = progress.updatedAt;
    await this.record(task.id, "task.progress", { progress });
    await this.record(task.id, "usage.updated", { usageStats: usage });
    if (entry.controller.signal.aborted) return;

    let paused = false;
    await this.withTaskLock(task.id, async () => {
      if (!entry.pauseRequested || entry.controller.signal.aborted) return;
      const current = this.deps.store.getTask(task.id);
      if (!current || TERMINAL_TASK_STATES.has(current.state) || this.terminalizing.has(task.id)) {
        entry.pauseRequested = false;
        return;
      }
      entry.pauseRequested = false;

      const savedAt = Date.now();
      const pausedProgress: RuntimeProgress = {
        ...progress,
        phase: "paused",
        message: "Task paused at a safe boundary.",
        updatedAt: savedAt
      };
      const checkpoint: TaskCheckpoint = {
        version: 1,
        taskId: task.id,
        savedAt,
        state: "paused",
        agent: sanitizeCheckpointState(state),
        progress: pausedProgress,
        usage
      };
      await this.checkpoints.save(task.id, checkpoint);
      await this.record(task.id, "task.checkpoint", {
        savedAt,
        steps: state.steps,
        toolCalls: state.toolCalls,
        modelRequests: state.modelRequests
      });
      // Append both events before the stored state flips to paused so a client
      // that observes `paused` can already fold the paused progress.
      await this.record(task.id, "task.state", { state: "paused" });
      await this.record(task.id, "task.paused", { progress: pausedProgress, savedAt });
      await this.log(task.id, "info", "Task paused and checkpoint saved.");
      await this.deps.store.updateTask(task.id, {
        state: "paused",
        pauseRequested: false,
        pausedAt: savedAt
      });
      paused = true;
    });
    // Returning "paused" makes Agent.run stop at this safe boundary; the
    // runtime later resumes by rebuilding the context from the checkpoint.
    return paused ? "paused" : undefined;
  }

  /** Emits the AR5 handoff package before task.finished so replay matches live detail. */
  private async emitHandoff(
    task: TaskInfo,
    input: {
      status: string;
      answer?: string | undefined;
      stopReason?: string | null | undefined;
      errorMessage?: string | null | undefined;
      messages?: readonly ChatMessage[] | undefined;
      toolRecords?: AgentResult["toolCallRecords"] | undefined;
      changedFiles?: Array<{ path: string; changeType: "created" | "modified" }> | undefined;
      memoryIdsWritten?: readonly string[] | undefined;
    }
  ): Promise<void> {
    try {
      const existing = this.deps.store.readEvents(task.id);
      const handoff = buildHandoffPackage({
        taskId: task.id,
        sessionId: task.sessionId,
        workspaceId: task.workspaceId,
        goal: task.prompt,
        status: input.status,
        ...(input.answer === undefined ? {} : { answer: input.answer }),
        ...(input.stopReason === undefined ? {} : { stopReason: input.stopReason }),
        ...(input.errorMessage === undefined ? {} : { errorMessage: input.errorMessage }),
        ...(input.messages === undefined ? {} : { messages: input.messages }),
        ...(input.toolRecords === undefined ? {} : { toolRecords: input.toolRecords }),
        ...(input.changedFiles === undefined ? {} : { changedFiles: input.changedFiles }),
        ...(input.memoryIdsWritten === undefined
          ? {}
          : { memoryIdsWritten: input.memoryIdsWritten }),
        eventSeqStart: existing[0]?.seq ?? 1,
        eventSeqEnd: existing.at(-1)?.seq ?? null,
        now: Date.now()
      });
      await this.record(task.id, "handoff.created", { handoff });
    } catch (error) {
      console.warn(`[harness] failed to build handoff package for task ${task.id}`, error);
    }
  }

  private async runTask(
    task: TaskInfo,
    entry: ActiveTask,
    checkpoint?: AnyTaskCheckpoint
  ): Promise<void> {
    if (task.taskKind === "workflow") {
      await this.runWorkflowTask(task, entry, checkpoint?.version === 2 ? checkpoint : undefined);
      return;
    }
    if (task.taskKind === "multi_agent") {
      await this.runMultiAgentTask(task, entry, checkpoint?.version === 3 ? checkpoint : undefined);
      return;
    }
    const agentCheckpoint = checkpoint?.version === 1 ? checkpoint : undefined;
    const { settings, store, models, config, gitAvailable, extensions } = this.deps;
    let modelInfo: UsageModelInfo = {
      modelId: task.modelId,
      providerKind: "unknown",
      model: ""
    };
    let pausedExit = false;
    const memoryIdsWritten: string[] = [];
    let lastBoundaryMessages: ChatMessage[] | undefined = agentCheckpoint?.agent
      ? structuredClone(agentCheckpoint.agent.messages)
      : undefined;

    try {
      if (agentCheckpoint) {
        const now = Date.now();
        await this.setState(task.id, "running", { pauseRequested: false, resumedAt: now });
        const progress: RuntimeProgress = {
          ...agentCheckpoint.progress,
          phase: "model",
          message: "Task resumed from checkpoint.",
          updatedAt: now
        };
        entry.lastProgress = progress;
        await this.record(task.id, "task.resumed", { progress, resumedAt: now });
        await this.log(task.id, "info", "Task resumed from checkpoint.");
      } else {
        await this.record(task.id, "task.started", {});
        await store.updateTask(task.id, { startedAt: Date.now() });
        await this.setState(task.id, "running");
        entry.lastProgress = progressFor(
          task,
          "starting",
          { steps: 0, toolCalls: 0, modelRequests: 0 },
          "Task started."
        );
        await this.record(task.id, "task.progress", { progress: entry.lastProgress });
        await this.log(task.id, "info", "Task started.");
      }
      entry.resolveReady();

      const workspace = workspacePath(settings.workspaceRoot, task.workspaceId);
      await assertWorkspaceDirectory(workspace);
      if (extensions) {
        await extensions.refresh({ id: task.workspaceId, dir: workspace });
      }
      const { provider, record } = await models.resolve(task.modelId);
      modelInfo = {
        modelId: record.id,
        providerKind: record.kind,
        model: record.model
      };
      entry.modelInfo = modelInfo;
      const gateway: ModelProvider = new ProviderGateway(provider, {
        timeoutMs: record.timeoutMs,
        onRequest: (outcome) => {
          this.fireLog(
            task.id,
            outcome.ok ? "info" : "warn",
            outcome.ok
              ? `Model request completed in ${outcome.latencyMs} ms.`
              : `Model request failed (${outcome.errorCode ?? "provider_upstream"}) after ${outcome.latencyMs} ms.`
          );
        }
      });
      const resolvedAgent = config.resolveAgent(task.agentId);

      const baseRegistry = new ToolRegistry();
      for (const tool of createWorkspaceTools(workspace, settings.toolLimits).entries()) {
        baseRegistry.register(tool);
      }
      if (gitAvailable) {
        const gitTools = createGitTools(workspace, {
          gitPath: settings.gitPath,
          maxOutputBytes: settings.toolLimits.maxDiffBytes
        });
        for (const tool of gitTools.entries()) baseRegistry.register(tool);
      }
      if (settings.allowCommands) {
        for (const tool of createCommandTool(workspace, settings.toolLimits).entries()) {
          baseRegistry.register(tool);
        }
      }
      if (extensions) {
        for (const tool of await extensions.createContributedTools(baseRegistry, workspace)) {
          if (!baseRegistry.has(tool.name)) baseRegistry.register(tool);
        }
      }
      const memoryService = this.deps.memory;
      const memoryEnabled =
        memoryService !== undefined &&
        (task.memoryOptions?.enabled ?? store.settings.memory.enabled);
      if (memoryEnabled && memoryService) {
        for (const tool of createMemoryTools(memoryService, {
          workspaceId: task.workspaceId,
          sessionId: task.sessionId,
          taskId: task.id,
          onEvent: (action, detail) =>
            this.fire(task.id, "memory.updated", { action, ...(detail ?? {}) }),
          onWritten: (entryId) => {
            if (!memoryIdsWritten.includes(entryId)) memoryIdsWritten.push(entryId);
          }
        })) {
          if (!baseRegistry.has(tool.name)) baseRegistry.register(tool);
        }
      }

      const configuredRegistry = config.applyToolConfig(baseRegistry, resolvedAgent.agent);
      const dynamicDiscovery = resolvedAgent.agent.toolDiscovery === "dynamic";
      const runRegistry = new ToolRegistry();
      for (const tool of configuredRegistry.entries()) runRegistry.register(tool);
      if (dynamicDiscovery) {
        for (const tool of createToolDiscoveryTools(configuredRegistry)) {
          if (!runRegistry.has(tool.name)) runRegistry.register(tool);
        }
      }
      const registry = instrumentToolRegistry(runRegistry, {
        finished: (toolName, outcome) => {
          this.fireLog(
            task.id,
            outcome.ok ? "info" : "warn",
            `Tool "${toolName}" ${outcome.ok ? "completed" : "failed"} in ${outcome.durationMs} ms.`
          );
        }
      });
      const baseSystemPrompt = config.systemPrompt(resolvedAgent, {
        workspace: task.workspaceId,
        task: task.prompt,
        model: record.model
      });
      const extensionPrompt = extensions
        ? await extensions.systemPromptContribution(workspace)
        : "";
      let systemPrompt =
        extensionPrompt === ""
          ? baseSystemPrompt
          : `${baseSystemPrompt}

${extensionPrompt}`;

      if (memoryEnabled && memoryService) {
        const selection = selectMemoriesForInjection(
          memoryService.listForScopeContext({
            workspaceId: task.workspaceId,
            sessionId: task.sessionId
          }),
          { workspaceId: task.workspaceId, sessionId: task.sessionId },
          { budgetChars: store.settings.memory.injectBudgetChars, query: task.prompt }
        );
        if (selection.entries.length > 0) {
          systemPrompt = `${systemPrompt}\n\n${selection.block}`;
        }
        await this.record(task.id, "memory.injected", {
          enabled: true,
          injectedCount: selection.entries.length,
          injected: selection.entries.map((entry) => ({
            id: entry.id,
            key: entry.key,
            scope: entry.scope,
            trust: entry.trust
          })),
          omittedCount: selection.omittedCount
        });
      }

      const contextSettings = store.settings.context;
      const allowedTools =
        resolvedAgent.agent.allowedTools === null
          ? undefined
          : dynamicDiscovery
            ? [...new Set([...resolvedAgent.agent.allowedTools, ...TOOL_DISCOVERY_NAMES])]
            : resolvedAgent.agent.allowedTools;
      const agent = new Agent({
        provider: gateway,
        tools: registry,
        budget: task.budget,
        systemPrompt,
        contextBudget: {
          maxContextChars: contextSettings.maxContextChars,
          keepRecentRounds: contextSettings.keepRecentRounds,
          onCompact: (info) =>
            this.fire(task.id, "context.compressed", {
              maxContextChars: contextSettings.maxContextChars,
              ...info
            })
        },
        ...(dynamicDiscovery ? { initialToolNames: TOOL_DISCOVERY_NAMES } : {}),
        ...(allowedTools === undefined ? {} : { allowedTools })
      });
      entry.deadline.start();
      const result = await agent.run(task.prompt, {
        taskId: task.id,
        signal: entry.controller.signal,
        deadlineSignal: entry.deadline.signal,
        initialState: agentCheckpoint?.agent,
        onBoundary: (state) => {
          lastBoundaryMessages = structuredClone(state.messages);
          return this.onBoundary(task, entry, state);
        },
        toolPolicy: store.settings.toolPolicy,
        autoApprovedTools: store.settings.autoApproved[task.workspaceId] ?? [],
        onAutoApprove: (toolName) => {
          void this.persistAutoApproval(task.workspaceId, toolName).catch((error: unknown) => {
            console.error(`[harness] failed to persist auto approval for ${toolName}`, error);
          });
        },
        emit: (event) => this.handleAgentEvent(task.id, event),
        approve: (request) =>
          new Promise<ApprovalDecision>((resolve) => {
            entry.approvals.set(request.approvalId, resolve);
          })
      });
      if (entry.detached) return;

      const usageStats = usageStatsFromResult(result, modelInfo);
      const finalProgress = progressFor(
        task,
        "finalizing",
        { steps: result.steps, toolCalls: result.toolCalls, modelRequests: result.modelRequests },
        `Task finished: ${result.status}.`
      );
      entry.lastProgress = finalProgress;
      const failureDetail = sanitizeError(result.error)?.message;
      await this.log(
        task.id,
        result.status === "completed" ? "info" : "warn",
        `Task finished with status "${result.status}"${failureDetail ? `: ${failureDetail}` : "."}`,
        result.steps
      );
      await this.record(task.id, "usage.updated", { usageStats });
      await this.emitHandoff(task, {
        status: result.status,
        answer: result.answer,
        stopReason: result.stopReason ?? null,
        errorMessage: result.error?.message ?? null,
        messages: lastBoundaryMessages,
        toolRecords: result.toolCallRecords,
        changedFiles: result.changes.map((change) => ({
          path: change.path,
          changeType: change.changeType
        })),
        memoryIdsWritten
      });
      await this.finish(task.id, {
        ...summarizeResult(result),
        usageStats,
        progress: finalProgress
      });
    } catch (error) {
      entry.resolveReady();
      if (entry.detached) return;
      if (error instanceof AgentPausedSignal) {
        pausedExit = true;
        return;
      }
      const cancelled = entry.controller.signal.aborted;
      const status: TaskState = cancelled ? "cancelled" : "failed";
      const usageStats = emptyUsageStats();
      const finalProgress = progressFor(
        task,
        "finalizing",
        {
          steps: entry.lastProgress?.currentStep ?? 0,
          toolCalls: entry.lastProgress?.toolCalls ?? 0,
          modelRequests: entry.lastProgress?.modelRequests ?? 0
        },
        cancelled ? "Task cancelled." : "Task failed."
      );
      await this.log(
        task.id,
        cancelled ? "warn" : "error",
        cancelled ? "Task cancelled." : `Task failed: ${errorInfo(error, "internal").message}`,
        entry.lastProgress?.currentStep
      ).catch(() => undefined);
      const failure = errorInfo(error, "internal");
      await this.emitHandoff(task, {
        status,
        answer: "",
        stopReason: cancelled ? "Stopped: the task was cancelled." : null,
        errorMessage: cancelled ? null : redactSecrets(failure.message),
        messages: lastBoundaryMessages,
        memoryIdsWritten
      });
      await this.finish(task.id, {
        status,
        answer: "",
        ...(cancelled
          ? { stopReason: "Stopped: the task was cancelled." }
          : { error: { code: failure.code, message: redactSecrets(failure.message) } }),
        usage: ZERO_USAGE,
        usageStats,
        steps: 0,
        toolCalls: 0,
        modelRequests: 0,
        durationMs: 0,
        progress: finalProgress
      });
    } finally {
      entry.resolveReady();
      entry.deadline.dispose();
      if (!entry.detached && !pausedExit) {
        await this.checkpoints.remove(task.id).catch(() => undefined);
      }
    }
  }

  private async runWorkflowTask(
    task: TaskInfo,
    entry: ActiveTask,
    checkpoint: WorkflowTaskCheckpoint | undefined
  ): Promise<void> {
    const { settings, store, models, config, gitAvailable, extensions } = this.deps;
    let pausedExit = false;
    try {
      if (checkpoint) {
        const now = Date.now();
        await this.setState(task.id, "running", { pauseRequested: false, resumedAt: now });
        const progress: RuntimeProgress = {
          ...checkpoint.progress,
          phase: "model",
          message: "Workflow task resumed from checkpoint.",
          updatedAt: now
        };
        entry.lastProgress = progress;
        await this.record(task.id, "task.resumed", { progress, resumedAt: now });
        await this.log(task.id, "info", "Workflow task resumed from checkpoint.");
      } else {
        await this.record(task.id, "task.started", {});
        await store.updateTask(task.id, { startedAt: Date.now() });
        await this.setState(task.id, "running");
        entry.lastProgress = {
          phase: "starting",
          percent: 0,
          currentStep: 0,
          maxSteps: task.budget.maxSteps,
          toolCalls: 0,
          modelRequests: 0,
          message: "Workflow task started.",
          updatedAt: Date.now(),
          workflowStepIndex: 0,
          workflowTotalSteps: 0
        };
        await this.record(task.id, "task.progress", { progress: entry.lastProgress });
        await this.log(task.id, "info", "Workflow task started.");
      }
      entry.resolveReady();

      const workspace = workspacePath(settings.workspaceRoot, task.workspaceId);
      await assertWorkspaceDirectory(workspace);
      if (extensions) {
        await extensions.refresh({ id: task.workspaceId, dir: workspace });
      }

      let plan: WorkflowRunPlan;
      if (checkpoint) {
        plan = checkpoint.workflow.plan;
      } else {
        if (!task.workflowId) {
          throw new HarnessError("config_unavailable", "Workflow task is missing its workflow id.");
        }
        const workflow = config.resolveWorkflow(task.workflowId);
        plan = buildWorkflowRunPlan(workflow);
        await store.updateTask(task.id, {
          workflowName: workflow.name,
          workflowVersion: workflow.version
        });
        task = { ...task, workflowName: workflow.name, workflowVersion: workflow.version };
      }

      const host: WorkflowHost = {
        task,
        workspaceDir: workspace,
        signal: entry.controller.signal,
        deadlineSignal: entry.deadline.signal,
        approve: (request) =>
          new Promise<ApprovalDecision>((resolve) => {
            entry.approvals.set(request.approvalId, resolve);
          }),
        onAgentEvent: (event, stepId) => this.handleAgentEvent(task.id, event, stepId),
        record: (type, payload) => this.record(task.id, type, payload),
        log: (level, message, step) => this.log(task.id, level, message, step),
        setProgress: (progress) => {
          entry.lastProgress = progress;
          entry.lastProgressAt = progress.updatedAt;
        },
        isPauseRequested: () => entry.pauseRequested,
        savePause: async (workflowState, progress, usage) => {
          let paused = false;
          await this.withTaskLock(task.id, async () => {
            if (!entry.pauseRequested || entry.controller.signal.aborted) return;
            const current = store.getTask(task.id);
            if (
              !current ||
              TERMINAL_TASK_STATES.has(current.state) ||
              this.terminalizing.has(task.id)
            ) {
              entry.pauseRequested = false;
              return;
            }
            entry.pauseRequested = false;
            const savedAt = Date.now();
            const pausedProgress: RuntimeProgress = {
              ...progress,
              phase: "paused",
              message: "Workflow paused at a safe boundary.",
              updatedAt: savedAt
            };
            const workflowCheckpoint: WorkflowTaskCheckpoint = {
              version: 2,
              taskId: task.id,
              savedAt,
              state: "paused",
              kind: "workflow",
              workflow: workflowState,
              progress: pausedProgress,
              usage
            };
            await this.checkpoints.save(task.id, workflowCheckpoint);
            entry.lastProgress = pausedProgress;
            entry.lastProgressAt = savedAt;
            await this.record(task.id, "task.checkpoint", {
              savedAt,
              kind: "workflow",
              steps: usage.steps,
              toolCalls: usage.toolCalls,
              modelRequests: usage.modelRequests
            });
            await this.record(task.id, "task.state", { state: "paused" });
            await this.record(task.id, "task.paused", { progress: pausedProgress, savedAt });
            await this.log(task.id, "info", "Workflow paused and checkpoint saved.");
            await store.updateTask(task.id, {
              state: "paused",
              pauseRequested: false,
              pausedAt: savedAt
            });
            paused = true;
          });
          return paused;
        },
        autoApprovedTools: store.settings.autoApproved[task.workspaceId] ?? [],
        onAutoApprove: (toolName) => {
          void this.persistAutoApproval(task.workspaceId, toolName).catch((error: unknown) => {
            console.error(`[harness] failed to persist auto approval for ${toolName}`, error);
          });
        }
      };

      entry.deadline.start();
      const executor = new WorkflowTaskExecutor(
        { settings, store, models, config, gitAvailable, extensions },
        host,
        plan
      );
      const outcome = await executor.execute(checkpoint);
      if (entry.detached) return;
      if (outcome.kind === "paused") {
        pausedExit = true;
        return;
      }
      entry.lastProgress = outcome.progress;
      await this.log(
        task.id,
        outcome.status === "completed" ? "info" : "warn",
        `Workflow finished with status "${outcome.status}".`
      );
      await this.record(task.id, "usage.updated", { usageStats: outcome.usageStats });
      await this.finish(task.id, {
        status: outcome.status,
        answer: outcome.answer,
        ...(outcome.stopReason === undefined ? {} : { stopReason: outcome.stopReason }),
        ...(outcome.error === undefined ? {} : { error: outcome.error }),
        usage: outcome.usage,
        usageStats: outcome.usageStats,
        steps: outcome.steps,
        toolCalls: outcome.toolCalls,
        modelRequests: outcome.modelRequests,
        durationMs: outcome.durationMs,
        progress: outcome.progress
      });
    } catch (error) {
      entry.resolveReady();
      if (entry.detached) return;
      if (error instanceof AgentPausedSignal) {
        pausedExit = true;
        return;
      }
      const cancelled = entry.controller.signal.aborted;
      const status: TaskState = cancelled ? "cancelled" : "failed";
      const failure = errorInfo(error, "internal");
      const finalProgress: RuntimeProgress = {
        ...(entry.lastProgress ?? {
          phase: "finalizing",
          percent: 100,
          currentStep: 0,
          maxSteps: task.budget.maxSteps,
          toolCalls: 0,
          modelRequests: 0,
          updatedAt: Date.now()
        }),
        phase: "finalizing",
        percent: 100,
        message: cancelled ? "Workflow cancelled." : "Workflow failed.",
        updatedAt: Date.now()
      };
      entry.lastProgress = finalProgress;
      await this.log(
        task.id,
        cancelled ? "warn" : "error",
        cancelled ? "Workflow task cancelled." : `Workflow task failed: ${failure.message}`
      ).catch(() => undefined);
      const usageStats = emptyUsageStats();
      await this.finish(task.id, {
        status,
        answer: "",
        ...(cancelled
          ? { stopReason: "Stopped: the task was cancelled." }
          : { error: { code: failure.code, message: redactSecrets(failure.message) } }),
        usage: ZERO_USAGE,
        usageStats,
        steps: 0,
        toolCalls: 0,
        modelRequests: 0,
        durationMs: 0,
        progress: finalProgress
      });
    } finally {
      entry.resolveReady();
      entry.deadline.dispose();
      if (!entry.detached && !pausedExit) {
        await this.checkpoints.remove(task.id).catch(() => undefined);
      }
    }
  }

  private async runMultiAgentTask(
    task: TaskInfo,
    entry: ActiveTask,
    checkpoint: MultiAgentTaskCheckpoint | undefined
  ): Promise<void> {
    const { settings, store, models, config, gitAvailable, extensions } = this.deps;
    let pausedExit = false;
    try {
      if (checkpoint) {
        const now = Date.now();
        await this.setState(task.id, "running", { pauseRequested: false, resumedAt: now });
        const progress: RuntimeProgress = {
          ...checkpoint.progress,
          phase: "model",
          message: "Multi-agent task resumed from checkpoint.",
          updatedAt: now
        };
        entry.lastProgress = progress;
        await this.record(task.id, "task.resumed", { progress, resumedAt: now });
        await this.log(task.id, "info", "Multi-agent task resumed from checkpoint.");
      } else {
        await this.record(task.id, "task.started", {});
        await store.updateTask(task.id, { startedAt: Date.now() });
        await this.setState(task.id, "running");
        entry.lastProgress = {
          phase: "starting",
          percent: 0,
          currentStep: 0,
          maxSteps: task.budget.maxSteps,
          toolCalls: 0,
          modelRequests: 0,
          message: "Multi-agent task started.",
          updatedAt: Date.now(),
          subtasksCompleted: 0,
          subtasksTotal: 0
        };
        await this.record(task.id, "task.progress", { progress: entry.lastProgress });
        await this.log(task.id, "info", "Multi-agent task started.");
      }
      entry.resolveReady();

      const workspace = workspacePath(settings.workspaceRoot, task.workspaceId);
      await assertWorkspaceDirectory(workspace);
      if (extensions) {
        await extensions.refresh({ id: task.workspaceId, dir: workspace });
      }

      const multiAgentOptions: MultiAgentTaskOptions = task.multiAgentOptions ?? {};
      const host: MultiAgentHost = {
        task,
        workspaceDir: workspace,
        signal: entry.controller.signal,
        deadlineSignal: entry.deadline.signal,
        approve: (request) =>
          new Promise<ApprovalDecision>((resolve) => {
            entry.approvals.set(request.approvalId, resolve);
          }),
        waitForPlanDecision: () =>
          new Promise<PlanDecision>((resolve) => {
            let settled = false;
            const onCancel = (): void => finish({ action: "reject", reason: "cancelled" });
            const onDeadline = (): void => finish({ action: "reject", reason: "deadline" });
            function finish(decision: PlanDecision): void {
              if (settled) return;
              settled = true;
              entry.controller.signal.removeEventListener("abort", onCancel);
              entry.deadline.signal.removeEventListener("abort", onDeadline);
              if (entry.planDecision === ref) entry.planDecision = null;
              resolve(decision);
            }
            const ref = { resolve: (decision: PlanDecision) => finish(decision) };
            entry.planDecision = ref;
            entry.controller.signal.addEventListener("abort", onCancel, { once: true });
            entry.deadline.signal.addEventListener("abort", onDeadline, { once: true });
            if (entry.controller.signal.aborted) onCancel();
            else if (entry.deadline.signal.aborted) onDeadline();
          }),
        onAgentEvent: (event, subtaskId) => this.handleAgentEvent(task.id, event, subtaskId),
        record: (type, payload) => this.record(task.id, type, payload),
        log: (level, message, step) => this.log(task.id, level, message, step),
        setProgress: (progress) => {
          entry.lastProgress = progress;
          entry.lastProgressAt = progress.updatedAt;
        },
        isPauseRequested: () => entry.pauseRequested,
        setTaskState: async (state) => {
          if (
            entry.controller.signal.aborted ||
            entry.deadline.signal.aborted ||
            this.terminalizing.has(task.id)
          ) {
            return;
          }
          await this.setState(task.id, state);
        },
        savePause: async (multiAgentState, progress, usage) => {
          let paused = false;
          await this.withTaskLock(task.id, async () => {
            if (!entry.pauseRequested || entry.controller.signal.aborted) return;
            const current = store.getTask(task.id);
            if (
              !current ||
              TERMINAL_TASK_STATES.has(current.state) ||
              this.terminalizing.has(task.id)
            ) {
              entry.pauseRequested = false;
              return;
            }
            entry.pauseRequested = false;
            const savedAt = Date.now();
            const pausedProgress: RuntimeProgress = {
              ...progress,
              phase: "paused",
              message: "Multi-agent task paused at a safe boundary.",
              updatedAt: savedAt
            };
            const multiAgentCheckpoint: MultiAgentTaskCheckpoint = {
              version: 3,
              taskId: task.id,
              savedAt,
              state: "paused",
              kind: "multi_agent",
              multiAgent: multiAgentState,
              progress: pausedProgress,
              usage
            };
            await this.checkpoints.save(task.id, multiAgentCheckpoint);
            entry.lastProgress = pausedProgress;
            entry.lastProgressAt = savedAt;
            await this.record(task.id, "task.checkpoint", {
              savedAt,
              kind: "multi_agent",
              steps: usage.steps,
              toolCalls: usage.toolCalls,
              modelRequests: usage.modelRequests
            });
            await this.record(task.id, "task.state", { state: "paused" });
            await this.record(task.id, "task.paused", { progress: pausedProgress, savedAt });
            await this.log(task.id, "info", "Multi-agent task paused and checkpoint saved.");
            await store.updateTask(task.id, {
              state: "paused",
              pauseRequested: false,
              pausedAt: savedAt
            });
            paused = true;
          });
          return paused;
        },
        autoApprovedTools: store.settings.autoApproved[task.workspaceId] ?? [],
        onAutoApprove: (toolName) => {
          void this.persistAutoApproval(task.workspaceId, toolName).catch((error: unknown) => {
            console.error(`[harness] failed to persist auto approval for ${toolName}`, error);
          });
        }
      };

      entry.deadline.start();
      const executor = new MultiAgentTaskExecutor(
        { settings, store, models, config, gitAvailable, extensions },
        host,
        checkpoint?.multiAgent.plan ?? null,
        multiAgentOptions
      );
      const outcome = await executor.execute(checkpoint);
      if (entry.detached) return;
      if (outcome.kind === "paused") {
        pausedExit = true;
        return;
      }
      entry.lastProgress = outcome.progress;
      await this.log(
        task.id,
        outcome.status === "completed" ? "info" : "warn",
        `Multi-agent task finished with status "${outcome.status}".`
      );
      await this.record(task.id, "usage.updated", { usageStats: outcome.usageStats });
      await this.finish(task.id, {
        status: outcome.status,
        answer: outcome.answer,
        ...(outcome.stopReason === undefined ? {} : { stopReason: outcome.stopReason }),
        ...(outcome.error === undefined ? {} : { error: outcome.error }),
        usage: outcome.usage,
        usageStats: outcome.usageStats,
        steps: outcome.steps,
        toolCalls: outcome.toolCalls,
        modelRequests: outcome.modelRequests,
        durationMs: outcome.durationMs,
        progress: outcome.progress
      });
    } catch (error) {
      entry.resolveReady();
      if (entry.detached) return;
      const cancelled = entry.controller.signal.aborted;
      const status: TaskState = cancelled ? "cancelled" : "failed";
      const failure = errorInfo(error, "internal");
      const finalProgress: RuntimeProgress = {
        ...(entry.lastProgress ?? {
          phase: "finalizing",
          percent: 100,
          currentStep: 0,
          maxSteps: task.budget.maxSteps,
          toolCalls: 0,
          modelRequests: 0,
          updatedAt: Date.now()
        }),
        phase: "finalizing",
        percent: 100,
        message: cancelled ? "Multi-agent task cancelled." : "Multi-agent task failed.",
        updatedAt: Date.now()
      };
      entry.lastProgress = finalProgress;
      await this.log(
        task.id,
        cancelled ? "warn" : "error",
        cancelled ? "Multi-agent task cancelled." : `Multi-agent task failed: ${failure.message}`
      ).catch(() => undefined);
      const usageStats = emptyUsageStats();
      await this.finish(task.id, {
        status,
        answer: "",
        ...(cancelled
          ? { stopReason: "Stopped: the task was cancelled." }
          : { error: { code: failure.code, message: redactSecrets(failure.message) } }),
        usage: ZERO_USAGE,
        usageStats,
        steps: 0,
        toolCalls: 0,
        modelRequests: 0,
        durationMs: 0,
        progress: finalProgress
      });
    } finally {
      entry.resolveReady();
      entry.deadline.dispose();
      if (!entry.detached && !pausedExit) {
        await this.checkpoints.remove(task.id).catch(() => undefined);
      }
    }
  }
}
