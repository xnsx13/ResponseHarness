import { z } from "zod";
import {
  HarnessError,
  defineTool,
  type RegisteredTool,
  type RiskLevel,
  type ToolExample,
  type ToolOrigin,
  type ToolRegistry
} from "@response-harness/core";

export const TOOL_SEARCH_NAME = "tool_search";
export const TOOL_LOAD_NAME = "tool_load";
export const TOOL_DISCOVERY_NAMES = [TOOL_SEARCH_NAME, TOOL_LOAD_NAME] as const;

const toolSearchInputSchema = z
  .object({
    query: z.string().max(100).optional(),
    origin: z.enum(["builtin", "skill", "plugin", "mcp"]).optional(),
    riskLevel: z.enum(["L0", "L1", "L2", "L3", "L4", "L5"]).optional(),
    category: z.string().min(1).max(64).optional(),
    limit: z.number().int().min(1).max(20).optional(),
    offset: z.number().int().min(0).max(1000).optional()
  })
  .strict();

const toolLoadInputSchema = z
  .object({
    names: z.array(z.string().min(1).max(100)).min(1).max(5)
  })
  .strict();

const TOOL_SEARCH_PARAMETERS: Record<string, unknown> = {
  type: "object",
  properties: {
    query: {
      type: "string",
      maxLength: 100,
      description: "Case-insensitive search over tool name, description, namespace and category."
    },
    origin: {
      type: "string",
      enum: ["builtin", "skill", "plugin", "mcp"],
      description: "Optional filter by tool origin."
    },
    riskLevel: {
      type: "string",
      enum: ["L0", "L1", "L2", "L3", "L4", "L5"],
      description: "Optional filter by effective risk level."
    },
    category: {
      type: "string",
      maxLength: 64,
      description: "Optional exact capability category filter."
    },
    limit: {
      type: "integer",
      minimum: 1,
      maximum: 20,
      default: 10,
      description: "Maximum number of summaries to return."
    },
    offset: {
      type: "integer",
      minimum: 0,
      maximum: 1000,
      default: 0,
      description: "Pagination offset."
    }
  },
  additionalProperties: false
};

const TOOL_LOAD_PARAMETERS: Record<string, unknown> = {
  type: "object",
  properties: {
    names: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 100 },
      minItems: 1,
      maxItems: 5,
      description: "Tool names returned by tool_search to load into the active tool set."
    }
  },
  required: ["names"],
  additionalProperties: false
};

export interface ToolDiscoverySummary {
  name: string;
  summary: string;
  origin: ToolOrigin;
  riskLevel: RiskLevel;
  namespace?: string;
  category?: string;
}

export interface ToolDiscoveryDetail {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  riskLevel: RiskLevel;
  origin: ToolOrigin;
  namespace?: string;
  category?: string;
  examples?: ToolExample[];
}

function compactDescription(description: string): string {
  const oneLine = description.replace(/\s+/g, " ").trim();
  return oneLine.length > 200 ? `${oneLine.slice(0, 197)}...` : oneLine;
}

/**
 * Builds the model-facing dynamic tool discovery controls. The index is a
 * snapshot of the already configured/allowed tool registry for one task; its
 * per-task search cache is therefore invalidated naturally whenever a new task
 * or refreshed catalog creates a new index.
 */
export function createToolDiscoveryTools(catalog: ToolRegistry): RegisteredTool[] {
  const entries = catalog
    .entries()
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name));
  const byName = new Map(entries.map((tool) => [tool.name, tool]));
  const searchCache = new Map<string, string>();
  const maxCacheEntries = 32;

  const searchTool = defineTool({
    name: TOOL_SEARCH_NAME,
    description:
      "Search the task's available tool catalog and return compact summaries (no full parameter schemas). Use tool_load with selected names to load full schemas before calling a tool. This tool does not expand permissions or bypass approvals.",
    parameters: TOOL_SEARCH_PARAMETERS,
    riskLevel: "L0",
    idempotent: true,
    inputSchema: toolSearchInputSchema,
    execute: async (input) => {
      const cacheKey = JSON.stringify(input);
      const cached = searchCache.get(cacheKey);
      if (cached !== undefined) return { ok: true, output: cached };
      const query = input.query?.trim().toLowerCase() ?? "";
      const limit = input.limit ?? 10;
      const offset = input.offset ?? 0;
      const filtered = entries.filter((tool) => {
        const origin = tool.origin ?? "builtin";
        if (input.origin !== undefined && origin !== input.origin) return false;
        if (input.riskLevel !== undefined && tool.riskLevel !== input.riskLevel) return false;
        if (input.category !== undefined && tool.category !== input.category) return false;
        if (query === "") return true;
        const haystack = [tool.name, tool.description, tool.namespace ?? "", tool.category ?? ""]
          .join(" ")
          .toLowerCase();
        return haystack.includes(query);
      });
      const page = filtered.slice(offset, offset + limit).map((tool): ToolDiscoverySummary => {
        const origin = tool.origin ?? "builtin";
        return {
          name: tool.name,
          summary: compactDescription(tool.description),
          origin,
          riskLevel: tool.riskLevel,
          ...(tool.namespace === undefined ? {} : { namespace: tool.namespace }),
          ...(tool.category === undefined ? {} : { category: tool.category })
        };
      });
      const nextOffset = offset + page.length < filtered.length ? offset + page.length : null;
      const output = JSON.stringify({
        total: filtered.length,
        offset,
        limit,
        nextOffset,
        tools: page
      });
      if (searchCache.size >= maxCacheEntries) {
        const oldest = searchCache.keys().next().value;
        if (oldest !== undefined) searchCache.delete(oldest);
      }
      searchCache.set(cacheKey, output);
      return { ok: true, output };
    }
  });

  const loadTool = defineTool({
    name: TOOL_LOAD_NAME,
    description:
      "Load full descriptions, examples and parameter schemas for up to 5 tools returned by tool_search. Loaded tools become callable in later steps and still require allowlist, enabled-state, risk and approval checks.",
    parameters: TOOL_LOAD_PARAMETERS,
    riskLevel: "L0",
    idempotent: true,
    inputSchema: toolLoadInputSchema,
    execute: async (input) => {
      const loaded: ToolDiscoveryDetail[] = [];
      for (const name of input.names) {
        const tool = byName.get(name);
        if (!tool) {
          throw new HarnessError(
            "tool_denied",
            `Tool "${name}" is not available in this task's tool catalog.`
          );
        }
        loaded.push({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          riskLevel: tool.riskLevel,
          origin: tool.origin ?? "builtin",
          ...(tool.namespace === undefined ? {} : { namespace: tool.namespace }),
          ...(tool.category === undefined ? {} : { category: tool.category }),
          ...(tool.examples === undefined
            ? {}
            : { examples: tool.examples.map((example) => ({ ...example })) })
        });
      }
      const output = JSON.stringify({ loaded });
      if (output.length > 24_000) {
        throw new HarnessError(
          "tool_failed",
          "Requested tool schemas exceed the discovery output limit; load fewer tools at a time."
        );
      }
      return { ok: true, output, activateTools: [...input.names] };
    }
  });

  return [searchTool, loadTool];
}
