import { describe, expect, it, vi } from "vitest";
import {
  Agent,
  AgentPausedSignal,
  DEFAULT_SYSTEM_PROMPT,
  HarnessError,
  ToolRegistry,
  type AgentCheckpointState,
  type ApprovalRequest,
  type ModelProvider
} from "@response-harness/core";
import {
  assistantText,
  assistantToolCalls,
  ok,
  scriptedProvider,
  stubTool,
  toolCall
} from "./helpers.js";

function registryWith(...tools: ReturnType<typeof stubTool>[]): ToolRegistry {
  const registry = new ToolRegistry();
  for (const tool of tools) registry.register(tool);
  return registry;
}

describe("Agent", () => {
  it("returns the final model answer and reports step counts", async () => {
    const provider = scriptedProvider([assistantText("Done.")]);
    const agent = new Agent({ provider, tools: new ToolRegistry() });

    const result = await agent.run("Say done");

    expect(result.status).toBe("completed");
    expect(result.answer).toBe("Done.");
    expect(result.steps).toBe(1);
    expect(result.modelRequests).toBe(1);
    expect(result.toolCalls).toBe(0);
    expect(result.finishReason).toBe("stop");
  });

  it("sends the system prompt and the user goal to the model", async () => {
    const provider = scriptedProvider([assistantText("ok")]);
    const agent = new Agent({ provider, tools: new ToolRegistry() });

    await agent.run("Inspect the project");

    const [first] = provider.calls;
    expect(first?.messages[0]).toEqual({ role: "system", content: DEFAULT_SYSTEM_PROMPT });
    expect(first?.messages[1]).toEqual({ role: "user", content: "Inspect the project" });
  });

  it("records tool calls and feeds structured results back to the model", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "echo", { value: 1 })], "Checking."),
      assistantText("All done.")
    ]);
    const tools = registryWith(
      stubTool("echo", async (input) => ok(`echo:${JSON.stringify(input)}`))
    );

    const result = await new Agent({ provider, tools }).run("do it");

    expect(result.status).toBe("completed");
    expect(result.answer).toBe("All done.");
    expect(result.steps).toBe(2);
    expect(result.toolCalls).toBe(1);
    expect(result.modelRequests).toBe(2);

    const record = result.toolCallRecords[0];
    expect(record?.name).toBe("echo");
    expect(record?.status).toBe("success");
    expect(record?.riskLevel).toBe("L0");
    expect(record?.argsPreview).toBe('{"value":1}');
    expect(record?.outputSummary).toContain("echo:");
    expect(record?.durationMs).toBeGreaterThanOrEqual(0);

    const toolMessage = provider.calls[1]?.messages.find((message) => message.role === "tool");
    expect(toolMessage?.tool_call_id).toBe("call-1");
    expect(JSON.parse(toolMessage?.content ?? "")).toEqual({
      ok: true,
      output: 'echo:{"value":1}'
    });
  });

  it("requires approval for every L2 command even after allow_always", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "run_command", { command: "echo one" })]),
      assistantToolCalls([toolCall("call-2", "run_command", { command: "echo two" })]),
      assistantText("Done.")
    ]);
    const execute = vi.fn(async () => ok("ran"));
    const tools = registryWith(
      stubTool("run_command", execute, { riskLevel: "L2", idempotent: false })
    );
    const approve = vi.fn(async (_request: ApprovalRequest) => ({
      value: "allow_always" as const
    }));
    const onAutoApprove = vi.fn();

    const result = await new Agent({ provider, tools }).run("run two commands", {
      toolPolicy: "ask",
      approve,
      onAutoApprove,
      autoApprovedTools: ["run_command"]
    });

    expect(result.status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(2);
    expect(approve).toHaveBeenCalledTimes(2);
    expect(approve.mock.calls[0]?.[0].argsPreview).toContain("echo one");
    expect(approve.mock.calls[1]?.[0].argsPreview).toContain("echo two");
    expect(onAutoApprove).not.toHaveBeenCalled();
  });

  it("redacts credentials from persisted tool previews and output summaries", async () => {
    const token = "sk-abcdefgh12345678";
    const githubToken = "ghp_abcdefghijklmnopqrstuvwxyz1234";
    const provider = scriptedProvider([
      assistantToolCalls([
        toolCall("call-1", "echo", { apiKey: token, authorization: `Bearer ${githubToken}` })
      ]),
      assistantText("Done.")
    ]);
    const tools = registryWith(
      stubTool("echo", async () =>
        ok(`used ${token} and ${githubToken} and remember the token count is 42`)
      )
    );

    const result = await new Agent({ provider, tools }).run("do it");

    const record = result.toolCallRecords[0];
    expect(record?.argsPreview).not.toContain(token);
    expect(record?.argsPreview).not.toContain(githubToken);
    expect(record?.argsPreview).toContain("[redacted");
    expect(record?.outputSummary).not.toContain(token);
    expect(record?.outputSummary).not.toContain(githubToken);
    expect(record?.outputSummary).toContain("the token count is 42");

    const toolMessage = provider.calls[1]?.messages.find((message) => message.role === "tool");
    expect(toolMessage?.content).toContain(token);
  });

  it("returns a controlled error for an unknown tool and lets the model recover", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "missing", {})]),
      assistantText("Recovered.")
    ]);
    const tools = registryWith(stubTool("echo", async () => ok("x")));

    const result = await new Agent({ provider, tools }).run("try it");

    expect(result.status).toBe("completed");
    const record = result.toolCallRecords[0];
    expect(record?.status).toBe("error");
    expect(record?.riskLevel).toBeNull();
    expect(record?.error?.code).toBe("tool_unknown");
    expect(record?.error?.message).toContain("Available tools: echo");
  });

  it.each([
    ["not json", "not json"],
    ["a JSON array", "[1,2]"],
    ["a JSON scalar", '"text"']
  ])("rejects %s as tool arguments", async (_label, args) => {
    const execute = vi.fn(async () => ok("never"));
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "echo", args)]),
      assistantText("Recovered.")
    ]);

    const result = await new Agent({
      provider,
      tools: registryWith(stubTool("echo", execute))
    }).run("try it");

    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCallRecords[0]?.error?.code).toBe("tool_invalid_input");
  });

  it("treats empty arguments as an empty object", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "echo", "")]),
      assistantText("Done.")
    ]);

    const result = await new Agent({
      provider,
      tools: registryWith(stubTool("echo", async () => ok("ran")))
    }).run("try it");

    expect(result.toolCallRecords[0]?.status).toBe("success");
  });

  it("surfaces schema validation failures without running the tool", async () => {
    const execute = vi.fn(async () => ok("never"));
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "echo", { path: 42 })]),
      assistantText("Recovered.")
    ]);
    const tools = registryWith(
      stubTool("echo", execute, {
        validate: () => {
          throw new HarnessError(
            "tool_invalid_input",
            "Invalid tool arguments: path: expected string"
          );
        }
      })
    );

    const result = await new Agent({ provider, tools }).run("try it");

    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCallRecords[0]?.error?.code).toBe("tool_invalid_input");
    expect(result.toolCallRecords[0]?.error?.message).toContain("path");
  });

  it("denies tools outside the allowed list", async () => {
    const execute = vi.fn(async () => ok("never"));
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "danger", {})]),
      assistantText("Recovered.")
    ]);
    const tools = registryWith(
      stubTool("echo", async () => ok("x")),
      stubTool("danger", execute, { riskLevel: "L1" })
    );

    const result = await new Agent({ provider, tools, allowedTools: ["echo"] }).run("try it");

    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCallRecords[0]?.status).toBe("denied");
    expect(result.toolCallRecords[0]?.error?.code).toBe("tool_denied");
  });

  it("stops when the step budget is reached", async () => {
    const provider = scriptedProvider(() => assistantToolCalls([toolCall("call-1", "echo", {})]));
    const tools = registryWith(stubTool("echo", async () => ok("x")));

    const result = await new Agent({ provider, tools, budget: { maxSteps: 2 } }).run("loop");

    expect(result.status).toBe("max_steps");
    expect(result.stopReason).toContain("step budget");
    expect(result.steps).toBe(2);
    expect(result.toolCalls).toBe(2);
  });

  it("stops when the tool-call budget is reached", async () => {
    const provider = scriptedProvider(() =>
      assistantToolCalls([toolCall("call-1", "echo", {}), toolCall("call-2", "echo", {})])
    );
    const tools = registryWith(stubTool("echo", async () => ok("x")));

    const result = await new Agent({
      provider,
      tools,
      budget: { maxSteps: 10, maxToolCalls: 3, maxModelRequests: 10 }
    }).run("loop");

    expect(result.status).toBe("max_tool_calls");
    expect(result.toolCalls).toBe(3);
    expect(result.toolCallRecords).toHaveLength(3);
  });

  it("stops when the model request budget is reached", async () => {
    const provider = scriptedProvider(() => assistantToolCalls([toolCall("call-1", "echo", {})]));
    const tools = registryWith(stubTool("echo", async () => ok("x")));

    const result = await new Agent({
      provider,
      tools,
      budget: { maxSteps: 10, maxModelRequests: 1 }
    }).run("loop");

    expect(result.status).toBe("max_model_requests");
    expect(result.modelRequests).toBe(1);
  });

  it("stops when the token budget is exceeded", async () => {
    const provider = scriptedProvider(() => ({
      ...assistantToolCalls([toolCall("call-1", "echo", {})], "partial"),
      usage: { inputTokens: 60, outputTokens: 40, totalTokens: 100 }
    }));
    const tools = registryWith(stubTool("echo", async () => ok("x")));

    const result = await new Agent({
      provider,
      tools,
      budget: { maxSteps: 5, maxTotalTokens: 150 }
    }).run("loop");

    expect(result.status).toBe("max_tokens");
    expect(result.usage.totalTokens).toBe(200);
    expect(result.answer).toBe("partial");
    expect(result.toolCalls).toBe(1);
  });

  it("stops before exceeding the changed-file budget", async () => {
    const provider = scriptedProvider((_request, index) =>
      index === 0
        ? assistantToolCalls([toolCall("call-1", "write", { n: 1 })])
        : index === 1
          ? assistantToolCalls([toolCall("call-2", "write", { n: 2 })])
          : assistantToolCalls([toolCall("call-3", "write", { n: 3 })])
    );
    const written: string[] = [];
    const tools = registryWith(
      stubTool(
        "write",
        async (input, context) => {
          const name = `file-${(input as { n: number }).n}.txt`;
          context.trackChange(name);
          written.push(name);
          return ok(`wrote ${name}`);
        },
        { riskLevel: "L1", idempotent: false }
      )
    );

    const result = await new Agent({
      provider,
      tools,
      budget: { maxSteps: 10, maxChangedFiles: 2 }
    }).run("write three files");

    expect(result.status).toBe("max_changed_files");
    expect(written).toEqual(["file-1.txt", "file-2.txt"]);
    expect(result.toolCallRecords[2]?.error?.code).toBe("budget_exceeded");
  });

  it("collects change records from tools", async () => {
    const change = {
      path: "src/app.ts",
      changeType: "modified" as const,
      bytesBefore: 3,
      bytesAfter: 5,
      before: "old",
      after: "fresh",
      truncated: false
    };
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "write", {})]),
      assistantText("Done.")
    ]);
    const tools = registryWith(
      stubTool("write", async () => ok("wrote src/app.ts", [change]), { riskLevel: "L1" })
    );

    const result = await new Agent({ provider, tools }).run("edit");

    expect(result.changes).toEqual([change]);
    expect(result.toolCallRecords[0]?.changes).toEqual([change]);
  });

  it("times out a hanging tool and keeps the task alive", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "slow", {})]),
      assistantText("Moving on.")
    ]);
    const tools = registryWith(
      stubTool("slow", async () => {
        await new Promise(() => {});
        return ok("never");
      })
    );

    const result = await new Agent({
      provider,
      tools,
      budget: { maxToolTimeoutMs: 40 }
    }).run("run slow tool");

    expect(result.status).toBe("completed");
    expect(result.toolCallRecords[0]?.status).toBe("timeout");
    expect(result.toolCallRecords[0]?.error?.code).toBe("tool_timeout");
  });

  it("cancels a running tool when the caller aborts", async () => {
    const controller = new AbortController();
    const provider = scriptedProvider([assistantToolCalls([toolCall("call-1", "slow", {})])]);
    const tools = registryWith(
      stubTool("slow", async (_input, context) => {
        await new Promise<void>((_resolve, reject) => {
          context.signal.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true
          });
        });
        return ok("never");
      })
    );

    const run = new Agent({ provider, tools }).run("run slow tool", { signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    const result = await run;

    expect(result.status).toBe("cancelled");
    expect(result.stopReason).toContain("cancelled");
    expect(result.toolCallRecords[0]?.status).toBe("cancelled");
  });

  it("times out when the wall-clock budget elapses", async () => {
    const provider: ModelProvider = {
      kind: "test",
      model: "test-model",
      complete: async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return { message: { role: "assistant", content: "late" }, finishReason: "stop" };
      }
    };

    const result = await new Agent({
      provider,
      tools: new ToolRegistry(),
      budget: { maxWallClockMs: 50 }
    }).run("wait");

    expect(result.status).toBe("timed_out");
    expect(result.stopReason).toContain("wall-clock");
    expect(result.answer).toBe("");
  });

  it("truncates tool output to the byte budget", async () => {
    const provider = scriptedProvider([
      assistantToolCalls([toolCall("call-1", "big", {})]),
      assistantText("Done.")
    ]);
    const tools = registryWith(stubTool("big", async () => ok("x".repeat(100_000))));

    const result = await new Agent({
      provider,
      tools,
      budget: { maxToolOutputBytes: 100 }
    }).run("read big");

    const record = result.toolCallRecords[0];
    expect(record?.truncated).toBe(true);
    expect(record?.outputBytes).toBe(100_000);
    const toolMessage = provider.calls[1]?.messages.find((message) => message.role === "tool");
    const payload = JSON.parse(toolMessage?.content ?? "") as {
      output: string;
      truncated: boolean;
    };
    expect(payload.truncated).toBe(true);
    expect(payload.output).toContain("truncated");
    expect(payload.output.length).toBeLessThan(200);
  });

  it("truncates the final answer to the character budget", async () => {
    const provider = scriptedProvider([assistantText("This answer is definitely too long.")]);

    const result = await new Agent({
      provider,
      tools: new ToolRegistry(),
      budget: { maxAnswerChars: 10 }
    }).run("answer");

    expect(result.answer).toBe("This answe…[truncated]");
  });

  it("fails when the provider returns a malformed tool call", async () => {
    const execute = vi.fn(async () => ok("never"));
    const provider = scriptedProvider([
      {
        message: {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call-1", type: "function", function: { name: "echo" } } as never]
        },
        finishReason: "tool_calls"
      }
    ]);

    const result = await new Agent({
      provider,
      tools: registryWith(stubTool("echo", execute))
    }).run("try it");

    expect(result.status).toBe("failed");
    expect(result.error?.code).toBe("provider_invalid_response");
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses to run tool calls from a truncated model response", async () => {
    const execute = vi.fn(async () => ok("never"));
    const provider = scriptedProvider([
      {
        message: {
          role: "assistant",
          content: null,
          tool_calls: [toolCall("call-1", "echo", { path: "a.ts" })]
        },
        finishReason: "length"
      }
    ]);

    const result = await new Agent({
      provider,
      tools: registryWith(stubTool("echo", execute))
    }).run("try it");

    expect(result.status).toBe("failed");
    expect(result.error?.code).toBe("provider_truncated");
    expect(execute).not.toHaveBeenCalled();
  });

  it("classifies provider failures", async () => {
    const provider: ModelProvider = {
      kind: "test",
      model: "test-model",
      complete: async () => {
        throw new HarnessError("provider_rate_limited", "rate limited", { retryable: true });
      }
    };

    const result = await new Agent({ provider, tools: new ToolRegistry() }).run("go");

    expect(result.status).toBe("failed");
    expect(result.error).toEqual({ code: "provider_rate_limited", message: "rate limited" });
  });

  it("aggregates token usage across model requests", async () => {
    const provider = scriptedProvider([
      {
        ...assistantToolCalls([toolCall("call-1", "echo", {})]),
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
      },
      {
        ...assistantText("Done."),
        usage: { inputTokens: 20, outputTokens: 7, totalTokens: 27 }
      }
    ]);

    const result = await new Agent({
      provider,
      tools: registryWith(stubTool("echo", async () => ok("x")))
    }).run("go");

    expect(result.usage).toEqual({ inputTokens: 30, outputTokens: 12, totalTokens: 42 });
  });

  it("uses the current system prompt when resuming from a checkpoint", async () => {
    const provider = scriptedProvider([assistantText("Done with the new prompt.")]);
    const agent = new Agent({
      provider,
      tools: new ToolRegistry(),
      systemPrompt: "NEW SYSTEM PROMPT"
    });
    const initialState: AgentCheckpointState = {
      messages: [
        { role: "system", content: "OLD SYSTEM PROMPT" },
        { role: "user", content: "history user" },
        { role: "assistant", content: null, tool_calls: [toolCall("call-1", "echo", {})] },
        { role: "tool", tool_call_id: "call-1", content: '{"ok":true,"output":"x"}' }
      ],
      steps: 1,
      toolCalls: 1,
      modelRequests: 1,
      totalTokens: 0,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      usageReportedRequests: 0,
      toolCallRecords: [],
      changes: [],
      answer: "",
      finishReason: "tool_calls",
      activeElapsedMs: 5
    };

    const result = await agent.run("original prompt", { initialState });

    expect(result.status).toBe("completed");
    expect(result.answer).toBe("Done with the new prompt.");
    const messages = provider.calls[0]?.messages ?? [];
    expect(messages.filter((message) => message.role === "system")).toEqual([
      { role: "system", content: "NEW SYSTEM PROMPT" }
    ]);
    expect(messages.slice(0, initialState.messages.length)).toEqual([
      { role: "system", content: "NEW SYSTEM PROMPT" },
      ...initialState.messages.slice(1)
    ]);
    expect(messages.some((message) => message.content?.includes("OLD SYSTEM PROMPT"))).toBe(false);
  });

  it("stops at the boundary when onBoundary returns paused", async () => {
    const provider = scriptedProvider([assistantText("never called")]);
    const agent = new Agent({ provider, tools: new ToolRegistry() });

    await expect(agent.run("pause me", { onBoundary: () => "paused" })).rejects.toBeInstanceOf(
      AgentPausedSignal
    );
    expect(provider.calls).toHaveLength(0);
  });
});
