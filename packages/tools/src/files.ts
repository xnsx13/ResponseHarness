import fs from "node:fs/promises";
import path from "node:path";
import { HarnessError, truncateBytes } from "@response-harness/core";
import type { FileChange, FileEntry } from "@response-harness/core";

export interface WorkspaceToolLimits {
  /** Maximum size of a file that may be read or written. */
  maxFileBytes: number;
  maxListEntries: number;
  maxSearchResults: number;
  /** Maximum number of files a single search may open. */
  maxSearchFiles: number;
  maxSearchDepth: number;
  maxOutputBytes: number;
  /** Maximum size of before/after content kept in a change record. */
  maxDiffBytes: number;
}

export const DEFAULT_WORKSPACE_TOOL_LIMITS: WorkspaceToolLimits = {
  maxFileBytes: 262_144,
  maxListEntries: 200,
  maxSearchResults: 30,
  maxSearchFiles: 5_000,
  maxSearchDepth: 12,
  maxOutputBytes: 12_000,
  maxDiffBytes: 32_768
};

const SECRET_FILE_NAMES = [
  /^\.env(\..+)?$/i,
  /^\.envrc$/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^\.pgpass$/i,
  /^\.pypirc$/i,
  /^\.htpasswd$/i,
  /^\.my\.cnf$/i,
  /^\.git-credentials$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,
  /^credentials(\.(json|ya?ml|toml|ini|txt))?$/i,
  /^secrets?(\.(json|ya?ml|toml|ini|txt|env))?$/i
];
const SECRET_FILE_EXTENSIONS = new Set([
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".keystore",
  ".jks",
  ".kdbx",
  ".kdb",
  ".ppk",
  ".ovpn"
]);
const SECRET_DIRECTORIES = new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".azure",
  ".password-store"
]);
const SECRET_CONFIG_DIRECTORIES = new Set(["gh", "gcloud"]);
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const BINARY_SNIFF_BYTES = 8_000;

export function isSecretFile(fileName: string): boolean {
  if (SECRET_FILE_NAMES.some((pattern) => pattern.test(fileName))) return true;
  return SECRET_FILE_EXTENSIONS.has(path.extname(fileName).toLowerCase());
}

/**
 * Path-level credential check. Directories that conventionally hold keys or
 * cloud credentials are blocked as a whole, so renaming a file inside them
 * does not bypass the rule.
 */
export function isSecretPath(relativePath: string): boolean {
  const segments = relativePath
    .split(/[\\/]+/)
    .filter((segment) => segment !== "")
    .map((segment) => segment.toLowerCase());
  if (segments.length === 0) return false;

  if (segments.some((segment) => SECRET_DIRECTORIES.has(segment))) return true;
  if (
    segments.some((segment) => segment === ".docker") &&
    segments[segments.length - 1] === "config.json"
  ) {
    return true;
  }

  for (let index = 0; index < segments.length - 1; index += 1) {
    if (segments[index] === ".config" && SECRET_CONFIG_DIRECTORIES.has(segments[index + 1] ?? "")) {
      return true;
    }
  }

  return isSecretFile(segments[segments.length - 1] ?? "");
}

export function isBinary(buffer: Buffer): boolean {
  const end = Math.min(buffer.byteLength, BINARY_SNIFF_BYTES);
  for (let index = 0; index < end; index += 1) {
    if (buffer[index] === 0) return true;
  }
  return false;
}

export async function lstatOrNull(target: string): Promise<import("node:fs").Stats | null> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function statOrNotFound(
  target: string,
  message: string
): Promise<import("node:fs").Stats> {
  try {
    return await fs.stat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new HarnessError("not_found", message);
    }
    throw error;
  }
}

export async function realWorkspaceRoot(root: string): Promise<string> {
  let real: string;
  try {
    real = await fs.realpath(root);
  } catch {
    throw new HarnessError("workspace_not_found", "The workspace directory does not exist.");
  }
  const stat = await fs.stat(real);
  if (!stat.isDirectory()) {
    throw new HarnessError("workspace_invalid", "The workspace root is not a directory.");
  }
  return real;
}

export interface ResolvedWorkspacePath {
  absolute: string;
  /** Workspace-relative path with forward slashes. */
  relative: string;
}

/**
 * Resolves a caller-supplied path inside the workspace. Absolute paths, drive
 * prefixes, UNC paths and every symbolic link on the way are rejected, so a
 * tool can never read or write outside the workspace root.
 */
