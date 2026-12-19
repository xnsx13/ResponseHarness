import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  pluginManifestSchema,
  riskRank,
  type PluginPermission,
  type PluginPromptContribution,
  type PluginSource,
  type PluginToolContribution,
  type RiskLevel
} from "@response-harness/core";

export const MAX_PLUGIN_MANIFEST_BYTES = 64 * 1024;
export const MAX_PLUGIN_PROMPT_CHARS = 16_000;
const RESERVED_TOOL_NAMES = new Set(["skill"]);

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
  version: string;
  description: string;
  source: PluginSource;
  location: string;
  absoluteDir: string;
  permissions: PluginPermission[];
  prompts: PluginPromptContribution[];
  tools: PluginToolContribution[];
  issues: string[];
}

/** A manifest that was found on disk but failed strict validation. */
export interface InvalidPlugin {
  id: string;
  name: string;
  source: PluginSource;
  location: string;
  message: string;
}

export interface PluginScanResult {
  plugins: DiscoveredPlugin[];
  invalidPlugins: InvalidPlugin[];
  issues: PluginScanIssue[];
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
  reservedNames: Set<string>;
  seenIds: Set<string>;
}

async function validateManifest(
  raw: unknown,
  source: PluginSource,
  location: string,
  context: ScanContext
): Promise<
  | { ok: true; plugin: Omit<DiscoveredPlugin, "absoluteDir" | "location" | "source"> }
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
  const permissions = [...new Set(manifest.permissions ?? [])];
  const prompts = manifest.prompts ?? [];
  const tools = manifest.tools ?? [];

  if (prompts.length > 0 && !permissions.includes("prompt:append")) {
    return {
      ok: false,
      message: 'Plugin declares prompts without the "prompt:append" permission.'
    };
  }
  if (tools.length > 0 && !permissions.includes("tool:alias")) {
    return { ok: false, message: 'Plugin declares tools without the "tool:alias" permission.' };
  }

  const promptIds = new Set<string>();
  let promptChars = 0;
  for (const prompt of prompts) {
    if (promptIds.has(prompt.id)) {
      return { ok: false, message: `Duplicate prompt contribution id "${prompt.id}".` };
    }
    promptIds.add(prompt.id);
    promptChars += prompt.text.length;
  }
  if (promptChars > MAX_PLUGIN_PROMPT_CHARS) {
    return { ok: false, message: `Plugin prompts exceed ${MAX_PLUGIN_PROMPT_CHARS} characters.` };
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
    if (context.reservedNames.has(tool.name)) {
      return {
        ok: false,
        message: `Tool "${tool.name}" collides with another extension tool.`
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
    const riskLevel = tool.riskLevel ?? target.riskLevel;
    resolvedTools.push({
      name: tool.name,
      description: tool.description ?? target.description,
      extends: target.name,
      riskLevel
    });
  }

  return {
    ok: true,
    plugin: {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description ?? "",
      permissions,
      prompts: prompts.map((prompt) => ({ id: prompt.id, text: prompt.text })),
      tools: resolvedTools,
      issues: []
    }
  };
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
        message
      });
      continue;
    }
    const validated = await validateManifest(raw, root.source, location, context);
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
        message: validated.message
      });
      continue;
    }
    if (context.seenIds.has(validated.plugin.id)) {
      context.issues.push({
        kind: "plugin",
        source: root.source,
        location,
        message: `Plugin id "${validated.plugin.id}" is already provided by a higher-priority manifest; ignored.`
      });
      continue;
    }
    context.seenIds.add(validated.plugin.id);
    for (const tool of validated.plugin.tools) context.reservedNames.add(tool.name);
    plugins.push({
      ...validated.plugin,
      source: root.source,
      location,
      absoluteDir: path.resolve(pluginDir)
    });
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
    reservedNames: new Set(),
    seenIds: new Set()
  };
  const plugins: DiscoveredPlugin[] = [];
  for (const root of roots) {
    plugins.push(...(await scanRoot(root, context)));
  }
  plugins.sort((left, right) => left.id.localeCompare(right.id));
  context.invalidPlugins.sort((left, right) => left.id.localeCompare(right.id));
  return { plugins, invalidPlugins: context.invalidPlugins, issues: context.issues };
}
