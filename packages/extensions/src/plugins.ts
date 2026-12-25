import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  pluginManifestSchema,
  riskRank,
  type PluginCommandContribution,
  type PluginCompatibility,
  type PluginCompatibilityPlatform,
  type PluginConfigField,
  type PluginManifest,
  type PluginPermission,
  type PluginPromptContribution,
  type PluginResourceContribution,
  type PluginSource,
  type PluginToolContribution,
  type RiskLevel
} from "@response-harness/core";
import { templateConfigReferences, validatePluginConfigSchema } from "./plugin-runtime.js";

export const MAX_PLUGIN_MANIFEST_BYTES = 64 * 1024;
export const MAX_PLUGIN_PROMPT_CHARS = 16_000;
export const MAX_PLUGIN_COMMAND_CHARS = 16_000;
export const MAX_PLUGIN_RESOURCE_CHARS = 24_000;
const RESERVED_TOOL_NAMES = new Set([
  "skill",
  "plugin_command",
  "plugin_resource",
  "tool_search",
  "tool_load"
]);

export interface BuiltinToolInfo {
  name: string;
  description: string;
  riskLevel: RiskLevel;
  parameters: Record<string, unknown>;
}

export interface PluginScanIssue {
  kind: "plugin";
  source: string;
  location: string;
  message: string;
}

export interface DiscoveredPlugin {
  id: string;
  name: string;
  schemaVersion: number;
  version: string;
  description: string;
  source: PluginSource;
  location: string;
  absoluteDir: string;
  compatibility: PluginCompatibility | null;
  permissions: PluginPermission[];
  prompts: PluginPromptContribution[];
  tools: PluginToolContribution[];
  commands: PluginCommandContribution[];
  resources: PluginResourceContribution[];
  configSchema: PluginConfigField[];
  conflicts: string[];
  issues: string[];
}

/** A manifest that was found on disk but failed strict validation. */
export interface InvalidPlugin {
  id: string;
  name: string;
  source: PluginSource;
  location: string;
  absoluteDir: string;
  message: string;
}

export interface PluginConflict {
  id: string;
  source: PluginSource;
  location: string;
  message: string;
}

export interface PluginScanResult {
  plugins: DiscoveredPlugin[];
  invalidPlugins: InvalidPlugin[];
  conflicts: PluginConflict[];
  issues: PluginScanIssue[];
}

export interface ValidatePluginManifestOptions {
  source: PluginSource;
  location: string;
  builtinTools: Iterable<BuiltinToolInfo>;
  appVersion?: string;
  platform?: NodeJS.Platform;
  /** Tool names already reserved by other plugins: tool name -> plugin id. */
  reservedTools?: Iterable<[string, string]>;
}

export interface ValidatedPluginManifest {
  manifest: PluginManifest;
  plugin: Omit<DiscoveredPlugin, "absoluteDir" | "location" | "source">;
}

function invalidPluginIdentity(raw: unknown, entryName: string): { id: string; name: string } {
  const record =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  const rawId = record && typeof record.id === "string" ? record.id.trim() : "";
  const slug = entryName
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 48);
  const id = /^[a-z0-9][a-z0-9._-]{0,63}$/.test(rawId)
    ? rawId
    : `invalid-${slug || "plugin"}`.slice(0, 64);
  const rawName = record && typeof record.name === "string" ? record.name.trim().slice(0, 100) : "";
  return { id, name: rawName || rawId || entryName };
}

async function safeStat(target: string): Promise<Awaited<ReturnType<typeof fs.lstat>> | null> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

interface RootSpec {
  baseDir: string;
  source: PluginSource;
  displayPrefix: string;
}

interface ScanContext {
  builtin: Map<string, BuiltinToolInfo>;
  issues: PluginScanIssue[];
  invalidPlugins: InvalidPlugin[];
  conflicts: PluginConflict[];
  reservedToolOwners: Map<string, string>;
  seenIds: Map<string, DiscoveredPlugin>;
  appVersion: string;
  platform: NodeJS.Platform;
}

function parseSemver(value: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  return [major, minor, patch];
}

function compareSemver(left: [number, number, number], right: [number, number, number]): number {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return (left[index] ?? 0) - (right[index] ?? 0);
  }
  return 0;
}

