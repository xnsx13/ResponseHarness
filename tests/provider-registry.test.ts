import { describe, expect, it, vi } from "vitest";
import { HarnessError, type ModelProvider, type ModelStreamEvent } from "@response-harness/core";
import {
  createDefaultProviderRegistry,
  ProviderRegistry,
  withRetries
} from "@response-harness/provider";

describe("provider registry", () => {
  it("lists adapters and creates DeepSeek with official defaults", () => {
    const registry = createDefaultProviderRegistry();
    expect(registry.descriptors().map((provider) => provider.kind)).toEqual(
      expect.arrayContaining(["deepseek", "openai-compatible", "mock"])
    );

    const provider = registry.create("deepseek", {
      baseUrl: "",
      model: "",
      apiKey: "",
      timeoutMs: 1_000,
      temperature: 0.2
    });
    expect(provider).toMatchObject({ kind: "deepseek", model: "deepseek-chat" });
  });

  it("rejects unknown providers with a controlled error", () => {
    const registry = new ProviderRegistry();
    expect(() =>
      registry.create("unknown", {
        baseUrl: "",
        model: "",
        apiKey: "",
        timeoutMs: 1_000,
        temperature: 0.2
      })
    ).toThrowError(HarnessError);
  });
});

describe("provider retry policy", () => {
  it("retries retryable complete failures up to the configured limit", async () => {
    let calls = 0;
    const provider: ModelProvider = {
      kind: "test",
      model: "test",
      complete: async () => {
        calls += 1;
        if (calls < 3) {
          throw new HarnessError("provider_network", "temporary", { retryable: true });
        }
        return { message: { role: "assistant", content: "ok" }, finishReason: "stop" };
      }
    };

    const result = await withRetries(provider, 2, 0).complete({ messages: [], tools: [] });
    expect(result.message.content).toBe("ok");
    expect(calls).toBe(3);
  });

  it("does not retry non-retryable failures", async () => {
    let calls = 0;
    const provider: ModelProvider = {
      kind: "test",
      model: "test",
      complete: async () => {
        calls += 1;
        throw new HarnessError("provider_auth", "bad key");
      }
    };

    await expect(
      withRetries(provider, 3, 0).complete({ messages: [], tools: [] })
    ).rejects.toMatchObject({ code: "provider_auth" });
    expect(calls).toBe(1);
  });

  it("retries a stream only before the first event", async () => {
    let attempts = 0;
    const provider: ModelProvider = {
      kind: "test",
      model: "test",
      complete: async () => {
        throw new Error("unused");
      },
      stream: async function* (): AsyncGenerator<ModelStreamEvent> {
        attempts += 1;
        if (attempts === 1) {
          throw new HarnessError("provider_network", "temporary", { retryable: true });
        }
        yield { type: "text", delta: "ok" };
        yield { type: "finish", finishReason: "stop" };
      }
    };

    const events: ModelStreamEvent[] = [];
    for await (const event of withRetries(provider, 1, 0).stream!({ messages: [], tools: [] })) {
      events.push(event);
    }
    expect(attempts).toBe(2);
    expect(events).toHaveLength(2);

    let started = 0;
    const partial: ModelProvider = {
      kind: "test",
      model: "test",
      complete: async () => {
        throw new Error("unused");
      },
      stream: async function* (): AsyncGenerator<ModelStreamEvent> {
        started += 1;
        yield { type: "text", delta: "partial" };
        throw new HarnessError("provider_network", "after start", { retryable: true });
      }
    };
    await expect(async () => {
      for await (const _event of withRetries(partial, 3, 0).stream!({ messages: [], tools: [] })) {
        // Consume until the failure.
      }
    }).rejects.toMatchObject({ code: "provider_network" });
    expect(started).toBe(1);
  });
});
