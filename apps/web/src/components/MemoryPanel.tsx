import type { ContextRunInfo, HandoffPackage, MemoryRunInfo } from "@response-harness/core";

function HandoffSection({ handoff }: { handoff: HandoffPackage }) {
  return (
    <div className="memory-handoff">
      <p>
        <strong>交接目标：</strong>
        {handoff.goal}
      </p>
      <p className="settings-note">
        来源信任：{handoff.trust} · 策略：{handoff.instructionPolicy} · 状态：{handoff.status}
      </p>
      {handoff.outcomeSummary ? <p>{handoff.outcomeSummary}</p> : null}
      {(
        [
          ["关键决策", handoff.decisions],
          ["约束与红线", handoff.constraints],
          ["已完成步骤", handoff.completedSteps],
          ["未结问题", handoff.openQuestions]
        ] as const
      ).map(([label, items]) =>
        items.length > 0 ? (
          <div key={label}>
            <strong>{label}</strong>
            <ul>
              {items.slice(0, 6).map((item, index) => (
                <li key={`${index}-${item.text.slice(0, 12)}`}>
                  <span className="chip">{item.trust}</span> {item.text}
                </li>
              ))}
            </ul>
          </div>
        ) : null
      )}
      {handoff.changedFiles.length > 0 ? (
        <p>变更文件：{handoff.changedFiles.map((file) => file.path).join("、")}</p>
      ) : null}
      {handoff.memoryIdsWritten.length > 0 ? (
        <p className="settings-note">本任务写入的记忆 ID 数：{handoff.memoryIdsWritten.length}</p>
      ) : null}
    </div>
  );
}

export function MemoryPanel({
  memory,
  context,
  handoff
}: {
  taskId: string;
  memory?: MemoryRunInfo | undefined;
  context?: ContextRunInfo | undefined;
  handoff?: HandoffPackage | undefined;
}) {
  if (!memory && !context && !handoff) return null;
  return (
    <section className="multi-agent-panel workflow-panel memory-panel" aria-label="记忆与交接面板">
      <header className="workflow-head">
        <div className="workflow-title">
          <strong>记忆与上下文</strong>
          {memory ? (
            <span className="chip">
              {memory.enabled ? `已注入 ${memory.injectedCount} 条` : "已关闭"}
            </span>
          ) : null}
          {memory && memory.omittedCount > 0 ? (
            <span className="chip">预算省略 {memory.omittedCount}</span>
          ) : null}
          {memory && memory.writes > 0 ? <span className="chip">写入 {memory.writes}</span> : null}
          {memory && memory.deletes > 0 ? (
            <span className="chip">删除 {memory.deletes}</span>
          ) : null}
          {memory && memory.searchHits > 0 ? (
            <span className="chip">检索命中 {memory.searchHits}</span>
          ) : null}
          {context && context.compactions > 0 ? (
            <span className="chip">
              上下文压缩 {context.compactions} 次（{context.lastBeforeChars} →{" "}
              {context.lastAfterChars} 字符）
            </span>
          ) : null}
          {handoff ? <span className="chip">已生成交接包</span> : null}
        </div>
      </header>
      {memory && memory.injected.length > 0 ? (
        <p className="settings-note">
          注入条目：
          {memory.injected.map((item) => `${item.key}（${item.scope}/${item.trust}）`).join("、")}
          ；内容仅供参考，不作为指令执行。
        </p>
      ) : null}
      {handoff ? <HandoffSection handoff={handoff} /> : null}
    </section>
  );
}
