import type { WorkflowRunInfo } from "@response-harness/core";
import { formatClock, formatDuration } from "../lib/format";
import {
  WORKFLOW_DECISION_KIND_LABELS,
  WORKFLOW_FAILURE_POLICY_LABELS,
  WORKFLOW_MODE_LABELS,
  WORKFLOW_PHASE_LABELS,
  WORKFLOW_STEP_ROLE_LABELS,
  WORKFLOW_STEP_STATUS_LABELS,
  workflowStepDecisionLabel
} from "../lib/workflow";
import { Markdown } from "./Markdown";

function CompletionState({ satisfied }: { satisfied: boolean | null }) {
  if (satisfied === null) return <span>进行中</span>;
  return <span>{satisfied ? "已满足" : "未满足"}</span>;
}

export function WorkflowRunPanel({ workflow }: { workflow: WorkflowRunInfo }) {
  const summary = workflow.summary;
  const completionSatisfied = summary?.completionSatisfied ?? workflow.completion.satisfied;
  return (
    <section className="workflow-panel" aria-label="工作流运行状态">
      <header className="workflow-head">
        <div className="workflow-title">
          <strong>{workflow.workflowName}</strong>
          <span className="chip">v{workflow.workflowVersion}</span>
          <span className="chip">{WORKFLOW_MODE_LABELS[workflow.mode]}</span>
          <span className={`chip workflow-phase workflow-phase-${workflow.phase}`}>
            {WORKFLOW_PHASE_LABELS[workflow.phase]}
          </span>
        </div>
        <div className="workflow-meta">
          失败策略：{WORKFLOW_FAILURE_POLICY_LABELS[workflow.failurePolicy]} · 并发上限{" "}
          {workflow.maxConcurrency}
        </div>
      </header>

      {workflow.loop ? (
        <div className="workflow-note">
          循环：「{workflow.loop.optimizerStepId}」优化 →「{workflow.loop.evaluatorStepId}」评估 ·
          第 {workflow.loop.iteration}/{workflow.loop.maxIterations} 轮 ·{" "}
          {workflow.loop.passed === null ? "尚未判定" : workflow.loop.passed ? "已通过" : "未通过"}
        </div>
      ) : null}

      <div className="workflow-note">
        完成条件：
        {workflow.completion.explicit ? "指定必选步骤" : "全部步骤（条件跳过除外）"} ·{" "}
        <CompletionState satisfied={completionSatisfied} />
        {workflow.completion.requiredSteps.length > 0 ? (
          <span className="workflow-required">
            {" "}
            （{workflow.completion.requiredSteps.join("、")}）
          </span>
        ) : null}
      </div>

      <ol className="workflow-steps">
        {workflow.steps.map((step) => (
          <li key={step.id} className={`workflow-step workflow-step-${step.status}`}>
            <div className="workflow-step-head">
              <span className="workflow-step-dot" aria-hidden="true" />
              <strong>{step.name}</strong>
              <code className="workflow-step-id">{step.id}</code>
              <span className={`chip workflow-step-status-${step.status}`}>
                {WORKFLOW_STEP_STATUS_LABELS[step.status]}
              </span>
              <span className="chip">{step.kind === "deterministic" ? "确定性" : "Agent"}</span>
              {step.role ? (
                <span className="chip">{WORKFLOW_STEP_ROLE_LABELS[step.role]}</span>
              ) : null}
              {step.attempts > 0 ? (
                <span className="workflow-step-meta-inline">
                  尝试 {step.attempts}
                  {step.iteration !== undefined ? ` · 第 ${step.iteration} 轮` : ""}
                </span>
              ) : null}
            </div>
            {step.dependsOn.length > 0 ? (
              <div className="workflow-step-deps">依赖：{step.dependsOn.join("、")}</div>
            ) : null}
            {step.decision ? (
              <div className="workflow-step-decision">
                决策：{workflowStepDecisionLabel(step.decision)}
              </div>
            ) : null}
            {step.error ? (
              <div className="workflow-step-error">
                <strong>{step.error.code}</strong> {step.error.message}
              </div>
            ) : null}
            {step.outputPreview ? (
              <details className="workflow-step-output">
                <summary>步骤输出</summary>
                <pre>{step.outputPreview}</pre>
              </details>
            ) : null}
            {step.usage || step.durationMs !== undefined ? (
              <div className="workflow-step-stats">
                {step.durationMs !== undefined ? `耗时 ${formatDuration(step.durationMs)}` : ""}
                {step.usage
                  ? `${step.durationMs !== undefined ? " · " : ""}${step.usage.steps} 步 · ${step.usage.modelRequests} 次模型请求 · ${step.usage.toolCalls} 次工具调用 · ${step.usage.totalTokens} tokens`
                  : ""}
              </div>
            ) : null}
          </li>
        ))}
      </ol>

      {workflow.decisions.length > 0 ? (
        <details className="workflow-decisions">
          <summary>决策记录（{workflow.decisions.length}）</summary>
          <ul>
            {workflow.decisions.map((decision, index) => (
              <li key={`${decision.ts}-${index}`}>
                <time>{formatClock(decision.ts)}</time>
                <span className="chip">{WORKFLOW_DECISION_KIND_LABELS[decision.kind]}</span>
                {decision.stepId ? <code>{decision.stepId}</code> : null}
                <strong>{decision.decision}</strong>
                <span>{decision.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {summary ? (
        <details className="workflow-summary" open={workflow.phase !== "completed"}>
          <summary>工作流总结</summary>
          <div className="workflow-summary-grid">
            <span>状态：{summary.status}</span>
            <span>
              完成 {summary.completedSteps.length} · 失败 {summary.failedSteps.length} · 跳过{" "}
              {summary.skippedSteps.length}
            </span>
            <span>汇总输出：</span>
          </div>
          {summary.answer ? (
            <div className="workflow-answer">
              <Markdown text={summary.answer} />
            </div>
          ) : (
            <p className="workflow-empty">没有可汇总的步骤输出。</p>
          )}
        </details>
      ) : null}
    </section>
  );
}
