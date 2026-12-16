import { z } from "zod";
import { HarnessError, redactSecrets, type ErrorCode } from "@response-harness/core";
import type {
  FinishReason,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ModelStreamEvent,
  ModelToolCall,
  TokenUsage
} from "@response-harness/core";

export interface OpenAICompatibleOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  /** Injection point for tests. */
  fetchImpl?: typeof fetch;
}

const toolCallSchema = z
  .object({
    id: z.string().min(1).optional(),
    type: z.literal("function").optional(),
    function: z.object({
      name: z.string().min(1),
      // Some compatible providers return an object instead of a JSON string.
      arguments: z.union([z.string(), z.record(z.unknown())])
    })
  })
  .passthrough();

const usageSchema = z
  .object({
    prompt_tokens: z.number().nonnegative().optional(),
    completion_tokens: z.number().nonnegative().optional(),
    total_tokens: z.number().nonnegative().optional()
  })
  .passthrough();

const responseSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            finish_reason: z.string().nullable().optional(),
            message: z
              .object({
                role: z.string().optional(),
                content: z.string().nullable().optional(),
                tool_calls: z.array(toolCallSchema).nullable().optional()
              })
              .passthrough()
          })
          .passthrough()
      )
      .min(1),
    usage: usageSchema.nullable().optional()
  })
  .passthrough();

const streamChunkSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            delta: z
              .object({
                content: z.string().nullable().optional(),
                tool_calls: z
                  .array(
                    z
                      .object({
                        index: z.number().int(),
                        id: z.string().optional(),
                        function: z
                          .object({
                            name: z.string().optional(),
                            arguments: z.string().optional()
                          })
                          .optional()
                      })
                      .passthrough()
                  )
                  .optional()
              })
              .passthrough()
              .optional(),
            finish_reason: z.string().nullable().optional()
          })
          .passthrough()
      )
      .optional(),
    usage: usageSchema.nullable().optional()
  })
  .passthrough();

export { redactSecrets } from "@response-harness/core";

function classifyStatus(status: number): { code: ErrorCode; retryable: boolean; message: string } {
  if (status === 401 || status === 403) {
    return {
      code: "provider_auth",
      retryable: false,
      message: `The model provider rejected the credentials (HTTP ${status}).`
    };
  }
  if (status === 408 || status === 504) {
    return {
      code: "provider_timeout",
      retryable: true,
      message: `The model provider timed out (HTTP ${status}).`
    };
  }
  if (status === 429) {
    return {
      code: "provider_rate_limited",
      retryable: true,
      message: "The model provider rate-limited the request (HTTP 429)."
    };
  }
  if (status === 402) {
    return {
      code: "provider_upstream",
      retryable: false,
      message: "The model provider account has insufficient balance (HTTP 402)."
    };
  }
  if (status === 404) {
    return {
      code: "provider_upstream",
      retryable: false,
      message: "The model provider endpoint was not found (HTTP 404). Check the base URL."
    };
  }
  if (status === 400 || status === 422) {
    return {
      code: "provider_bad_request",
      retryable: false,
      message: `The model provider rejected the request (HTTP ${status}).`
    };
  }
  if (status >= 500) {
    return {
      code: "provider_upstream",
      retryable: true,
      message: `The model provider failed (HTTP ${status}).`
    };
  }
  return {
    code: "provider_upstream",
    retryable: false,
    message: `The model provider returned HTTP ${status}.`
  };
}

function normalizeFinishReason(value: string | null | undefined): FinishReason {
  switch (value) {
    case "stop":
    case "length":
    case "tool_calls":
    case "content_filter":
      return value;
    case null:
    case undefined:
      return null;
    default:
      return "other";
  }
}

function describeCause(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  const text =
    cause instanceof Error
      ? `${cause.name}: ${cause.message}`
      : error instanceof Error
        ? error.message
        : "unknown error";
  return redactSecrets(text).slice(0, 200);
}

function mapUsage(raw: z.infer<typeof usageSchema> | null | undefined): TokenUsage | undefined {
  if (!raw) return undefined;
  const inputTokens = raw.prompt_tokens ?? 0;
  const outputTokens = raw.completion_tokens ?? 0;
  return {
    inputTokens,
    outputTokens,
    totalTokens: raw.total_tokens ?? inputTokens + outputTokens
  };
}

