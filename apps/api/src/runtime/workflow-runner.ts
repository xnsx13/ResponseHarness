import {
  Agent,
  AgentPausedSignal,
  BUDGET_STOP_MESSAGES,
  HarnessError,
  ToolRegistry,
  errorInfo,
  redactSecrets,
  summarize,
  truncateChars,
  type AgentBudget,
  type AgentCheckpointState,
  type AgentEvent,
  type AgentResult,
  type ApprovalDecision,
  type ApprovalRequest,
  type ModelProvider,
  type RuntimeProgress,
  type TaskEventType,
  type TaskInfo,
  type TaskLogEntry,
  type TaskStatus,
  type TokenUsage,
  type ToolErrorInfo,
  type UsageModelBreakdown,
  type UsageStats,
  type WorkflowActiveStepState,
  type WorkflowCheckpointState,
  type WorkflowCondition,
  type WorkflowDecisionKind,
  type WorkflowDecisionRecord,
  type WorkflowLoopState,
  type WorkflowLoopInfo,
  type WorkflowRunPlan,
  type WorkflowRunStepPlan,
  type WorkflowStepBudgetAllocation,
  type WorkflowStepCheckpointState,
  type WorkflowStepStatus,
  type WorkflowStepUsage,
  type WorkflowSummary,
  type WorkflowSummaryStep,
  type WorkflowTaskCheckpoint,
  WORKFLOW_OUTPUT_INJECTION_CHARS,
  WORKFLOW_PREVIEW_CHARS
} from "@response-harness/core";
import { createCommandTool, createGitTools, createWorkspaceTools } from "@response-harness/tools";
import type { ConfigService, ResolvedAgent } from "../config-service.js";
import type { ExtensionService } from "../extension-service.js";
import type { ModelRegistry } from "../models.js";
import type { ApiSettings } from "../settings.js";
import type { Store } from "../store.js";
import { ProviderGateway } from "./provider-gateway.js";
import { instrumentToolRegistry } from "./tool-executor.js";
import { createToolDiscoveryTools, TOOL_DISCOVERY_NAMES } from "./tool-discovery.js";
import type { UsageModelInfo } from "./usage-tracker.js";

export interface WorkflowExecutorDeps {
  settings: ApiSettings;
  store: Store;
  models: ModelRegistry;
  config: ConfigService;
  gitAvailable: boolean;
  extensions?: ExtensionService;
}

export interface WorkflowHost {
  task: TaskInfo;
  workspaceDir: string;
  signal: AbortSignal;
  deadlineSignal: AbortSignal;
  approve: (request: ApprovalRequest) => Promise<ApprovalDecision>;
  onAgentEvent: (event: AgentEvent, stepId: string) => void;
  record: (type: TaskEventType, payload: Record<string, unknown>) => Promise<void>;
  log: (level: TaskLogEntry["level"], message: string, step?: number) => Promise<void>;
  setProgress: (progress: RuntimeProgress) => void;
  isPauseRequested: () => boolean;
  savePause: (
    state: WorkflowCheckpointState,
    progress: RuntimeProgress,
    usage: UsageStats
  ) => Promise<boolean>;
  autoApprovedTools: readonly string[];
  onAutoApprove?: (toolName: string) => void;
}

export interface WorkflowRunFinished {
  kind: "finished";
  status: TaskStatus;
  answer: string;
  stopReason?: string;
  error?: ToolErrorInfo;
  usage: TokenUsage;
  usageStats: UsageStats;
  steps: number;
  toolCalls: number;
  modelRequests: number;
  durationMs: number;
  progress: RuntimeProgress;
}

export type WorkflowRunOutcome = { kind: "paused" } | WorkflowRunFinished;

type StepOutcome =
  | {
      kind: "completed";
      stepId: string;
      attempt: number;
      iteration?: number;
      output: string;
      durationMs: number;
      usage: WorkflowStepUsage;
      startedAt: number;
      finishedAt: number;
    }
  | {
      kind: "failed";
      stepId: string;
      attempt: number;
      iteration?: number;
      error: ToolErrorInfo;
      retryable: boolean;
      /** Set when the global task budget (or wall clock) is exhausted. */
      globalStatus?: TaskStatus;
      durationMs: number;
      startedAt: number;
      finishedAt: number;
      usage: WorkflowStepUsage;
    }
  | {
      kind: "paused";
      stepId: string;
      attempt: number;
      iteration?: number;
      agent: AgentCheckpointState;
      allocation: WorkflowStepBudgetAllocation;
    }
  | {
      kind: "cancelled";
      stepId: string;
      attempt: number;
      iteration?: number;
      reason: "task_cancelled" | "failure_policy" | "step_cancelled";
      durationMs: number;
      startedAt: number;
      finishedAt: number;
    };

interface Ledger {
  steps: number;
  toolCalls: number;
  modelRequests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  changedFiles: Set<string>;
}

interface ActiveLaunch {
  stepId: string;
  promise: Promise<{ outcome: StepOutcome }>;
}

const ZERO_STEP_USAGE: WorkflowStepUsage = {
  steps: 0,
  toolCalls: 0,
  modelRequests: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0
};

const BUDGET_TASK_STATUSES = new Set<TaskStatus>([
  "max_steps",
  "max_tool_calls",
  "max_model_requests",
  "max_tokens",
  "max_changed_files"
]);

const SETTLED_STEP_STATUSES = new Set<WorkflowStepStatus>([
  "completed",
  "failed",
  "skipped",
  "cancelled"
]);

function isSettled(status: WorkflowStepStatus): boolean {
  return SETTLED_STEP_STATUSES.has(status);
}

function isRetryableCode(code: string): boolean {
  return ![
    "config_unavailable",
    "config_invalid",
    "not_found",
    "tool_denied",
    "provider_auth",
    "provider_bad_request",
    "provider_truncated",
    "budget_exceeded"
  ].includes(code);
}

function addStepUsage(
  current: WorkflowStepUsage | undefined,
  result: Pick<AgentResult, "steps" | "toolCalls" | "modelRequests" | "usage">
): WorkflowStepUsage {
  const base = current ?? ZERO_STEP_USAGE;
  return {
    steps: base.steps + result.steps,
    toolCalls: base.toolCalls + result.toolCalls,
    modelRequests: base.modelRequests + result.modelRequests,
    inputTokens: base.inputTokens + result.usage.inputTokens,
    outputTokens: base.outputTokens + result.usage.outputTokens,
    totalTokens: base.totalTokens + result.usage.totalTokens
  };
}

function stepPreview(output: string): string {
  return truncateChars(redactSecrets(output), WORKFLOW_PREVIEW_CHARS).text;
}

function defaultInstruction(step: WorkflowRunStepPlan): string {
  const description = step.description?.trim();
  return `${step.name}${description ? `\n${description}` : ""}\n\nWorkflow input:\n{{input}}`;
}

function cloneAllocation(allocation: WorkflowStepBudgetAllocation): WorkflowStepBudgetAllocation {
  return { ...allocation };
}

/**
 * Executes one workflow task inside the Stage 2 runtime task lifecycle.
 * Reuses single-agent execution for agent steps (same approvals, allowlists,
 * tool policy, budgets and event log) and never touches tools directly.
 */
export class WorkflowTaskExecutor {
  private steps = new Map<string, WorkflowStepCheckpointState>();
  private loopState: WorkflowLoopState | undefined;
  private decisions: WorkflowDecisionRecord[] = [];
  private ledger: Ledger = {
    steps: 0,
    toolCalls: 0,
    modelRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    changedFiles: new Set<string>()
  };
  private byModel = new Map<string, UsageModelBreakdown>();
  private unreportedRequests = 0;
  private elapsedBase = 0;
  private segmentStartedAt = 0;
  private activeAllocations = new Map<string, WorkflowStepBudgetAllocation>();
  private conditionDecided = new Set<string>();

  constructor(
    private readonly deps: WorkflowExecutorDeps,
    private readonly host: WorkflowHost,
    private readonly plan: WorkflowRunPlan
  ) {}

