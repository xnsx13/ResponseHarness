import { useEffect, useState } from "react";
import type { RuntimeProgress, TaskDetail } from "@response-harness/core";
import {
  TASK_STATE_LABELS,
  describeErrorHint,
  formatClock,
  formatDuration,
  isActiveState,
  uiStatusFor
} from "../lib/format";
import { useHarness } from "../state/store";
import { ApprovalCard } from "./ApprovalCard";
import { ChangeCard } from "./ChangeCard";
import { Icon } from "./Icons";
import { Markdown } from "./Markdown";
import { MemoryPanel } from "./MemoryPanel";
import { MultiAgentPanel } from "./MultiAgentPanel";
import { StatusBadge } from "./StatusBadge";
import { ToolCard } from "./ToolCard";
import { WorkflowRunPanel } from "./WorkflowRunPanel";

const PHASE_LABELS: Record<RuntimeProgress["phase"], string> = {
  queued: "排队中",
  starting: "准备中",
  model: "模型请求",
  tool: "工具执行",
  waiting_approval: "等待审批",
  paused: "已暂停",
  finalizing: "收尾中"
};

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  return <>{formatDuration(now - since)}</>;
}

export function TaskItem({ task }: { task: TaskDetail }) {
  const { stop, pauseTask, resumeTask, startTask } = useHarness();
  const active = isActiveState(task.state);
  const pendingApprovals = task.approvals.filter((approval) => approval.status === "pending");
  const hasOutput = task.parts.length > 0 || task.changes.length > 0;
  const paused = task.state === "paused";
  const pausing = task.state === "pausing";
  const progress = task.progress;

  return (
    <div className="task">
      <article className="message message-user">
        <div className="message-bubble">{task.prompt}</div>
        <time className="message-time">{formatClock(task.createdAt)}</time>
      </article>

      <article className="message message-assistant">
        <header className="message-head">
          <StatusBadge status={uiStatusFor(task.state)} />
          <span className="message-status-text">{TASK_STATE_LABELS[task.state]}</span>
          {task.taskKind === "multi_agent" ? (
            <span className="chip">
              多 Agent
              {task.multiAgent
                ? ` · ${task.multiAgent.completion.completed}/${task.multiAgent.completion.total} 子任务`
                : ""}
            </span>
          ) : null}
          {task.taskKind === "workflow" ? (
            <span className="chip">
              工作流：{task.workflowName ?? task.workflowId ?? "未命名"}
              {task.workflowVersion ? ` v${task.workflowVersion}` : ""}
            </span>
          ) : null}
          <time className="message-time">{formatClock(task.createdAt)}</time>
          {task.state === "running" ? (
            <button
              type="button"
              className="button button-small"
              onClick={() => void pauseTask(task.id)}
            >
              <Icon name="pause" />
              暂停
            </button>
          ) : null}
          {paused ? (
            <button
              type="button"
              className="button button-primary button-small"
              onClick={() => void resumeTask(task.id)}
            >
              <Icon name="play" />
              继续
            </button>
          ) : null}
          {task.state === "queued" ? (
            <button
              type="button"
              className="button button-primary button-small"
              onClick={() => void startTask(task.id)}
            >
              <Icon name="play" />
              启动
            </button>
          ) : null}
          {active ? (
            <button
              type="button"
              className="button button-danger button-small"
              onClick={() => void stop(task.id)}
            >
              <Icon name="stop" />
              停止
            </button>
          ) : null}
        </header>

        {task.stopReason ? <p className="notice notice-warn">{task.stopReason}</p> : null}
        {task.error ? (
          <p className="notice notice-error">
            <strong>{task.error.code}</strong>{" "}
            {describeErrorHint(task.error.code, task.error.message)}
          </p>
        ) : null}

        {task.workflow ? <WorkflowRunPanel workflow={task.workflow} /> : null}
        {task.multiAgent ? (
          <MultiAgentPanel
            taskId={task.id}
            multiAgent={task.multiAgent}
            options={task.multiAgentOptions}
          />
        ) : null}
        {task.memory || task.context || task.handoff ? (
          <MemoryPanel
            taskId={task.id}
            memory={task.memory}
            context={task.context}
            handoff={task.handoff}
          />
        ) : null}

        {task.parts.map((part) =>
          part.kind === "tool" ? (
            <ToolCard key={part.id} record={part.record} />
          ) : (
            <Markdown key={part.id} text={part.text} />
          )
        )}

        {pendingApprovals.map((approval) => (
          <ApprovalCard key={approval.id} taskId={task.id} approval={approval} />
        ))}

        {task.changes.map((change) => (
          <ChangeCard key={change.id} taskId={task.id} change={change} />
        ))}

        {active && progress ? (
          <div
            className="task-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent}
            aria-label={`执行进度 ${progress.percent}%`}
          >
            <div className="task-progress-head">
              <span>
                {PHASE_LABELS[progress.phase]} · {progress.percent}%
              </span>
              <span>
                第 {progress.currentStep}/{progress.maxSteps} 步 · {progress.toolCalls} 次工具调用
                {progress.workflowStepIndex !== undefined &&
                progress.workflowTotalSteps !== undefined
                  ? ` · 工作流步骤 ${progress.workflowStepIndex}/${progress.workflowTotalSteps}`
                  : ""}
                {progress.subtasksCompleted !== undefined && progress.subtasksTotal !== undefined
                  ? ` · 子任务 ${progress.subtasksCompleted}/${progress.subtasksTotal}`
                  : ""}
              </span>
            </div>
            <div className="task-progress-track">
              <div
                className="task-progress-fill"
                style={{ width: `${Math.max(0, Math.min(100, progress.percent))}%` }}
              />
            </div>
            {progress.message ? <p className="task-progress-note">{progress.message}</p> : null}
          </div>
        ) : null}

        {paused ? (
          <p className="notice notice-warn">任务已暂停，可点击「继续」从检查点恢复。</p>
        ) : null}

        {active && !hasOutput && !paused && !pausing ? (
          <div className="thinking" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            <span>
              {task.multiAgent?.plan?.status === "awaiting_confirmation"
                ? "等待确认执行计划…"
                : task.state === "waiting_approval"
                  ? "等待审批…"
                  : "正在运行…"}
            </span>
            <span className="thinking-elapsed">
              <Elapsed since={task.createdAt} />
            </span>
          </div>
        ) : null}

        {!active && task.state === "completed" && !task.answer && task.parts.length === 0 ? (
          <p className="notice">模型没有返回文本内容。</p>
        ) : null}

        {task.logs.length > 0 ? (
          <details className="task-logs">
            <summary>执行日志（{task.logs.length}）</summary>
            <ul>
              {task.logs.slice(-50).map((entry, index) => (
                <li key={`${entry.ts}-${index}`} className={`task-log-${entry.level}`}>
                  <time>{formatClock(entry.ts)}</time>
                  <span>{entry.message}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        {!active ? (
          <footer className="message-foot">
            <span>{task.steps} 步</span>
            <span>{task.toolCalls} 次工具调用</span>
            <span>{task.modelRequests} 次模型请求</span>
            <span>
              {task.usage.totalTokens} tokens
              {task.usageStats.unreportedRequests > 0
                ? `（${task.usageStats.unreportedRequests} 次请求未上报用量）`
                : ""}
            </span>
            <span>{formatDuration(task.durationMs ?? 0)}</span>
          </footer>
        ) : null}
      </article>
    </div>
  );
}
