import type {
  AgentResult,
  ChatMessage,
  FileChange,
  FinishReason,
  TokenUsage,
  ToolCallRecord
} from "./types.js";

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
