import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HarnessError, ToolRegistry, type ToolExecutionResult } from "@response-harness/core";
import { createCommandTool } from "@response-harness/tools";
import { makeTempDir, removeDir, testContext } from "./helpers.js";

let base: string;
let root: string;
let tools: ToolRegistry;

const isWindows = process.platform === "win32";

async function run(
  registry: ToolRegistry,
  input: unknown,
  context = testContext()
): Promise<ToolExecutionResult> {
  const tool = registry.get("run_command");
  if (!tool) throw new Error("run_command is not registered.");
  return tool.execute(tool.validate(input), context);
}

async function expectToolError(
  promise: Promise<ToolExecutionResult>,
  code: string
): Promise<HarnessError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HarnessError);
    expect((error as HarnessError).code).toBe(code);
    return error as HarnessError;
  }
  throw new Error(`Expected the tool to fail with ${code}.`);
}

beforeEach(async () => {
  base = await makeTempDir("harness-command-");
  root = path.join(base, "workspace");
  await fs.mkdir(root);
  tools = createCommandTool(root);
});

afterEach(async () => {
  await removeDir(base);
});

describe("run_command", () => {
  it("returns exit code and stdout for a successful command", async () => {
    const result = await run(tools, { command: "echo harness-ok" });

    expect(result.ok).toBe(true);
    expect(result.truncated).toBe(false);
    expect(result.output).toContain("exit code: 0");
    expect(result.output).toContain("harness-ok");
  });

  it("reports a non-zero exit code as a tool failure", async () => {
    const result = await run(tools, { command: "exit 3" });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("tool_failed");
    expect(result.error?.message).toContain("3");
    expect(result.output).toContain("exit code: 3");
  });

  it("captures stderr", async () => {
    const command = isWindows
      ? "[Console]::Error.WriteLine('boom-stderr')"
      : "echo boom-stderr 1>&2";

    const result = await run(tools, { command });

    expect(result.output).toContain("[stderr]");
    expect(result.output).toContain("boom-stderr");
  });

  it("runs inside the requested workspace subdirectory", async () => {
    await fs.mkdir(path.join(root, "sub"));
    const command = isWindows ? "Write-Output (Get-Location).Path" : "pwd";

    const result = await run(tools, { command, cwd: "sub" });

    expect(result.ok).toBe(true);
    expect(result.output.replace(/\\/g, "/")).toContain("/workspace/sub");
  });

  it("rejects a working directory outside the workspace", async () => {
    await expectToolError(run(tools, { command: "pwd", cwd: "../outside" }), "workspace_escape");
    await expectToolError(
      run(tools, { command: "pwd", cwd: path.join(base, "outside") }),
      "workspace_escape"
    );
  });

  it("rejects a missing working directory", async () => {
    await expectToolError(run(tools, { command: "pwd", cwd: "missing" }), "not_found");
  });

  it("times out and reports tool_timeout", async () => {
    const limited = createCommandTool(root, {}, { timeoutMs: 800 });
    const command = isWindows ? "Start-Sleep -Seconds 5" : "sleep 5";

    const result = await run(limited, { command });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("tool_timeout");
    expect(result.output).toContain("timed out after 800 ms");
  });

  it("truncates large output to the byte budget", async () => {
    const limited = createCommandTool(root, { maxOutputBytes: 200 });
    const command = isWindows
      ? "for ($i = 0; $i -lt 50; $i++) { Write-Output ('abcdefghij' * 10) }"
      : 'i=0; while [ $i -lt 50 ]; do echo "abcdefghijabcdefghijabcdefghij"; i=$((i+1)); done';

    const result = await run(limited, { command });

    expect(result.truncated).toBe(true);
    expect(result.output).toContain("truncated");
  });

  it("only inherits allowlisted environment variables", async () => {
    process.env.HARNESS_TEST_TOKEN = "leak-me";
    process.env.MODEL_TEST_TOKEN = "leak-me-too";
    process.env.OPENAI_API_KEY = "sk-sentinel-should-not-leak";
    process.env.GITHUB_TOKEN = "ghp_sentinel_should_not_leak";
    process.env.AWS_SECRET_ACCESS_KEY = "aws-sentinel-should-not-leak";
    process.env.PHASE3_SENTINEL_SECRET = "sentinel-should-not-leak";
    try {
      const command = isWindows
        ? "Write-Output ('A=' + $env:HARNESS_TEST_TOKEN + ' B=' + $env:MODEL_TEST_TOKEN + ' C=' + $env:OPENAI_API_KEY + ' D=' + $env:GITHUB_TOKEN + ' E=' + $env:AWS_SECRET_ACCESS_KEY + ' F=' + $env:PHASE3_SENTINEL_SECRET + ' PATH=' + [bool]$env:PATH)"
        : 'echo "A=$HARNESS_TEST_TOKEN B=$MODEL_TEST_TOKEN C=$OPENAI_API_KEY D=$GITHUB_TOKEN E=$AWS_SECRET_ACCESS_KEY F=$PHASE3_SENTINEL_SECRET PATH=$([ -n "$PATH" ] && echo yes)"';

      const result = await run(tools, { command });

      expect(result.output).toContain("A= B= C= D= E= F=");
      expect(result.output).toContain(isWindows ? "PATH=True" : "PATH=yes");
      expect(result.output).not.toContain("leak-me");
      expect(result.output).not.toContain("sentinel");
    } finally {
      delete process.env.HARNESS_TEST_TOKEN;
      delete process.env.MODEL_TEST_TOKEN;
      delete process.env.OPENAI_API_KEY;
      delete process.env.GITHUB_TOKEN;
      delete process.env.AWS_SECRET_ACCESS_KEY;
      delete process.env.PHASE3_SENTINEL_SECRET;
    }
  });

  it("stops when the caller aborts", async () => {
    const controller = new AbortController();
    controller.abort();

    await expectToolError(
      run(tools, { command: "echo never" }, testContext({ signal: controller.signal })),
      "tool_cancelled"
    );
  });
});
