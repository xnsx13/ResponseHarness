import { z } from "zod";
import type { RiskLevel } from "./types.js";

/**
 * Stage 3 extension contracts (route B). Skills are content discovered from
 * local SKILL.md files, plugins are strictly declarative manifests and MCP
 * servers are connected through an independent stdio client. None of these
 * load arbitrary plugin code or Cordis modules.
 */

export type ToolOrigin = "builtin" | "skill" | "plugin" | "mcp";

export type ExtensionSource = "project-agents" | "project-dsh" | "user-agents" | "user-dsh";

/** Lower rank wins when two skills share a name. */
export const EXTENSION_SOURCE_PRIORITY: Record<ExtensionSource, number> = {
  "project-agents": 0,
  "project-dsh": 1,
  "user-agents": 2,
  "user-dsh": 3
};

export type PluginSource = "project-agents" | "user-agents";

export interface SkillLocation {
  source: ExtensionSource;
  location: string;
}

export interface SkillDescriptor {
  name: string;
  description: string;
  version: string | null;
  source: ExtensionSource;
  /** Display path, never an absolute user-home path. */
  location: string;
  bytes: number;
  enabled: boolean;
  /** Lower-priority locations shadowed by this skill. */
  conflicts: SkillLocation[];
}

export type PluginPermission = "prompt:append" | "tool:alias";

/** Discovery is separate from activation: only an explicit enable activates a plugin. */
export type PluginStatus = "discovered" | "enabled" | "disabled" | "invalid";

export interface PluginPromptContribution {
  id: string;
  text: string;
}

export interface PluginToolContribution {
  name: string;
  description: string;
  extends: string;
  riskLevel: RiskLevel;
}

export interface PluginView {
  id: string;
  name: string;
  version: string;
  description: string;
  source: PluginSource;
  location: string;
  /** True only when the plugin manifest is valid and explicitly enabled. */
  status: PluginStatus;
  enabled: boolean;
  permissions: PluginPermission[];
  prompts: PluginPromptContribution[];
  tools: PluginToolContribution[];
  issues: string[];
}

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  enabled: boolean;
  timeoutMs: number;
}

export interface McpToolDescriptor {
  /** Model-facing tool name, prefixed with mcp__<server>__. */
  name: string;
  /** Original tool name advertised by the MCP server. */
  remoteName: string;
  description: string;
  riskLevel: RiskLevel;
  inputSchema: Record<string, unknown>;
}

export interface McpResourceDescriptor {
  uri: string;
  name: string;
  description: string | null;
  mimeType: string | null;
}

export type McpServerStatus = "disabled" | "connected" | "error" | "stopped";

export interface McpServerView extends McpServerConfig {
  status: McpServerStatus;
  error: string | null;
  serverInfo: { name: string; version: string } | null;
  tools: McpToolDescriptor[];
  resources: McpResourceDescriptor[];
}

export interface ExtensionIssue {
  kind: "skill" | "plugin" | "mcp";
  source?: string;
  location?: string;
  message: string;
}

export interface ExtensionSnapshot {
  workspaceId: string | null;
  skills: SkillDescriptor[];
  plugins: PluginView[];
  mcpServers: McpServerView[];
  issues: ExtensionIssue[];
  counts: {
    skills: number;
    plugins: number;
    mcpServers: number;
    mcpTools: number;
  };
}

export interface ExtensionAuditEntry {
  ts: number;
  action: string;
  target: string;
  detail?: string;
}

export interface ExtensionSettings {
  /** Keyed by effective skill name; false disables a skill. */
  skills: Record<string, boolean>;
  /**
   * Keyed by plugin id. Only an explicit `true` enables a plugin; `false` or a
   * missing entry means disabled. Discovery never writes an enable flag.
   */
  plugins: Record<string, boolean>;
  mcpServers: McpServerConfig[];
}

export function emptyExtensionSettings(): ExtensionSettings {
  return { skills: {}, plugins: {}, mcpServers: [] };
}

const mcpIdPattern = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const toolNamePattern = /^[a-z][a-z0-9_-]{1,63}$/;
const controlCharsPattern = /[\0\r\n]/;