interface ParsedResponse {
  content: string | null;
  toolCalls: ModelToolCall[];
  finishReason: FinishReason;
  usage?: TokenUsage;
}

function parseCompleteData(data: unknown): ParsedResponse {
  const parsed = responseSchema.safeParse(data);
  if (!parsed.success) {
    throw new HarnessError(
      "provider_invalid_response",
      "The model provider returned an unexpected response shape.",
      { details: { issues: parsed.error.issues.slice(0, 3) } }
    );
  }

  const choice = parsed.data.choices[0];
  if (!choice) {
    throw new HarnessError("provider_invalid_response", "The model provider returned no choices.");
  }
  const rawMessage = choice.message;
  if (rawMessage.role !== undefined && rawMessage.role !== "assistant") {
    throw new HarnessError(
      "provider_invalid_response",
      `Expected an assistant message, received "${rawMessage.role}".`
    );
  }

  const toolCalls: ModelToolCall[] = (rawMessage.tool_calls ?? []).map((call, index) => ({
    id: call.id ?? `call_${index + 1}`,
    type: "function",
    function: {
      name: call.function.name,
      arguments:
        typeof call.function.arguments === "string"
          ? call.function.arguments
          : JSON.stringify(call.function.arguments)
    }
  }));

  const usage = mapUsage(parsed.data.usage);
  return {
    content: rawMessage.content ?? null,
    toolCalls,
    finishReason: normalizeFinishReason(choice.finish_reason),
    ...(usage === undefined ? {} : { usage })
  };
}