  async execute(checkpoint?: WorkflowTaskCheckpoint): Promise<WorkflowRunOutcome> {
    if (checkpoint && checkpoint.version === 2) {
      const wf = checkpoint.workflow;
      this.steps = new Map(
        Object.entries(wf.steps).map(([id, state]) => [
          id,
          { ...state, ...(state.usage === undefined ? {} : { usage: { ...state.usage } }) }
        ])
      );
      this.loopState = wf.loop === undefined ? undefined : { ...wf.loop };
      this.decisions = wf.decisions.map((item) => ({ ...item }));
      this.ledger = {
        steps: wf.ledger.steps,
        toolCalls: wf.ledger.toolCalls,
        modelRequests: wf.ledger.modelRequests,
        inputTokens: wf.ledger.inputTokens,
        outputTokens: wf.ledger.outputTokens,
        totalTokens: wf.ledger.totalTokens,
        changedFiles: new Set(wf.ledger.changedFiles)
      };
      this.elapsedBase = wf.elapsedMs;
      for (const item of checkpoint.usage.byModel) {
        if (item && typeof item === "object") {
          const entry = item as UsageModelBreakdown;
          if (
            typeof entry.modelId === "string" ||
            typeof entry.modelId === "object" ||
            entry.modelId === null
          ) {
            this.byModel.set(usageModelKey(entry), { ...entry });
          }
        }
      }
      this.unreportedRequests = checkpoint.usage.unreportedRequests;
      await this.host.record("workflow.phase", {
        phase: "running",
        message: "Workflow resumed from checkpoint."
      });
    } else {
      for (const step of this.plan.steps) {
        this.steps.set(step.id, { status: "pending", attempts: 0 });
      }
      await this.host.record("workflow.planned", { run: this.plannedPayload() });
      await this.host.record("workflow.phase", {
        phase: "running",
        message: "Workflow execution started."
      });
      await this.host.log(
        "info",
        `Workflow "${this.plan.name}" (v${this.plan.version}) started in "${this.plan.mode}" mode.`
      );
    }
    this.segmentStartedAt = Date.now();

    const active = new Map<string, ActiveLaunch>();
    const pausedSnapshots: WorkflowActiveStepState[] = [];
    const failFastController = new AbortController();
    let fatalFailure: { stepId: string; error: ToolErrorInfo } | null = null;
    let continueFailure: { stepId: string; error: ToolErrorInfo } | null = null;
    let globalStop: { status: TaskStatus; stopReason?: string } | null = null;

    if (checkpoint && checkpoint.version === 2) {
      for (const activeState of checkpoint.workflow.activeSteps) {
        const step = this.plan.steps.find((item) => item.id === activeState.stepId);
        if (!step) continue;
        this.activeAllocations.set(step.id, cloneAllocation(activeState.allocation));
        const state = this.steps.get(step.id);
        if (state) {
          state.status = "running";
          state.attempts = Math.max(state.attempts, activeState.attempt);
          if (activeState.iteration !== undefined) state.iteration = activeState.iteration;
        }
        active.set(step.id, {
          stepId: step.id,
          promise: this.launchStep(step, {
            attempt: activeState.attempt,
            ...(activeState.iteration === undefined ? {} : { iteration: activeState.iteration }),
            initialAllocation: activeState.allocation,
            resumedAgent: activeState.agent,
            failFastController
          })
        });
      }
      await this.emitProgress("model", "Resuming paused workflow steps.");
    }

    const settleOne = async (): Promise<void> => {
      const settled = await this.awaitOne(active);
      active.delete(settled.stepId);
      await this.processOutcome(settled.stepId, settled.outcome, {
        pausedSnapshots,
        applyFailure: async (stepId, error) => {
          if (continueFailure === null) continueFailure = { stepId, error };
          await this.applyFailure(stepId, error, failFastController, (failure) => {
            fatalFailure = failure;
          });
        },
        setGlobalStop: (stop) => {
          globalStop = stop;
        }
      });
    };

    while (true) {
      if (this.host.signal.aborted) failFastController.abort();
      if (globalStop) failFastController.abort();
      if (fatalFailure) failFastController.abort();

      if (active.size > 0) {
        await settleOne();
        continue;
      }

      if (this.host.signal.aborted) return this.finalize("cancelled");
      if (globalStop) return this.finalize("global", { globalStop });
      if (fatalFailure) return this.finalize("failure", { failure: fatalFailure });
      if (pausedSnapshots.length > 0 || this.host.isPauseRequested()) {
        const paused = await this.pauseNow(pausedSnapshots);
        if (paused) return paused;
        continue;
      }
      if (this.host.deadlineSignal.aborted) return this.finalize("timed_out");

      await this.verifyStepsAndLoop(failFastController);
      if (
        this.host.signal.aborted ||
        globalStop !== null ||
        fatalFailure !== null ||
        pausedSnapshots.length > 0 ||
        this.host.isPauseRequested()
      ) {
        continue;
      }

      const loopLaunched = this.scheduleLoop(active, failFastController, (stop) => {
        globalStop = stop;
      });
      if (loopLaunched) continue;

      const ready = this.readyNormalSteps();
      if (ready.length > 0) {
        const slots = Math.max(0, this.plan.maxConcurrency - active.size);
        let batch = ready.slice(0, slots);
        if (batch.length === 0) continue;
        const agentCount = batch.filter((step) => step.kind === "agent").length;
        if (agentCount > 0 && this.taskBudget().maxTotalTokens !== null) {
          const limit = this.taskBudget().maxTotalTokens as number;
          const reservedTokens = this.reservedSum((item) => item.maxTotalTokens ?? 0);
          const availableTokens = limit - this.ledger.totalTokens - reservedTokens;
          if (availableTokens <= 0) {
            if (this.ledger.totalTokens >= limit) {
              globalStop = { status: "max_tokens", stopReason: BUDGET_STOP_MESSAGES.max_tokens };
            }
            continue;
          }
          const tokenBound = Math.max(1, Math.min(batch.length, Math.floor(availableTokens)));
          if (batch.length > tokenBound) {
            const allowed = new Set(batch.slice(0, tokenBound).map((step) => step.id));
            batch = batch.filter((step) => allowed.has(step.id));
          }
        }
        const allocation = this.allocateBatch(batch);
        if (!allocation.ok) {
          if (allocation.exhausted) {
            const status = allocation.exhausted;
            const stopReason = BUDGET_STOP_MESSAGES[status as keyof typeof BUDGET_STOP_MESSAGES];
            globalStop = {
              status,
              ...(stopReason === undefined ? {} : { stopReason })
            };
          }
          continue;
        }
        for (const step of batch) {
          const state = this.steps.get(step.id);
          if (!state) continue;
          const allocationForStep = allocation.allocations.get(step.id);
          if (step.kind === "agent" && allocationForStep) {
            this.activeAllocations.set(step.id, cloneAllocation(allocationForStep));
          }
          const attempt = state.attempts + 1;
          const iteration = this.loopIterationFor(step.id);
          active.set(step.id, {
            stepId: step.id,
            promise: this.launchStep(step, {
              attempt,
              ...(iteration === undefined ? {} : { iteration }),
              ...(allocationForStep === undefined ? {} : { initialAllocation: allocationForStep }),
              failFastController
            })
          });
        }
        continue;
      }

      const pending = [...this.steps.entries()].filter(([, state]) => state.status === "pending");
      if (pending.length > 0) {
        for (const [stepId] of pending) {
          await this.markSkipped(stepId, "dependency_unresolved");
        }
        continue;
      }
      if (this.host.deadlineSignal.aborted) return this.finalize("timed_out");
      return this.finalize("completion", { continueFailure });
    }
  }

  /* Planning helpers */

  private taskBudget(): AgentBudget {
    return this.host.task.budget;
  }

  private plannedPayload(): Record<string, unknown> {
    const explicit = this.plan.requiredSteps !== null;
    return {
      workflowId: this.plan.workflowId,
      workflowName: this.plan.name,
      workflowVersion: this.plan.version,
      mode: this.plan.mode,
      failurePolicy: this.plan.failurePolicy,
      maxConcurrency: this.plan.maxConcurrency,
      requiredSteps: this.plan.requiredSteps ?? this.plan.steps.map((step) => step.id),
      requiredStepsExplicit: explicit,
      loop: this.plan.loop,
      steps: this.plan.steps.map((step) => ({
        id: step.id,
        name: step.name,
        kind: step.kind,
        ...(step.role === undefined ? {} : { role: step.role }),
        dependsOn: [...step.dependsOn]
      }))
    };
  }

  private stepPlan(stepId: string): WorkflowRunStepPlan | undefined {
    return this.plan.steps.find((step) => step.id === stepId);
  }

  private isLoopStep(stepId: string): boolean {
    const loop = this.plan.loop;
    if (!loop) return false;
    return stepId === loop.optimizerStepId || stepId === loop.evaluatorStepId;
  }

  private loopIterationFor(stepId: string): number | undefined {
    if (!this.isLoopStep(stepId) || !this.loopState) return undefined;
    return this.loopState.iteration;
  }

  private renderContext(): Map<string, { output?: string; status: string }> {
    const map = new Map<string, { output?: string; status: string }>();
    for (const step of this.plan.steps) {
      const state = this.steps.get(step.id);
      map.set(step.id, {
        ...(state?.output === undefined ? {} : { output: state.output }),
        status: state?.status ?? "pending"
      });
    }
    return map;
  }

  private conditionContext(): {
    input: string;
    steps: ReadonlyMap<string, { output?: string; status: string }>;
  } {
    return { input: this.host.task.prompt, steps: this.renderContext() };
  }

  /* Events, progress, decisions */

  private async recordDecision(
    kind: WorkflowDecisionKind,
    decision: string,
    reason: string,
    stepId?: string
  ): Promise<void> {
    const record: WorkflowDecisionRecord = {
      ts: Date.now(),
      kind,
      ...(stepId === undefined ? {} : { stepId }),
      decision,
      reason: redactSecrets(reason)
    };
    this.decisions.push(record);
    await this.host.record("workflow.decision", {
      kind: record.kind,
      ...(record.stepId === undefined ? {} : { stepId: record.stepId }),
      decision: record.decision,
      reason: record.reason
    });
  }

