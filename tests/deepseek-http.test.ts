import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { ModelStreamEvent } from "@response-harness/core";
import { DeepSeekProvider } from "@response-harness/provider";

let server: http.Server | null = null;

afterEach(async () => {
  if (!server) return;
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  server = null;
});

async function startServer(): Promise<{ url: string; requests: string[] }> {
  const requests: string[] = [];
  server = http.createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      requests.push(body);
      if (request.headers.authorization !== "Bearer sk-local-test") {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      const parsed = JSON.parse(body) as { stream?: boolean };
      if (parsed.stream) {
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache"
        });
        response.write(
          'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
            'data: {"choices":[{"delta":{"content":" world"}}]}\n\n' +
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n' +
            "data: [DONE]\n\n"
        );
        response.end();
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
          usage: { prompt_tokens: 1, completion_tokens: 1 }
        })
      );
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${address.port}/v1`, requests };
}

describe("DeepSeekProvider over HTTP", () => {
  it("sends a chat completion request with the configured key", async () => {
    const { url, requests } = await startServer();
    const provider = new DeepSeekProvider({
      baseUrl: url,
      apiKey: "sk-local-test"
    });

    const result = await provider.complete({
      messages: [{ role: "user", content: "hi" }],
      tools: []
    });

    expect(result.message.content).toBe("ok");
    expect(result.finishReason).toBe("stop");
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0] ?? "{}")).toMatchObject({
      model: "deepseek-chat",
      temperature: 0.2,
      messages: [{ role: "user", content: "hi" }]
    });
  });

  it("parses a streamed response", async () => {
    const { url } = await startServer();
    const provider = new DeepSeekProvider({ baseUrl: url, apiKey: "sk-local-test" });

    const events: ModelStreamEvent[] = [];
    for await (const event of provider.stream({
      messages: [{ role: "user", content: "hi" }],
      tools: []
    })) {
      events.push(event);
    }

    expect(events).toEqual([
      { type: "text", delta: "Hello" },
      { type: "text", delta: " world" },
      {
        type: "finish",
        finishReason: "stop",
        usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 }
      }
    ]);
  });

  it("classifies an HTTP 401 from a real socket", async () => {
    const { url } = await startServer();
    const provider = new DeepSeekProvider({ baseUrl: url, apiKey: "wrong-key" });

    await expect(
      provider.complete({ messages: [{ role: "user", content: "hi" }], tools: [] })
    ).rejects.toMatchObject({ code: "provider_auth" });
  });
});
