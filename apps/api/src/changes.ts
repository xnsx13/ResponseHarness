import fs from "node:fs/promises";
import {
  HarnessError,
  type ChangeInfo,
  type TaskEvent,
  type TaskInfo
} from "@response-harness/core";
import { resolveInsideWorkspace } from "@response-harness/tools";
import type { Store } from "./store.js";
import { buildTaskDetail } from "./task-view.js";

export type ChangeAction = "accept" | "reject";

/**
 * Accepting keeps the file as written; rejecting restores the captured content
 * (or deletes a file the task created). A rollback is refused when the file no
 * longer matches what the task wrote, so later edits are never silently lost.
 */
export async function resolveChange(
  store: Store,
  task: TaskInfo,
  workspaceDir: string,
  changeId: string,
  action: ChangeAction,
  onEvent?: (event: TaskEvent) => void
): Promise<ChangeInfo> {
  const before = findChange(store, task, changeId);
  if (before.status !== "pending") {
    throw new HarnessError("invalid_request", "The change was already resolved.");
  }
  if (action === "reject") await rollback(workspaceDir, before);

  const status = action === "accept" ? "accepted" : "rejected";
  const event = await store.appendEvent(task.id, "change.updated", { changeId, status });
  onEvent?.(event);
  return findChange(store, task, changeId);
}

function findChange(store: Store, task: TaskInfo, changeId: string): ChangeInfo {
  const detail = buildTaskDetail(task, store.readEvents(task.id));
  const change = detail.changes.find((entry) => entry.id === changeId);
  if (!change) throw new HarnessError("not_found", "The change does not exist.");
  return change;
}

async function rollback(workspaceDir: string, change: ChangeInfo): Promise<void> {
  if (
    change.truncated ||
    change.after === null ||
    (change.changeType === "modified" && change.before === null)
  ) {
    throw new HarnessError(
      "invalid_request",
      "The original content was not fully captured, so this change cannot be rolled back automatically."
    );
  }

  const { absolute } = await resolveInsideWorkspace(workspaceDir, change.path);
  const current = await fs.readFile(absolute, "utf8").catch(() => null);
  if (current !== change.after) {
    throw new HarnessError(
      "invalid_request",
      "The file changed after the task wrote it; review the file manually before reverting."
    );
  }

  if (change.changeType === "created") {
    await fs.rm(absolute, { force: true });
    return;
  }
  await fs.writeFile(absolute, change.before ?? "", "utf8");
}