  private buildProgress(phase: RuntimeProgress["phase"], message?: string): RuntimeProgress {
    const total = this.plan.steps.length;
    const settled = [...this.steps.values()].filter((state) => isSettled(state.status)).length;
    const activeStepId = [...this.activeAllocations.keys()][0];
    const percent =
      phase === "finalizing"
        ? 100
        : phase === "queued"
          ? 0
          : Math.max(0, Math.min(99, Math.floor((settled / Math.max(1, total)) * 100)));
    return {
      phase,
      percent,
      currentStep: this.ledger.steps,
      maxSteps: this.taskBudget().maxSteps,
      toolCalls: this.ledger.toolCalls,
      modelRequests: this.ledger.modelRequests,
      ...(message === undefined ? {} : { message }),
      updatedAt: Date.now(),
      workflowStepIndex: settled,
      workflowTotalSteps: total,
      ...(activeStepId === undefined ? {} : { workflowStepId: activeStepId })
    };
  }

  private async emitProgress(phase: RuntimeProgress["phase"], message?: string): Promise<void> {
    const progress = this.buildProgress(phase, message);
    this.host.setProgress(progress);
    await this.host.record("task.progress", { progress });
  }

  private usageStats(): UsageStats {
    return {
      inputTokens: this.ledger.inputTokens,
      outputTokens: this.ledger.outputTokens,
      totalTokens: this.ledger.totalTokens,
      steps: this.ledger.steps,
      modelRequests: this.ledger.modelRequests,
      toolCalls: this.ledger.toolCalls,
      unreportedRequests: this.unreportedRequests,
      usageReported: this.unreportedRequests === 0,
      byModel: [...this.byModel.values()].map((item) => ({ ...item }))
    };
  }

  private durationNow(): number {
    return this.elapsedBase + (Date.now() - this.segmentStartedAt);
  }

  /* Budget allocation */

  private reservedSum(pick: (allocation: WorkflowStepBudgetAllocation) => number): number {
    let total = 0;
    for (const allocation of this.activeAllocations.values()) total += pick(allocation);
    return total;
  }

  private allocateBatch(
    steps: WorkflowRunStepPlan[]
  ):
    | { ok: true; allocations: Map<string, WorkflowStepBudgetAllocation> }
    | { ok: false; exhausted: TaskStatus | null } {
    const allocations = new Map<string, WorkflowStepBudgetAllocation>();
    if (steps.length === 0) return { ok: true, allocations };
    const budget = this.taskBudget();
    if (this.ledger.steps >= budget.maxSteps) return { ok: false, exhausted: "max_steps" };
    if (this.ledger.modelRequests >= budget.maxModelRequests) {
      return { ok: false, exhausted: "max_model_requests" };
    }
    if (budget.maxTotalTokens !== null && this.ledger.totalTokens >= budget.maxTotalTokens) {
      return { ok: false, exhausted: "max_tokens" };
    }
    const count = steps.length;
    const availSteps = budget.maxSteps - this.ledger.steps - this.reservedSum((a) => a.maxSteps);
    const availModels =
      budget.maxModelRequests -
      this.ledger.modelRequests -
      this.reservedSum((a) => a.maxModelRequests);
    const availTools =
      budget.maxToolCalls - this.ledger.toolCalls - this.reservedSum((a) => a.maxToolCalls);
    const availTokens =
      budget.maxTotalTokens === null
        ? null
        : budget.maxTotalTokens -
          this.ledger.totalTokens -
          this.reservedSum((a) => a.maxTotalTokens ?? 0);
    const availChanges =
      budget.maxChangedFiles -
      this.ledger.changedFiles.size -
      this.reservedSum((a) => a.maxChangedFiles);
    if (availSteps <= 0 || availModels <= 0) return { ok: false, exhausted: null };
    if (availTokens !== null && availTokens <= 0) return { ok: false, exhausted: null };

    const perSteps = Math.max(1, Math.floor(availSteps / count));
    const perModels = Math.max(1, Math.floor(availModels / count));
    const perTools = Math.max(0, Math.floor(availTools / count));
    const perChanges = Math.max(0, Math.floor(availChanges / count));
    const perTokens = availTokens === null ? null : Math.max(1, Math.floor(availTokens / count));

    for (const step of steps) {
      const stepCap = step.maxSteps ?? perSteps;
      allocations.set(step.id, {
        maxSteps: Math.max(1, Math.min(perSteps, stepCap)),
        maxModelRequests: perModels,
        maxToolCalls: perTools,
        maxTotalTokens: perTokens,
        maxChangedFiles: perChanges
      });
    }
    return { ok: true, allocations };
  }

  private allocateReservation(
    step: WorkflowRunStepPlan
  ):
    | { ok: true; allocation: WorkflowStepBudgetAllocation }
    | { ok: false; exhausted: TaskStatus | null } {
    const result = this.allocateBatch([step]);
    if (!result.ok) return result;
    const allocation = result.allocations.get(step.id);
    if (!allocation) return { ok: false, exhausted: null };
    return { ok: true, allocation };
  }

  /* Step launch */

  private loopFeedbackFor(step: WorkflowRunStepPlan): string {
    if (!this.plan.loop || !this.loopState) return "";
    return step.id === this.plan.loop.optimizerStepId ? this.loopState.feedback : "";
  }

  private launchStep(
    step: WorkflowRunStepPlan,
    options: {
      attempt: number;
      iteration?: number;
      initialAllocation?: WorkflowStepBudgetAllocation;
      resumedAgent?: AgentCheckpointState;
      failFastController: AbortController;
    }
  ): Promise<{ outcome: StepOutcome }> {
    return this.runStep(step, options).then((outcome) => ({ outcome }));
  }

