import type {
  MultiAgentMode,
  MultiAgentPlanStatus,
  MultiAgentRunPhase,
  MultiAgentSubtaskStatus,
  MultiAgentSummaryInfo,
  PlannedSubtask,
  PlannedSubtaskInput
} from "@response-harness/core";

export const MULTI_AGENT_MODE_LABELS: Record<MultiAgentMode, string> = {
  auto: "自动调度",
  parallel: "优先并行",
  serial: "串行执行"
};

export const MULTI_AGENT_PHASE_LABELS: Record<MultiAgentRunPhase, string> = {
  planning: "规划中",
  confirming: "等待计划确认",
  executing: "执行子任务",
  summarizing: "汇总中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消"
};

export const MULTI_AGENT_PLAN_STATUS_LABELS: Record<MultiAgentPlanStatus, string> = {
  awaiting_confirmation: "待确认",
  approved: "已批准",
  rejected: "已拒绝"
};

export const MULTI_AGENT_SUBTASK_STATUS_LABELS: Record<MultiAgentSubtaskStatus, string> = {
  pending: "待执行",
  running: "运行中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  skipped: "已跳过",
  cancelled: "已取消"
};

export const MULTI_AGENT_SUMMARY_STATUS_LABELS: Record<MultiAgentSummaryInfo["status"], string> = {
  completed: "全部完成",
  partial: "部分完成",
  failed: "未完成"
};

export const MULTI_AGENT_PHASE_KIND_LABELS: Record<string, string> = {
  planning: "计划生成",
  confirmation: "计划确认",
  execution: "并行/串行执行",
  summary: "主 Agent 汇总"
};

export const MULTI_AGENT_SKIP_REASON_LABELS: Record<string, string> = {
  dependency_failed: "上游子任务失败，跳过",
  dependency_unresolved: "依赖未满足，跳过",
  budget: "预算耗尽，跳过",
  cancelled: "任务取消，跳过",
  timed_out: "超时，跳过"
};

/**
 * Editable draft model for the plan confirmation panel. List fields keep their
 * raw text so typing a comma (or full-width comma) never swallows keystrokes.
 */
export interface PlanDraftRow {
  key: string;
  id: string;
  title: string;
  role: string;
  description: string;
  dependsOnText: string;
  targetFilesText: string;
  maxSteps?: number | null;
  timeoutMs?: number | null;
}

const DRAFT_SUBTASK_ID_PATTERN = /^[A-Za-z0-9_-]{1,48}$/;

export function isDraftSubtaskIdSafe(id: string): boolean {
  return (
    DRAFT_SUBTASK_ID_PATTERN.test(id) &&
    id !== "__proto__" &&
    id !== "constructor" &&
    id !== "prototype" &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, id)
  );
}

