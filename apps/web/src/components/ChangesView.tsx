import { useHarness } from "../state/store";
import { ChangeCard } from "./ChangeCard";
import { Icon } from "./Icons";

export function ChangesView() {
  const { tasks, activeSession, state } = useHarness();
  const changes = tasks.flatMap((task) =>
    task.changes.map((change) => ({ taskId: task.id, change }))
  );

  return (
    <div className="panel">
      <header className="panel-head">
        <h1>变更</h1>
        <span className="chip">{activeSession?.title ?? "未选择会话"}</span>
        <span className="chip">{state.workspaceId || "未选择工作区"}</span>
      </header>

      <div className="panel-body">
        {changes.length === 0 ? (
          <div className="empty-state">
            <Icon name="diff" />
            <p>当前会话还没有文件变更。</p>
            <p className="empty-hint">任务写入文件后，这里会显示每个文件的 Diff，可接受或回滚。</p>
          </div>
        ) : (
          changes.map((entry) => (
            <ChangeCard key={entry.change.id} taskId={entry.taskId} change={entry.change} />
          ))
        )}
      </div>
    </div>
  );
}