  private async runStep(
    step: WorkflowRunStepPlan,
    options: {
      attempt: number;
      iteration?: number;
      initialAllocation?: WorkflowStepBudgetAllocation;
      resumedAgent?: AgentCheckpointState;
      failFastController: AbortController;
    }
  ): Promise<StepOutcome> {
    let attempt = options.attempt;
    const iteration = options.iteration;
    let allocation = options.initialAllocation
      ? cloneAllocation(options.initialAllocation)
      : undefined;
    let resumedAgent = options.resumedAgent;

    for (let loopGuard = 0; loopGuard < 10; loopGuard += 1) {
      const startedAt = Date.now();
      const state = this.steps.get(step.id);
      if (state) {
        state.status = "running";
        state.attempts = Math.max(state.attempts, attempt);
        if (iteration !== undefined) state.iteration = iteration;
        state.startedAt = startedAt;
      }
      await this.host.record("workflow.step.started", {
        stepId: step.id,
        attempt,
        ...(iteration === undefined ? {} : { iteration }),
        startedAt
      });

      if (step.kind === "deterministic") {
        const template = step.template ?? "{{input}}";
        const rendered = this.renderTemplate(template, step);
        const output = redactSecrets(
          truncateChars(rendered, this.taskBudget().maxAnswerChars).text
        );
        const finishedAt = Date.now();
        return {
          kind: "completed",
          stepId: step.id,
          attempt,
          ...(iteration === undefined ? {} : { iteration }),
          output,
          durationMs: Math.max(0, finishedAt - startedAt),
          usage: { ...ZERO_STEP_USAGE },
          startedAt,
          finishedAt
        };
      }

      if (!allocation) {
        const allocated = this.allocateReservation(step);
        if (!allocated.ok) {
          const finishedAt = Date.now();
          const status = allocated.exhausted;
          if (status) {
            return {
              kind: "failed",
              stepId: step.id,
              attempt,
              ...(iteration === undefined ? {} : { iteration }),
              error: {
                code: "budget_exceeded",
                message: `Workflow step "${step.id}" could not start: task budget (${status}) is exhausted.`
              },
              retryable: false,
              globalStatus: status,
              durationMs: Math.max(0, finishedAt - startedAt),
              startedAt,
              finishedAt,
              usage: { ...ZERO_STEP_USAGE }
            };
          }
          return {
            kind: "failed",
            stepId: step.id,
            attempt,
            ...(iteration === undefined ? {} : { iteration }),
            error: {
              code: "budget_exceeded",
              message: `Workflow step "${step.id}" could not start: no budget capacity while other steps are running.`
            },
            retryable: true,
            durationMs: Math.max(0, finishedAt - startedAt),
            startedAt,
            finishedAt,
            usage: { ...ZERO_STEP_USAGE }
          };
        }
        allocation = allocated.allocation;
        this.activeAllocations.set(step.id, cloneAllocation(allocation));
      }

      let resolved: ResolvedAgent;
      let modelInfo: UsageModelInfo;
      let gateway: ModelProvider;
      let registry: ToolRegistry;
      let dynamicDiscovery = false;
      let allowedTools: string[] | undefined;
      let initialToolNames: readonly string[] | undefined;
      let systemPrompt: string;
      let prompt: string;
      try {
        resolved = this.deps.config.resolveStepAgent(this.host.task.agentId, step);
        const modelId = step.modelId ?? resolved.agent.modelId ?? this.host.task.modelId;
        const modelResolution = await this.deps.models.resolve(modelId);
        modelInfo = {
          modelId: modelResolution.record.id,
          providerKind: modelResolution.record.kind,
          model: modelResolution.record.model
        };
        gateway = new ProviderGateway(modelResolution.provider, {
          timeoutMs: modelResolution.record.timeoutMs,
          onRequest: (outcome) => {
            void this.host
              .log(
                outcome.ok ? "info" : "warn",
                `[step ${step.id}] Model request ${outcome.ok ? "completed" : "failed"} in ${outcome.latencyMs} ms.`
              )
              .catch(() => undefined);
          }
        });
        const setup = await this.buildToolRegistry(resolved);
        registry = setup.registry;
        dynamicDiscovery = setup.dynamicDiscovery;
        allowedTools = setup.allowedTools;
        initialToolNames = setup.initialToolNames;
        const extensionPrompt = this.deps.extensions
          ? await this.deps.extensions.systemPromptContribution(this.host.workspaceDir)
          : "";
        const baseSystemPrompt = this.deps.config.systemPrompt(resolved, {
          workspace: this.host.task.workspaceId,
          task: this.host.task.prompt,
          model: modelResolution.record.model
        });
        systemPrompt =
          extensionPrompt === "" ? baseSystemPrompt : `${baseSystemPrompt}\n\n${extensionPrompt}`;
        const instruction = step.instruction ?? defaultInstruction(step);
        prompt = this.renderTemplate(instruction, step);
      } catch (error) {
        const finishedAt = Date.now();
        const failure = errorInfo(error, "config_unavailable");
        const redeemable = isRetryableCode(failure.code);
        return {
          kind: "failed",
          stepId: step.id,
          attempt,
          ...(iteration === undefined ? {} : { iteration }),
          error: { code: failure.code, message: redactSecrets(failure.message) },
          retryable: redeemable,
          durationMs: Math.max(0, finishedAt - startedAt),
          startedAt,
          finishedAt,
          usage: { ...ZERO_STEP_USAGE }
        };
      }

      const stepTimeoutMs = step.timeoutMs;
      const stepTimeoutController = new AbortController();
      const stepTimer =
        stepTimeoutMs === null
          ? null
          : setTimeout(() => {
              stepTimeoutController.abort(
                new HarnessError(
                  "task_timeout",
                  `Workflow step "${step.id}" exceeded its ${stepTimeoutMs} ms timeout.`
                )
              );
            }, stepTimeoutMs);
      stepTimer?.unref?.();
      const deadlineSignal =
        stepTimeoutMs === null
          ? this.host.deadlineSignal
          : AbortSignal.any([this.host.deadlineSignal, stepTimeoutController.signal]);
      const cancelSignal = AbortSignal.any([this.host.signal, options.failFastController.signal]);

      let pausedSnapshot: AgentCheckpointState | null = null;
      let result: AgentResult | null = null;
      let thrown: unknown = null;
      const remainingChangedCapacity = allocation.maxChangedFiles;
      const priorChanged = [...this.ledger.changedFiles];
      const existingChangedCount = priorChanged.length;
      const agentBudget: AgentBudget = {
        ...this.taskBudget(),
        maxSteps: allocation.maxSteps,
        maxToolCalls: allocation.maxToolCalls,
        maxModelRequests: allocation.maxModelRequests,
        maxTotalTokens: allocation.maxTotalTokens,
        maxChangedFiles: existingChangedCount + remainingChangedCapacity
      };
      try {
        const agent = new Agent({
          provider: gateway,
          tools: registry,
          budget: agentBudget,
          systemPrompt,
          ...(dynamicDiscovery && initialToolNames !== undefined ? { initialToolNames } : {}),
          ...(allowedTools === undefined ? {} : { allowedTools })
        });
        result = await agent.run(prompt, {
          taskId: this.host.task.id,
          signal: cancelSignal,
          deadlineSignal,
          ...(resumedAgent === null || resumedAgent === undefined
            ? {}
            : { initialState: resumedAgent }),
          priorChangedFiles: priorChanged,
          onBoundary: (agentState) => {
            if (
              !this.host.isPauseRequested() ||
              this.host.signal.aborted ||
              options.failFastController.signal.aborted
            ) {
              return undefined;
            }
            pausedSnapshot = agentState;
            return "paused";
          },
          toolPolicy: this.deps.store.settings.toolPolicy,
          autoApprovedTools: this.host.autoApprovedTools,
          ...(this.host.onAutoApprove === undefined
            ? {}
            : { onAutoApprove: this.host.onAutoApprove }),
          emit: (event) => this.host.onAgentEvent(event, step.id),
          approve: (request) => this.host.approve(request)
        });
      } catch (error) {
        if (stepTimer) clearTimeout(stepTimer);
        if (error instanceof AgentPausedSignal || pausedSnapshot !== null) {
          if (pausedSnapshot !== null) {
            return {
              kind: "paused",
              stepId: step.id,
              attempt,
              ...(iteration === undefined ? {} : { iteration }),
              agent: pausedSnapshot,
              allocation: cloneAllocation(allocation)
            };
          }
        }
        thrown = error;
      } finally {
        if (stepTimer) clearTimeout(stepTimer);
      }

      if (pausedSnapshot !== null && thrown !== null) {
        return {
          kind: "paused",
          stepId: step.id,
          attempt,
          ...(iteration === undefined ? {} : { iteration }),
          agent: pausedSnapshot,
          allocation: cloneAllocation(allocation)
        };
      }
      if (thrown !== null || result === null) {
        const finishedAt = Date.now();
        if (this.host.signal.aborted || options.failFastController.signal.aborted) {
          return {
            kind: "cancelled",
            stepId: step.id,
            attempt,
            ...(iteration === undefined ? {} : { iteration }),
            reason: this.host.signal.aborted ? "task_cancelled" : "failure_policy",
            durationMs: Math.max(0, finishedAt - startedAt),
            startedAt,
            finishedAt
          };
        }
        const failure = errorInfo(thrown, "workflow_step_failed");
        return {
          kind: "failed",
          stepId: step.id,
          attempt,
          ...(iteration === undefined ? {} : { iteration }),
          error: { code: failure.code, message: redactSecrets(failure.message) },
          retryable: isRetryableCode(failure.code),
          durationMs: Math.max(0, finishedAt - startedAt),
          startedAt,
          finishedAt,
          usage: { ...ZERO_STEP_USAGE }
        };
      }
      resumedAgent = undefined;

      const finishedAt = Date.now();
      const durationMs = Math.max(0, finishedAt - startedAt);

      // Commit this attempt's consumption to the shared workflow ledger.
      const beforeChanges = this.ledger.changedFiles.size;
      for (const change of result.changes) this.ledger.changedFiles.add(change.path);
      const newChanges = this.ledger.changedFiles.size - beforeChanges;
      this.ledger.steps += result.steps;
      this.ledger.toolCalls += result.toolCalls;
      this.ledger.modelRequests += result.modelRequests;
      this.ledger.inputTokens += result.usage.inputTokens;
      this.ledger.outputTokens += result.usage.outputTokens;
      this.ledger.totalTokens += result.usage.totalTokens;
      const reported = Math.min(result.modelRequests, result.usageReportedRequests);
      const unreported = Math.max(0, result.modelRequests - reported);
      this.unreportedRequests += unreported;
      const modelKey = `${modelInfo.modelId ?? ""}|${modelInfo.providerKind}|${modelInfo.model}`;
      const existingModel = this.byModel.get(modelKey) ?? {
        modelId: modelInfo.modelId,
        providerKind: modelInfo.providerKind,
        model: modelInfo.model,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        requests: 0
      };
      existingModel.inputTokens += result.usage.inputTokens;
      existingModel.outputTokens += result.usage.outputTokens;
      existingModel.totalTokens += result.usage.totalTokens;
      existingModel.requests += result.modelRequests;
      this.byModel.set(modelKey, existingModel);
      const stepState = this.steps.get(step.id);
      const attemptUsage: WorkflowStepUsage = {
        steps: result.steps,
        toolCalls: result.toolCalls,
        modelRequests: result.modelRequests,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalTokens: result.usage.totalTokens
      };
      if (stepState) stepState.usage = addStepUsage(stepState.usage, result);

      // Deduct consumption from this step's remaining allocation slice.
      allocation = {
        maxSteps: allocation.maxSteps - result.steps,
        maxModelRequests: allocation.maxModelRequests - result.modelRequests,
        maxToolCalls: allocation.maxToolCalls - result.toolCalls,
        maxTotalTokens:
          allocation.maxTotalTokens === null
            ? null
            : allocation.maxTotalTokens - result.usage.totalTokens,
        maxChangedFiles: allocation.maxChangedFiles - newChanges
      };
      if (!BUDGET_TASK_STATUSES.has(result.status) && result.status !== "cancelled") {
        this.activeAllocations.set(step.id, cloneAllocation(allocation));
      }
      await this.host.record("usage.updated", { usageStats: this.usageStats() });

      if (result.status === "cancelled") {
        const reason = this.host.signal.aborted
          ? "task_cancelled"
          : options.failFastController.signal.aborted
            ? "failure_policy"
            : "step_cancelled";
        return {
          kind: "cancelled",
          stepId: step.id,
          attempt,
          ...(iteration === undefined ? {} : { iteration }),
          reason,
          durationMs,
          startedAt,
          finishedAt
        };
      }

      if (result.status === "completed") {
        const output = redactSecrets(
          truncateChars(result.answer, this.taskBudget().maxAnswerChars).text
        );
        return {
          kind: "completed",
          stepId: step.id,
          attempt,
          ...(iteration === undefined ? {} : { iteration }),
          output,
          durationMs,
          usage: attemptUsage,
          startedAt,
          finishedAt
        };
      }

      if (result.status === "timed_out") {
        if (this.host.deadlineSignal.aborted) {
          return {
            kind: "failed",
            stepId: step.id,
            attempt,
            ...(iteration === undefined ? {} : { iteration }),
            error: {
              code: "task_timeout",
              message: "Maximum workflow wall-clock time was reached."
            },
            retryable: false,
            globalStatus: "timed_out",
            durationMs,
            startedAt,
            finishedAt,
            usage: attemptUsage
          };
        }
        const timeoutError: ToolErrorInfo = {
          code: "task_timeout",
          message: `Workflow step "${step.id}" timed out after ${stepTimeoutMs ?? 0} ms.`
        };
        const retry = await this.maybeRetry(
          step,
          attempt,
          iteration,
          timeoutError,
          true,
          allocation,
          options.failFastController
        );
        if (retry) {
          attempt += 1;
          allocation = retry.allocation;
          continue;
        }
        return {
          kind: "failed",
          stepId: step.id,
          attempt,
          ...(iteration === undefined ? {} : { iteration }),
          error: timeoutError,
          retryable: true,
          durationMs,
          startedAt,
          finishedAt,
          usage: attemptUsage
        };
      }

      if (BUDGET_TASK_STATUSES.has(result.status)) {
        const budget = this.taskBudget();
        const globalReached =
          (result.status === "max_steps" && this.ledger.steps >= budget.maxSteps) ||
          (result.status === "max_model_requests" &&
            this.ledger.modelRequests >= budget.maxModelRequests) ||
          (result.status === "max_tool_calls" && this.ledger.toolCalls >= budget.maxToolCalls) ||
          (result.status === "max_tokens" &&
            budget.maxTotalTokens !== null &&
            this.ledger.totalTokens > budget.maxTotalTokens) ||
          (result.status === "max_changed_files" &&
            this.ledger.changedFiles.size >= budget.maxChangedFiles);
        const error: ToolErrorInfo = {
          code: "budget_exceeded",
          message: redactSecrets(
            result.stopReason ??
              `Workflow step "${step.id}" stopped by its budget (${result.status}).`
          )
        };
        return {
          kind: "failed",
          stepId: step.id,
          attempt,
          ...(iteration === undefined ? {} : { iteration }),
          error,
          retryable: false,
          ...(globalReached ? { globalStatus: result.status } : {}),
          durationMs,
          startedAt,
          finishedAt,
          usage: attemptUsage
        };
      }

      // result.status === "failed"
      const error: ToolErrorInfo = result.error
        ? { code: result.error.code, message: redactSecrets(result.error.message) }
        : {
            code: "workflow_step_failed",
            message: redactSecrets(result.stopReason ?? `Workflow step "${step.id}" failed.`)
          };
      const retryable = isRetryableCode(error.code);
      if (retryable) {
        const retry = await this.maybeRetry(
          step,
          attempt,
          iteration,
          error,
          true,
          allocation,
          options.failFastController
        );
        if (retry) {
          attempt += 1;
          allocation = retry.allocation;
          continue;
        }
      }
      return {
        kind: "failed",
        stepId: step.id,
        attempt,
        ...(iteration === undefined ? {} : { iteration }),
        error,
        retryable,
        durationMs,
        startedAt,
        finishedAt,
        usage: attemptUsage
      };
    }
    const finishedAt = Date.now();
    return {
      kind: "failed",
      stepId: step.id,
      attempt,
      ...(iteration === undefined ? {} : { iteration }),
      error: {
        code: "workflow_step_failed",
        message: `Workflow step "${step.id}" exceeded its retry limit.`
      },
      retryable: false,
      durationMs: 0,
      startedAt: finishedAt,
      finishedAt,
      usage: { ...ZERO_STEP_USAGE }
    };
  }