export async function resolveInsideWorkspace(
  root: string,
  requested: string
): Promise<ResolvedWorkspacePath> {
  if (requested.includes("\0")) {
    throw new HarnessError("workspace_invalid", "Path contains a null byte.");
  }
  if (requested.trim() === "") {
    throw new HarnessError("workspace_invalid", "Path must not be empty.");
  }
  if (
    path.isAbsolute(requested) ||
    /^[a-zA-Z]:/.test(requested) ||
    requested.startsWith("\\\\") ||
    requested.startsWith("//")
  ) {
    throw new HarnessError(
      "workspace_escape",
      "Absolute paths are not allowed; use a workspace-relative path."
    );
  }

  const realRoot = await realWorkspaceRoot(root);
  const candidate = path.resolve(realRoot, requested);
  const relative = path.relative(realRoot, candidate);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new HarnessError("workspace_escape", "Path escapes the workspace.");
  }

  const target = await lstatOrNull(candidate);
  if (target?.isSymbolicLink()) {
    throw new HarnessError(
      "workspace_escape",
      "Symbolic links are not supported by workspace tools."
    );
  }

  const segments = relative === "" ? [] : relative.split(path.sep);
  let current = realRoot;
  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    const stat = await lstatOrNull(current);
    if (!stat) break;
    if (stat.isSymbolicLink()) {
      throw new HarnessError(
        "workspace_escape",
        "Symbolic links are not supported by workspace tools."
      );
    }
    if (!stat.isDirectory()) {
      throw new HarnessError("workspace_invalid", `Path segment "${segment}" is not a directory.`);
    }
  }

  return { absolute: candidate, relative: segments.join("/") };
}

export function assertNotSecret(relative: string): void {
  if (isSecretPath(relative)) {
    throw new HarnessError(
      "secret_file_blocked",
      "Files that commonly hold credentials cannot be read or written."
    );
  }
}