function validateCompatibility(
  compatibility: PluginCompatibility | undefined,
  appVersion: string,
  platform: NodeJS.Platform
): string | null {
  if (!compatibility) return null;
  const min = compatibility.minAppVersion ? parseSemver(compatibility.minAppVersion) : null;
  const max = compatibility.maxAppVersion ? parseSemver(compatibility.maxAppVersion) : null;
  if (min && max && compareSemver(min, max) > 0) {
    return "Plugin compatibility minAppVersion cannot be greater than maxAppVersion.";
  }
  if (
    compatibility.platforms &&
    !compatibility.platforms.some((item: PluginCompatibilityPlatform) => item === platform)
  ) {
    return `Plugin is not compatible with platform "${platform}"; supported: ${compatibility.platforms.join(", ")}.`;
  }
  const current = parseSemver(appVersion) ?? [0, 0, 0];
  if (min && compareSemver(current, min) < 0) {
    return `Plugin requires app version >= ${compatibility.minAppVersion} (current ${appVersion}).`;
  }
  if (max && compareSemver(current, max) > 0) {
    return `Plugin requires app version <= ${compatibility.maxAppVersion} (current ${appVersion}).`;
  }
  return null;
}

function validateTemplateReferences(
  template: string,
  configKeys: Set<string>,
  label: string
): string | null {
  for (const key of templateConfigReferences(template)) {
    if (!configKeys.has(key)) {
      return `${label} references unknown config field "${key}".`;
    }
  }
  return null;
}

function cloneConfigField(field: PluginConfigField): PluginConfigField {
  return {
    ...field,
    ...(field.default === undefined
      ? {}
      : { default: Array.isArray(field.default) ? [...field.default] : field.default }),
    ...(field.options === undefined ? {} : { options: [...field.options] })
  };
}

async function validateManifest(
  raw: unknown,
  context: ScanContext
): Promise<
  | {
      ok: true;
      manifest: PluginManifest;
      plugin: Omit<DiscoveredPlugin, "absoluteDir" | "location" | "source">;
    }
  | { ok: false; message: string }
