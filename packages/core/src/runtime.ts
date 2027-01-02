import type {
  AgentResult,
  ChatMessage,
  FileChange,
  FinishReason,
  TokenUsage,
  ToolCallRecord
} from "./types.js";
import type { MultiAgentCheckpointState } from "./multi-agent.js";
import type {
  WorkflowDecisionRecord,
  WorkflowRunPlan,
  WorkflowStepBudgetAllocation,
  WorkflowStepCheckpointState
} from "./workflow.js";

/** Approximate, monotonic task progress derived from budget usage (not a percentage of unknown work). */
export interface RuntimeProgress {
  phase: "queued" | "starting" | "model" | "tool" | "waiting_approval" | "paused" | "finalizing";
  percent: number;
  currentStep: number;
  maxSteps: number;
  toolCalls: number;
  modelRequests: number;
  message?: string;
  updatedAt: number;
  /** Completed/settled workflow steps so far (workflow tasks only). */
  workflowStepIndex?: number;
  workflowTotalSteps?: number;
  workflowStepId?: string;
  /** Completed/settled multi-agent subtasks so far (multi-agent tasks only). */
  subtasksCompleted?: number;
  subtasksTotal?: number;
}

export interface TaskLogEntry {
  ts: number;
  level: "info" | "warn" | "error";
  message: string;
  step?: number;
}

export interface UsageModelBreakdown {
  modelId: string | null;
  providerKind: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  requests: number;
}

export interface UsageStats extends TokenUsage {
  steps: number;
  modelRequests: number;
  toolCalls: number;
  /** Requests whose provider did not report token usage. Never estimated. */
  unreportedRequests: number;
  usageReported: boolean;
  byModel: UsageModelBreakdown[];
}

/** Agent state persisted at safe boundaries so paused tasks can resume (including after restart). */
export interface AgentCheckpointState {
  messages: ChatMessage[];
  steps: number;
  toolCalls: number;
  modelRequests: number;
  totalTokens: number;
  usage: TokenUsage;
  usageReportedRequests: number;
  toolCallRecords: ToolCallRecord[];
  changes: FileChange[];
  answer: string;
  finishReason: FinishReason;
  activeElapsedMs: number;
}

export interface TaskCheckpoint {
  version: 1;
  taskId: string;
  savedAt: number;
  state: "paused";
  agent: AgentCheckpointState;
  progress: RuntimeProgress;
  usage: UsageStats;
}

export interface WorkflowLoopState {
  optimizerStepId: string;
  evaluatorStepId: string;
  iteration: number;
  maxIterations: number;
  passContains: string;
  feedback: string;
  passed: boolean | null;
  /** Scheduler position inside the current loop iteration. */
  phase: "optimizer" | "evaluator" | "done";
  lastOptimizerOutput?: string;
  lastEvaluatorOutput?: string;
}

export interface WorkflowActiveStepState {
  stepId: string;
  attempt: number;
  iteration?: number;
  agent: AgentCheckpointState;
  allocation: WorkflowStepBudgetAllocation;
}

/** Consumed workflow budget across completed steps (active step usage is accounted on completion). */
export interface WorkflowLedgerState {
  steps: number;
  toolCalls: number;
  modelRequests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  changedFiles: string[];
}

/** Durable workflow execution state saved when a workflow task pauses at a safe boundary. */
export interface WorkflowCheckpointState {
  plan: WorkflowRunPlan;
  steps: Record<string, WorkflowStepCheckpointState>;
  loop?: WorkflowLoopState;
  activeSteps: WorkflowActiveStepState[];
  decisions: WorkflowDecisionRecord[];
  ledger: WorkflowLedgerState;
  /** Active execution time accumulated before the pause (paused time excluded). */
  elapsedMs: number;
  completionSatisfied: boolean | null;
}

export interface WorkflowTaskCheckpoint {
  version: 2;
  taskId: string;
  savedAt: number;
  state: "paused";
  kind: "workflow";
  workflow: WorkflowCheckpointState;
  progress: RuntimeProgress;
  usage: UsageStats;
}

export interface MultiAgentTaskCheckpoint {
  version: 3;
  taskId: string;
  savedAt: number;
  state: "paused";
  kind: "multi_agent";
  multiAgent: MultiAgentCheckpointState;
  progress: RuntimeProgress;
  usage: UsageStats;
}

export type AnyTaskCheckpoint = TaskCheckpoint | WorkflowTaskCheckpoint | MultiAgentTaskCheckpoint;

export type AgentBoundaryHook = (
  state: AgentCheckpointState,
  activeElapsedMs: number
) => Promise<void> | void;

export interface RuntimeSummary {
  status: AgentResult["status"];
  answer: string;
  stopReason?: string;
  error?: AgentResult["error"];
  usage: AgentResult["usage"];
  usageStats: UsageStats;
  steps: number;
  toolCalls: number;
  modelRequests: number;
  durationMs: number;
}
