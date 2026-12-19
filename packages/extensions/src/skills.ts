import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  EXTENSION_SOURCE_PRIORITY,
  type ExtensionSource,
  type SkillLocation
} from "@response-harness/core";

export const MAX_SKILL_FILE_BYTES = 64 * 1024;
export const MAX_SKILL_BODY_CHARS = 48 * 1024;
const MAX_DESCRIPTION_CHARS = 500;
const MAX_VERSION_CHARS = 40;
const MAX_METADATA_ENTRIES = 32;
const NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export interface SkillScanIssue {
  kind: "skill";
  source: ExtensionSource;
  location: string;
  message: string;
}

export interface SkillFrontmatter {
  name: string;
  description: string;
  version: string | null;
  metadata: Record<string, string>;
}

export interface ParsedSkill {
  frontmatter: SkillFrontmatter;
  body: string;
}

export interface DiscoveredSkill {
  name: string;
  description: string;
  version: string | null;
  metadata: Record<string, string>;
  source: ExtensionSource;
  /** Display path relative to the workspace or user home ("~"). */
  location: string;
  absolutePath: string;
  content: string;
  bytes: number;
  conflicts: SkillLocation[];
}

export interface SkillScanResult {
  skills: DiscoveredSkill[];
  issues: SkillScanIssue[];
}

export class SkillFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillFormatError";
  }
}

function unquoteScalar(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if (first === last && (first === '"' || first === "'")) {
      return value.slice(1, -1).trim();
    }
  }
  return value;
}

/**
 * Parses a SKILL.md file with a deliberately small YAML frontmatter subset:
 * scalar fields and one-level metadata. It never evaluates content.
 */
export function parseSkillMarkdown(raw: string): ParsedSkill {
  const text = raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") {
    throw new SkillFormatError("SKILL.md must start with a '---' frontmatter block.");
  }
  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trim() === "---") {
      end = index;
      break;
    }
  }
  if (end < 0) throw new SkillFormatError("SKILL.md frontmatter is missing its closing '---'.");

  const allowedKeys = new Set([
    "name",
    "description",
    "version",
    "license",
    "compatibility",
    "author",
    "allowed-tools",
    "allowed_tools",
    "metadata"
  ]);
  const fields = new Map<string, string>();
  const metadata: Record<string, string> = {};
  let currentSection: string | null = null;

  for (let index = 1; index < end; index += 1) {
    const line = lines[index] ?? "";
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (/^\s+/.test(line)) {
      if (currentSection !== "metadata") {
        throw new SkillFormatError(
          `Nested frontmatter is only supported under metadata (line ${index + 1}).`
        );
      }
      const nested = /^\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
      if (!nested?.[1]) {
        throw new SkillFormatError(`Invalid metadata entry on line ${index + 1}.`);
      }
      if (Object.keys(metadata).length >= MAX_METADATA_ENTRIES) {
        throw new SkillFormatError("Frontmatter metadata has too many entries.");
      }
      const key = nested[1];
      const value = unquoteScalar(nested[2] ?? "");
      if (key in metadata) throw new SkillFormatError(`Duplicate metadata key "${key}".`);
      if (value.length > 200) {
        throw new SkillFormatError(`Metadata value for "${key}" is too long.`);
      }
      metadata[key] = value;
      continue;
    }

    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!match?.[1]) {
      throw new SkillFormatError(`Invalid frontmatter line ${index + 1}.`);
    }
    const key = match[1];
    if (!allowedKeys.has(key)) {
      throw new SkillFormatError(`Unsupported frontmatter field "${key}".`);
    }
    if (fields.has(key)) throw new SkillFormatError(`Duplicate frontmatter field "${key}".`);
    const value = unquoteScalar(match[2] ?? "");
    if (key === "metadata") {
      if (value !== "") {
        throw new SkillFormatError("Frontmatter metadata must use indented key/value lines.");
      }
      currentSection = "metadata";
      continue;
    }
    currentSection = null;
    fields.set(key, value);
  }

  const name = (fields.get("name") ?? "").trim();
  const description = (fields.get("description") ?? "").trim();
  const versionRaw = (fields.get("version") ?? "").trim();
  if (!NAME_PATTERN.test(name)) {
    throw new SkillFormatError(
      "Frontmatter name is required and must use letters, digits, '.', '_' or '-' (max 64)."
    );
  }
  if (description === "" || description.length > MAX_DESCRIPTION_CHARS) {
    throw new SkillFormatError(
      `Frontmatter description is required and must be at most ${MAX_DESCRIPTION_CHARS} characters.`
    );
  }
  if (versionRaw.length > MAX_VERSION_CHARS) {
    throw new SkillFormatError("Frontmatter version is too long.");
  }
  const body = lines
    .slice(end + 1)
    .join("\n")
    .trim();
  if (body === "") {
    throw new SkillFormatError("SKILL.md body cannot be empty.");
  }
  if (body.length > MAX_SKILL_BODY_CHARS) {
    throw new SkillFormatError("SKILL.md body exceeds the size limit.");
  }
  return {
    frontmatter: {
      name,
      description,
      version: versionRaw === "" ? null : versionRaw,
      metadata
    },
    body
  };
}

interface RootSpec {
  baseDir: string;
  source: ExtensionSource;
  displayPrefix: string;
}