> {
  const parsed = pluginManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 3)
      .map((item) => `${item.path.join(".") || "(root)"}: ${item.message}`)
      .join("; ");
    return { ok: false, message: `Invalid plugin manifest: ${detail}` };
  }
  const manifest = parsed.data;
  const compatibilityFailure = validateCompatibility(
    manifest.compatibility,
    context.appVersion,
    context.platform
  );
  if (compatibilityFailure) {
    return { ok: false, message: compatibilityFailure };
  }

  const permissions = [...new Set(manifest.permissions ?? [])];
  const prompts = manifest.prompts ?? [];
  const tools = manifest.tools ?? [];
  const commands = manifest.commands ?? [];
  const resources = manifest.resources ?? [];
  const configSchema = manifest.config ?? [];

  if (prompts.length > 0 && !permissions.includes("prompt:append")) {
    return {
      ok: false,
      message: 'Plugin declares prompts without the "prompt:append" permission.'
    };
  }
  if (tools.length > 0 && !permissions.includes("tool:alias")) {
    return { ok: false, message: 'Plugin declares tools without the "tool:alias" permission.' };
  }
  if (commands.length > 0 && !permissions.includes("command:provide")) {
    return {
      ok: false,
      message: 'Plugin declares commands without the "command:provide" permission.'
    };
  }
  if (resources.length > 0 && !permissions.includes("resource:provide")) {
    return {
      ok: false,
      message: 'Plugin declares resources without the "resource:provide" permission.'
    };
  }

  const configFailure = validatePluginConfigSchema(configSchema);
  if (configFailure) return { ok: false, message: configFailure };
  const configKeys = new Set(configSchema.map((field) => field.key));

  const promptIds = new Set<string>();
  let promptChars = 0;
  const resolvedPrompts: PluginPromptContribution[] = [];
  for (const prompt of prompts) {
    if (promptIds.has(prompt.id)) {
      return { ok: false, message: `Duplicate prompt contribution id "${prompt.id}".` };
    }
    promptIds.add(prompt.id);
    const referenceFailure = validateTemplateReferences(
      prompt.text,
      configKeys,
      `Prompt "${prompt.id}"`
    );
    if (referenceFailure) return { ok: false, message: referenceFailure };
    promptChars += prompt.text.length;
    resolvedPrompts.push({ id: prompt.id, text: prompt.text });
  }
  if (promptChars > MAX_PLUGIN_PROMPT_CHARS) {
    return { ok: false, message: `Plugin prompts exceed ${MAX_PLUGIN_PROMPT_CHARS} characters.` };
  }

  const commandNames = new Set<string>();
  let commandChars = 0;
  const resolvedCommands: PluginCommandContribution[] = [];
  for (const command of commands) {
    if (commandNames.has(command.name)) {
      return { ok: false, message: `Duplicate command contribution "${command.name}".` };
    }
    commandNames.add(command.name);
    const referenceFailure = validateTemplateReferences(
      command.template,
      configKeys,
      `Command "${command.name}"`
    );
    if (referenceFailure) return { ok: false, message: referenceFailure };
    commandChars += command.template.length;
    resolvedCommands.push({
      name: command.name,
      title: command.title ?? command.name,
      description: command.description ?? "",
      template: command.template
    });
  }
  if (commandChars > MAX_PLUGIN_COMMAND_CHARS) {
    return { ok: false, message: `Plugin commands exceed ${MAX_PLUGIN_COMMAND_CHARS} characters.` };
  }

  const resourceIds = new Set<string>();
  let resourceChars = 0;
  const resolvedResources: PluginResourceContribution[] = [];
  for (const resource of resources) {
    if (resourceIds.has(resource.id)) {
      return { ok: false, message: `Duplicate resource contribution "${resource.id}".` };
    }
    resourceIds.add(resource.id);
    const referenceFailure = validateTemplateReferences(
      resource.content,
      configKeys,
      `Resource "${resource.id}"`
    );
    if (referenceFailure) return { ok: false, message: referenceFailure };
    resourceChars += resource.content.length;
    resolvedResources.push({
      id: resource.id,
      title: resource.title,
      description: resource.description ?? "",
      content: resource.content
    });
  }
  if (resourceChars > MAX_PLUGIN_RESOURCE_CHARS) {
    return {
      ok: false,
      message: `Plugin resources exceed ${MAX_PLUGIN_RESOURCE_CHARS} characters.`
    };
  }

  const localToolNames = new Set<string>();
  const resolvedTools: PluginToolContribution[] = [];
  for (const tool of tools) {
    if (localToolNames.has(tool.name)) {
      return { ok: false, message: `Duplicate tool contribution "${tool.name}".` };
    }
    localToolNames.add(tool.name);
    if (context.builtin.has(tool.name) || RESERVED_TOOL_NAMES.has(tool.name)) {
      return { ok: false, message: `Tool "${tool.name}" collides with a built-in tool name.` };
    }
    const owner = context.reservedToolOwners.get(tool.name);
    if (owner) {
      return {
        ok: false,
        message: `Tool "${tool.name}" collides with a tool contributed by plugin "${owner}".`
      };
    }
    const target = context.builtin.get(tool.extends);
    if (!target) {
      return {
        ok: false,
        message: `Tool "${tool.name}" extends unknown built-in tool "${tool.extends}".`
      };
    }
    if (tool.riskLevel && riskRank(tool.riskLevel) < riskRank(target.riskLevel)) {
      return {
        ok: false,
        message: `Tool "${tool.name}" risk ${tool.riskLevel} cannot be lower than ${target.name} (${target.riskLevel}).`
      };
    }
    if (tool.examples && JSON.stringify(tool.examples).length > 2_000) {
      return { ok: false, message: `Tool "${tool.name}" examples exceed 2000 characters.` };
    }
    const riskLevel = tool.riskLevel ?? target.riskLevel;
    resolvedTools.push({
      name: tool.name,
      description: tool.description ?? target.description,
      extends: target.name,
      riskLevel,
      ...(tool.category === undefined ? {} : { category: tool.category }),
      ...(tool.examples === undefined
        ? {}
        : {
            examples: tool.examples.map((example) => ({
              ...(example.description === undefined ? {} : { description: example.description }),
              arguments: {
                ...example.arguments,
                ...Object.fromEntries(
                  Object.entries(example.arguments).map(([key, value]) => [
                    key,
                    Array.isArray(value) ? [...value] : value
                  ])
                )
              }
            }))
          })
    });
  }

  return {
    ok: true,
    manifest,
    plugin: {
      id: manifest.id,
      name: manifest.name,
      schemaVersion: manifest.schemaVersion,
      version: manifest.version,
      description: manifest.description ?? "",
      compatibility: manifest.compatibility ?? null,
      permissions,
      prompts: resolvedPrompts,
      tools: resolvedTools,
      commands: resolvedCommands,
      resources: resolvedResources,
      configSchema: configSchema.map(cloneConfigField),
      conflicts: [],
      issues: []
    }
  };
}

