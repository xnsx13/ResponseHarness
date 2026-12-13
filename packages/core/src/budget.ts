import type { AgentBudget } from "./types.js";

export type BudgetStopReason =
  "max_steps" | "max_tool_calls" | "max_model_requests" | "max_tokens" | "max_changed_files";

export const DEFAULT_AGENT_BUDGET: AgentBudget = {
  maxSteps: 8,
  maxToolCalls: 20,
  maxModelRequests: 12,
  maxTotalTokens: null,
  maxWallClockMs: 240_000,
  maxToolTimeoutMs: 30_000,
  maxToolOutputBytes: 12_000,
  maxChangedFiles: 8,
  maxAnswerChars: 12_000
};

export function resolveBudget(overrides?: Partial<AgentBudget>): AgentBudget {
  return { ...DEFAULT_AGENT_BUDGET, ...overrides };
}

/**
 * Enforces every agent budget in code. Each check returns the reason the task
 * must stop, or null when the operation is still within budget.
 */
export class BudgetTracker {
  steps = 0;
  toolCalls = 0;
  modelRequests = 0;
  totalTokens = 0;
  readonly changedFiles = new Set<string>();

  constructor(readonly limits: AgentBudget) {}

  checkBeforeModelRequest(): BudgetStopReason | null {
    if (this.steps >= this.limits.maxSteps) return "max_steps";
    if (this.modelRequests >= this.limits.maxModelRequests) return "max_model_requests";
    return null;
  }

  beginModelRequest(): void {
    this.steps += 1;
    this.modelRequests += 1;
  }

  checkBeforeToolCall(): BudgetStopReason | null {
    return this.toolCalls >= this.limits.maxToolCalls ? "max_tool_calls" : null;
  }

  beginToolCall(): void {
    this.toolCalls += 1;
  }

  recordUsage(totalTokens: number): BudgetStopReason | null {
    this.totalTokens += totalTokens;
    const limit = this.limits.maxTotalTokens;
    return limit !== null && this.totalTokens > limit ? "max_tokens" : null;
  }

  reserveChange(workspaceRelativePath: string): BudgetStopReason | null {
    if (this.changedFiles.has(workspaceRelativePath)) return null;
    if (this.changedFiles.size >= this.limits.maxChangedFiles) return "max_changed_files";
    this.changedFiles.add(workspaceRelativePath);
    return null;
  }
}

export const BUDGET_STOP_MESSAGES: Record<BudgetStopReason, string> = {
  max_steps: "Stopped: maximum agent step budget reached.",
  max_tool_calls: "Stopped: maximum tool-call budget reached.",
  max_model_requests: "Stopped: maximum model request budget reached.",
  max_tokens: "Stopped: maximum token budget reached.",
  max_changed_files: "Stopped: maximum changed-file budget reached."
};
