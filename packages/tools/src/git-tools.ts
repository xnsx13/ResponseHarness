import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { defineTool, HarnessError, ToolRegistry, truncateBytes } from "@response-harness/core";
import type {
  GitDiffInfo,
  GitStatusInfo,
  ToolContext,
  ToolExecutionResult
} from "@response-harness/core";
import { realWorkspaceRoot } from "./files.js";
import { sanitizedEnv } from "./env.js";

const execFileAsync = promisify(execFile);

export interface GitToolOptions {
  gitPath?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

const DEFAULT_GIT_OPTIONS: Required<GitToolOptions> = {
  gitPath: "git",
  timeoutMs: 15_000,
  maxOutputBytes: 60_000
};

/** Hooks, fsmonitor, external diff drivers and user config are disabled. */
const GIT_ENV: NodeJS.ProcessEnv = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_PAGER: "cat"
};
const DISABLE_HOOKS = [
  "-c",
  "core.hooksPath=.git/harness-disabled-hooks",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "diff.external="
];

const statusSchema = z.object({}).strict();
const diffSchema = z.object({ path: z.string().min(1).max(500).optional() }).strict();

function jsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const generated = zodToJsonSchema(schema, {
    target: "jsonSchema7",
    $refStrategy: "none"
  }) as Record<string, unknown>;
  delete generated.$schema;
  return generated;
}

async function runGit(
  options: Required<GitToolOptions>,
  cwd: string,
  args: string[],
  signal?: AbortSignal
): Promise<string> {
  const { stdout } = await execFileAsync(options.gitPath, [...DISABLE_HOOKS, ...args], {
    cwd,
    env: { ...sanitizedEnv(), ...GIT_ENV },
    timeout: options.timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    ...(signal === undefined ? {} : { signal })
  });
  return stdout;
}

/** Returns the canonical repo root when the workspace itself is a git repository. */
async function repoRootAt(
  root: string,
  options: Required<GitToolOptions>,
  signal?: AbortSignal
): Promise<string | null> {
  const realRoot = await realWorkspaceRoot(root);
  try {
    const stdout = await runGit(options, realRoot, ["rev-parse", "--show-toplevel"], signal);
    const top = await fs.realpath(stdout.trim());
    return top === realRoot ? realRoot : null;
  } catch {
    return null;
  }
}

export async function gitStatus(
  root: string,
  overrides: GitToolOptions = {},
  signal?: AbortSignal
): Promise<GitStatusInfo> {
  const options = { ...DEFAULT_GIT_OPTIONS, ...overrides };
  const repo = await repoRootAt(root, options, signal);
  if (!repo) return { isRepo: false, branch: null, staged: [], unstaged: [], untracked: [] };

  const stdout = await runGit(options, repo, ["status", "--porcelain=v1", "--branch"], signal);

  let branch: string | null = null;
  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];

  for (const line of stdout.split("\n")) {
    if (line.trim() === "") continue;
    if (line.startsWith("##")) {
      const name = line.slice(3).split("...")[0]?.split(" ")[0]?.trim();
      branch = name && name.length > 0 ? name : null;
      continue;
    }
    const index = line[0] ?? " ";
    const worktree = line[1] ?? " ";
    const file = line.slice(3);
    if (index === "?" && worktree === "?") {
      untracked.push(file);
      continue;
    }
    if (index !== " " && index !== "?") staged.push(file);
    if (worktree !== " " && worktree !== "?") unstaged.push(file);
  }

  return { isRepo: true, branch, staged, unstaged, untracked };
}

export async function gitDiff(
  root: string,
  overrides: GitToolOptions = {},
  signal?: AbortSignal,
  filePath?: string
): Promise<GitDiffInfo> {
  const options = { ...DEFAULT_GIT_OPTIONS, ...overrides };
  const repo = await repoRootAt(root, options, signal);
  if (!repo) return { isRepo: false, diff: "", truncated: false };

  const pathspec = filePath ? ["--", filePath] : [];
  let diff: string;
  try {
    diff = await runGit(
      options,
      repo,
      ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "HEAD", ...pathspec],
      signal
    );
  } catch {
    // Repositories without a first commit have no HEAD to diff against.
    const staged = await runGit(
      options,
      repo,
      ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--cached", ...pathspec],
      signal
    );
    const working = await runGit(
      options,
      repo,
      ["diff", "--no-color", "--no-ext-diff", "--no-textconv", ...pathspec],
      signal
    );
    diff = `${staged}${working}`;
  }

  const truncated = truncateBytes(diff, options.maxOutputBytes);
  return { isRepo: true, diff: truncated.text, truncated: truncated.truncated };
}

function formatSection(title: string, files: string[]): string {
  if (files.length === 0) return `${title}: none`;
  return `${title} (${files.length}):\n${files.map((file) => `  ${file}`).join("\n")}`;
}

export function createGitTools(
  workspaceRoot: string,
  overrides: GitToolOptions = {}
): ToolRegistry {
  const options = { ...DEFAULT_GIT_OPTIONS, ...overrides };
  const registry = new ToolRegistry();

  registry.register(
    defineTool({
      name: "git_status",
      description:
        "Show the git status of the workspace repository (branch, staged, unstaged and untracked files). Read-only.",
      inputSchema: statusSchema,
      parameters: jsonSchema(statusSchema),
      riskLevel: "L0",
      idempotent: true,
      execute: async (_input, context: ToolContext): Promise<ToolExecutionResult> => {
        if (context.signal.aborted) {
          throw new HarnessError("tool_cancelled", "Tool execution was cancelled.");
        }
        const status = await gitStatus(workspaceRoot, options, context.signal);
        if (!status.isRepo) {
          return { ok: true, output: "The workspace is not a git repository." };
        }
        const output = [
          `Branch: ${status.branch ?? "unknown"}`,
          formatSection("Staged", status.staged),
          formatSection("Unstaged", status.unstaged),
          formatSection("Untracked", status.untracked)
        ].join("\n");
        return { ok: true, output };
      }
    })
  );

  registry.register(
    defineTool({
      name: "git_diff",
      description:
        "Show the unified diff of uncommitted changes in the workspace repository. Optionally limit it to one file. Read-only.",
      inputSchema: diffSchema,
      parameters: jsonSchema(diffSchema),
      riskLevel: "L0",
      idempotent: true,
      execute: async ({ path: filePath }, context: ToolContext): Promise<ToolExecutionResult> => {
        if (context.signal.aborted) {
          throw new HarnessError("tool_cancelled", "Tool execution was cancelled.");
        }
        const result = await gitDiff(workspaceRoot, options, context.signal, filePath);
        if (!result.isRepo) {
          return { ok: true, output: "The workspace is not a git repository." };
        }
        if (result.diff.trim() === "") {
          return { ok: true, output: "No uncommitted changes." };
        }
        return { ok: true, output: result.diff, truncated: result.truncated };
      }
    })
  );

  return registry;
}