/** Splits comma / full-width comma / newline separated lists without losing typing state. */
export function splitDraftList(text: string): string[] {
  return text
    .split(/[,，\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function subtaskToDraftRow(task: PlannedSubtask, key: string): PlanDraftRow {
  return {
    key,
    id: task.id,
    title: task.title,
    role: task.role,
    description: task.description ?? "",
    dependsOnText: [...task.dependsOn].join(", "),
    targetFilesText: [...task.targetFiles].join(", "),
    ...(task.maxSteps === null ? {} : { maxSteps: task.maxSteps }),
    ...(task.timeoutMs === null ? {} : { timeoutMs: task.timeoutMs })
  };
}

export function draftRowToInput(row: PlanDraftRow): PlannedSubtaskInput {
  const description = row.description.trim();
  return {
    id: row.id.trim(),
    title: row.title.trim(),
    ...(description ? { description } : {}),
    role: row.role.trim(),
    dependsOn: splitDraftList(row.dependsOnText),
    targetFiles: splitDraftList(row.targetFilesText),
    ...(row.maxSteps ? { maxSteps: row.maxSteps } : {}),
    ...(row.timeoutMs ? { timeoutMs: row.timeoutMs } : {})
  };
}

export function draftsToInputs(rows: readonly PlanDraftRow[]): PlannedSubtaskInput[] {
  return rows.map(draftRowToInput);
}

/** Replaces a dependency token in free text while preserving separators and spacing. */
function replaceDepToken(text: string, from: string, to: string): string {
  return text
    .split(/([,，\n])/)
    .map((part) => {
      if (part === "," || part === "，" || part === "\n") return part;
      const trimmed = part.trim();
      if (!trimmed) return part;
      return trimmed === from ? part.replace(from, to) : part;
    })
    .join("");
}

/**
 * Updates a row's id and rewrites matching dependency references in other rows
 * (call with the pre-edit id on blur so partial typing never rewrites siblings).
 */
export function renameDraftRowId(
  rows: readonly PlanDraftRow[],
  index: number,
  oldIdRaw: string,
  newId: string
): PlanDraftRow[] {
  const oldId = oldIdRaw.trim();
  const nextId = newId.trim();
  return rows.map((row, idx) => {
    if (idx === index) return { ...row, id: newId };
    if (!oldId || oldId === nextId) return row;
    return { ...row, dependsOnText: replaceDepToken(row.dependsOnText, oldId, nextId) };
  });
}

/** Removes a draft row and drops its id from every remaining row's dependencies. */
export function removeDraftRowAt(rows: readonly PlanDraftRow[], index: number): PlanDraftRow[] {
  const removed = rows[index];
  const rest = rows.filter((_, idx) => idx !== index);
  if (!removed) return rest;
  const removedId = removed.id.trim();
  if (!removedId) return rest;
  return rest.map((row) => {
    const deps = splitDraftList(row.dependsOnText);
    if (!deps.includes(removedId)) return row;
    return { ...row, dependsOnText: deps.filter((dep) => dep !== removedId).join(", ") };
  });
}

/** Client-side validation mirroring backend rules to give actionable feedback before POST. */
export function validateDraftInputs(
  inputs: readonly PlannedSubtaskInput[],
  knownRoles?: readonly string[]
): string | null {
  if (inputs.length < 1 || inputs.length > 12) return "计划子任务数量须在 1–12 个之间。";
  const ids = new Set<string>();
  for (const item of inputs) {
    if (!item.id || !isDraftSubtaskIdSafe(item.id)) {
      return `子任务 ID「${item.id || "(空)"}」无效：仅支持字母、数字、下划线、连字符（1–48 位），且不能使用保留名称。`;
    }
    if (ids.has(item.id)) return `子任务 ID 重复：${item.id}`;
    ids.add(item.id);
    if (!item.title) return `子任务 ${item.id} 的标题不能为空。`;
    if (item.title.length > 200) return `子任务 ${item.id} 的标题不能超过 200 字。`;
    if (!item.role) return `子任务 ${item.id} 的角色不能为空。`;
    if (knownRoles && knownRoles.length > 0 && !knownRoles.includes(item.role)) {
      return `子任务 ${item.id} 的角色「${item.role}」不在可用角色列表中。`;
    }
    if ((item.description?.length ?? 0) > 4_000) {
      return `子任务 ${item.id} 的说明不能超过 4000 字。`;
    }
    if (
      item.maxSteps !== undefined &&
      item.maxSteps !== null &&
      (!Number.isInteger(item.maxSteps) || item.maxSteps < 1 || item.maxSteps > 100)
    ) {
      return `子任务 ${item.id} 的 maxSteps 须为 1–100 的整数。`;
    }
    if (
      item.timeoutMs !== undefined &&
      item.timeoutMs !== null &&
      (!Number.isInteger(item.timeoutMs) || item.timeoutMs < 1000 || item.timeoutMs > 3_600_000)
    ) {
      return `子任务 ${item.id} 的 timeoutMs 须为 1000–3600000 的整数。`;
    }
  }
  const indegree = new Map<string, number>(inputs.map((item) => [item.id, 0]));
  for (const item of inputs) {
    for (const dep of item.dependsOn ?? []) {
      if (dep === item.id) return `子任务 ${item.id} 不能依赖自身。`;
      if (!ids.has(dep)) return `子任务 ${item.id} 依赖了不存在的子任务「${dep}」。`;
      indegree.set(item.id, (indegree.get(item.id) ?? 0) + 1);
    }
  }
  // Kahn cycle check for immediate feedback.
  const remaining = new Map(indegree);
  const queue = [...remaining.entries()].filter(([, d]) => d === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length > 0) {
    const current = queue.shift() as string;
    visited += 1;
    for (const item of inputs) {
      if (!(item.dependsOn ?? []).includes(current)) continue;
      const next = (remaining.get(item.id) ?? 0) - 1;
      remaining.set(item.id, next);
      if (next === 0) queue.push(item.id);
    }
  }
  if (visited !== inputs.length) return "子任务依赖存在循环，请调整依赖关系。";
  return null;
}
