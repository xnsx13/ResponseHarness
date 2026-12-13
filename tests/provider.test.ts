import { describe, expect, it, vi } from "vitest";
import { HarnessError, type ModelRequest } from "@response-harness/core";
import {
  DeepSeekProvider,
  normalizeDeepSeekBaseUrl,
  OpenAICompatibleProvider,
  redactSecrets
} from "@response-harness/provider";

const baseRequest: ModelRequest = {
  messages: [{ role: "user", content: "hi" }],
  tools: []
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function providerWith(fetchImpl: typeof fetch, overrides: Record<string, unknown> = {}) {
  return new OpenAICompatibleProvider({
    baseUrl: "https://api.example.com/v1",
    model: "test-model",
    apiKey: "sk-test-1234567890",
    fetchImpl,
    ...overrides
  });
}

function hangingFetch(): typeof fetch {
  return ((_url: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "AbortError"));
      });
    })) as typeof fetch;
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as HarnessError).code;
  }
  throw new Error("Expected the call to reject.");
}

describe("OpenAICompatibleProvider", () => {
  it("parses a text response with usage and finish reason", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [{ finish_reason: "stop", message: { role: "assistant", content: "hello" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 }
      })
    );

    const response = await providerWith(fetchImpl as unknown as typeof fetch).complete(baseRequest);

    expect(response.message).toEqual({ role: "assistant", content: "hello" });
    expect(response.finishReason).toBe("stop");
    expect(response.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 });
  });

  it("sends the expected request", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" } }] })
    );

    await providerWith(fetchImpl as unknown as typeof fetch).complete(baseRequest);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer sk-test-1234567890"
    );
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.model).toBe("test-model");
    expect(body.messages).toEqual(baseRequest.messages);
    expect(body.temperature).toBe(0.2);
    expect(body.tools).toBeUndefined();
    expect(body.tool_choice).toBeUndefined();
  });

  it("omits the authorization header when no key is configured", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" } }] })
    );

    await providerWith(fetchImpl as unknown as typeof fetch, { apiKey: "" }).complete(baseRequest);

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("sends tools and tool_choice when tools are available", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" } }] })
    );
    const tools = [
      {
        type: "function" as const,
        function: { name: "read_file", description: "read", parameters: { type: "object" } }
      }
    ];

    await providerWith(fetchImpl as unknown as typeof fetch).complete({ ...baseRequest, tools });

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.tools).toEqual(tools);
    expect(body.tool_choice).toBe("auto");
  });

  it("normalizes tool calls and tolerates provider differences", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call-1",
                  type: "function",
                  function: { name: "read_file", arguments: '{"path":"a.ts"}' }
                },
                { function: { name: "list_files", arguments: { path: "." } } }
              ]
            }
          }
        ]
      })
    );

    const response = await providerWith(fetchImpl as unknown as typeof fetch).complete(baseRequest);

    expect(response.message.tool_calls).toEqual([
      {
        id: "call-1",
        type: "function",
        function: { name: "read_file", arguments: '{"path":"a.ts"}' }
      },
      {
        id: "call_2",
        type: "function",
        function: { name: "list_files", arguments: '{"path":"."}' }
      }
    ]);
    expect(response.finishReason).toBe("tool_calls");
  });

  it("maps unknown finish reasons to other and keeps null", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [{ finish_reason: "weird_reason", message: { role: "assistant", content: "x" } }]
      })
    );
    const response = await providerWith(fetchImpl as unknown as typeof fetch).complete(baseRequest);
    expect(response.finishReason).toBe("other");

    const nullFetch = vi.fn(async () =>
      jsonResponse({
        choices: [{ finish_reason: null, message: { role: "assistant", content: "x" } }]
      })
    );
    const nullResponse = await providerWith(nullFetch as unknown as typeof fetch).complete(
      baseRequest
    );
    expect(nullResponse.finishReason).toBeNull();
  });

  it.each([
    [{ choices: [] }, "provider_invalid_response"],
    [{ choices: [{ finish_reason: "stop" }] }, "provider_invalid_response"],
    [{ choices: [{ message: { role: "user", content: "x" } }] }, "provider_invalid_response"],
    [
      { choices: [{ message: { role: "assistant", tool_calls: [{ function: {} }] } }] },
      "provider_invalid_response"
    ]
  ])("rejects unexpected response shapes", async (body, code) => {
    const fetchImpl = vi.fn(async () => jsonResponse(body));
    const provider = providerWith(fetchImpl as unknown as typeof fetch);

    expect(await codeOf(provider.complete(baseRequest))).toBe(code);
  });

  it("rejects a response body that is not JSON", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>gateway</html>", { status: 200 }));
    const provider = providerWith(fetchImpl as unknown as typeof fetch);

    expect(await codeOf(provider.complete(baseRequest))).toBe("provider_invalid_response");
  });

  it.each([
    [401, "provider_auth", false],
    [403, "provider_auth", false],
    [402, "provider_upstream", false],
    [404, "provider_upstream", false],
    [400, "provider_bad_request", false],
    [422, "provider_bad_request", false],
    [429, "provider_rate_limited", true],
    [500, "provider_upstream", true],
    [504, "provider_timeout", true],
    [418, "provider_upstream", false]
  ])("classifies HTTP %i as %s", async (status, code, retryable) => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "nope" }, status));
    const provider = providerWith(fetchImpl as unknown as typeof fetch);

    try {
      await provider.complete(baseRequest);
      expect.unreachable("expected a rejection");
    } catch (error) {
      expect((error as HarnessError).code).toBe(code);
      expect((error as HarnessError).retryable).toBe(retryable);
      expect((error as HarnessError).details?.status).toBe(status);
    }
  });

  it("redacts credentials from upstream error details", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: "invalid key sk-live-abcdefgh12345678 Bearer abcdefgh12345678" }, 401)
    );
    const provider = providerWith(fetchImpl as unknown as typeof fetch);

    try {
      await provider.complete(baseRequest);
      expect.unreachable("expected a rejection");
    } catch (error) {
      const details = (error as HarnessError).details as { body: string };
      expect(details.body).not.toContain("sk-live-abcdefgh12345678");
      expect(details.body).not.toContain("abcdefgh12345678");
      expect(details.body).toContain("[redacted]");
      expect((error as HarnessError).message).not.toContain("sk-live");
    }
  });

  it("times out a hanging request", async () => {
    const provider = providerWith(hangingFetch(), { timeoutMs: 30 });

    try {
      await provider.complete(baseRequest);
      expect.unreachable("expected a rejection");
    } catch (error) {
      expect((error as HarnessError).code).toBe("provider_timeout");
      expect((error as HarnessError).retryable).toBe(true);
    }
  });

  it("propagates caller cancellation", async () => {
    const controller = new AbortController();
    const provider = providerWith(hangingFetch());

    const promise = provider.complete({ ...baseRequest, signal: controller.signal });
    controller.abort();

    expect(await codeOf(promise)).toBe("provider_aborted");
  });

  it("classifies transport failures as network errors", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("fetch failed", {
        cause: new Error("connect ECONNREFUSED 127.0.0.1:1")
      });
    }) as typeof fetch;

    try {
      await providerWith(fetchImpl).complete(baseRequest);
      expect.unreachable("expected a rejection");
    } catch (error) {
      expect((error as HarnessError).code).toBe("provider_network");
      expect((error as HarnessError).retryable).toBe(true);
      expect((error as HarnessError).details?.cause).toContain("ECONNREFUSED");
    }
  });

  it.each([
    ["", "test-model"],
    ["not-a-url", "test-model"],
    ["ftp://example.com", "test-model"],
    ["https://api.example.com", ""]
  ])("refuses to start with baseUrl %s and model %s", (baseUrl, model) => {
    try {
      new OpenAICompatibleProvider({ baseUrl, model });
      expect.unreachable("expected the constructor to throw");
    } catch (error) {
      expect((error as HarnessError).code).toBe("provider_unconfigured");
    }
  });

  it("strips trailing slashes from the base URL", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" } }] })
    );

    await providerWith(fetchImpl as unknown as typeof fetch, {
      baseUrl: "https://api.example.com/v1///"
    }).complete(baseRequest);

    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://api.example.com/v1/chat/completions");
  });
});