export function assertWritableName(relative: string): void {
  if (process.platform !== "win32") return;
  for (const segment of relative.split("/")) {
    if (WINDOWS_RESERVED_NAMES.test(segment)) {
      throw new HarnessError(
        "workspace_invalid",
        `"${segment}" is a reserved device name on Windows.`
      );
    }
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface DirectoryListing {
  entries: FileEntry[];
  /** Number of entries that were not returned because of the limit. */
  remaining: number;
}

export async function listDirectory(
  root: string,
  requested: string,
  maxEntries: number
): Promise<DirectoryListing> {
  const { absolute, relative } = await resolveInsideWorkspace(root, requested);
  const stat = await statOrNotFound(absolute, "The directory does not exist.");
  if (!stat.isDirectory()) {
    throw new HarnessError("workspace_invalid", "Path is not a directory.");
  }

  const dirents = await fs.readdir(absolute, { withFileTypes: true });
  const sorted = [...dirents].sort((left, right) => {
    const rank = (entry: import("node:fs").Dirent) =>
      entry.isDirectory() ? 0 : entry.isSymbolicLink() ? 2 : 1;
    const difference = rank(left) - rank(right);
    return difference !== 0 ? difference : left.name.localeCompare(right.name);
  });

  const shown = sorted.slice(0, maxEntries);
  const entries: FileEntry[] = [];
  for (const entry of shown) {
    const childRelative = relative === "" ? entry.name : `${relative}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      entries.push({ name: entry.name, path: childRelative, kind: "link" });
    } else if (entry.isDirectory()) {
      entries.push({ name: entry.name, path: childRelative, kind: "dir" });
    } else {
      let size: number | undefined;
      try {
        size = (await fs.stat(path.join(absolute, entry.name))).size;
      } catch {
        // Size is optional context.
      }
      entries.push({
        name: entry.name,
        path: childRelative,
        kind: "file",
        ...(size === undefined ? {} : { size })
      });
    }
  }

  return { entries, remaining: sorted.length - shown.length };
}

export interface ReadTextResult {
  content: string;
  size: number;
  truncated: boolean;
}

export async function readTextFile(
  root: string,
  requested: string,
  maxFileBytes: number,
  maxOutputBytes: number
): Promise<ReadTextResult> {
  const { absolute, relative } = await resolveInsideWorkspace(root, requested);
  assertNotSecret(relative);
  const stat = await statOrNotFound(absolute, "The file does not exist.");
  if (!stat.isFile()) {
    throw new HarnessError("workspace_invalid", "Path is not a file.");
  }
  if (stat.size > maxFileBytes) {
    throw new HarnessError(
      "file_too_large",
      `File is larger than the ${maxFileBytes} byte read limit.`
    );
  }

  const buffer = await fs.readFile(absolute);
  if (isBinary(buffer)) {
    throw new HarnessError("unsupported_file", "Binary files are not supported.");
  }

  const truncated = truncateBytes(buffer.toString("utf8"), maxOutputBytes);
  return { content: truncated.text, size: buffer.byteLength, truncated: truncated.truncated };
}

export interface WriteOutcome {
  /** False when the file already had identical content. */
  changed: boolean;
  change?: FileChange;
  output: string;
}

async function applyWrite(
  root: string,
  requested: string,
  content: string,
  limits: WorkspaceToolLimits,
  trackChange: ((relativePath: string) => void) | undefined
): Promise<WriteOutcome> {
  const { absolute, relative } = await resolveInsideWorkspace(root, requested);
  assertNotSecret(relative);
  assertWritableName(relative);

  const contentBytes = Buffer.byteLength(content, "utf8");
  if (contentBytes > limits.maxFileBytes) {
    throw new HarnessError(
      "file_too_large",
      `Content is larger than the ${limits.maxFileBytes} byte write limit.`
    );
  }

  const existing = await lstatOrNull(absolute);
  if (existing?.isDirectory()) {
    throw new HarnessError("workspace_invalid", "Path is a directory.");
  }
  const existingBuffer = existing ? await fs.readFile(absolute) : null;
  if (existingBuffer && !isBinary(existingBuffer) && existingBuffer.toString("utf8") === content) {
    return { changed: false, output: `No changes: ${relative} already has identical content.` };
  }

  // Reserve the change budget before touching the filesystem.
  trackChange?.(relative);

  let before: string | null = null;
  let beforeTruncated = false;
  if (existingBuffer) {
    if (isBinary(existingBuffer)) {
      beforeTruncated = true;
    } else {
      const captured = truncateBytes(existingBuffer.toString("utf8"), limits.maxDiffBytes);
      before = captured.text;
      beforeTruncated = captured.truncated;
    }
  }

  await fs.mkdir(path.dirname(absolute), { recursive: true });
  // Re-validate right before the write to shrink the check/write window.
  const rechecked = await resolveInsideWorkspace(root, requested);
  await fs.writeFile(rechecked.absolute, content, { encoding: "utf8", flag: "w" });

  const after = truncateBytes(content, limits.maxDiffBytes);
  const change: FileChange = {
    path: relative,
    changeType: existingBuffer ? "modified" : "created",
    bytesBefore: existingBuffer?.byteLength ?? 0,
    bytesAfter: contentBytes,
    before,
    after: after.text,
    truncated: beforeTruncated || after.truncated
  };
  const verb = change.changeType === "created" ? "Created" : "Modified";
  return { changed: true, change, output: `${verb} ${relative} (${contentBytes} bytes).` };
}

export function writeTextFile(
  root: string,
  requested: string,
  content: string,
  limits: WorkspaceToolLimits,
  trackChange?: (relativePath: string) => void
): Promise<WriteOutcome> {
  return applyWrite(root, requested, content, limits, trackChange);
}

/** Replaces an exact string inside a file; the match must be unique unless replaceAll is set. */
export async function replaceInFile(
  root: string,
  requested: string,
  oldString: string,
  newString: string,
  replaceAll: boolean,
  limits: WorkspaceToolLimits,
  trackChange?: (relativePath: string) => void
): Promise<WriteOutcome> {
  if (oldString === "") {
    throw new HarnessError("tool_invalid_input", "oldString must not be empty.");
  }
  if (oldString === newString) {
    throw new HarnessError("tool_invalid_input", "oldString and newString are identical.");
  }

  const { absolute, relative } = await resolveInsideWorkspace(root, requested);
  assertNotSecret(relative);
  const stat = await statOrNotFound(absolute, "The file does not exist.");
  if (!stat.isFile()) {
    throw new HarnessError("workspace_invalid", "Path is not a file.");
  }
  if (stat.size > limits.maxFileBytes) {
    throw new HarnessError(
      "file_too_large",
      `File is larger than the ${limits.maxFileBytes} byte edit limit.`
    );
  }

  const buffer = await fs.readFile(absolute);
  if (isBinary(buffer)) {
    throw new HarnessError("unsupported_file", "Binary files cannot be edited.");
  }
  const current = buffer.toString("utf8");

  const occurrences = current.split(oldString).length - 1;
  if (occurrences === 0) {
    throw new HarnessError(
      "tool_invalid_input",
      `oldString was not found in ${relative}. Read the file again and copy the exact text.`
    );
  }
  if (occurrences > 1 && !replaceAll) {
    throw new HarnessError(
      "tool_invalid_input",
      `oldString occurs ${occurrences} times in ${relative}; add more context or set replaceAll.`
    );
  }

  const updated = replaceAll
    ? current.split(oldString).join(newString)
    : current.replace(oldString, newString);
  return applyWrite(root, requested, updated, limits, trackChange);
}