export const mcpServerInputSchema = z
  .object({
    id: z
      .string()
      .regex(mcpIdPattern, "MCP server id must use lowercase letters, digits, '_' or '-' (max 32).")
      .optional(),
    name: z.string().trim().min(1).max(100),
    command: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine(
        (value) => !controlCharsPattern.test(value),
        "Command cannot contain control characters."
      ),
    args: z
      .array(
        z
          .string()
          .max(500)
          .refine(
            (value) => !/[\0\r\n]/.test(value),
            "Arguments cannot contain control characters."
          )
      )
      .max(50)
      .optional(),
    enabled: z.boolean().optional(),
    timeoutMs: z.number().int().min(100).max(120_000).optional()
  })
  .strict();

export const mcpServerUpdateSchema = mcpServerInputSchema.omit({ id: true });

export type McpServerInput = z.infer<typeof mcpServerInputSchema>;
export type McpServerUpdateInput = z.infer<typeof mcpServerUpdateSchema>;

export const extensionToggleSchema = z.object({ enabled: z.boolean() }).strict();

export const extensionRefreshSchema = z
  .object({
    workspaceId: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,64}$/, "workspaceId must be 1-64 letters, digits, '-' or '_'.")
      .optional()
  })
  .strict();

export const pluginManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z
      .string()
      .regex(
        /^[a-z0-9][a-z0-9._-]{0,63}$/,
        "Plugin id must be lowercase letters, digits, '.', '_' or '-'."
      ),
    name: z.string().trim().min(1).max(100),
    version: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,31}$/, "Plugin version is invalid."),
    description: z.string().trim().max(500).optional(),
    permissions: z
      .array(z.enum(["prompt:append", "tool:alias"]))
      .max(10)
      .optional(),
    prompts: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/),
            text: z.string().trim().min(1).max(4000)
          })
          .strict()
      )
      .max(8)
      .optional(),
    tools: z
      .array(
        z
          .object({
            name: z
              .string()
              .regex(toolNamePattern, "Tool name must use lowercase letters, digits, '_' or '-'."),
            description: z.string().trim().min(1).max(500).optional(),
            extends: z
              .string()
              .regex(
                toolNamePattern,
                "Tool target must use lowercase letters, digits, '_' or '-'."
              ),
            riskLevel: z.enum(["L0", "L1", "L2", "L3", "L4", "L5"]).optional()
          })
          .strict()
      )
      .max(10)
      .optional()
  })
  .strict();

export type PluginManifest = z.infer<typeof pluginManifestSchema>;

function normalizeBooleanRecord(raw: unknown): Record<string, boolean> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === "string" && key.length > 0 && typeof value === "boolean") {
      result[key] = value;
    }
  }
  return result;
}

/** Normalizes extension settings loaded from older store.json files. */
export function normalizeExtensionSettings(raw: unknown): ExtensionSettings {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return emptyExtensionSettings();
  }
  const candidate = raw as Record<string, unknown>;
  const servers: McpServerConfig[] = [];
  const seen = new Set<string>();
  if (Array.isArray(candidate.mcpServers)) {
    for (const item of candidate.mcpServers) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      const parsed = mcpServerInputSchema.safeParse({
        id: record.id,
        name: record.name,
        command: record.command,
        args: record.args ?? [],
        enabled: record.enabled ?? true,
        timeoutMs: record.timeoutMs ?? 30_000
      });
      if (!parsed.success || !parsed.data.id || seen.has(parsed.data.id)) continue;
      seen.add(parsed.data.id);
      servers.push({
        id: parsed.data.id,
        name: parsed.data.name,
        command: parsed.data.command,
        args: parsed.data.args ?? [],
        enabled: parsed.data.enabled ?? true,
        timeoutMs: parsed.data.timeoutMs ?? 30_000
      });
    }
  }
  return {
    skills: normalizeBooleanRecord(candidate.skills),
    plugins: normalizeBooleanRecord(candidate.plugins),
    mcpServers: servers
  };
}
