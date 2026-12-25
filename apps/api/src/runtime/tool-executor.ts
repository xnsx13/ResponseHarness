import {
  ToolRegistry,
  type RegisteredTool,
  type ToolContext,
  type ToolExecutionResult
} from "@response-harness/core";

export interface ToolLifecycleObserver {
  started?: (toolName: string, startedAt: number) => void;
  finished?: (
    toolName: string,
    outcome: { ok: boolean; durationMs: number; outputBytes: number }
  ) => void;
}

/**
 * Normalizes a tool's return value into the runtime's standard result shape.
 * Output truncation remains in the Agent (which owns the token/output budget);
 * this boundary only guarantees types and a consistent error object.
 */
export function normalizeToolExecutionResult(result: ToolExecutionResult): ToolExecutionResult {
  const ok = result.ok === true;
  const output = typeof result.output === "string" ? result.output : "";
  const normalized: ToolExecutionResult = {
    ok,
    output,
    truncated: result.truncated === true
  };
  if (!ok) {
    normalized.error = result.error ?? {
      code: "tool_failed",
      message: "The tool reported a failure."
    };
  } else if (result.error) {
    normalized.error = result.error;
  }
  if (result.changes && result.changes.length > 0) {
    normalized.changes = result.changes.map((change) => ({ ...change }));
  }
  if (result.activateTools && result.activateTools.length > 0) {
    normalized.activateTools = [
      ...new Set(result.activateTools.filter((name) => typeof name === "string"))
    ];
  }
  return normalized;
}

/**
 * Wraps a Registry's tools with a lifecycle observer while keeping the
 * original schema validation and execution semantics untouched. Permission
 * checks and approvals remain in the Agent/ConfigService layers.
 */
export function instrumentToolRegistry(
  registry: ToolRegistry,
  observer: ToolLifecycleObserver = {}
): ToolRegistry {
  const wrapped = new ToolRegistry();
  for (const tool of registry.entries()) {
    const instrumented: RegisteredTool = {
      ...tool,
      validate: (input) => tool.validate(input),
      execute: async (input: unknown, context: ToolContext) => {
        const startedAt = Date.now();
        observer.started?.(tool.name, startedAt);
        try {
          const result = normalizeToolExecutionResult(await tool.execute(input, context));
          observer.finished?.(tool.name, {
            ok: result.ok,
            durationMs: Math.max(0, Date.now() - startedAt),
            outputBytes: Buffer.byteLength(result.output, "utf8")
          });
          return result;
        } catch (error) {
          observer.finished?.(tool.name, {
            ok: false,
            durationMs: Math.max(0, Date.now() - startedAt),
            outputBytes: 0
          });
          throw error;
        }
      }
    };
    wrapped.register(instrumented);
  }
  return wrapped;
}
