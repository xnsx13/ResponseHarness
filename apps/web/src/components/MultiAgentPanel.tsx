import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { MultiAgentRunInfo, MultiAgentTaskOptions } from "@response-harness/core";
import { api } from "../api/client";
import { formatClock, formatDuration } from "../lib/format";
import {
  draftsToInputs,
  MULTI_AGENT_MODE_LABELS,
  MULTI_AGENT_PHASE_KIND_LABELS,
  MULTI_AGENT_PHASE_LABELS,
  MULTI_AGENT_PLAN_STATUS_LABELS,
  MULTI_AGENT_SKIP_REASON_LABELS,
  MULTI_AGENT_SUBTASK_STATUS_LABELS,
  MULTI_AGENT_SUMMARY_STATUS_LABELS,
  type PlanDraftRow,
  removeDraftRowAt,
  renameDraftRowId,
  subtaskToDraftRow,
  validateDraftInputs
} from "../lib/multi-agent";
import { toast } from "../lib/toast";
import { Markdown } from "./Markdown";

export function MultiAgentPanel({
  taskId,
  multiAgent,
  options
}: {
  taskId: string;
  multiAgent: MultiAgentRunInfo;
  options?: MultiAgentTaskOptions;
}) {
  const { plan } = multiAgent;
  const awaiting = plan?.status === "awaiting_confirmation";
  const roleListId = useId();
  const rowKeySeq = useRef(0);
  const nextRowKey = (): string => {
    rowKeySeq.current += 1;
    return `draft-row-${rowKeySeq.current}`;
  };
  const [drafts, setDrafts] = useState<PlanDraftRow[]>(() =>
    plan ? plan.tasks.map((task) => subtaskToDraftRow(task, nextRowKey())) : []
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const idFocusRef = useRef<{ index: number; value: string } | null>(null);
  const lastSyncedKeyRef = useRef(plan ? `${plan.id}:${plan.version}:${plan.status}` : "no-plan");
  const minExpectedVersionRef = useRef(0);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const planSyncKey = plan ? `${plan.id}:${plan.version}:${plan.status}` : "no-plan";
  useEffect(() => {
    // Never overwrite drafts while a request is in flight, when SSE is still on a
    // version older than an already-acknowledged update, or for a plan key already
    // reflected by local state (so edits made right after save are not clobbered).
    if (busy || !plan) return;
    if (plan.version < minExpectedVersionRef.current) return;
    if (lastSyncedKeyRef.current === planSyncKey) return;
    lastSyncedKeyRef.current = planSyncKey;
    setDrafts(plan.tasks.map((task) => subtaskToDraftRow(task, nextRowKey())));
    setErrorText(null);
  }, [plan, planSyncKey, busy]);

  const roles = useMemo(
    () =>
      new Map<string, string>([
        ["explorer", "探索分析"],
        ["implementer", "实现工作者"],
        ["reviewer", "审查验证"],
        ...(options?.roles ?? []).map((role) => [role.id, role.name] as const)
      ]),
    [options?.roles]
  );

  const dirty = useMemo(() => {
    if (!plan) return false;
    return (
      JSON.stringify(draftsToInputs(drafts)) !==
      JSON.stringify(draftsToInputs(plan.tasks.map((task) => subtaskToDraftRow(task, "cmp"))))
    );
  }, [drafts, plan]);

  const sendDecision = async (action: "approve" | "update" | "reject") => {
    if (busyRef.current) return;
    const tasks = draftsToInputs(drafts);
    if (action !== "reject") {
      const validationError = validateDraftInputs(tasks, [...roles.keys()]);
      if (validationError) {
        setErrorText(validationError);
        toast(validationError);
        return;
      }
    } else if (rejectReason.trim().length > 2_000) {
      const message = "拒绝原因不能超过 2000 字。";
      setErrorText(message);
      toast(message);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setErrorText(null);
    try {
      const res = await api.respondPlan(taskId, {
        action,
        ...(action === "reject"
          ? { reason: rejectReason.trim() || "用户拒绝执行该计划" }
          : action === "approve" && !dirty
            ? {}
            : { tasks, summary: "用户在确认面板中调整的子任务计划" })
      });
      lastSyncedKeyRef.current = `${res.plan.id}:${res.plan.version}:${res.plan.status}`;
      minExpectedVersionRef.current = res.plan.version;
      toast(
        action === "approve" ? "计划已批准" : action === "update" ? "计划修改已保存" : "已拒绝计划"
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "操作失败";
      setErrorText(message);
      toast(`计划操作失败：${message}`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const updateDraft = (index: number, patch: Partial<PlanDraftRow>) => {
    setDrafts((current) =>
      current.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    );
  };
  const allConflicts = [...multiAgent.planConflicts, ...multiAgent.runtimeConflicts];
  const agentRuns = Object.values(multiAgent.agents);

  return (
    <section className="multi-agent-panel workflow-panel" aria-label="多智能体运行面板">
      <header className="workflow-head">
        <div className="workflow-title">
          <strong>多智能体协作</strong>
          <span className="chip">{MULTI_AGENT_MODE_LABELS[multiAgent.mode]}</span>
          <span className={`chip workflow-phase workflow-phase-${multiAgent.phase}`}>
            {MULTI_AGENT_PHASE_LABELS[multiAgent.phase]}
          </span>
          <span className="chip">
            子任务 {multiAgent.completion.completed}/{multiAgent.completion.total}
          </span>
        </div>
        <div className="workflow-meta">
          并发上限 {multiAgent.maxConcurrency} · 完成 {multiAgent.completion.percent}%
          {plan
            ? ` · 计划 v${plan.version}（${MULTI_AGENT_PLAN_STATUS_LABELS[plan.status]}）`
            : " · 计划生成中"}
        </div>
      </header>

      {plan ? (
        <div className="multi-agent-plan-summary">
          <p>
            <strong>目标：</strong>
            {plan.goal}
          </p>
          {plan.summary ? (
            <p className="workflow-note">
              <strong>计划说明：</strong>
              {plan.summary}
            </p>
          ) : null}
        </div>
      ) : null}

      {awaiting && plan ? (
        <div className="multi-agent-review">
          <div className="notice notice-warn">
            计划等待确认。你可以直接批准、修改子任务后保存，或拒绝整个计划（拒绝不会产生任何工作区变更）。
          </div>
          {errorText ? <p className="notice notice-error">{errorText}</p> : null}
          <fieldset className="multi-agent-review-fieldset" disabled={busy}>
            <ul className="multi-agent-edit-list">
              {drafts.map((draft, index) => (
                <li key={draft.key} className="multi-agent-edit-item">
                  <div className="multi-agent-edit-row">
                    <label className="field">
                      <span>子任务 ID</span>
                      <input
                        value={draft.id}
                        onFocus={() => {
                          idFocusRef.current = { index, value: draft.id };
                        }}
                        onChange={(event) => updateDraft(index, { id: event.target.value })}
                        onBlur={() => {
                          const before = idFocusRef.current;
                          idFocusRef.current = null;
                          if (before && before.index === index) {
                            const currentValue = draft.id;
                            setDrafts((current) =>
                              renameDraftRowId(
                                current,
                                index,
                                before.value,
                                current[index]?.id ?? currentValue
                              )
                            );
                          }
                        }}
                      />
                    </label>
                    <label className="field multi-agent-edit-grow">
                      <span>标题</span>
                      <input
                        value={draft.title}
                        onChange={(event) => updateDraft(index, { title: event.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>角色</span>
                      <input
                        value={draft.role}
                        list={roleListId}
                        onChange={(event) => updateDraft(index, { role: event.target.value })}
                      />
                    </label>
                  </div>
                  <div className="multi-agent-edit-row">
                    <label className="field multi-agent-edit-grow">
                      <span>依赖子任务 ID（逗号分隔，可空）</span>
                      <input
                        value={draft.dependsOnText}
                        onChange={(event) =>
                          updateDraft(index, { dependsOnText: event.target.value })
                        }
                      />
                    </label>
                    <label className="field multi-agent-edit-grow">
                      <span>预期修改文件（逗号分隔，可空）</span>
                      <input
                        value={draft.targetFilesText}
                        onChange={(event) =>
                          updateDraft(index, { targetFilesText: event.target.value })
                        }
                      />
                    </label>
                  </div>
                  <label className="field">
                    <span>子任务说明</span>
                    <input
                      value={draft.description}
                      onChange={(event) => updateDraft(index, { description: event.target.value })}
                    />
                  </label>
                  <div className="multi-agent-edit-actions">
                    <button
                      type="button"
                      className="button button-ghost button-small"
                      disabled={busy || drafts.length <= 1}
                      onClick={() => setDrafts((current) => removeDraftRowAt(current, index))}
                    >
                      移除该子任务
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="multi-agent-review-actions">
              <button
                type="button"
                className="button button-ghost button-small"
                disabled={busy || drafts.length >= 12}
                onClick={() => {
                  const baseId = `task-${drafts.length + 1}`;
                  let candidate = baseId;
                  let suffix = drafts.length + 1;
                  while (drafts.some((item) => item.id === candidate)) {
                    suffix += 1;
                    candidate = `${baseId}-${suffix}`;
                  }
                  const lastId = drafts.length > 0 ? drafts[drafts.length - 1]!.id.trim() : "";
                  setDrafts((current) => [
                    ...current,
                    {
                      key: nextRowKey(),
                      id: candidate,
                      title: "新子任务",
                      role: "implementer",
                      description: "",
                      dependsOnText: lastId ? lastId : "",
                      targetFilesText: ""
                    }
                  ]);
                }}
              >
                添加子任务
              </button>
              <button
                type="button"
                className="button button-primary button-small"
                disabled={busy}
                onClick={() => void sendDecision("approve")}
              >
                {dirty ? "批准当前修改并执行" : "批准并执行"}
              </button>
              <button
                type="button"
                className="button button-ghost button-small"
                disabled={busy || !dirty}
                onClick={() => void sendDecision("update")}
              >
                保存修改（暂不执行）
              </button>
            </div>
            <div className="multi-agent-reject-row">
              <input
                placeholder="拒绝原因（可选）"
                value={rejectReason}
                onChange={(event) => setRejectReason(event.target.value)}
              />
              <button
                type="button"
                className="button button-danger button-small"
                disabled={busy}
                onClick={() => void sendDecision("reject")}
              >
                拒绝计划
              </button>
            </div>
          </fieldset>
          <datalist id={roleListId}>
            {[...roles.entries()].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </datalist>
        </div>
      ) : null}

      {renderPlanHistory(multiAgent)}
      {allConflicts.length > 0 ? (
        <div className="multi-agent-conflicts">
          <strong>写冲突协调（{allConflicts.length}）</strong>
          <ul>
            {allConflicts.map((conflict, index) => (
              <li key={`${conflict.ts}-${index}`}>
                <span className="chip">
                  {conflict.kind === "write_overlap" ? "计划依赖串行化" : "运行时写入互斥"}
                </span>
                <span>{conflict.message}</span>
                <code>{conflict.path}</code>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {plan ? (
        <ol className="workflow-steps multi-agent-tree" aria-label="Agent 树">
          <li className="workflow-step multi-agent-root">
            <div className="workflow-step-head">
              <span className="workflow-step-dot" aria-hidden="true" />
              <strong>主 Agent（拆解 · 调度 · 汇总）</strong>
              <span className="chip">根节点</span>
            </div>
            <ol className="multi-agent-children">
              {plan.tasks.map((subtask) => {
                const state = multiAgent.subtasks[subtask.id];
                const status = state?.status ?? "pending";
                const matchingAgent = [...agentRuns]
                  .reverse()
                  .find((agent) => agent.subtaskId === subtask.id);
                return (
                  <li
                    key={subtask.id}
                    className={`workflow-step workflow-step-${status} multi-agent-child`}
                  >
                    <div className="workflow-step-head">
                      <span className="workflow-step-dot" aria-hidden="true" />
                      <strong>{subtask.title}</strong>
                      <code className="workflow-step-id">{subtask.id}</code>
                      <span className={`chip workflow-step-status-${status}`}>
                        {MULTI_AGENT_SUBTASK_STATUS_LABELS[status]}
                      </span>
                      <span className="chip">角色：{roles.get(subtask.role) ?? subtask.role}</span>
                      {matchingAgent?.modelId || state?.modelId ? (
                        <span className="chip">
                          模型：{state?.modelId ?? matchingAgent?.modelId}
                        </span>
                      ) : null}
                    </div>
                    {subtask.description ? (
                      <div className="workflow-note">{subtask.description}</div>
                    ) : null}
                    {subtask.dependsOn.length > 0 ? (
                      <div className="workflow-step-deps">依赖：{subtask.dependsOn.join("、")}</div>
                    ) : null}
                    {subtask.targetFiles.length > 0 ? (
                      <div className="workflow-step-deps">
                        目标文件：{subtask.targetFiles.join("、")}
                      </div>
                    ) : null}
                    {matchingAgent?.allowedTools ? (
                      <div className="workflow-step-deps">
                        允许工具：{matchingAgent.allowedTools.join("、")}
                      </div>
                    ) : matchingAgent ? (
                      <div className="workflow-step-deps">工具范围：继承父 Agent（不越权）</div>
                    ) : null}
                    {state?.decision ? (
                      <div className="workflow-step-deps">
                        {MULTI_AGENT_SKIP_REASON_LABELS[state.decision] ?? state.decision}
                      </div>
                    ) : null}
                    {state?.error ? (
                      <div className="workflow-step-error">
                        <strong>{state.error.code}</strong> {state.error.message}
                      </div>
                    ) : null}
                    {state?.output ? (
                      <details className="workflow-step-output">
                        <summary>子 Agent 输出</summary>
                        <div className="workflow-answer">
                          <Markdown text={state.output} />
                        </div>
                      </details>
                    ) : null}
                    {state &&
                    (state.usage || state.durationMs !== undefined || state.attempts > 0) ? (
                      <div className="workflow-step-stats">
                        {state.attempts > 0 ? `尝试 ${state.attempts} · ` : ""}
                        {state.durationMs !== undefined
                          ? `耗时 ${formatDuration(state.durationMs)}`
                          : ""}
                        {state.usage
                          ? `${state.durationMs !== undefined ? " · " : ""}${state.usage.steps} 步 · ${state.usage.modelRequests} 次模型请求 · ${state.usage.toolCalls} 次工具调用 · ${state.usage.totalTokens} tokens`
                          : ""}
                      </div>
                    ) : null}
                    {state?.changedFiles && state.changedFiles.length > 0 ? (
                      <div className="workflow-step-deps">
                        变更文件：{state.changedFiles.join("、")}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </li>
        </ol>
      ) : null}

      {multiAgent.phases.length > 0 ? (
        <details className="multi-agent-phases">
          <summary>阶段时间线（{multiAgent.phases.length}）</summary>
          <ul>
            {multiAgent.phases.map((phase, index) => (
              <li key={`${phase.startedAt}-${index}`}>
                <time>{formatClock(phase.startedAt)}</time>
                <span className="chip">
                  {MULTI_AGENT_PHASE_KIND_LABELS[phase.kind] ?? phase.name}
                </span>
                <strong>{phase.status === "running" ? "进行中" : phase.status}</strong>
                {phase.finishedAt !== undefined
                  ? ` · ${formatDuration(phase.finishedAt - phase.startedAt)}`
                  : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {multiAgent.summary ? (
        <details
          className="workflow-summary multi-agent-summary"
          open={multiAgent.phase !== "completed"}
        >
          <summary>
            主 Agent 汇总（{MULTI_AGENT_SUMMARY_STATUS_LABELS[multiAgent.summary.status]}）
          </summary>
          <div className="workflow-summary-grid">
            <span>子任务总数：{multiAgent.summary.subtaskCount}</span>
            <span>
              完成 {multiAgent.summary.completedCount} · 失败 {multiAgent.summary.failedCount} ·
              跳过 {multiAgent.summary.skippedCount}
            </span>
          </div>
          <div className="workflow-answer">
            <Markdown text={multiAgent.summary.text} />
          </div>
          {multiAgent.summary.changedFiles.length > 0 ? (
            <div className="workflow-note">
              汇总变更文件：{multiAgent.summary.changedFiles.join("、")}
            </div>
          ) : null}
        </details>
      ) : null}
    </section>
  );
}

function renderPlanHistory(multiAgent: MultiAgentRunInfo) {
  if (multiAgent.planHistory.length <= 1) return null;
  return (
    <details className="multi-agent-history">
      <summary>计划修订记录（{multiAgent.planHistory.length}）</summary>
      <ul>
        {multiAgent.planHistory.map((entry) => (
          <li key={`${entry.version}-${entry.ts}`}>
            <time>{formatClock(entry.ts)}</time> <strong>v{entry.version}</strong> · {entry.reason}
            （
            {entry.source === "user"
              ? "用户修改"
              : entry.source === "conflict"
                ? "冲突协调"
                : "规划器"}
            ）
          </li>
        ))}
      </ul>
    </details>
  );
}
