import type { ErrorCode } from "./errors.js";
import type { ToolOrigin } from "./extensions.js";

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ModelToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: ChatRole;
  content: string | null;
  tool_call_id?: string;
  tool_calls?: ModelToolCall[];
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export type FinishReason = "stop" | "length" | "tool_calls" | "content_filter" | "other" | null;

export interface ModelRequest {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  signal?: AbortSignal;
}

export interface ModelResponse {
  message: ChatMessage;
  finishReason: FinishReason;
  usage?: TokenUsage;
}

export type ModelStreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; call: ModelToolCall }
  | { type: "finish"; finishReason: FinishReason; usage?: TokenUsage };

export interface ModelProvider {
  readonly kind: string;
  readonly model: string;
  complete(request: ModelRequest): Promise<ModelResponse>;
  /** Optional streaming interface; the agent falls back to complete() when absent. */
  stream?(request: ModelRequest): AsyncIterable<ModelStreamEvent>;
}

/** Permission levels from spec/SECURITY.md. */
export type RiskLevel = "L0" | "L1" | "L2" | "L3" | "L4" | "L5";

/** Declarative usage example attached to a tool contribution. */
export interface ToolExample {
  description?: string;
  arguments: Record<string, string | number | boolean | string[]>;
}

export type ToolPolicy = "allow" | "ask" | "deny";

export interface ToolContext {
  signal: AbortSignal;
  /** Reserves one changed-file slot; throws when the task change budget is exhausted. */
  trackChange(workspaceRelativePath: string): void;
}

export interface ToolErrorInfo {
  code: ErrorCode;
  message: string;
}

export interface FileChange {
  /** Workspace-relative path with forward slashes. */
  path: string;
  changeType: "created" | "modified";
  bytesBefore: number;
  bytesAfter: number;
  /** Null when the file did not exist or could not be read as text. */
  before: string | null;
  after: string | null;
  /** True when before/after content was capped for transport. */
  truncated: boolean;
}

export interface ToolExecutionResult {
  ok: boolean;
  /** Model-facing text. The agent truncates it to the tool output budget. */
  output: string;
  truncated?: boolean;
  error?: ToolErrorInfo;
  changes?: FileChange[];
  /** Tool names activated for subsequent model requests (dynamic tool discovery). */
  activateTools?: string[];
}

export interface RegisteredTool {
  readonly name: string;
  /** Where this tool came from; omitted means builtin. */
  readonly origin?: ToolOrigin;
  readonly description: string;
  /** JSON Schema for the tool arguments, sent to the model. */
  readonly parameters: Record<string, unknown>;
  readonly riskLevel: RiskLevel;
  readonly idempotent: boolean;
  readonly timeoutMs?: number;
  /** Optional tool namespace/capability metadata used by discovery and catalog views. */
  readonly namespace?: string;
  readonly category?: string;
  readonly examples?: ToolExample[];
  /**
   * Marks tool output as untrusted external data (e.g. remote MCP servers).
   * The agent labels tool messages accordingly; it never grants instructions
   * or permission changes any extra authority.
   */
  readonly untrustedOutput?: boolean;
  /** Validates raw model arguments; throws a HarnessError with code tool_invalid_input. */
  validate(input: unknown): unknown;
  execute(input: unknown, context: ToolContext): Promise<ToolExecutionResult>;
}

export interface AgentBudget {
  maxSteps: number;
  maxToolCalls: number;
  maxModelRequests: number;
  /** Null disables the token budget (providers may not report usage). */
  maxTotalTokens: number | null;
  maxWallClockMs: number;
  maxToolTimeoutMs: number;
  maxToolOutputBytes: number;
  maxChangedFiles: number;
  maxAnswerChars: number;
}

export type ToolCallStatus =
  | "pending"
  | "awaiting_approval"
  | "running"
  | "success"
  | "error"
  | "denied"
  | "timeout"
  | "cancelled";

export interface ToolCallRecord {
  id: string;
  step: number;
  name: string;
  riskLevel: RiskLevel | null;
  argsPreview: string;
  status: ToolCallStatus;
  startedAt: number;
  durationMs: number;
  outputSummary: string;
  outputBytes: number;
  truncated: boolean;
  approvalId?: string;
  error?: ToolErrorInfo;
  changes?: FileChange[];
}

export type TaskStatus =
  | "completed"
  | "max_steps"
  | "max_tool_calls"
  | "max_model_requests"
  | "max_tokens"
  | "max_changed_files"
  | "timed_out"
  | "cancelled"
  | "failed";

export interface AgentResult {
  taskId: string;
  status: TaskStatus;
  /** Final assistant text. Empty when the task stopped before the model produced one. */
  answer: string;
  /** Human-readable explanation for non-completed statuses. */
  stopReason?: string;
  error?: ToolErrorInfo;
  finishReason: FinishReason;
  steps: number;
  toolCalls: number;
  modelRequests: number;
  usage: TokenUsage;
  /** Number of model requests whose provider reported token usage. */
  usageReportedRequests: number;
  toolCallRecords: ToolCallRecord[];
  changes: FileChange[];
  startedAt: number;
  durationMs: number;
}

export type ApprovalValue = "allow" | "deny" | "allow_always";

export interface ApprovalRequest {
  approvalId: string;
  toolCallId: string;
  toolName: string;
  riskLevel: RiskLevel;
  argsPreview: string;
}

export interface ApprovalDecision {
  value: ApprovalValue | "cancelled";
}

export type AgentEvent =
  | { type: "message.delta"; messageId: string; delta: string }
  | { type: "message.completed"; messageId: string; text: string }
  | { type: "tool.created"; record: ToolCallRecord }
  | { type: "tool.updated"; record: ToolCallRecord }
  | {
      type: "approval.requested";
      approvalId: string;
      toolCallId: string;
      toolName: string;
      riskLevel: RiskLevel;
      argsPreview: string;
    }
  | { type: "approval.resolved"; approvalId: string; value: ApprovalValue | "cancelled" }
  | { type: "file.changed"; change: FileChange };
