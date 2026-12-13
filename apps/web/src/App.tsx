import { useEffect, useState } from "react";
import { ActivityBar } from "./components/ActivityBar";
import { ChangesView } from "./components/ChangesView";
import { ChatPanel } from "./components/ChatPanel";
import { FilesView } from "./components/FilesView";
import { Icon } from "./components/Icons";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { ToastHost } from "./components/ToastHost";
import { useHarness } from "./state/store";

export function App() {
  const { state, reload, setView } = useHarness();
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  return (
    <div className="app">
      <TitleBar drawerOpen={drawerOpen} onToggleDrawer={() => setDrawerOpen((open) => !open)} />

      <div className="app-body">
        <ActivityBar />
        {drawerOpen ? (
          <div
            className="drawer-backdrop"
            role="presentation"
            onClick={() => setDrawerOpen(false)}
          />
        ) : null}
        <Sidebar open={drawerOpen} onClose={() => setDrawerOpen(false)} />

        <main className="main" id="main">
          {state.settings?.storeNotice ? (
            <div className="banner banner-warn" role="alert">
              <Icon name="alert" />
              <span>数据文件已恢复：{state.settings.storeNotice}</span>
              <button type="button" className="button" onClick={() => setView("settings")}>
                查看设置
              </button>
            </div>
          ) : null}

          {state.bootstrapError ? (
            <div className="banner banner-error" role="alert">
              <Icon name="alert" />
              <span>无法连接后端：{state.bootstrapError}</span>
              <button type="button" className="button" onClick={() => void reload()}>
                <Icon name="refresh" />
                重试
              </button>
            </div>
          ) : null}

          {state.view === "chat" ? (
            <ChatPanel />
          ) : state.view === "files" ? (
            <FilesView />
          ) : state.view === "changes" ? (
            <ChangesView />
          ) : (
            <SettingsView />
          )}
        </main>
      </div>

      <ToastHost />
    </div>
  );
}
