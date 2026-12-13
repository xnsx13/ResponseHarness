import { useHarness, type View } from "../state/store";
import { Icon, type IconName } from "./Icons";

const ITEMS: Array<{ view: View; icon: IconName; label: string }> = [
  { view: "chat", icon: "chat", label: "任务" },
  { view: "files", icon: "folder", label: "文件" },
  { view: "changes", icon: "diff", label: "变更" },
  { view: "settings", icon: "settings", label: "设置" }
];

export function ActivityBar() {
  const { state, tasks, setView } = useHarness();
  const changeCount = tasks.reduce((total, task) => total + task.changes.length, 0);

  return (
    <nav className="activitybar" aria-label="视图">
      {ITEMS.map((item) => (
        <button
          key={item.view}
          type="button"
          className={`activity-item${state.view === item.view ? " activity-active" : ""}`}
          aria-label={item.label}
          aria-current={state.view === item.view ? "page" : undefined}
          title={item.label}
          onClick={() => setView(item.view)}
        >
          <Icon name={item.icon} />
          {item.view === "changes" && changeCount > 0 ? (
            <span className="activity-badge">{changeCount}</span>
          ) : null}
        </button>
      ))}
    </nav>
  );
}
