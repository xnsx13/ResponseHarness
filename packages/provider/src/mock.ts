import { HarnessError } from "@response-harness/core";
import type {
  ChatMessage,
  FinishReason,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ModelStreamEvent,
  ModelToolCall,
  TokenUsage
} from "@response-harness/core";

export interface ScriptedProviderOptions {
  model?: string;
  /** Artificial latency before each response, used to exercise cancellation in development. */
  delayMs?: number;
  /** Delay between streamed text chunks. */
  chunkDelayMs?: number;
}

const NOTES_PATH = "harness-notes.md";
const CHUNK_SIZE = 18;

interface ScriptedResponse {
  content: string;
  calls: ModelToolCall[];
  finishReason: FinishReason;
}

function delay(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new HarnessError("provider_aborted", "The model request was cancelled."));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal?.aborted) {
      clearTimeout(timer);
      reject(new HarnessError("provider_aborted", "The model request was cancelled."));
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function usageFor(messages: ChatMessage[], output: string): TokenUsage {
  const inputTokens = estimateTokens(messages.map((message) => message.content ?? "").join("\n"));
  const outputTokens = estimateTokens(output);
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
}

function toolOutput(message: ChatMessage | undefined): string {
  if (!message?.content) return "";
  try {
    const parsed = JSON.parse(message.content) as { output?: unknown };
    return typeof parsed.output === "string" ? parsed.output : "";
  } catch {
    return "";
  }
}

function listedFiles(listing: string): string[] {
  return listing
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("FILE "))
    .map((line) => line.slice(5).split(" (")[0]?.trim() ?? "")
    .filter((name) => name.length > 0);
}

function call(id: string, name: string, args: Record<string, unknown>): ModelToolCall {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

/**
 * Offline development fixture. It replays a fixed list → read → write → answer
 * script so the agent loop, tools and UI can be exercised without a model key.
 * It never calls a model and must not be used as a real provider.
 */
export class ScriptedProvider implements ModelProvider {
  readonly kind = "mock";
  readonly model: string;
  private readonly delayMs: number;
  private readonly chunkDelayMs: number;

  constructor(options: ScriptedProviderOptions = {}) {
    this.model = options.model ?? "mock-coder";
    this.delayMs = options.delayMs ?? 0;
    this.chunkDelayMs = options.chunkDelayMs ?? 10;
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    const response = await this.build(request);
    return {
      message: {
        role: "assistant",
        content: response.content,
        ...(response.calls.length > 0 ? { tool_calls: response.calls } : {})
      },
      finishReason: response.finishReason,
      usage: usageFor(request.messages, response.content + JSON.stringify(response.calls))
    };
  }

  async *stream(request: ModelRequest): AsyncGenerator<ModelStreamEvent> {
    const response = await this.build(request);

    for (let index = 0; index < response.content.length; index += CHUNK_SIZE) {
      await delay(this.chunkDelayMs, request.signal);
      yield { type: "text", delta: response.content.slice(index, index + CHUNK_SIZE) };
    }

    for (const toolCall of response.calls) yield { type: "tool_call", call: toolCall };

    yield {
      type: "finish",
      finishReason: response.finishReason,
      usage: usageFor(request.messages, response.content + JSON.stringify(response.calls))
    };
  }

  private async build(request: ModelRequest): Promise<ScriptedResponse> {
    if (request.signal?.aborted) {
      throw new HarnessError("provider_aborted", "The model request was cancelled.");
    }
    await delay(this.delayMs, request.signal);

    const toolResults = request.messages.filter((message) => message.role === "tool");
    const step = toolResults.length;

    if (step === 0) {
      return {
        content: "Listing the workspace before touching anything.",
        calls: [call("mock-call-1", "list_files", { path: "." })],
        finishReason: "tool_calls"
      };
    }

    const files = listedFiles(toolOutput(toolResults[0]));
    const firstFile = files[0];

    if (step === 1) {
      if (!firstFile) {
        return {
          content:
            "The workspace root has no readable files, so there was nothing to inspect. This reply comes from the built-in mock provider.",
          calls: [],
          finishReason: "stop"
        };
      }
      return {
        content: `Reading ${firstFile}.`,
        calls: [call("mock-call-2", "read_file", { path: firstFile })],
        finishReason: "tool_calls"
      };
    }

    if (step === 2) {
      const note = [
        "# Harness mock run",
        "",
        "Written by the built-in mock provider to exercise the write tool.",
        "",
        "Files seen in the workspace root:",
        ...files.map((file) => `- ${file}`),
        ""
      ].join("\n");
      return {
        content: `Recording the workspace contents in ${NOTES_PATH}.`,
        calls: [call("mock-call-3", "write_file", { path: NOTES_PATH, content: note })],
        finishReason: "tool_calls"
      };
    }

    return {
      content: [
        "This reply comes from the built-in mock provider, which replays a fixed script instead of calling a model.",
        "",
        `- Listed the workspace root (${files.length} file(s)).`,
        firstFile ? `- Read \`${firstFile}\`.` : "- Found no readable file to read.",
        `- Wrote \`${NOTES_PATH}\` with the file list.`,
        "",
        "Review the diff below to see the recorded change."
      ].join("\n"),
      calls: [],
      finishReason: "stop"
    };
  }
}