  private async maybeRetry(
    step: WorkflowRunStepPlan,
    attempt: number,
    iteration: number | undefined,
    error: ToolErrorInfo,
    retryable: boolean,
    remaining: WorkflowStepBudgetAllocation,
    failFastController: AbortController
  ): Promise<{ allocation: WorkflowStepBudgetAllocation } | null> {
    if (!retryable || attempt > step.maxRetries) return null;
    if (this.host.signal.aborted || failFastController.signal.aborted) return null;
    const canContinue =
      remaining.maxSteps > 0 &&
      remaining.maxModelRequests > 0 &&
      (remaining.maxTotalTokens === null || remaining.maxTotalTokens > 0);
    if (!canContinue) return null;
    await this.host.record("workflow.step.retrying", {
      stepId: step.id,
      attempt,
      nextAttempt: attempt + 1,
      ...(iteration === undefined ? {} : { iteration }),
      error
    });
    await this.host.log(
      "warn",
      `Workflow step "${step.id}" attempt ${attempt} failed (${error.code}); retrying (attempt ${attempt + 1}).`
    );
    return { allocation: cloneAllocation(remaining) };
  }

  private renderTemplate(template: string, step: WorkflowRunStepPlan): string {
    const feedback = this.loopFeedbackFor(step);
    return renderTemplateWithContext(template, {
      input: this.host.task.prompt,
      feedback,
      steps: this.renderContext()
    });
  }

  private async buildToolRegistry(resolved: ResolvedAgent): Promise<{
    registry: ToolRegistry;
    dynamicDiscovery: boolean;
    allowedTools: string[] | undefined;
    initialToolNames: readonly string[] | undefined;
  }> {
    const { settings, config, gitAvailable, extensions } = this.deps;
    const workspace = this.host.workspaceDir;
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
    const configuredRegistry = config.applyToolConfig(baseRegistry, resolved.agent);
    const dynamicDiscovery = resolved.agent.toolDiscovery === "dynamic";
    const runRegistry = new ToolRegistry();
    for (const tool of configuredRegistry.entries()) runRegistry.register(tool);
    if (dynamicDiscovery) {
      for (const tool of createToolDiscoveryTools(configuredRegistry)) {
        if (!runRegistry.has(tool.name)) runRegistry.register(tool);
      }
    }
    const registry = instrumentToolRegistry(runRegistry, {
      finished: (toolName, outcome) => {
        void this.host
          .log(
            outcome.ok ? "info" : "warn",
            `Tool "${toolName}" ${outcome.ok ? "completed" : "failed"} in ${outcome.durationMs} ms.`
          )
          .catch(() => undefined);
      }
    });
    const allowedTools =
      resolved.agent.allowedTools === null
        ? undefined
        : dynamicDiscovery
          ? [...new Set([...resolved.agent.allowedTools, ...TOOL_DISCOVERY_NAMES])]
          : resolved.agent.allowedTools;
    return {
      registry,
      dynamicDiscovery,
      allowedTools,
      initialToolNames: dynamicDiscovery ? TOOL_DISCOVERY_NAMES : undefined
    };
  }

  /* Scheduling & state transitions */

  private async awaitOne(active: Map<string, ActiveLaunch>): Promise<{
    stepId: string;
    outcome: StepOutcome;
  }> {
    return Promise.race(
      [...active.values()].map((entry) =>
        entry.promise.then(({ outcome }) => ({ stepId: entry.stepId, outcome }))
      )
    );
  }

  private async verifyStepsAndLoop(failFastController: AbortController): Promise<void> {
    void failFastController;
    let changed = true;
    while (changed) {
      changed = false;
      for (const step of this.plan.steps) {
        if (
          step.id === this.plan.loop?.optimizerStepId ||
          step.id === this.plan.loop?.evaluatorStepId
        ) {
          continue;
        }
        const state = this.steps.get(step.id);
        if (!state || state.status !== "pending") continue;
        const dependency = this.dependencyState(step);
        if (dependency.status === "blocked") continue;
        if (dependency.status === "skipped") {
          await this.markSkipped(step.id, "dependency_failed");
          changed = true;
          continue;
        }
        if (step.when && !this.conditionDecided.has(step.id)) {
          const matched = evaluateCondition(step.when, this.conditionContext());
          this.conditionDecided.add(step.id);
          await this.recordDecision(
            "route",
            matched ? "run" : "skip",
            matched
              ? `Condition matched for step "${step.id}".`
              : `Condition did not match for step "${step.id}".`,
            step.id
          );
          if (!matched) {
            await this.markSkipped(step.id, "condition");
            changed = true;
            continue;
          }
        }
      }
      await this.verifyLoop(failFastController);
    }
  }

  private dependencyState(
    step: WorkflowRunStepPlan
  ): { status: "ready" } | { status: "blocked" } | { status: "skipped" } {
    for (const depId of step.dependsOn) {
      if (this.isLoopStep(depId)) {
        if (!this.loopState || this.loopState.phase !== "done") return { status: "blocked" };
      }
      const dep = this.steps.get(depId);
      if (!dep) return { status: "blocked" };
      if (dep.status === "completed") continue;
      if (dep.status === "skipped") {
        if (dep.decision === "condition") continue;
        return { status: "skipped" };
      }
      if (dep.status === "failed" || dep.status === "cancelled") return { status: "skipped" };
      return { status: "blocked" };
    }
    return { status: "ready" };
  }

  private loopExternalDeps(step: WorkflowRunStepPlan): string[] {
    const loop = this.plan.loop;
    if (!loop) return step.dependsOn;
    return step.dependsOn.filter(
      (depId) => depId !== loop.optimizerStepId && depId !== loop.evaluatorStepId
    );
  }

