import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { defineTool, HarnessError, ToolRegistry, truncateBytes } from "@response-harness/core";
import type { ToolContext, ToolExecutionResult } from "@response-harness/core";
import {
  DEFAULT_WORKSPACE_TOOL_LIMITS,
  formatBytes,
  isBinary,
  isSecretPath,
  listDirectory,
  readTextFile,
  realWorkspaceRoot,
  replaceInFile,
  writeTextFile,
  type WorkspaceToolLimits
} from "./files.js";

const IGNORED_DIRECTORIES = new Set(["node_modules", ".git", "dist", ".next", "coverage"]);

const listSchema = z.object({ path: z.string().min(1).max(500) }).strict();
const readSchema = z.object({ path: z.string().min(1).max(500) }).strict();
const searchSchema = z
  .object({
    query: z.string().min(1).max(200),
    maxResults: z.number().int().min(1).max(100).default(30)
  })
  .strict();
const writeSchema = z
  .object({
    path: z.string().min(1).max(500),
    content: z.string().max(1_000_000)
  })
  .strict();
const editSchema = z
  .object({
    path: z.string().min(1).max(500),
    oldString: z.string().min(1).max(200_000),
    newString: z.string().max(200_000),
    replaceAll: z.boolean().default(false)
  })
  .strict();

function jsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const generated = zodToJsonSchema(schema, {
    target: "jsonSchema7",
    $refStrategy: "none"
  }) as Record<string, unknown>;
  delete generated.$schema;
  return generated;
}

function throwIfAborted(context: ToolContext): void {
  if (context.signal.aborted) {
    throw new HarnessError("tool_cancelled", "Tool execution was cancelled.");
  }
}

