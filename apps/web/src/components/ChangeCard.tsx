import { Suspense, lazy, useState } from "react";
import type { ChangeInfo } from "@response-harness/core";
import { formatBytes, languageForPath } from "../lib/format";
import { useHarness } from "../state/store";
import { Icon } from "./Icons";

const MonacoDiff = lazy(() => import("./MonacoDiff"));

function countLines(text: string | null): number {
  return text === null ? 0 : text.split("\n").length;
}

function diffHeight(change: ChangeInfo): number {
  const lines = Math.max(countLines(change.before), countLines(change.after), 1);
  return Math.min(420, Math.max(120, lines * 19 + 56));
}

const STATUS_LABELS: Record<ChangeInfo["status"], string> = {
  pending: "待确认",
  accepted: "已接受",
  rejected: "已回滚"
};

export function ChangeCard({ taskId, change }: { taskId: string; change: ChangeInfo }) {
  const { resolveChange } = useHarness();
  const [busy, setBusy] = useState(false);
  const height = diffHeight(change);
  const contentMissing = change.before === null && change.after === null;

  const act = async (action: "accept" | "reject") => {
    setBusy(true);
    await resolveChange(taskId, change.id, action);
    setBusy(false);
  };

  return (
    <section className="change-card">
      <header className="change-head">
        <Icon name="file" />
        <span className="change-path">{change.path}</span>
        <span className={`change-type change-${change.changeType}`}>
          {change.changeType === "created" ? "新增" : "修改"}
        </span>
        <span className="change-bytes">
          {formatBytes(change.bytesBefore)} → {formatBytes(change.bytesAfter)}
        </span>
        <span className={`change-status change-status-${change.status}`}>
          {STATUS_LABELS[change.status]}
        </span>
      </header>

      {change.truncated ? (
        <p className="change-note">Diff 内容已按预算截断，仅展示保留的部分。</p>
      ) : null}

      {contentMissing ? (
        <p className="change-note">文件内容不可用（可能是二进制文件，或原始内容未能完整记录）。</p>
      ) : (
        <Suspense
          fallback={
            <div className="diff-placeholder" style={{ height }}>
              正在加载 Diff 编辑器…
            </div>
          }
        >
          <MonacoDiff
            original={change.before ?? ""}
            modified={change.after ?? ""}
            language={languageForPath(change.path)}
            height={height}
          />
        </Suspense>
      )}

      {change.status === "pending" ? (
        <div className="change-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => void act("accept")}
          >
            <Icon name="check" />
            接受
          </button>
          <button
            type="button"
            className="button button-danger"
            disabled={busy}
            onClick={() => void act("reject")}
          >
            回滚
          </button>
          <span className="change-hint">回滚会把文件恢复为任务写入前的内容。</span>
        </div>
      ) : null}
    </section>
  );
}
