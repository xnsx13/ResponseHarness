import { useState } from "react";
import type { ToolCallRecord } from "@response-harness/core";
import { TOOL_STATUS_LABELS, formatBytes, formatDuration } from "../lib/format";
import { Icon } from "./Icons";

export function ToolCard({ record }: { record: ToolCallRecord }) {
  const [expanded, setExpanded] = useState(record.status !== "success");

  return (
    <section className={`tool-card tool-${record.status}`}>
      <button
        type="button"
        className="tool-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((current) => !current)}
      >
        <Icon name={expanded ? "chevronDown" : "chevronRight"} />
        <Icon name="terminal" className="tool-icon" />
        <span className="tool-name">{record.name}</span>
        <span className="tool-meta">
          {record.riskLevel ?? "未知权限"} · 第 {record.step} 步 ·{" "}
          {formatDuration(record.durationMs)}
        </span>
        <span className={`tool-status tool-status-${record.status}`}>
          {TOOL_STATUS_LABELS[record.status]}
        </span>
      </button>

      {expanded ? (
        <div className="tool-body">
          <div className="tool-row">
            <span className="tool-label">参数</span>
            <code className="tool-args">{record.argsPreview}</code>
          </div>
          {record.outputSummary ? (
            <div className="tool-row">
              <span className="tool-label">输出</span>
              <pre className="tool-output">{record.outputSummary}</pre>
            </div>
          ) : null}
          {record.error ? (
            <div className="tool-row tool-error">
              <span className="tool-label">{record.error.code}</span>
              <span>{record.error.message}</span>
            </div>
          ) : null}
          <div className="tool-foot">
            输出 {formatBytes(record.outputBytes)}
            {record.truncated ? " · 已按预算截断" : ""}
          </div>
        </div>
      ) : null}
    </section>
  );
}