  private async verifyLoop(failFastController: AbortController): Promise<void> {
    const loop = this.plan.loop;
    if (!loop) return;
    if (this.loopState) return;
    const optimizer = this.stepPlan(loop.optimizerStepId);
    const evaluator = this.stepPlan(loop.evaluatorStepId);
    if (!optimizer || !evaluator) return;
    const optimizerState = this.steps.get(optimizer.id);
    const evaluatorState = this.steps.get(evaluator.id);
    if (
      !optimizerState ||
      !evaluatorState ||
      optimizerState.status !== "pending" ||
      evaluatorState.status !== "pending"
    ) {
      return;
    }
    const externalCheck = (step: WorkflowRunStepPlan) => {
      for (const depId of this.loopExternalDeps(step)) {
        const dep = this.steps.get(depId);
        if (!dep) return "blocked" as const;
        if (dep.status === "completed") continue;
        if (dep.status === "skipped" && dep.decision === "condition") continue;
        if (dep.status === "failed" || dep.status === "cancelled" || dep.status === "skipped") {
          return "skipped" as const;
        }
        return "blocked" as const;
      }
      return "ready" as const;
    };
    const optimizerDeps = externalCheck(optimizer);
    const evaluatorDeps = externalCheck(evaluator);
    if (optimizerDeps === "blocked" || evaluatorDeps === "blocked") return;
    if (optimizerDeps === "skipped" || evaluatorDeps === "skipped") {
      await this.markSkipped(optimizer.id, "dependency_failed");
      await this.markSkipped(evaluator.id, "dependency_failed");
      this.loopState = {
        optimizerStepId: optimizer.id,
        evaluatorStepId: evaluator.id,
        iteration: 0,
        maxIterations: loop.maxIterations,
        passContains: loop.passContains,
        feedback: "",
        passed: null,
        phase: "done"
      };
      return;
    }
    let runOptimizer = true;
    let runEvaluator = true;
    for (const step of [optimizer, evaluator]) {
      if (!step.when || this.conditionDecided.has(step.id)) continue;
      const matched = evaluateCondition(step.when, this.conditionContext());
      this.conditionDecided.add(step.id);
      await this.recordDecision(
        "route",
        matched ? "run" : "skip",
        matched
          ? `Condition matched for step "${step.id}".`
          : `Condition did not match for step "${step.id}".`,
        step.id
      );
      if (!matched) {
        if (step.id === optimizer.id) runOptimizer = false;
        else runEvaluator = false;
      }
    }
    if (!runOptimizer || !runEvaluator) {
      if (!runOptimizer) await this.markSkipped(optimizer.id, "condition");
      if (!runEvaluator) await this.markSkipped(evaluator.id, "condition");
      // A loop with one skipped branch cannot iterate; skip the other branch too.
      if (runOptimizer) await this.markSkipped(optimizer.id, "condition");
      if (runEvaluator) await this.markSkipped(evaluator.id, "condition");
      this.loopState = {
        optimizerStepId: optimizer.id,
        evaluatorStepId: evaluator.id,
        iteration: 0,
        maxIterations: loop.maxIterations,
        passContains: loop.passContains,
        feedback: "",
        passed: null,
        phase: "done"
      };
      return;
    }
    this.loopState = {
      optimizerStepId: optimizer.id,
      evaluatorStepId: evaluator.id,
      iteration: 1,
      maxIterations: loop.maxIterations,
      passContains: loop.passContains,
      feedback: "",
      passed: null,
      phase: "optimizer"
    };
    void failFastController;
  }

  private readyNormalSteps(): WorkflowRunStepPlan[] {
    return this.plan.steps.filter((step) => {
      if (
        step.id === this.plan.loop?.optimizerStepId ||
        step.id === this.plan.loop?.evaluatorStepId
      ) {
        return false;
      }
      const state = this.steps.get(step.id);
      if (!state || state.status !== "pending") return false;
      if (this.dependencyState(step).status !== "ready") return false;
      if (step.when && !this.conditionDecided.has(step.id)) return false;
      return true;
    });
  }

  private scheduleLoop(
    active: Map<string, ActiveLaunch>,
    failFastController: AbortController,
    setGlobalStop: (stop: { status: TaskStatus; stopReason?: string }) => void
  ): boolean {
    const loop = this.plan.loop;
    if (!loop || !this.loopState || this.loopState.phase === "done") return false;
    if (this.host.isPauseRequested()) return false;
    const optimizer = this.stepPlan(loop.optimizerStepId);
    const evaluator = this.stepPlan(loop.evaluatorStepId);
    if (!optimizer || !evaluator) return false;
    const optimizerState = this.steps.get(optimizer.id);
    const evaluatorState = this.steps.get(evaluator.id);
    if (!optimizerState || !evaluatorState) return false;
    const isRunning = (id: string): boolean =>
      active.has(id) || this.steps.get(id)?.status === "running";
    let target: WorkflowRunStepPlan | null = null;
    if (this.loopState.phase === "optimizer") {
      if (isRunning(optimizer.id)) return false;
      target = optimizer;
    } else if (this.loopState.phase === "evaluator") {
      if (isRunning(optimizer.id) || isRunning(evaluator.id)) return false;
      if (optimizerState.status !== "completed") return false;
      target = evaluator;
    }
    if (!target) return false;
    if (this.plan.maxConcurrency - this.activeAllocations.size <= 0) return false;
    if (this.host.deadlineSignal.aborted) return false;
    const allocation = this.allocateBatch([target]);
    if (!allocation.ok) {
      if (allocation.exhausted) {
        const status = allocation.exhausted;
        const stopReason = BUDGET_STOP_MESSAGES[status as keyof typeof BUDGET_STOP_MESSAGES];
        setGlobalStop({ status, ...(stopReason === undefined ? {} : { stopReason }) });
      }
      return false;
    }
    const allocationForTarget = allocation.allocations.get(target.id);
    if (!allocationForTarget) return false;
    const state = this.steps.get(target.id);
    if (!state) return false;
    const attempt = state.attempts + 1;
    this.activeAllocations.set(target.id, cloneAllocation(allocationForTarget));
    active.set(target.id, {
      stepId: target.id,
      promise: this.launchStep(target, {
        attempt,
        iteration: this.loopState.iteration,
        initialAllocation: allocationForTarget,
        failFastController
      })
    });
    return true;
  }

  /* Outcome processing */

  private async processOutcome(
    stepId: string,
    outcome: StepOutcome,
    context: {
      pausedSnapshots: WorkflowActiveStepState[];
      applyFailure: (stepId: string, error: ToolErrorInfo) => Promise<void>;
      setGlobalStop: (stop: { status: TaskStatus; stopReason?: string }) => void;
    }
  ): Promise<void> {
    this.activeAllocations.delete(stepId);
    const state = this.steps.get(stepId);

    if (outcome.kind === "paused") {
      if (state) state.status = "paused";
      context.pausedSnapshots.push({
        stepId,
        attempt: outcome.attempt,
        ...(outcome.iteration === undefined ? {} : { iteration: outcome.iteration }),
        agent: outcome.agent,
        allocation: cloneAllocation(outcome.allocation)
      });
      await this.host.record("workflow.step.paused", {
        stepId,
        attempt: outcome.attempt,
        ...(outcome.iteration === undefined ? {} : { iteration: outcome.iteration })
      });
      await this.emitProgress("paused", `Step "${stepId}" paused at a safe boundary.`);
      return;
    }

    if (outcome.kind === "cancelled") {
      if (state) {
        state.status = "cancelled";
        state.finishedAt = outcome.finishedAt;
      }
      await this.host.record("workflow.step.cancelled", {
        stepId,
        attempt: outcome.attempt,
        ...(outcome.iteration === undefined ? {} : { iteration: outcome.iteration })
      });
      await this.host.record("usage.updated", { usageStats: this.usageStats() });
      return;
    }

    if (outcome.kind === "completed") {
      const preview = stepPreview(outcome.output);
      if (state) {
        state.status = "completed";
        state.output = outcome.output;
        state.durationMs = (state.durationMs ?? 0) + outcome.durationMs;
        state.finishedAt = outcome.finishedAt;
        state.iteration = outcome.iteration ?? state.iteration;
        delete state.error;
      }
      await this.host.record("workflow.step.completed", {
        stepId,
        attempt: outcome.attempt,
        ...(outcome.iteration === undefined ? {} : { iteration: outcome.iteration }),
        outputPreview: preview,
        outputChars: outcome.output.length,
        durationMs: outcome.durationMs,
        usage: outcome.usage,
        finishedAt: outcome.finishedAt
      });
      await this.host.record("usage.updated", { usageStats: this.usageStats() });
      await this.host.log(
        "info",
        `Workflow step "${stepId}" completed (attempt ${outcome.attempt}).`
      );

      if (this.plan.loop && this.loopState && this.loopState.phase !== "done") {
        if (stepId === this.plan.loop.optimizerStepId) {
          this.loopState.lastOptimizerOutput = outcome.output;
          this.loopState.phase = "evaluator";
        } else if (stepId === this.plan.loop.evaluatorStepId) {
          await this.handleLoopEvaluatorCompleted(outcome.output, context);
        }
      }
      await this.emitProgress("model", `Step "${stepId}" completed.`);
      return;
    }

    // failed
    if (state) {
      state.status = "failed";
      state.error = outcome.error;
      state.finishedAt = outcome.finishedAt;
      state.durationMs = (state.durationMs ?? 0) + outcome.durationMs;
    }
    await this.host.record("workflow.step.failed", {
      stepId,
      attempt: outcome.attempt,
      ...(outcome.iteration === undefined ? {} : { iteration: outcome.iteration }),
      error: outcome.error,
      finishedAt: outcome.finishedAt
    });
    await this.host.record("usage.updated", { usageStats: this.usageStats() });
    await this.host.log(
      "warn",
      `Workflow step "${stepId}" failed (${outcome.error.code}): ${summarize(outcome.error.message, 200)}`
    );

    if (outcome.globalStatus) {
      context.setGlobalStop({
        status: outcome.globalStatus,
        ...(outcome.globalStatus === "timed_out"
          ? { stopReason: "Stopped: maximum wall-clock time was reached." }
          : BUDGET_STOP_MESSAGES[outcome.globalStatus as keyof typeof BUDGET_STOP_MESSAGES]
            ? {
                stopReason:
                  BUDGET_STOP_MESSAGES[outcome.globalStatus as keyof typeof BUDGET_STOP_MESSAGES]
              }
            : {})
      });
      if (this.plan.loop && this.loopState) this.loopState.phase = "done";
      await this.emitProgress("finalizing", `Step "${stepId}" stopped: ${outcome.globalStatus}.`);
      return;
    }

    let failureStepId = stepId;
    let failureError = outcome.error;
    if (this.plan.loop && this.loopState && this.loopState.phase !== "done") {
      const loopFailure = await this.handleLoopStepFailed(stepId, outcome.error);
      failureStepId = loopFailure.stepId;
      failureError = loopFailure.error;
    }
    await context.applyFailure(failureStepId, failureError);
    await this.emitProgress("model", `Step "${stepId}" failed.`);
  }

