import { z } from "zod";
import type { RiskLevel, ToolExample } from "./types.js";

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

export type PluginPermission =
  "prompt:append" | "tool:alias" | "command:provide" | "resource:provide";

export type PluginCompatibilityPlatform = "win32" | "darwin" | "linux";

export interface PluginCompatibility {
  minAppVersion?: string;
  maxAppVersion?: string;
  platforms?: PluginCompatibilityPlatform[];
}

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
  category?: string;
  examples?: ToolExample[];
}

export interface PluginCommandContribution {
  name: string;
  title: string;
  description: string;
  template: string;
}

export interface PluginResourceContribution {
  id: string;
  title: string;
  description: string;
  content: string;
}

export type PluginConfigType = "string" | "number" | "boolean" | "string-list";

export type PluginConfigValue = string | number | boolean | string[];

export interface PluginConfigField {
  key: string;
  type: PluginConfigType;
  title?: string;
  description?: string;
  required?: boolean;
  default?: PluginConfigValue;
  options?: string[];
  min?: number;
  max?: number;
  maxLength?: number;
  pattern?: string;
}

export interface PluginPreviousVersion {
  version: string;
  manifest: Record<string, unknown>;
  config: Record<string, PluginConfigValue>;
  archivedAt: number;
}

export interface PluginStateRecord {
  installedVersion?: string;
  lastOperation?: string;
  updatedAt: number;
  /** Permission set explicitly approved by the last user enable action. */
  approvedPermissions?: string[];
  previous?: PluginPreviousVersion;
  uninstalledAt?: number;
}

export interface PluginView {
  id: string;
  name: string;
  schemaVersion: number;
  version: string;
  description: string;
  source: PluginSource;
  location: string;
  /** True only when the plugin manifest is valid and explicitly enabled. */
  status: PluginStatus;
  enabled: boolean;
  compatibility: PluginCompatibility | null;
  permissions: PluginPermission[];
  prompts: PluginPromptContribution[];
  tools: PluginToolContribution[];
  commands: PluginCommandContribution[];
  resources: PluginResourceContribution[];
  configSchema: PluginConfigField[];
  configValues: Record<string, PluginConfigValue>;
  conflicts: string[];
  issues: string[];
  previousVersion: string | null;
  lastOperation: string | null;
}

export interface PluginDetail {
  plugin: PluginView | null;
  manifest: unknown | null;
  audit: ExtensionAuditEntry[];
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
  /** Per-plugin declarative configuration values validated against the manifest. */
  pluginConfigs: Record<string, Record<string, PluginConfigValue>>;
  /** Per-plugin lifecycle metadata (installed version, previous version, last operation). */
  pluginStates: Record<string, PluginStateRecord>;
  mcpServers: McpServerConfig[];
}

export function emptyExtensionSettings(): ExtensionSettings {
  return {
    skills: {},
    plugins: {},
    pluginConfigs: {},
    pluginStates: {},
    mcpServers: []
  };
}

const mcpIdPattern = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const toolNamePattern = /^[a-z][a-z0-9_-]{1,63}$/;
const pluginIdPattern = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const pluginConfigKeyPattern = /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/;
const semverPattern = /^\d+\.\d+\.\d+$/;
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

export const pluginManifestPayloadSchema = z
  .object({
    manifest: z.record(z.unknown())
  })
  .strict();

export const pluginConfigUpdateSchema = z
  .object({
    values: z.record(z.unknown())
  })
  .strict();

export const pluginCompatibilitySchema = z
  .object({
    minAppVersion: z.string().regex(semverPattern, "minAppVersion must be x.y.z.").optional(),
    maxAppVersion: z.string().regex(semverPattern, "maxAppVersion must be x.y.z.").optional(),
    platforms: z
      .array(z.enum(["win32", "darwin", "linux"]))
      .min(1)
      .max(3)
      .optional()
  })
  .strict();

export const pluginConfigFieldSchema = z
  .object({
    key: z.string().regex(pluginConfigKeyPattern, "Config key is invalid."),
    type: z.enum(["string", "number", "boolean", "string-list"]),
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(300).optional(),
    required: z.boolean().optional(),
    default: z
      .union([z.string().max(4000), z.number(), z.boolean(), z.array(z.string().max(200)).max(50)])
      .optional(),
    options: z.array(z.string().max(200)).max(50).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    maxLength: z.number().int().min(1).max(4000).optional(),
    pattern: z.string().min(1).max(200).optional()
  })
  .strict();

const pluginToolExampleSchema = z
  .object({
    description: z.string().trim().min(1).max(200).optional(),
    arguments: z
      .record(
        z.union([
          z.string().max(500),
          z.number(),
          z.boolean(),
          z.array(z.string().max(200)).max(20)
        ])
      )
      .refine((value) => Object.keys(value).length <= 10, "At most 10 example arguments.")
  })
  .strict();