export function createWorkspaceTools(
  workspaceRoot: string,
  limitOverrides: Partial<WorkspaceToolLimits> = {}
): ToolRegistry {
  const root = path.resolve(workspaceRoot);
  const limits: WorkspaceToolLimits = { ...DEFAULT_WORKSPACE_TOOL_LIMITS, ...limitOverrides };
  const registry = new ToolRegistry();

  const limited = (raw: string): { output: string; truncated: boolean } => {
    const { text, truncated } = truncateBytes(raw, limits.maxOutputBytes);
    return { output: text, truncated };
  };

  registry.register(
    defineTool({
      name: "list_files",
      description:
        "List files and directories in the workspace. Use a relative directory path; use '.' for the workspace root.",
      inputSchema: listSchema,
      parameters: jsonSchema(listSchema),
      riskLevel: "L0",
      idempotent: true,
      execute: async ({ path: requested }, context): Promise<ToolExecutionResult> => {
        throwIfAborted(context);
        const listing = await listDirectory(root, requested, limits.maxListEntries);
        const lines = listing.entries.map((entry) => {
          if (entry.kind === "link") return `LINK ${entry.name}`;
          if (entry.kind === "dir") return `DIR  ${entry.name}`;
          return entry.size === undefined
            ? `FILE ${entry.name}`
            : `FILE ${entry.name} (${formatBytes(entry.size)})`;
        });
        if (listing.remaining > 0) lines.push(`…[${listing.remaining} more entries]`);
        const raw = lines.length > 0 ? lines.join("\n") : "Directory is empty.";
        const { output, truncated } = limited(raw);
        return { ok: true, output, truncated };
      }
    })
  );

  registry.register(
    defineTool({
      name: "read_file",
      description: "Read a UTF-8 text file from the workspace. Binary files are not supported.",
      inputSchema: readSchema,
      parameters: jsonSchema(readSchema),
      riskLevel: "L0",
      idempotent: true,
      execute: async ({ path: requested }, context): Promise<ToolExecutionResult> => {
        throwIfAborted(context);
        const result = await readTextFile(
          root,
          requested,
          limits.maxFileBytes,
          limits.maxOutputBytes
        );
        return { ok: true, output: result.content, truncated: result.truncated };
      }
    })
  );

  registry.register(
    defineTool({
      name: "search_files",
      description:
        "Search text files in the workspace for a literal string. Skips node_modules, .git, build output, hidden entries, symbolic links and credential files.",
      inputSchema: searchSchema,
      parameters: jsonSchema(searchSchema),
      riskLevel: "L0",
      idempotent: true,
      execute: async ({ query, maxResults }, context): Promise<ToolExecutionResult> => {
        throwIfAborted(context);
        const realRoot = await realWorkspaceRoot(root);
        const resultLimit = Math.min(maxResults, limits.maxSearchResults);
        const matches: string[] = [];
        let scanned = 0;
        let scanLimitHit = false;

        const walk = async (
          directory: string,
          relativeDirectory: string,
          depth: number
        ): Promise<void> => {
          if (matches.length >= resultLimit || scanLimitHit) return;
          if (depth > limits.maxSearchDepth) return;
          throwIfAborted(context);

          const entries = await fs.readdir(directory, { withFileTypes: true });
          for (const entry of entries) {
            if (matches.length >= resultLimit || scanLimitHit) return;
            if (entry.name.startsWith(".") || IGNORED_DIRECTORIES.has(entry.name)) continue;
            if (entry.isSymbolicLink()) continue;

            const childRelative = relativeDirectory
              ? `${relativeDirectory}/${entry.name}`
              : entry.name;
            const childAbsolute = path.join(directory, entry.name);

            if (entry.isDirectory()) {
              await walk(childAbsolute, childRelative, depth + 1);
              continue;
            }
            if (!entry.isFile() || isSecretPath(childRelative)) continue;
            if (scanned >= limits.maxSearchFiles) {
              scanLimitHit = true;
              return;
            }
            scanned += 1;

            let buffer: Buffer;
            try {
              const stat = await fs.stat(childAbsolute);
              if (stat.size > limits.maxFileBytes) continue;
              buffer = await fs.readFile(childAbsolute);
            } catch {
              continue;
            }
            if (isBinary(buffer)) continue;

            const lines = buffer.toString("utf8").split(/\r?\n/);
            for (let index = 0; index < lines.length; index += 1) {
              const line = lines[index] ?? "";
              if (!line.includes(query)) continue;
              matches.push(`${childRelative}:${index + 1}: ${line.trim().slice(0, 300)}`);
              if (matches.length >= resultLimit) break;
            }
          }
        };

        await walk(realRoot, "", 0);

        const parts: string[] = [];
        if (matches.length > 0) parts.push(matches.join("\n"));
        else parts.push("No matches found.");
        if (scanLimitHit) {
          parts.push(`…[search stopped after scanning ${limits.maxSearchFiles} files]`);
        }
        const { output, truncated } = limited(parts.join("\n"));
        return { ok: true, output, truncated };
      }
    })
  );

  registry.register(
    defineTool({
      name: "write_file",
      description:
        "Create or replace a UTF-8 text file inside the workspace. Use it for new files; prefer edit_file for small changes to existing files.",
      inputSchema: writeSchema,
      parameters: jsonSchema(writeSchema),
      riskLevel: "L1",
      idempotent: false,
      execute: async ({ path: requested, content }, context): Promise<ToolExecutionResult> => {
        throwIfAborted(context);
        const outcome = await writeTextFile(root, requested, content, limits, context.trackChange);
        return {
          ok: true,
          output: outcome.output,
          ...(outcome.change === undefined ? {} : { changes: [outcome.change] })
        };
      }
    })
  );

  registry.register(
    defineTool({
      name: "edit_file",
      description:
        "Replace an exact string in an existing workspace file. oldString must match the file content exactly and must be unique unless replaceAll is true.",
      inputSchema: editSchema,
      parameters: jsonSchema(editSchema),
      riskLevel: "L1",
      idempotent: false,
      execute: async (
        { path: requested, oldString, newString, replaceAll },
        context
      ): Promise<ToolExecutionResult> => {
        throwIfAborted(context);
        const outcome = await replaceInFile(
          root,
          requested,
          oldString,
          newString,
          replaceAll,
          limits,
          context.trackChange
        );
        return {
          ok: true,
          output: outcome.changed ? `Edited ${outcome.change?.path ?? requested}.` : outcome.output,
          ...(outcome.change === undefined ? {} : { changes: [outcome.change] })
        };
      }
    })
  );

  return registry;
}