/**
 * Validates a single candidate manifest using the same rules as discovery.
 * Used by install/upgrade without touching disk until validation succeeds.
 */
export async function validatePluginManifest(
  raw: unknown,
  options: ValidatePluginManifestOptions
): Promise<
  | {
      ok: true;
      manifest: PluginManifest;
      plugin: Omit<DiscoveredPlugin, "absoluteDir" | "location" | "source">;
    }
  | { ok: false; message: string }
> {
  const builtin = new Map<string, BuiltinToolInfo>();
  for (const tool of options.builtinTools) builtin.set(tool.name, tool);
  const context: ScanContext = {
    builtin,
    issues: [],
    invalidPlugins: [],
    conflicts: [],
    reservedToolOwners: new Map(options.reservedTools ?? []),
    seenIds: new Map(),
    appVersion: options.appVersion ?? "0.0.0",
    platform: options.platform ?? process.platform
  };
  return validateManifest(raw, context);
}

async function scanRoot(root: RootSpec, context: ScanContext): Promise<DiscoveredPlugin[]> {
  const baseStat = await safeStat(root.baseDir);
  if (!baseStat) return [];
  if (baseStat.isSymbolicLink() || !baseStat.isDirectory()) {
    context.issues.push({
      kind: "plugin",
      source: root.source,
      location: root.displayPrefix,
      message: "Plugin root is not a regular directory; symlinks are not followed."
    });
    return [];
  }

  let entries: Dirent[];
  try {
    entries = await fs.readdir(root.baseDir, { withFileTypes: true });
  } catch (error) {
    context.issues.push({
      kind: "plugin",
      source: root.source,
      location: root.displayPrefix,
      message: `Cannot read plugin directory: ${(error as Error).message}`
    });
    return [];
  }

  const plugins: DiscoveredPlugin[] = [];
  const sorted = [...entries].sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of sorted) {
    const dirDisplay = `${root.displayPrefix}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      context.issues.push({
        kind: "plugin",
        source: root.source,
        location: dirDisplay,
        message: "Symlink plugin entries are not followed."
      });
      continue;
    }
    if (!entry.isDirectory()) continue;
    const pluginDir = path.join(root.baseDir, entry.name);
    const manifestFile = path.join(pluginDir, "plugin.json");
    const location = `${dirDisplay}/plugin.json`;
    const stat = await safeStat(manifestFile);
    if (!stat) {
      context.issues.push({
        kind: "plugin",
        source: root.source,
        location,
        message: "Plugin directory is missing plugin.json."
      });
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      context.issues.push({
        kind: "plugin",
        source: root.source,
        location,
        message: "plugin.json must be a regular file (symlinks are not followed)."
      });
      continue;
    }
    if (stat.size > MAX_PLUGIN_MANIFEST_BYTES) {
      context.issues.push({
        kind: "plugin",
        source: root.source,
        location,
        message: `plugin.json exceeds ${MAX_PLUGIN_MANIFEST_BYTES} bytes.`
      });
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(await fs.readFile(manifestFile, "utf8")) as unknown;
    } catch (error) {
      const message = `Invalid plugin.json: ${(error as Error).message}`;
      context.issues.push({
        kind: "plugin",
        source: root.source,
        location,
        message
      });
      const identity = invalidPluginIdentity(null, entry.name);
      context.invalidPlugins.push({
        ...identity,
        source: root.source,
        location,
        absoluteDir: path.resolve(pluginDir),
        message
      });
      continue;
    }

    const rawRecord =
      raw !== null && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    const rawId = rawRecord && typeof rawRecord.id === "string" ? rawRecord.id.trim() : "";
    if (rawId !== "" && context.seenIds.has(rawId)) {
      const winner = context.seenIds.get(rawId);
      const message = `Plugin id "${rawId}" is already provided by a higher-priority manifest at ${
        winner?.location ?? "another location"
      }; this manifest at ${location} is shadowed.`;
      context.issues.push({
        kind: "plugin",
        source: root.source,
        location,
        message
      });
      context.conflicts.push({
        id: rawId,
        source: root.source,
        location,
        message
      });
      winner?.conflicts.push(message);
      continue;
    }

    const validated = await validateManifest(raw, context);
    if (!validated.ok) {
      context.issues.push({
        kind: "plugin",
        source: root.source,
        location,
        message: validated.message
      });
      const identity = invalidPluginIdentity(raw, entry.name);
      context.invalidPlugins.push({
        ...identity,
        source: root.source,
        location,
        absoluteDir: path.resolve(pluginDir),
        message: validated.message
      });
      if (rawRecord && Array.isArray(rawRecord.tools)) {
        for (const rawTool of rawRecord.tools) {
          if (
            rawTool === null ||
            typeof rawTool !== "object" ||
            Array.isArray(rawTool) ||
            typeof (rawTool as Record<string, unknown>).name !== "string"
          ) {
            continue;
          }
          const toolName = (rawTool as Record<string, unknown>).name as string;
          const owner = context.reservedToolOwners.get(toolName);
          if (!owner) continue;
          const ownerPlugin = context.seenIds.get(owner);
          const conflictMessage = `Tool "${toolName}" from ${location} collides with a tool contributed by plugin "${owner}".`;
          if (ownerPlugin && !ownerPlugin.conflicts.includes(conflictMessage)) {
            ownerPlugin.conflicts.push(conflictMessage);
          }
          context.conflicts.push({
            id: owner,
            source: root.source,
            location,
            message: conflictMessage
          });
        }
      }
      continue;
    }
    if (context.seenIds.has(validated.plugin.id)) {
      const winner = context.seenIds.get(validated.plugin.id);
      const message = `Plugin id "${validated.plugin.id}" is already provided by a higher-priority manifest at ${
        winner?.location ?? "another location"
      }; this manifest at ${location} is shadowed.`;
      context.issues.push({
        kind: "plugin",
        source: root.source,
        location,
        message
      });
      context.conflicts.push({
        id: validated.plugin.id,
        source: root.source,
        location,
        message
      });
      winner?.conflicts.push(message);
      continue;
    }
    const discovered: DiscoveredPlugin = {
      ...validated.plugin,
      source: root.source,
      location,
      absoluteDir: path.resolve(pluginDir)
    };
    context.seenIds.set(discovered.id, discovered);
    for (const tool of discovered.tools) {
      context.reservedToolOwners.set(tool.name, discovered.id);
    }
    plugins.push(discovered);
  }
  return plugins;
}

/**
 * Discovers declarative plugin manifests from project and user directories.
 * Manifests are strictly JSON-validated; no JavaScript modules are loaded.
 */
export async function scanPlugins(options: {
  workspaceDir?: string | null;
  homeDir: string;
  builtinTools: Iterable<BuiltinToolInfo>;
  appVersion?: string;
  platform?: NodeJS.Platform;
}): Promise<PluginScanResult> {
  const roots: RootSpec[] = [];
  if (options.workspaceDir) {
    roots.push({
      baseDir: path.join(options.workspaceDir, ".agents", "plugins"),
      source: "project-agents",
      displayPrefix: ".agents/plugins"
    });
  }
  roots.push({
    baseDir: path.join(options.homeDir, ".agents", "plugins"),
    source: "user-agents",
    displayPrefix: "~/.agents/plugins"
  });

  const builtin = new Map<string, BuiltinToolInfo>();
  for (const tool of options.builtinTools) builtin.set(tool.name, tool);

  const context: ScanContext = {
    builtin,
    issues: [],
    invalidPlugins: [],
    conflicts: [],
    reservedToolOwners: new Map(),
    seenIds: new Map(),
    appVersion: options.appVersion ?? "0.0.0",
    platform: options.platform ?? process.platform
  };
  const plugins: DiscoveredPlugin[] = [];
  for (const root of roots) {
    plugins.push(...(await scanRoot(root, context)));
  }
  plugins.sort((left, right) => left.id.localeCompare(right.id));
  context.invalidPlugins.sort((left, right) => left.id.localeCompare(right.id));
  return {
    plugins,
    invalidPlugins: context.invalidPlugins,
    conflicts: context.conflicts,
    issues: context.issues
  };
}
