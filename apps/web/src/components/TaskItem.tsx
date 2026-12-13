import { useEffect, useState } from "react";
import type { TaskDetail } from "@response-harness/core";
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
import { StatusBadge } from "./StatusBadge";
import { ToolCard } from "./ToolCard";

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  return <>{formatDuration(now - since)}</>;
}

export function TaskItem({ task }: { task: TaskDetail }) {
  const { stop } = useHarness();
  const active = isActiveState(task.state);
  const pendingApprovals = task.approvals.filter((approval) => approval.status === "pending");
  const hasOutput = task.parts.length > 0 || task.changes.length > 0;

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
          <time className="message-time">{formatClock(task.createdAt)}</time>
          {active ? (
            <button
              type="button"
              className="button button-danger button-small"
              onClick={() => void stop()}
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

        {active && !hasOutput ? (
          <div className="thinking" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            <span>正在运行…</span>
            <span className="thinking-elapsed">
              <Elapsed since={task.createdAt} />
            </span>
          </div>
        ) : null}

        {!active && task.state === "completed" && !task.answer && task.parts.length === 0 ? (
          <p className="notice">模型没有返回文本内容。</p>
        ) : null}

        {!active ? (
          <footer className="message-foot">
            <span>{task.steps} 步</span>
            <span>{task.toolCalls} 次工具调用</span>
            <span>{task.modelRequests} 次模型请求</span>
            <span>{task.usage.totalTokens} tokens</span>
            <span>{formatDuration(task.durationMs ?? 0)}</span>
          </footer>
        ) : null}
      </article>
    </div>
  );
}