async function safeStat(target: string): Promise<Awaited<ReturnType<typeof fs.lstat>> | null> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function scanRoot(
  root: RootSpec,
  issues: SkillScanIssue[],
  seenPaths: Set<string>
): Promise<DiscoveredSkill[]> {
  const baseStat = await safeStat(root.baseDir);
  if (!baseStat) return [];
  if (baseStat.isSymbolicLink() || !baseStat.isDirectory()) {
    issues.push({
      kind: "skill",
      source: root.source,
      location: root.displayPrefix,
      message: "Skill root is not a regular directory; symlinks are not followed."
    });
    return [];
  }

  let entries: Dirent[];
  try {
    entries = await fs.readdir(root.baseDir, { withFileTypes: true });
  } catch (error) {
    issues.push({
      kind: "skill",
      source: root.source,
      location: root.displayPrefix,
      message: `Cannot read skill directory: ${(error as Error).message}`
    });
    return [];
  }

  const discovered: DiscoveredSkill[] = [];
  const sorted = [...entries].sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of sorted) {
    const entryDisplay = `${root.displayPrefix}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      issues.push({
        kind: "skill",
        source: root.source,
        location: entryDisplay,
        message: "Symlink skill entries are not followed."
      });
      continue;
    }
    if (!entry.isDirectory()) continue;

    const skillDir = path.join(root.baseDir, entry.name);
    const skillFile = path.join(skillDir, "SKILL.md");
    const location = `${entryDisplay}/SKILL.md`;
    const absolutePath = path.resolve(skillFile);
    if (seenPaths.has(absolutePath)) continue;
    const fileStat = await safeStat(skillFile);
    if (!fileStat) {
      issues.push({
        kind: "skill",
        source: root.source,
        location,
        message: "Skill directory is missing SKILL.md."
      });
      continue;
    }
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      issues.push({
        kind: "skill",
        source: root.source,
        location,
        message: "SKILL.md must be a regular file (symlinks are not followed)."
      });
      continue;
    }
    if (fileStat.size > MAX_SKILL_FILE_BYTES) {
      issues.push({
        kind: "skill",
        source: root.source,
        location,
        message: `SKILL.md exceeds ${MAX_SKILL_FILE_BYTES} bytes.`
      });
      continue;
    }
    let raw: string;
    try {
      raw = await fs.readFile(skillFile, "utf8");
    } catch (error) {
      issues.push({
        kind: "skill",
        source: root.source,
        location,
        message: `Cannot read SKILL.md: ${(error as Error).message}`
      });
      continue;
    }
    try {
      const parsed = parseSkillMarkdown(raw);
      seenPaths.add(absolutePath);
      discovered.push({
        name: parsed.frontmatter.name,
        description: parsed.frontmatter.description,
        version: parsed.frontmatter.version,
        metadata: parsed.frontmatter.metadata,
        source: root.source,
        location,
        absolutePath,
        content: parsed.body,
        bytes: Buffer.byteLength(raw, "utf8"),
        conflicts: []
      });
    } catch (error) {
      issues.push({
        kind: "skill",
        source: root.source,
        location,
        message: error instanceof Error ? error.message : "Invalid SKILL.md."
      });
    }
  }
  return discovered;
}

/**
 * Scans project-level and user-level skill roots, resolves same-name conflicts
 * by source priority, and returns only the effective winners.
 */
export async function scanSkills(options: {
  workspaceDir?: string | null;
  homeDir: string;
}): Promise<SkillScanResult> {
  const roots: RootSpec[] = [];
  if (options.workspaceDir) {
    roots.push(
      {
        baseDir: path.join(options.workspaceDir, ".agents", "skills"),
        source: "project-agents",
        displayPrefix: ".agents/skills"
      },
      {
        baseDir: path.join(options.workspaceDir, ".dsh", "skills"),
        source: "project-dsh",
        displayPrefix: ".dsh/skills"
      }
    );
  }
  roots.push(
    {
      baseDir: path.join(options.homeDir, ".agents", "skills"),
      source: "user-agents",
      displayPrefix: "~/.agents/skills"
    },
    {
      baseDir: path.join(options.homeDir, ".dsh", "skills"),
      source: "user-dsh",
      displayPrefix: "~/.dsh/skills"
    }
  );

  const issues: SkillScanIssue[] = [];
  const seenPaths = new Set<string>();
  const all: DiscoveredSkill[] = [];
  for (const root of roots) {
    const found = await scanRoot(root, issues, seenPaths);
    all.push(...found);
  }

  all.sort((left, right) => {
    const priority =
      EXTENSION_SOURCE_PRIORITY[left.source] - EXTENSION_SOURCE_PRIORITY[right.source];
    if (priority !== 0) return priority;
    return left.absolutePath.localeCompare(right.absolutePath);
  });

  const winners = new Map<string, DiscoveredSkill>();
  const skills: DiscoveredSkill[] = [];
  for (const skill of all) {
    const existing = winners.get(skill.name);
    if (!existing) {
      winners.set(skill.name, skill);
      skills.push(skill);
      continue;
    }
    existing.conflicts.push({ source: skill.source, location: skill.location });
  }
  skills.sort((left, right) => left.name.localeCompare(right.name));
  return { skills, issues };
}
