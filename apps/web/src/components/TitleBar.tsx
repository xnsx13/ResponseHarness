import { useHarness } from "../state/store";
import { BrandMark, Icon } from "./Icons";

export function TitleBar({
  drawerOpen,
  onToggleDrawer
}: {
  drawerOpen: boolean;
  onToggleDrawer: () => void;
}) {
  const { state, activeSession } = useHarness();
  const connected = state.health !== null && state.bootstrapError === null;

  return (
    <header className="titlebar">
      <button
        type="button"
        className="icon-button mobile-only"
        onClick={onToggleDrawer}
        aria-expanded={drawerOpen}
        aria-controls="sidebar"
        aria-label="打开会话侧栏"
      >
        <Icon name="menu" />
      </button>

      <div className="titlebar-brand">
        <BrandMark />
        <span className="titlebar-name">Response Harness</span>
      </div>

      <div className="titlebar-context">
        <Icon name="folder" />
        <span>{state.workspaceId || "未选择工作区"}</span>
      </div>

      <span className="titlebar-session">{activeSession?.title ?? "新任务"}</span>

      <div className="titlebar-status" title={connected ? "后端已连接" : "后端未连接"}>
        <span className={`conn conn-${connected ? "ok" : "down"}`} aria-hidden="true" />
        <span className="conn-label">{connected ? "已连接" : "未连接"}</span>
      </div>
    </header>
  );
}