  private async handleLoopEvaluatorCompleted(
    output: string,
    context: {
      applyFailure: (stepId: string, error: ToolErrorInfo) => Promise<void>;
    }
  ): Promise<void> {
    const loop = this.plan.loop;
    const loopState = this.loopState;
    if (!loop || !loopState) return;
    const passed = output.toUpperCase().includes(loopState.passContains.toUpperCase());
    loopState.lastEvaluatorOutput = output;
    loopState.passed = passed;
    await this.host.record("workflow.loop.iteration", {
      optimizerStepId: loopState.optimizerStepId,
      evaluatorStepId: loopState.evaluatorStepId,
      iteration: loopState.iteration,
      maxIterations: loopState.maxIterations,
      passed,
      feedbackPreview: stepPreview(output)
    });
    await this.recordDecision(
      "loop",
      passed ? "pass" : loopState.iteration < loopState.maxIterations ? "retry" : "exhausted",
      passed
        ? `Evaluator output matched "${loopState.passContains}" at iteration ${loopState.iteration}.`
        : loopState.iteration < loopState.maxIterations
          ? `Evaluator output did not match "${loopState.passContains}"; starting iteration ${loopState.iteration + 1}.`
          : `Evaluator did not match "${loopState.passContains}" within ${loopState.maxIterations} iteration(s).`,
      loopState.evaluatorStepId
    );
    if (passed) {
      loopState.phase = "done";
      await this.host.log(
        "info",
        `Workflow loop passed at iteration ${loopState.iteration}/${loopState.maxIterations}.`
      );
      return;
    }
    if (loopState.iteration < loopState.maxIterations) {
      loopState.iteration += 1;
      loopState.feedback = truncateChars(output, WORKFLOW_OUTPUT_INJECTION_CHARS).text;
      loopState.phase = "optimizer";
      const optimizerState = this.steps.get(loopState.optimizerStepId);
      const evaluatorState = this.steps.get(loopState.evaluatorStepId);
      if (optimizerState) optimizerState.status = "pending";
      if (evaluatorState) evaluatorState.status = "pending";
      await this.host.log(
        "info",
        `Workflow loop iteration ${loopState.iteration - 1} did not pass; retrying optimizer.`
      );
      return;
    }
    loopState.phase = "done";
    loopState.passed = false;
    const error: ToolErrorInfo = {
      code: "workflow_step_failed",
      message: `Workflow loop did not pass within ${loopState.maxIterations} iteration(s).`
    };
    await this.overrideStepFailed(loopState.optimizerStepId, error);
    await this.overrideStepFailed(loopState.evaluatorStepId, error);
    await context.applyFailure(loopState.evaluatorStepId, error);
  }

  private async handleLoopStepFailed(
    stepId: string,
    error: ToolErrorInfo
  ): Promise<{ stepId: string; error: ToolErrorInfo }> {
    const loop = this.plan.loop;
    const loopState = this.loopState;
    if (!loop || !loopState) return { stepId, error };
    loopState.phase = "done";
    loopState.passed = false;
    if (stepId === loopState.optimizerStepId) {
      await this.overrideStepFailed(loopState.evaluatorStepId, {
        code: "workflow_step_failed",
        message: "Workflow loop stopped because the optimizer step failed."
      });
    } else {
      await this.overrideStepFailed(loopState.optimizerStepId, {
        code: "workflow_step_failed",
        message: "Workflow loop stopped because the evaluator step failed."
      });
    }
    return { stepId, error };
  }

  private async overrideStepFailed(stepId: string, error: ToolErrorInfo): Promise<void> {
    const state = this.steps.get(stepId);
    if (!state) return;
    if (state.status === "failed" || state.status === "cancelled") return;
    state.status = "failed";
    state.error = error;
    state.finishedAt = Date.now();
    await this.host.record("workflow.step.failed", {
      stepId,
      attempt: Math.max(1, state.attempts),
      error,
      finishedAt: state.finishedAt
    });
  }

  private async applyFailure(
    stepId: string,
    error: ToolErrorInfo,
    failFastController: AbortController,
    onFatal: (failure: { stepId: string; error: ToolErrorInfo }) => void
  ): Promise<void> {
    if (this.plan.failurePolicy === "fail_fast") {
      await this.recordDecision(
        "failure_policy",
        "abort",
        `Step "${stepId}" failed (${error.code}); fail_fast stops the workflow.`,
        stepId
      );
      onFatal({ stepId, error });
      failFastController.abort();
      return;
    }
    await this.recordDecision(
      "failure_policy",
      "continue",
      `Step "${stepId}" failed (${error.code}); independent steps continue.`,
      stepId
    );
  }

  private async markSkipped(stepId: string, reason: string): Promise<void> {
    const state = this.steps.get(stepId);
    if (!state || state.status !== "pending") return;
    state.status = "skipped";
    state.decision = reason;
    state.finishedAt = Date.now();
    await this.host.record("workflow.step.skipped", { stepId, reason });
  }

  /* Pause */

  private async pauseNow(
    pausedSnapshots: WorkflowActiveStepState[]
  ): Promise<WorkflowRunOutcome | null> {
    const stepsObject: Record<string, WorkflowStepCheckpointState> = {};
    for (const [id, state] of this.steps.entries()) {
      const snapshot = pausedSnapshots.find((item) => item.stepId === id);
      stepsObject[id] = {
        ...state,
        ...(snapshot ? { status: "paused" as const } : {}),
        ...(state.usage === undefined ? {} : { usage: { ...state.usage } })
      };
    }
    const checkpointState: WorkflowCheckpointState = {
      plan: this.plan,
      steps: stepsObject,
      ...(this.loopState === undefined ? {} : { loop: { ...this.loopState } }),
      activeSteps: pausedSnapshots.map((item) => ({
        ...item,
        allocation: cloneAllocation(item.allocation)
      })),
      decisions: this.decisions.map((item) => ({ ...item })),
      ledger: {
        steps: this.ledger.steps,
        toolCalls: this.ledger.toolCalls,
        modelRequests: this.ledger.modelRequests,
        inputTokens: this.ledger.inputTokens,
        outputTokens: this.ledger.outputTokens,
        totalTokens: this.ledger.totalTokens,
        changedFiles: [...this.ledger.changedFiles]
      },
      elapsedMs: this.durationNow(),
      completionSatisfied: null
    };
    const progress = this.buildProgress("paused", "Workflow paused at a safe boundary.");
    this.host.setProgress(progress);
    const saved = await this.host.savePause(checkpointState, progress, this.usageStats());
    return saved ? { kind: "paused" } : null;
  }

  /* Finalization */

  private completionInfo(): {
    explicit: boolean;
    requiredSteps: string[];
    satisfied: boolean;
    failedSteps: string[];
    completedSteps: string[];
    skippedSteps: string[];
  } {
    const explicit = this.plan.requiredSteps !== null;
    const requiredSteps = explicit
      ? [...(this.plan.requiredSteps as string[])]
      : this.plan.steps.map((step) => step.id);
    const completedSteps: string[] = [];
    const failedSteps: string[] = [];
    const skippedSteps: string[] = [];
    for (const step of this.plan.steps) {
      const state = this.steps.get(step.id);
      if (!state) continue;
      if (state.status === "completed") completedSteps.push(step.id);
      else if (state.status === "failed") failedSteps.push(step.id);
      else if (state.status === "skipped") skippedSteps.push(step.id);
    }
    let satisfied: boolean;
    if (explicit) {
      satisfied = requiredSteps.every((id) => this.steps.get(id)?.status === "completed");
    } else {
      satisfied = this.plan.steps.every((step) => {
        const state = this.steps.get(step.id);
        return (
          state !== undefined &&
          (state.status === "completed" ||
            (state.status === "skipped" && state.decision === "condition"))
        );
      });
    }
    return { explicit, requiredSteps, satisfied, failedSteps, completedSteps, skippedSteps };
  }

