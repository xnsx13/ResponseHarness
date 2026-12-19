import readline from "node:readline";

const slowArg = process.argv.find((arg) => arg.startsWith("--slow-ms="));
const parsedSlow = slowArg ? Number(slowArg.slice("--slow-ms=".length)) : 1000;
const slowMs = Number.isFinite(parsedSlow) && parsedSlow > 0 ? parsedSlow : 1000;

const serverInfo = { name: "fake-mcp", version: "1.0.0" };

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function fail(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const tools = [
  {
    name: "echo",
    description: "Echo the provided JSON arguments.",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string" },
        secret: { type: "string" }
      },
      additionalProperties: true
    }
  },
  {
    name: "fail",
    description: "Return an MCP tool error.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "slow",
    description: "Wait before answering.",
    inputSchema: { type: "object", properties: {}, additionalProperties: true }
  },
  {
    name: "crash",
    description: "Exit the server abruptly.",
    inputSchema: { type: "object", properties: {}, additionalProperties: true }
  }
];

async function handleMessage(message) {
  if (!message || typeof message !== "object") return;
  const { id, method, params } = message;
  if (typeof method !== "string") return;
  if (method.startsWith("notifications/")) return;

  if (method === "initialize") {
    reply(id, {
      protocolVersion: "2024-11-05",
      capabilities: {
        tools: { listChanged: false },
        resources: { subscribe: false, listChanged: false }
      },
      serverInfo
    });
    return;
  }
  if (method === "tools/list") {
    reply(id, { tools });
    return;
  }
  if (method === "resources/list") {
    reply(id, {
      resources: [
        {
          uri: "file:///demo/readme.md",
          name: "Demo readme",
          description: "Fake MCP resource",
          mimeType: "text/markdown"
        }
      ]
    });
    return;
  }
  if (method === "tools/call") {
    const name = params && typeof params === "object" ? params.name : undefined;
    const args = params && typeof params === "object" ? params.arguments : undefined;
    if (name === "echo") {
      reply(id, {
        content: [{ type: "text", text: `Echo: ${JSON.stringify(args ?? {})}` }]
      });
      return;
    }
    if (name === "fail") {
      reply(id, {
        isError: true,
        content: [{ type: "text", text: "Tool failed intentionally." }]
      });
      return;
    }
    if (name === "slow") {
      await sleep(slowMs);
      reply(id, { content: [{ type: "text", text: "Slow done." }] });
      return;
    }
    if (name === "crash") {
      setTimeout(() => process.exit(1), 10);
      return;
    }
    reply(id, {
      isError: true,
      content: [{ type: "text", text: `Unknown tool: ${String(name)}` }]
    });
    return;
  }
  fail(id, -32601, `Method not found: ${method}`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (trimmed === "") return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    return;
  }
  void handleMessage(message);
});
rl.on("close", () => {
  process.exit(0);
});
