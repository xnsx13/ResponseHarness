import {
  HarnessError,
  isHarnessError,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
  type ModelStreamEvent
} from "@response-harness/core";

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error("Operation aborted.");
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

async function* abortable<T>(iterator: AsyncIterator<T>, signal: AbortSignal): AsyncGenerator<T> {
  while (true) {
    const result = await withAbort(iterator.next(), signal);
    if (result.done) return;
    yield result.value;
  }
}

export interface ProviderGatewayOptions {
  timeoutMs: number;
  /** Optional observer for normalized model request outcomes. */
  onRequest?: (outcome: { ok: boolean; latencyMs: number; errorCode?: string }) => void;
}

/**
 * Uniform boundary around every model provider used by the runtime:
 * enforces the configured per-request timeout, propagates cancellation and
 * normalizes provider failures to HarnessError codes. Retries stay in the
 * ModelRegistry retry wrapper so they are applied at most once.
 */
export class ProviderGateway implements ModelProvider {
  readonly kind: string;
  readonly model: string;
  readonly stream?: (request: ModelRequest) => AsyncIterable<ModelStreamEvent>;

  constructor(
    private readonly provider: ModelProvider,
    private readonly options: ProviderGatewayOptions
  ) {
    this.kind = provider.kind;
    this.model = provider.model;
    if (provider.stream) {
      this.stream = (request) => this.streamCall(request);
    }
  }

  private signals(request: ModelRequest): {
    timeoutSignal: AbortSignal;
    externalSignal?: AbortSignal;
    signal: AbortSignal;
  } {
    const timeoutSignal = AbortSignal.timeout(this.options.timeoutMs);
    const externalSignal = request.signal;
    const signal = externalSignal
      ? AbortSignal.any([externalSignal, timeoutSignal])
      : timeoutSignal;
    return {
      timeoutSignal,
      ...(externalSignal ? { externalSignal } : {}),
      signal
    };
  }

  private normalizeError(
    error: unknown,
    timeoutSignal: AbortSignal,
    externalSignal: AbortSignal | undefined
  ): HarnessError {
    if (!externalSignal?.aborted && timeoutSignal.aborted) {
      return new HarnessError(
        "provider_timeout",
        `The model request exceeded its ${this.options.timeoutMs} ms timeout.`
      );
    }
    if (externalSignal?.aborted) {
      return new HarnessError("provider_aborted", "The model request was cancelled.");
    }
    if (isHarnessError(error)) return error;
    return new HarnessError(
      "provider_upstream",
      error instanceof Error && error.message ? error.message : "The model provider failed."
    );
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    const startedAt = Date.now();
    const { timeoutSignal, externalSignal, signal } = this.signals(request);
    try {
      const response = await withAbort(this.provider.complete({ ...request, signal }), signal);
      this.options.onRequest?.({ ok: true, latencyMs: Date.now() - startedAt });
      return response;
    } catch (error) {
      const normalized = this.normalizeError(error, timeoutSignal, externalSignal);
      this.options.onRequest?.({
        ok: false,
        latencyMs: Date.now() - startedAt,
        errorCode: normalized.code
      });
      throw normalized;
    }
  }

  private async *streamCall(request: ModelRequest): AsyncGenerator<ModelStreamEvent> {
    const startedAt = Date.now();
    const { timeoutSignal, externalSignal, signal } = this.signals(request);
    try {
      const iterator = this.provider.stream!({ ...request, signal })[Symbol.asyncIterator]();
      for await (const event of abortable(iterator, signal)) {
        yield event;
      }
      this.options.onRequest?.({ ok: true, latencyMs: Date.now() - startedAt });
    } catch (error) {
      const normalized = this.normalizeError(error, timeoutSignal, externalSignal);
      this.options.onRequest?.({
        ok: false,
        latencyMs: Date.now() - startedAt,
        errorCode: normalized.code
      });
      throw normalized;
    }
  }
}
