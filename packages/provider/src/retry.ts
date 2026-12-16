import { HarnessError, isHarnessError } from "@response-harness/core";
import type {
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ModelStreamEvent
} from "@response-harness/core";

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new HarnessError("provider_aborted", "The model request was cancelled."));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function retryable(error: unknown): boolean {
  return isHarnessError(error) && error.retryable;
}

/**
 * Adds a bounded retry policy around a provider. Streaming retries only when
 * the failure happens before the first event, because replaying a partially
 * streamed answer would duplicate output.
 */
export function withRetries(
  provider: ModelProvider,
  maxRetries: number,
  retryDelayMs = 250
): ModelProvider {
  const attempts = Math.max(0, Math.min(5, Math.floor(maxRetries)));
  if (attempts === 0) return provider;

  const complete = async (request: ModelRequest): Promise<ModelResponse> => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= attempts; attempt += 1) {
      if (request.signal?.aborted) {
        throw new HarnessError("provider_aborted", "The model request was cancelled.");
      }
      try {
        return await provider.complete(request);
      } catch (error) {
        lastError = error;
        if (!retryable(error) || attempt === attempts) throw error;
        await sleep(retryDelayMs * 2 ** attempt, request.signal);
      }
    }
    throw lastError;
  };

  const stream = async function* (request: ModelRequest): AsyncGenerator<ModelStreamEvent> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= attempts; attempt += 1) {
      let started = false;
      try {
        for await (const event of provider.stream!(request)) {
          started = true;
          yield event;
        }
        return;
      } catch (error) {
        lastError = error;
        if (started || !retryable(error) || attempt === attempts) throw error;
        await sleep(retryDelayMs * 2 ** attempt, request.signal);
      }
    }
    throw lastError;
  };

  return {
    kind: provider.kind,
    model: provider.model,
    complete,
    ...(provider.stream ? { stream } : {})
  };
}
