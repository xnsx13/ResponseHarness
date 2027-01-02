import type {
  AgentBudget,
  AgentResult,
  ApprovalValue,
  FileChange,
  RiskLevel,
  TaskStatus,
  ToolCallRecord,
  ToolErrorInfo,
  ToolPolicy
} from "./types.js";
import type { RuntimeProgress, TaskLogEntry, UsageStats } from "./runtime.js";
import type { WorkflowRunInfo } from "./workflow.js";

/* Workspaces and files */

export interface WorkspaceInfo {
  id: string;
}

export interface FileEntry {
  name: string;
  /** Workspace-relative path with forward slashes. */
  path: string;
  kind: "dir" | "file" | "link";
  size?: number;
}

export interface FileContent {
  path: string;
  content: string | null;
  size: number;
  truncated: boolean;
  binary: boolean;
}

export interface GitStatusInfo {
  isRepo: boolean;
  branch: string | null;
  staged: string[];
  unstaged: string[];
  untracked: string[];
}

export interface GitDiffInfo {
  isRepo: boolean;
  diff: string;
  truncated: boolean;
}

/* Models */

export interface ModelConfigInfo {
  id: string;
  label: string;
  kind: "openai-compatible" | "deepseek" | "mock";
  baseUrl: string;
  model: string;
  temperature: number;
  timeoutMs: number;
  enabled: boolean;
  capabilities: string[];
  maxRetries: number;
  topP?: number;
  maxOutputTokens?: number;
  hasKey: boolean;
  isDefault: boolean;
  createdAt: number;
}

export interface UpsertModelRequest {
  label: string;
  kind?: "openai-compatible" | "deepseek" | "mock";
  baseUrl?: string;
  model: string;
  /** Omitted leaves the stored key unchanged; an empty string clears it. */
  apiKey?: string;
  temperature?: number;
  timeoutMs?: number;
  enabled?: boolean;
  capabilities?: string[];
  maxRetries?: number;
  topP?: number;
  maxOutputTokens?: number;
  isDefault?: boolean;
}

export interface ModelTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

/* Sessions and tasks */