export class OpenAICompatibleProvider implements ModelProvider {
  readonly kind: string = "openai-compatible";
  readonly model: string;

  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly temperature: number;
  private readonly topP: number | undefined;
  private readonly maxOutputTokens: number | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAICompatibleOptions) {
    const baseUrl = options.baseUrl?.trim() ?? "";
    if (!baseUrl) throw new HarnessError("provider_unconfigured", "MODEL_BASE_URL is required.");
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new HarnessError(
        "provider_unconfigured",
        "MODEL_BASE_URL must be an absolute http(s) URL."
      );
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new HarnessError(
        "provider_unconfigured",
        "MODEL_BASE_URL must use the http or https protocol."
      );
    }
    const model = options.model?.trim() ?? "";
    if (!model) throw new HarnessError("provider_unconfigured", "MODEL_NAME is required.");

    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.model = model;
    this.apiKey = options.apiKey?.trim() ?? "";
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.temperature = options.temperature ?? 0.2;
    this.topP = options.topP;
    this.maxOutputTokens = options.maxOutputTokens;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    const { signal, timeoutSignal } = this.signalsFor(request);
    const response = await this.send(request, false, signal, timeoutSignal);
    let data: unknown;
    try {
      data = await response.json();
    } catch (error) {
      throw this.classifyTransportError(error, request.signal, timeoutSignal, true);
    }

    const parsed = parseCompleteData(data);
    return {
      message: {
        role: "assistant",
        content: parsed.content,
        ...(parsed.toolCalls.length > 0 ? { tool_calls: parsed.toolCalls } : {})
      },
      finishReason: parsed.finishReason,
      ...(parsed.usage === undefined ? {} : { usage: parsed.usage })
    };
  }

  async *stream(request: ModelRequest): AsyncGenerator<ModelStreamEvent> {
    const { signal, timeoutSignal } = this.signalsFor(request);
    const response = await this.send(request, true, signal, timeoutSignal);
    const contentType = response.headers.get("content-type") ?? "";

    if (!contentType.includes("text/event-stream")) {
      // The upstream ignored stream:true; treat the body as a complete response.
      let data: unknown;
      try {
        data = await response.json();
      } catch (error) {
        throw this.classifyTransportError(error, request.signal, timeoutSignal, true);
      }
      const parsed = parseCompleteData(data);
      if (parsed.content) yield { type: "text", delta: parsed.content };
      for (const call of parsed.toolCalls) yield { type: "tool_call", call };
      yield {
        type: "finish",
        finishReason: parsed.finishReason,
        ...(parsed.usage === undefined ? {} : { usage: parsed.usage })
      };
      return;
    }

    if (!response.body) {
      throw new HarnessError(
        "provider_invalid_response",
        "The model provider returned no stream body."
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const accumulators = new Map<number, { id?: string; name: string; args: string }>();
    let buffer = "";
    let finishReason: FinishReason = null;
    let usage: TokenUsage | undefined;

    try {
      while (true) {
        if (signal.aborted) {
          throw signal.reason instanceof Error ? signal.reason : new Error("Operation aborted.");
        }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const rawEvent = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");

          for (const line of rawEvent.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === "" || payload === "[DONE]") continue;

            let parsedJson: unknown;
            try {
              parsedJson = JSON.parse(payload);
            } catch {
              continue;
            }
            const chunk = streamChunkSchema.safeParse(parsedJson);
            if (!chunk.success) continue;

            const choice = chunk.data.choices?.[0];
            const content = choice?.delta?.content;
            if (content) yield { type: "text", delta: content };

            for (const call of choice?.delta?.tool_calls ?? []) {
              const accumulator = accumulators.get(call.index) ?? { name: "", args: "" };
              if (call.id) accumulator.id = call.id;
              if (call.function?.name) accumulator.name += call.function.name;
              if (call.function?.arguments) accumulator.args += call.function.arguments;
              accumulators.set(call.index, accumulator);
            }

            if (choice?.finish_reason !== undefined) {
              finishReason = normalizeFinishReason(choice.finish_reason);
            }
            const chunkUsage = mapUsage(chunk.data.usage);
            if (chunkUsage) usage = chunkUsage;
          }
        }
      }
    } catch (error) {
      if (error instanceof HarnessError) throw error;
      throw this.classifyTransportError(error, request.signal, timeoutSignal, false);
    } finally {
      await reader.cancel().catch(() => undefined);
    }

    const indices = [...accumulators.keys()].sort((left, right) => left - right);
    for (const index of indices) {
      const accumulator = accumulators.get(index);
      if (!accumulator || accumulator.name === "") {
        throw new HarnessError(
          "provider_invalid_response",
          "The model provider streamed a tool call without a function name."
        );
      }
      yield {
        type: "tool_call",
        call: {
          id: accumulator.id ?? `call_${index + 1}`,
          type: "function",
          function: { name: accumulator.name, arguments: accumulator.args }
        }
      };
    }

    yield {
      type: "finish",
      finishReason,
      ...(usage === undefined ? {} : { usage })
    };
  }

  private signalsFor(request: ModelRequest): { signal: AbortSignal; timeoutSignal: AbortSignal } {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : timeoutSignal;
    return { signal, timeoutSignal };
  }

  private async send(
    request: ModelRequest,
    stream: boolean,
    signal: AbortSignal,
    timeoutSignal: AbortSignal
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {})
        },
        body: JSON.stringify({
          model: this.model,
          messages: request.messages,
          ...(request.tools.length > 0 ? { tools: request.tools, tool_choice: "auto" } : {}),
          temperature: this.temperature,
          ...(this.topP === undefined ? {} : { top_p: this.topP }),
          ...(this.maxOutputTokens === undefined ? {} : { max_tokens: this.maxOutputTokens }),
          ...(stream ? { stream: true, stream_options: { include_usage: true } } : {})
        }),
        signal
      });
    } catch (error) {
      throw this.classifyTransportError(error, request.signal, timeoutSignal, false);
    }

    if (!response.ok) {
      let snippet = "";
      try {
        snippet = redactSecrets((await response.text()).slice(0, 2000));
      } catch {
        // The error body is optional diagnostic context.
      }
      const { code, retryable, message } = classifyStatus(response.status);
      throw new HarnessError(code, message, {
        retryable,
        details: { status: response.status, body: snippet }
      });
    }

    return response;
  }

  private classifyTransportError(
    error: unknown,
    externalSignal: AbortSignal | undefined,
    timeoutSignal: AbortSignal,
    whileReadingBody: boolean
  ): HarnessError {
    if (timeoutSignal.aborted) {
      return new HarnessError(
        "provider_timeout",
        `The model provider did not respond within ${this.timeoutMs} ms.`,
        { retryable: true, cause: error }
      );
    }
    if (externalSignal?.aborted) {
      return new HarnessError("provider_aborted", "The model request was cancelled.", {
        cause: error
      });
    }
    if (whileReadingBody) {
      return new HarnessError(
        "provider_invalid_response",
        "The model provider returned a response that could not be read.",
        { cause: error }
      );
    }
    return new HarnessError("provider_network", "The model provider could not be reached.", {
      retryable: true,
      cause: error,
      details: { cause: describeCause(error) }
    });
  }
}
