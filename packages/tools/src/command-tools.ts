import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { defineTool, HarnessError, ToolRegistry, truncateBytes } from "@response-harness/core";
import type { ToolContext, ToolExecutionResult } from "@response-harness/core";
import {
  DEFAULT_WORKSPACE_TOOL_LIMITS,
  resolveInsideWorkspace,
  statOrNotFound,
  type WorkspaceToolLimits
} from "./files.js";

const commandSchema = z
  .object({
    command: z.string().min(1).max(4_000),
    cwd: z.string().min(1).max(500).optional(),
    timeoutMs: z.number().int().min(100).max(120_000).optional()
  })
  .strict();

export interface CommandToolOptions {
  /** Default per-command timeout. Capped again by the agent tool timeout budget. */
  timeoutMs?: number;
  /** Shell binary override, mainly for tests. */
  shellPath?: string;
}

const DEFAULT_COMMAND_TIMEOUT_MS = 20_000;
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;

function jsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const generated = zodToJsonSchema(schema, {
    target: "jsonSchema7",
    $refStrategy: "none"
  }) as Record<string, unknown>;
  delete generated.$schema;
  return generated;
}

function resolveShell(shellPath?: string): { file: string; wrap: (command: string) => string[] } {
  if (process.platform === "win32") {
    const bundled = path.join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe"
    );
    const file = shellPath ?? (fsSync.existsSync(bundled) ? bundled : "powershell.exe");
    const prefix = [
      "[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);",
      "$OutputEncoding=[System.Text.UTF8Encoding]::new($false);",
      "$ProgressPreference='SilentlyContinue';",
      "try {"
    ].join(" ");
    const suffix = [
      "} catch { Write-Error $_; exit 1 };",
      "if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE };",
      "exit 0"
    ].join(" ");
    return {
      file,
      wrap: (command) => [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `${prefix} ${command}; ${suffix}`
      ]
    };
  }
  return {
    file: shellPath ?? "/bin/sh",
    wrap: (command) => ["-lc", command]
  };
}

/** Strips Harness and model credentials so commands cannot read them from the environment. */
function sanitizedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith("HARNESS_") || key.startsWith("MODEL_")) continue;
    env[key] = value;
  }
  return env;
}

interface RunOutcome {
  code: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
}

function runShell(
  shell: { file: string; wrap: (command: string) => string[] },
  command: string,
  cwd: string,
  timeoutMs: number,
  signal: AbortSignal
): Promise<RunOutcome> {
  const startedAt = Date.now();
  return new Promise<RunOutcome>((resolve, reject) => {
    const child = execFile(
      shell.file,
      shell.wrap(command),
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
        env: sanitizedEnv(),
        signal
      },
      (error, stdout, stderr) => {
        if (signal.aborted) {
          reject(new HarnessError("tool_cancelled", "Tool execution was cancelled."));
          return;
        }
        const timedOut = Boolean(
          error && (error as NodeJS.ErrnoException & { killed?: boolean }).killed
        );
        if (error && typeof error.code !== "number" && !timedOut) {
          reject(error);
          return;
        }
        resolve({
          code: typeof error?.code === "number" ? error.code : timedOut ? 124 : 0,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          durationMs: Date.now() - startedAt,
          timedOut
        });
      }
    );
    child.on("error", (error) => reject(error));
  });
}

export function createCommandTool(
  workspaceRoot: string,
  limitOverrides: Partial<WorkspaceToolLimits> = {},
  options: CommandToolOptions = {}
): ToolRegistry {
  const root = path.resolve(workspaceRoot);
  const limits: WorkspaceToolLimits = { ...DEFAULT_WORKSPACE_TOOL_LIMITS, ...limitOverrides };
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  const shell = resolveShell(options.shellPath);
  const registry = new ToolRegistry();

  registry.register(
    defineTool({
      name: "run_command",
      description:
        "Run one command (PowerShell on Windows, sh elsewhere) inside the workspace and return its exit code, stdout and stderr. The working directory is confined to the workspace. Every call is audited and requires approval under the 'ask' policy. Prefer short read-only commands; never run destructive commands unless the user asked.",
      inputSchema: commandSchema,
      parameters: jsonSchema(commandSchema),
      riskLevel: "L2",
      idempotent: false,
      timeoutMs: timeoutMs + 2_000,
      execute: async (
        { command, cwd, timeoutMs: requested },
        context: ToolContext
      ): Promise<ToolExecutionResult> => {
        if (context.signal.aborted) {
          throw new HarnessError("tool_cancelled", "Tool execution was cancelled.");
        }
        const resolved = await resolveInsideWorkspace(root, cwd ?? ".");
        const stat = await statOrNotFound(
          resolved.absolute,
          "The working directory does not exist."
        );
        if (!stat.isDirectory()) {
          throw new HarnessError("workspace_invalid", "The working directory is not a directory.");
        }

        const effectiveTimeout = Math.min(requested ?? timeoutMs, timeoutMs);
        const outcome = await runShell(
          shell,
          command,
          resolved.absolute,
          effectiveTimeout,
          context.signal
        );

        const sections: string[] = [`exit code: ${outcome.code} (${outcome.durationMs} ms)`];
        if (outcome.timedOut) sections.push(`timed out after ${effectiveTimeout} ms`);
        if (outcome.stdout.trim() !== "") sections.push(outcome.stdout.trimEnd());
        if (outcome.stderr.trim() !== "") sections.push(`[stderr]\n${outcome.stderr.trimEnd()}`);
        const raw = sections.join("\n\n");
        const { text, truncated } = truncateBytes(raw, limits.maxOutputBytes);

        if (outcome.timedOut) {
          return {
            ok: false,
            output: text,
            truncated,
            error: {
              code: "tool_timeout",
              message: `The command exceeded its ${effectiveTimeout} ms timeout.`
            }
          };
        }
        if (outcome.code !== 0) {
          return {
            ok: false,
            output: text,
            truncated,
            error: { code: "tool_failed", message: `The command exited with code ${outcome.code}.` }
          };
        }
        return { ok: true, output: text, truncated };
      }
    })
  );

  return registry;
}