describe("DeepSeekProvider", () => {
  it("uses the official endpoint and model when none are supplied", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" } }] })
    );
    const provider = new DeepSeekProvider({
      apiKey: "sk-test-1234567890",
      fetchImpl: fetchImpl as unknown as typeof fetch
    });

    expect(provider.kind).toBe("deepseek");
    expect(provider.model).toBe("deepseek-chat");

    await provider.complete(baseRequest);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.deepseek.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer sk-test-1234567890"
    );
    expect(JSON.parse(init.body as string).model).toBe("deepseek-chat");
  });

  it("normalizes the bare DeepSeek host and preserves custom endpoints", () => {
    expect(normalizeDeepSeekBaseUrl(undefined)).toBe("https://api.deepseek.com/v1");
    expect(normalizeDeepSeekBaseUrl("  ")).toBe("https://api.deepseek.com/v1");
    expect(normalizeDeepSeekBaseUrl("https://api.deepseek.com")).toBe(
      "https://api.deepseek.com/v1"
    );
    expect(normalizeDeepSeekBaseUrl("https://api.deepseek.com/")).toBe(
      "https://api.deepseek.com/v1"
    );
    expect(normalizeDeepSeekBaseUrl("https://api.deepseek.com/v1/")).toBe(
      "https://api.deepseek.com/v1"
    );
    expect(normalizeDeepSeekBaseUrl("https://api.deepseek.com/v1/chat/completions")).toBe(
      "https://api.deepseek.com/v1"
    );
    expect(normalizeDeepSeekBaseUrl("https://proxy.example.com/deepseek")).toBe(
      "https://proxy.example.com/deepseek"
    );
  });

  it("reports an insufficient balance with an actionable status message", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "balance" }, 402));
    const provider = new DeepSeekProvider({
      apiKey: "sk-test-1234567890",
      fetchImpl: fetchImpl as unknown as typeof fetch
    });

    try {
      await provider.complete(baseRequest);
      expect.unreachable("expected a rejection");
    } catch (error) {
      expect((error as HarnessError).code).toBe("provider_upstream");
      expect((error as HarnessError).message).toContain("402");
    }
  });
});

describe("redactSecrets", () => {
  it("removes credential-looking substrings", () => {
    const redacted = redactSecrets(
      "key sk-abcdefgh12345678 and Authorization: Bearer abcdefgh12345678 and api_key=abcdefgh12345678"
    );
    expect(redacted).not.toMatch(/sk-abcdefgh12345678/);
    expect(redacted).not.toMatch(/abcdefgh12345678/);
  });

  it("leaves ordinary text untouched", () => {
    expect(redactSecrets("the token count is 42")).toBe("the token count is 42");
  });
});

describe("model request parameters", () => {
  it("maps topP and maxOutputTokens to the OpenAI-compatible body", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" } }] })
    );

    await providerWith(fetchImpl as unknown as typeof fetch, {
      topP: 0.7,
      maxOutputTokens: 1234
    }).complete(baseRequest);

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.top_p).toBe(0.7);
    expect(body.max_tokens).toBe(1234);
  });
});