  private async finalize(
    mode: "cancelled" | "timed_out" | "completion" | "global" | "failure",
    options: {
      globalStop?: { status: TaskStatus; stopReason?: string };
      failure?: { stepId: string; error: ToolErrorInfo };
      continueFailure?: { stepId: string; error: ToolErrorInfo } | null;
    } = {}
  ): Promise<WorkflowRunFinished> {
    let status: TaskStatus = "completed";
    let stopReason: string | undefined;
    let error: ToolErrorInfo | undefined;
    const pendingReason =
      mode === "cancelled"
        ? "cancelled"
        : mode === "timed_out"
          ? "timed_out"
          : mode === "global"
            ? "budget"
            : "failure_policy";

    for (const step of this.plan.steps) {
      const state = this.steps.get(step.id);
      if (!state) continue;
      if (state.status === "pending") {
        state.status = "skipped";
        state.decision = pendingReason;
        state.finishedAt = Date.now();
        await this.host.record("workflow.step.skipped", { stepId: step.id, reason: pendingReason });
      } else if (state.status === "paused") {
        state.status = "cancelled";
        state.finishedAt = Date.now();
        await this.host.record("workflow.step.cancelled", {
          stepId: step.id,
          attempt: Math.max(1, state.attempts)
        });
      }
    }

    if (mode === "cancelled") {
      status = "cancelled";
      stopReason = "Stopped: the task was cancelled.";
    } else if (mode === "timed_out") {
      status = "timed_out";
      stopReason = "Stopped: maximum wall-clock time was reached.";
    } else if (mode === "global" && options.globalStop) {
      status = options.globalStop.status;
      stopReason =
        options.globalStop.stopReason ??
        (options.globalStop.status === "timed_out"
          ? "Stopped: maximum wall-clock time was reached."
          : BUDGET_STOP_MESSAGES[options.globalStop.status as keyof typeof BUDGET_STOP_MESSAGES]);
    } else if (mode === "failure" && options.failure) {
      status = "failed";
      error = {
        code: "workflow_step_failed",
        message: redactSecrets(
          `Workflow step "${options.failure.stepId}" failed: ${options.failure.error.message}`
        )
      };
      stopReason = `Workflow stopped: step "${options.failure.stepId}" failed.`;
    } else {
      const completion = this.completionInfo();
      if (completion.satisfied) {
        status = "completed";
      } else {
        status = "failed";
        const continuedFailure = options.continueFailure ?? null;
        if (continuedFailure) {
          error = {
            code: "workflow_step_failed",
            message: redactSecrets(
              `Workflow step "${continuedFailure.stepId}" failed: ${continuedFailure.error.message}`
            )
          };
          stopReason = `Workflow failed: step "${continuedFailure.stepId}" failed.`;
        } else {
          const missing = completion.requiredSteps.filter(
            (id) => this.steps.get(id)?.status !== "completed"
          );
          error = {
            code: "workflow_completion_failed",
            message: redactSecrets(
              `Required workflow steps were not completed: ${missing.join(", ") || "(none)"}.`
            )
          };
          stopReason = "Workflow failed: completion conditions were not satisfied.";
        }
      }
    }

    const completion = this.completionInfo();
    const completionDecision = completion.satisfied ? "completed" : "failed";
    const completionReason = completion.satisfied
      ? completion.explicit
        ? `All required steps completed: ${completion.requiredSteps.join(", ")}.`
        : "All steps completed or were skipped by conditions."
      : `Required steps not completed; failed: ${completion.failedSteps.join(", ") || "(none)"}, skipped: ${completion.skippedSteps.join(", ") || "(none)"}.`;
    await this.recordDecision("completion", completionDecision, completionReason, undefined);

    const answerParts: string[] = [];
    for (const step of this.plan.steps) {
      const state = this.steps.get(step.id);
      if (state?.status === "completed" && state.output !== undefined && state.output !== "") {
        answerParts.push(`[${step.id}] ${state.output}`);
      }
    }
    const answer = redactSecrets(
      truncateChars(answerParts.join("\n\n"), this.taskBudget().maxAnswerChars).text
    );

    const loopInfo: WorkflowLoopInfo | undefined = this.loopState
      ? {
          optimizerStepId: this.loopState.optimizerStepId,
          evaluatorStepId: this.loopState.evaluatorStepId,
          iteration: this.loopState.iteration,
          maxIterations: this.loopState.maxIterations,
          passed: this.loopState.passed
        }
      : undefined;

    const summarySteps: WorkflowSummaryStep[] = this.plan.steps.map((step) => {
      const state = this.steps.get(step.id);
      const preview = state?.output === undefined ? undefined : stepPreview(state.output);
      return {
        id: step.id,
        name: step.name,
        status: state?.status ?? "pending",
        attempts: state?.attempts ?? 0,
        ...(preview === undefined ? {} : { outputPreview: preview }),
        ...(state?.error === undefined ? {} : { error: state.error }),
        ...(state?.durationMs === undefined ? {} : { durationMs: state.durationMs }),
        ...(state?.usage === undefined ? {} : { usage: state.usage })
      };
    });
    const summary: WorkflowSummary = {
      status,
      answer,
      completedSteps: completion.completedSteps,
      failedSteps: completion.failedSteps,
      skippedSteps: completion.skippedSteps,
      requiredSteps: completion.requiredSteps,
      completionSatisfied: completion.satisfied,
      decisions: this.decisions.map((item) => ({ ...item })),
      ...(loopInfo === undefined ? {} : { loop: loopInfo }),
      steps: summarySteps
    };

    const durationMs = this.durationNow();
    const finalProgress: RuntimeProgress = {
      ...this.buildProgress("finalizing", `Workflow finished: ${status}.`),
      percent: 100
    };
    this.host.setProgress(finalProgress);
    await this.host.record("workflow.summary", { summary });
    await this.host.record("workflow.finished", {
      status,
      durationMs,
      completedSteps: completion.completedSteps.length,
      failedSteps: completion.failedSteps.length,
      skippedSteps: completion.skippedSteps.length,
      completionSatisfied: completion.satisfied
    });
    await this.host.record("workflow.phase", {
      phase: status === "completed" ? "completed" : status === "cancelled" ? "cancelled" : "failed",
      message: `Workflow finished with status "${status}".`
    });
    await this.host.record("task.progress", { progress: finalProgress });
    await this.host.record("usage.updated", { usageStats: this.usageStats() });
    await this.host.log(
      status === "completed" ? "info" : "warn",
      `Workflow "${this.plan.name}" finished with status "${status}" (${completion.completedSteps.length}/${this.plan.steps.length} steps completed).`
    );

    return {
      kind: "finished",
      status,
      answer,
      ...(stopReason === undefined ? {} : { stopReason }),
      ...(error === undefined ? {} : { error }),
      usage: {
        inputTokens: this.ledger.inputTokens,
        outputTokens: this.ledger.outputTokens,
        totalTokens: this.ledger.totalTokens
      },
      usageStats: this.usageStats(),
      steps: this.ledger.steps,
      toolCalls: this.ledger.toolCalls,
      modelRequests: this.ledger.modelRequests,
      durationMs,
      progress: finalProgress
    };
  }
}

function usageModelKey(item: {
  modelId: string | null;
  providerKind: string;
  model: string;
}): string {
  return `${item.modelId ?? ""}|${item.providerKind}|${item.model}`;
}

function evaluateCondition(
  condition: WorkflowCondition,
  context: { input: string; steps: ReadonlyMap<string, { output?: string; status: string }> }
): boolean {
  const text =
    condition.source === "step"
      ? (context.steps.get(condition.stepId ?? "")?.output ?? "")
      : context.input;
  const lower = text.toLowerCase();
  if (condition.equals !== undefined && text.trim() !== condition.equals.trim()) return false;
  if (condition.contains !== undefined && !lower.includes(condition.contains.toLowerCase())) {
    return false;
  }
  if (condition.notContains !== undefined && lower.includes(condition.notContains.toLowerCase())) {
    return false;
  }
  return true;
}

function renderTemplateWithContext(
  template: string,
  context: {
    input: string;
    feedback: string;
    steps: ReadonlyMap<string, { output?: string; status: string }>;
  }
): string {
  return template.replace(/\{\{\s*([^}]*?)\s*\}\}/g, (full, rawName: string) => {
    const name = rawName.trim();
    if (name === "input") return context.input;
    if (name === "feedback") return context.feedback;
    const match = /^steps\.([a-zA-Z0-9_-]+)\.(output|status)$/.exec(name);
    if (!match) return full;
    const step = context.steps.get(match[1] as string);
    if (!step) return "";
    if (match[2] === "status") return step.status;
    return truncateChars(step.output ?? "", WORKFLOW_OUTPUT_INJECTION_CHARS).text;
  });
}
