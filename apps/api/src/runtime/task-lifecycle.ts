import { HarnessError, type TaskState } from "@response-harness/core";

/** States in which a task still has (or can obtain) a live execution. */
export const ACTIVE_TASK_STATES = new Set<TaskState>([
  "queued",
  "running",
  "waiting_approval",
  "pausing",
  "paused"
]);

export const TERMINAL_TASK_STATES = new Set<TaskState>([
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

export function isTerminalState(state: TaskState): boolean {
  return TERMINAL_TASK_STATES.has(state);
}

const TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  queued: ["running", "cancelled"],
  running: [
    "waiting_approval",
    "pausing",
    "paused",
    "completed",
    "max_steps",
    "max_tool_calls",
    "max_model_requests",
    "max_tokens",
    "max_changed_files",
    "timed_out",
    "cancelled",
    "failed"
  ],
  waiting_approval: [
    "running",
    "completed",
    "max_steps",
    "max_tool_calls",
    "max_model_requests",
    "max_tokens",
    "max_changed_files",
    "timed_out",
    "cancelled",
    "failed"
  ],
  pausing: [
    "paused",
    "completed",
    "max_steps",
    "max_tool_calls",
    "max_model_requests",
    "max_tokens",
    "max_changed_files",
    "timed_out",
    "cancelled",
    "failed"
  ],
  paused: ["running", "cancelled", "failed"],
  completed: [],
  max_steps: [],
  max_tool_calls: [],
  max_model_requests: [],
  max_tokens: [],
  max_changed_files: [],
  timed_out: [],
  cancelled: [],
  failed: []
};

export function canTransition(from: TaskState, to: TaskState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: TaskState, to: TaskState): void {
  if (!canTransition(from, to)) {
    throw new HarnessError(
      "task_invalid_state",
      `Task cannot transition from "${from}" to "${to}".`
    );
  }
}
