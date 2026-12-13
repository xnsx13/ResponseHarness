import fs from "node:fs/promises";
import path from "node:path";
import { HarnessError, type WorkspaceInfo } from "@response-harness/core";

export function workspacePath(root: string, id: string): string {
  const absolute = path.resolve(root, id);
  const relative = path.relative(root, absolute);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new HarnessError("workspace_invalid", "Invalid workspace id.");
  }
  return absolute;
}

export async function assertWorkspaceDirectory(absolute: string): Promise<void> {
  let stat;
  try {
    stat = await fs.stat(absolute);
  } catch {
    throw new HarnessError("workspace_not_found", "The workspace does not exist.");
  }
  if (!stat.isDirectory()) {
    throw new HarnessError("workspace_not_found", "The workspace does not exist.");
  }
}

export async function listWorkspaces(root: string): Promise<WorkspaceInfo[]> {
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => ({ id: entry.name }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

export async function createWorkspace(root: string, id: string): Promise<WorkspaceInfo> {
  const absolute = workspacePath(root, id);
  const existing = await fs.stat(absolute).catch(() => null);
  if (existing) {
    throw new HarnessError("workspace_exists", "A workspace with this id already exists.");
  }
  await fs.mkdir(absolute, { recursive: true });
  return { id };
}