export const pluginManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z
      .string()
      .regex(pluginIdPattern, "Plugin id must be lowercase letters, digits, '.', '_' or '-'."),
    name: z.string().trim().min(1).max(100),
    version: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,31}$/, "Plugin version is invalid."),
    description: z.string().trim().max(500).optional(),
    compatibility: pluginCompatibilitySchema.optional(),
    permissions: z
      .array(z.enum(["prompt:append", "tool:alias", "command:provide", "resource:provide"]))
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
            riskLevel: z.enum(["L0", "L1", "L2", "L3", "L4", "L5"]).optional(),
            category: z
              .string()
              .regex(
                /^[a-z][a-z0-9_-]{0,31}$/,
                "Tool category must use lowercase letters, digits, '_' or '-'."
              )
              .optional(),
            examples: z.array(pluginToolExampleSchema).max(3).optional()
          })
          .strict()
      )
      .max(10)
      .optional(),
    commands: z
      .array(
        z
          .object({
            name: z
              .string()
              .regex(
                toolNamePattern,
                "Command name must use lowercase letters, digits, '_' or '-'."
              ),
            title: z.string().trim().min(1).max(120).optional(),
            description: z.string().trim().max(300).optional(),
            template: z.string().trim().min(1).max(4000)
          })
          .strict()
      )
      .max(20)
      .optional(),
    resources: z
      .array(
        z
          .object({
            id: z.string().regex(pluginConfigKeyPattern, "Resource id is invalid."),
            title: z.string().trim().min(1).max(120),
            description: z.string().trim().max(300).optional(),
            content: z.string().min(1).max(8000)
          })
          .strict()
      )
      .max(20)
      .optional(),
    config: z.array(pluginConfigFieldSchema).max(32).optional()
  })
  .strict();

export type PluginManifest = z.infer<typeof pluginManifestSchema>;

const unsafeObjectKeys = new Set(["__proto__", "constructor", "prototype"]);
/** Accepts bare plugin ids (user/global plugins) and workspace-scoped project keys (`ws:<32 hex>`). */
const pluginSettingsKeyPattern = /^(?:[a-z0-9][a-z0-9._-]{0,63}|ws:[a-f0-9]{32})$/;

function normalizeBooleanRecord(raw: unknown): Record<string, boolean> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (unsafeObjectKeys.has(key)) continue;
    if (typeof key === "string" && key.length > 0 && typeof value === "boolean") {
      result[key] = value;
    }
  }
  return result;
}

function normalizeConfigValue(raw: unknown): PluginConfigValue | null {
  if (typeof raw === "string") return raw.length <= 4000 ? raw : null;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "boolean") return raw;
  if (
    Array.isArray(raw) &&
    raw.length <= 50 &&
    raw.every((item) => typeof item === "string" && item.length <= 200)
  ) {
    return [...(raw as string[])];
  }
  return null;
}

function normalizePluginConfigs(raw: unknown): Record<string, Record<string, PluginConfigValue>> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, Record<string, PluginConfigValue>> = {};
  for (const [pluginId, rawValues] of Object.entries(raw as Record<string, unknown>)) {
    if (!pluginSettingsKeyPattern.test(pluginId)) continue;
    if (rawValues === null || typeof rawValues !== "object" || Array.isArray(rawValues)) {
      continue;
    }
    const values: Record<string, PluginConfigValue> = {};
    for (const [key, rawValue] of Object.entries(rawValues as Record<string, unknown>)) {
      if (!pluginConfigKeyPattern.test(key)) continue;
      const normalized = normalizeConfigValue(rawValue);
      if (normalized !== null) values[key] = normalized;
    }
    if (Object.keys(values).length > 0) result[pluginId] = values;
  }
  return result;
}

function normalizePluginStates(raw: unknown): Record<string, PluginStateRecord> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, PluginStateRecord> = {};
  for (const [pluginId, rawState] of Object.entries(raw as Record<string, unknown>)) {
    if (!pluginSettingsKeyPattern.test(pluginId)) continue;
    if (rawState === null || typeof rawState !== "object" || Array.isArray(rawState)) continue;
    const state = rawState as Record<string, unknown>;
    const record: PluginStateRecord = {
      updatedAt: typeof state.updatedAt === "number" ? state.updatedAt : 0
    };
    if (typeof state.installedVersion === "string")
      record.installedVersion = state.installedVersion;
    if (typeof state.lastOperation === "string") record.lastOperation = state.lastOperation;
    if (Array.isArray(state.approvedPermissions)) {
      record.approvedPermissions = [
        ...new Set(
          state.approvedPermissions.filter(
            (permission): permission is string => typeof permission === "string"
          )
        )
      ].slice(0, 32);
    }
    if (typeof state.uninstalledAt === "number") record.uninstalledAt = state.uninstalledAt;
    if (
      state.previous !== null &&
      typeof state.previous === "object" &&
      !Array.isArray(state.previous)
    ) {
      const previous = state.previous as Record<string, unknown>;
      const manifest = previous.manifest;
      if (
        typeof previous.version === "string" &&
        manifest !== null &&
        typeof manifest === "object" &&
        !Array.isArray(manifest)
      ) {
        const configValues =
          normalizePluginConfigs({ [pluginId]: previous.config ?? {} })[pluginId] ?? {};
        record.previous = {
          version: previous.version,
          manifest: manifest as Record<string, unknown>,
          config: configValues,
          archivedAt: typeof previous.archivedAt === "number" ? previous.archivedAt : 0
        };
      }
    }
    result[pluginId] = record;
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
    pluginConfigs: normalizePluginConfigs(candidate.pluginConfigs),
    pluginStates: normalizePluginStates(candidate.pluginStates),
    mcpServers: servers
  };
}
