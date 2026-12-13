import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HarnessError } from "@response-harness/core";
import type {
  ChatMessage,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ModelToolCall,
  RegisteredTool,
  ToolContext,
  ToolExecutionResult
} from "@response-harness/core";

export async function makeTempDir(prefix = "harness-test-"): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function removeDir(directory: string): Promise<void> {
  await fs.rm(directory, { recursive: true, force: true });
}

export function toolCall(id: string, name: string, args: unknown): ModelToolCall {
  return {
    id,
    type: "function",
    function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) }
  };
}

export interface ScriptedResponse {
  message: ChatMessage;
  finishReason?: ModelResponse["finishReason"];
  usage?: ModelResponse["usage"];
}

export type ScriptedResponder = (
  request: ModelRequest,
  index: number
) => ScriptedResponse | Promise<ScriptedResponse>;

export interface TestProvider extends ModelProvider {
  calls: ModelRequest[];
}

export function scriptedProvider(script: ScriptedResponse[] | ScriptedResponder): TestProvider {
  const calls: ModelRequest[] = [];
  return {
    kind: "test",
    model: "test-model",
    calls,
    complete: async (request: ModelRequest): Promise<ModelResponse> => {
      const index = calls.length;
      calls.push(request);
      if (request.signal?.aborted) {
        throw new HarnessError("provider_aborted", "The model request was cancelled.");
      }
      const spec = typeof script === "function" ? await script(request, index) : script[index];
      if (!spec) throw new Error(`No scripted response for model request ${index}.`);
      return {
        message: spec.message,
        finishReason: spec.finishReason ?? null,
        ...(spec.usage === undefined ? {} : { usage: spec.usage })
      };
    }
  };
}

export function assistantText(content: string): ScriptedResponse {
  return { message: { role: "assistant", content }, finishReason: "stop" };
}

export function assistantToolCalls(
  calls: ModelToolCall[],
  content: string | null = null
): ScriptedResponse {
  return { message: { role: "assistant", content, tool_calls: calls }, finishReason: "tool_calls" };
}

export function stubTool(
  name: string,
  execute: (input: unknown, context: ToolContext) => Promise<ToolExecutionResult>,
  overrides: Partial<RegisteredTool> = {}
): RegisteredTool {
  return {
    name,
    description: `${name} test stub`,
    parameters: { type: "object", properties: {} },
    riskLevel: "L0",
    idempotent: true,
    validate: (input: unknown) => input,
    execute,
    ...overrides
  };
}

export function ok(output: string, changes?: ToolExecutionResult["changes"]): ToolExecutionResult {
  return { ok: true, output, ...(changes === undefined ? {} : { changes }) };
}

export function testContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    signal: new AbortController().signal,
    trackChange: () => {},
    ...overrides
  };
}

/** Creates a file symlink; returns false when the platform refuses (e.g. Windows without privileges). */
export async function tryFileSymlink(target: string, linkPath: string): Promise<boolean> {
  try {
    await fs.symlink(target, linkPath, "file");
    return true;
  } catch {
    return false;
  }
}