export interface SessionInfo {
  id: string;
  title: string;
  workspaceId: string;
  modelId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CreateSessionRequest {
  title?: string;
  workspaceId: string;
  modelId?: string;
}

export interface TaskOptions {
  maxSteps?: number;
  maxToolCalls?: number;
  maxWallClockMs?: number;
}

export interface CreateTaskRequest {
  sessionId?: string;
  workspaceId: string;
  prompt: string;
  modelId?: string;
  agentId?: string;
  /** When set, the task executes the configured workflow instead of a single Agent turn. */
  workflowId?: string;
  /** When set, the task runs the Stage 7 multi-agent planner/orchestrator instead of a single Agent. */
  multiAgent?: import("./multi-agent.js").MultiAgentTaskOptions;
  /** Per-task Memory override; omitted uses global settings.memory.enabled (default false). */
  memoryOptions?: { enabled: boolean };
  options?: TaskOptions;
  /** Defaults to true. When false the task stays queued until POST /start. */
  autoStart?: boolean;
}

export type TaskState =
  "queued" | "running" | "waiting_approval" | "pausing" | "paused" | TaskStatus;

export interface TaskInfo {
  id: string;
  sessionId: string;
  workspaceId: string;
  modelId: string | null;
  agentId: string | null;
  /** "agent" (default for legacy records), "workflow" or "multi_agent". */
  taskKind?: "agent" | "workflow" | "multi_agent";
  multiAgentOptions?: import("./multi-agent.js").MultiAgentTaskOptions;
  memoryOptions?: { enabled: boolean };
  workflowId?: string | null;
  workflowName?: string | null;
  workflowVersion?: number | null;
  prompt: string;
  state: TaskState;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  budget: AgentBudget;
  lastSeq: number;
  /** True between a pause request and the checkpointed paused state. */
  pauseRequested?: boolean;
  pausedAt?: number | null;
  resumedAt?: number | null;
}

export type TaskPart =
  { kind: "text"; id: string; text: string } | { kind: "tool"; id: string; record: ToolCallRecord };

export interface ApprovalInfo {
  id: string;
  taskId: string;
  toolCallId: string;
  toolName: string;
  riskLevel: RiskLevel;
  argsPreview: string;
  status: "pending" | "resolved";
  value?: ApprovalValue | "cancelled";
  createdAt: number;
  resolvedAt?: number;
}

export type ChangeStatus = "pending" | "accepted" | "rejected";

export interface ChangeInfo extends FileChange {
  id: string;
  taskId: string;
  status: ChangeStatus;
  createdAt: number;
  updatedAt: number;
}

export interface TaskDetail extends TaskInfo {
  parts: TaskPart[];
  approvals: ApprovalInfo[];
  changes: ChangeInfo[];
  answer: string;
  stopReason?: string;
  error?: ToolErrorInfo;
  usage: AgentResult["usage"];
  usageStats: UsageStats;
  progress: RuntimeProgress;
  logs: TaskLogEntry[];
  steps: number;
  toolCalls: number;
  modelRequests: number;
  durationMs: number | null;
  /** Present for workflow tasks (folded from workflow.* events). */
  workflow?: WorkflowRunInfo;
  /** Present for multi-agent tasks (folded from plan/phase/agent/summary events). */
  multiAgent?: import("./multi-agent.js").MultiAgentRunInfo;
  /** Present when memory was enabled or touched by memory events (Stage 8). */
  memory?: import("./memory.js").MemoryRunInfo;
  /** Present when context compaction occurred (Stage 8 AR2). */
  context?: import("./memory.js").ContextRunInfo;
  /** Structured session handoff package (Stage 8 AR5). */
  handoff?: import("./memory.js").HandoffPackage;
}

export interface SessionDetail extends SessionInfo {
  tasks: TaskDetail[];
}

/* Events */

export type TaskEventType =
  | "task.created"
  | "task.queued"
  | "task.started"
  | "task.state"
  | "task.paused"
  | "task.resumed"
  | "task.progress"
  | "task.log"
  | "task.checkpoint"
  | "usage.updated"
  | "message.delta"
  | "message.completed"
  | "tool.created"
  | "tool.updated"
  | "approval.requested"
  | "approval.resolved"
  | "file.changed"
  | "change.updated"
  | "task.finished"
  | "workflow.planned"
  | "workflow.phase"
  | "workflow.step.started"
  | "workflow.step.completed"
  | "workflow.step.failed"
  | "workflow.step.retrying"
  | "workflow.step.paused"
  | "workflow.step.skipped"
  | "workflow.step.cancelled"
  | "workflow.decision"
  | "workflow.loop.iteration"
  | "workflow.summary"
  | "workflow.finished"
  | "plan.created"
  | "plan.updated"
  | "plan.approved"
  | "plan.rejected"
  | "phase.started"
  | "phase.completed"
  | "agent.spawned"
  | "agent.started"
  | "agent.completed"
  | "agent.failed"
  | "agent.cancelled"
  | "agent.paused"
  | "agent.skipped"
  | "agent.conflict"
  | "summary.completed"
  | "memory.injected"
  | "memory.updated"
  | "context.compressed"
  | "handoff.created";

export interface TaskEvent {
  taskId: string;
  seq: number;
  type: TaskEventType;
  ts: number;
  payload: Record<string, unknown>;
}

/* Runtime */

export interface RuntimeLimits extends AgentBudget {
  maxFileBytes: number;
  maxListEntries: number;
  maxSearchResults: number;
  maxDiffBytes: number;
}

export interface RuntimeSettings {
  toolPolicy: ToolPolicy;
  gitAvailable: boolean;
  commandsEnabled: boolean;
  dataDir: string;
}

export interface HealthInfo {
  status: "ok";
  name: string;
  version: string;
  provider: {
    kind: string;
    model: string;
    configured: boolean;
    hasKey?: boolean;
  };
  limits: RuntimeLimits;
  settings: RuntimeSettings;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
  };
}
