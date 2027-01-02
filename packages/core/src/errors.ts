export type ErrorCode =
  | "invalid_request"
  | "payload_too_large"
  | "not_found"
  | "workspace_not_found"
  | "workspace_exists"
  | "workspace_invalid"
  | "workspace_escape"
  | "secret_file_blocked"
  | "file_too_large"
  | "unsupported_file"
  | "provider_unconfigured"
  | "provider_timeout"
  | "provider_aborted"
  | "provider_auth"
  | "provider_rate_limited"
  | "provider_bad_request"
  | "provider_upstream"
  | "provider_network"
  | "provider_invalid_response"
  | "provider_truncated"
  | "config_invalid"
  | "config_in_use"
  | "config_unavailable"
  | "config_forbidden"
  | "tool_unknown"
  | "tool_denied"
  | "tool_invalid_input"
  | "tool_failed"
  | "tool_timeout"
  | "tool_cancelled"
  | "budget_exceeded"
  | "task_timeout"
  | "task_cancelled"
  | "task_invalid_state"
  | "task_checkpoint_invalid"
  | "memory_secret_rejected"
  | "memory_scope_forbidden"
  | "workflow_step_failed"
  | "workflow_completion_failed"
  | "internal";

export interface HarnessErrorOptions {
  retryable?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class HarnessError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, options: HarnessErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "HarnessError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    if (options.details !== undefined) this.details = options.details;
  }
}

export function isHarnessError(value: unknown): value is HarnessError {
  return value instanceof HarnessError;
}

export interface ErrorInfo {
  code: ErrorCode;
  message: string;
}

/** Maps any thrown value to a classified, client-safe error description. */
export function errorInfo(value: unknown, fallbackCode: ErrorCode = "internal"): ErrorInfo {
  if (isHarnessError(value)) return { code: value.code, message: value.message };
  if (value instanceof Error && value.message)
    return { code: fallbackCode, message: value.message };
  return { code: fallbackCode, message: "Unexpected error." };
}
