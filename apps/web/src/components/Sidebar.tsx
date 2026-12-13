import { useEffect, useRef, useState, type FormEvent } from "react";
import { dateGroup, formatDuration, type DateGroup } from "../lib/format";
import { useHarness } from "../state/store";
import { Icon } from "./Icons";

const GROUPS: DateGroup[] = ["今天", "昨天", "更早"];

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    state,
    activeSession,
    newSession,
    selectSession,
    deleteSession,
    setWorkspace,
    createWorkspace
  } = useHarness();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [newId, setNewId] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = state.sessions.filter((session) =>
    session.title.toLowerCase().includes(normalizedQuery)
  );
  const groups = GROUPS.map((group) => ({
    group,
    sessions: filtered.filter((session) => dateGroup(session.updatedAt) === group)
  })).filter((entry) => entry.sessions.length > 0);

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    const id = newId.trim();
    if (!id) return;
    const error = await createWorkspace(id);
    if (error) {
      setCreateError(error);
      return;
    }
    setCreateError(null);
    setNewId("");
    setCreating(false);
  };

  const limits = state.health?.limits;

  return (
    <aside
      id="sidebar"
      className={`sidebar${open ? " sidebar-open" : ""}`}
      aria-label="会话与工作区"
    >
      <div className="sidebar-top">
        <div className="sidebar-row">
          <label className="workspace-select">
            <Icon name="folder" />
            <select
              value={state.workspaceId}
              onChange={(event) => setWorkspace(event.target.value)}
              aria-label="工作区"
            >
              {state.workspaces.length === 0 ? (
                <option value="">暂无工作区</option>
              ) : (
                state.workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.id}
                  </option>
                ))
              )}
            </select>
          </label>
          <button
            type="button"
            className="icon-button mobile-only"
            onClick={onClose}
            aria-label="关闭侧栏"
          >
            <Icon name="close" />
          </button>
        </div>

        {creating ? (
          <form className="workspace-form" onSubmit={submitCreate}>
            <input
              value={newId}
              onChange={(event) => setNewId(event.target.value)}
              placeholder="工作区名称（字母、数字、-、_）"
              aria-label="新工作区名称"
              autoFocus
            />
            <div className="workspace-form-actions">
              <button type="submit" className="button button-primary">
                创建
              </button>
              <button
                type="button"
                className="button"
                onClick={() => {
                  setCreating(false);
                  setCreateError(null);
                }}
              >
                取消
              </button>
            </div>
            {createError ? <p className="form-error">{createError}</p> : null}
          </form>
        ) : (
          <button type="button" className="button button-ghost" onClick={() => setCreating(true)}>
            <Icon name="plus" />
            新建工作区
          </button>
        )}

        <button
          type="button"
          className="button button-primary new-task"
          onClick={() => {
            newSession();
            onClose();
          }}
        >
          <Icon name="plus" />
          新建任务
        </button>

        <label className="search">
          <Icon name="search" />
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索会话（Ctrl+K）"
            aria-label="搜索会话"
          />
        </label>
      </div>

      <nav className="session-list" aria-label="会话历史">
        {groups.length === 0 ? (
          <p className="session-empty">还没有会话。</p>
        ) : (
          groups.map((entry) => (
            <section key={entry.group} className="session-group">
              <h2>{entry.group}</h2>
              <ul>
                {entry.sessions.map((session) => {
                  const active = session.id === activeSession?.id;
                  return (
                    <li key={session.id}>
                      <button
                        type="button"
                        className={`session-item${active ? " session-active" : ""}`}
                        aria-current={active ? "true" : undefined}
                        onClick={() => {
                          selectSession(session.id);
                          onClose();
                        }}
                      >
                        <span className="session-dot dot-none" aria-hidden="true" />
                        <span className="session-title">{session.title}</span>
                      </button>
                      <button
                        type="button"
                        className="icon-button session-delete"
                        aria-label={`删除会话 ${session.title}`}
                        onClick={() => {
                          if (window.confirm(`删除会话「${session.title}」及其任务记录？`)) {
                            void deleteSession(session.id);
                          }
                        }}
                      >
                        <Icon name="trash" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </nav>

      <footer className="sidebar-foot">
        <div className="budget-card">
          <h2>运行预算</h2>
          {limits ? (
            <dl>
              <div>
                <dt>最大步数</dt>
                <dd>{limits.maxSteps}</dd>
              </div>
              <div>
                <dt>工具调用</dt>
                <dd>{limits.maxToolCalls}</dd>
              </div>
              <div>
                <dt>最长运行</dt>
                <dd>{formatDuration(limits.maxWallClockMs)}</dd>
              </div>
              <div>
                <dt>可改文件</dt>
                <dd>{limits.maxChangedFiles}</dd>
              </div>
            </dl>
          ) : (
            <p className="budget-empty">未连接后端。</p>
          )}
          <p className="budget-provider">
            {state.settings
              ? `工具策略：${
                  state.settings.toolPolicy === "ask"
                    ? "写入需审批"
                    : state.settings.toolPolicy === "allow"
                      ? "自动允许"
                      : "全部禁止"
                }`
              : "模型未配置"}
          </p>
        </div>
      </footer>
    </aside>
  );
}
