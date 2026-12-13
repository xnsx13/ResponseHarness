import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import type { FileEntry, GitStatusInfo } from "@response-harness/core";
import { api } from "../api/client";
import { formatBytes, languageForPath } from "../lib/format";
import { toast } from "../lib/toast";
import { describeError, useHarness } from "../state/store";
import { Icon } from "./Icons";

const MonacoEditor = lazy(() => import("./MonacoEditor"));

export function FilesView() {
  const { state } = useHarness();
  const workspaceId = state.workspaceId;
  const [dirs, setDirs] = useState<Record<string, FileEntry[]>>({});
  const [expanded, setExpanded] = useState<string[]>(["."]);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [git, setGit] = useState<GitStatusInfo | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);

  const loadDir = useCallback(
    async (path: string) => {
      if (!workspaceId) return;
      try {
        const listing = await api.listFiles(workspaceId, path);
        setDirs((current) => ({ ...current, [path]: listing.entries }));
        if (listing.remaining > 0) {
          setMessage(`目录条目过多，已省略 ${listing.remaining} 项。`);
        }
      } catch (error) {
        setMessage(describeError(error));
      }
    },
    [workspaceId]
  );

  const refreshGit = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const status = await api.gitStatus(workspaceId);
      setGit(status);
      if (!status.isRepo) {
        setDiff(null);
        return;
      }
      const result = await api.gitDiff(workspaceId);
      setDiff(result.diff);
    } catch {
      setGit(null);
      setDiff(null);
    }
  }, [workspaceId]);

  useEffect(() => {
    setDirs({});
    setExpanded(["."]);
    setOpenPath(null);
    setContent("");
    setDirty(false);
    setMessage(null);
    setGit(null);
    setDiff(null);
    if (!workspaceId) return;
    void loadDir(".");
    void refreshGit();
  }, [workspaceId, loadDir, refreshGit]);

  const rows = useMemo(() => {
    const out: Array<{ entry: FileEntry; depth: number }> = [];
    const walk = (dir: string, depth: number): void => {
      for (const entry of dirs[dir] ?? []) {
        out.push({ entry, depth });
        if (entry.kind === "dir" && expanded.includes(entry.path)) walk(entry.path, depth + 1);
      }
    };
    walk(".", 0);
    return out;
  }, [dirs, expanded]);

  const toggleDir = (path: string) => {
    setExpanded((current) => {
      if (current.includes(path)) return current.filter((item) => item !== path);
      void loadDir(path);
      return [...current, path];
    });
  };

  const openFile = async (path: string) => {
    if (!workspaceId) return;
    try {
      const file = await api.readFile(workspaceId, path);
      setOpenPath(path);
      setContent(file.content ?? "");
      setDirty(false);
      setMessage(
        file.truncated
          ? `文件较大（${formatBytes(file.size)}），仅加载了前一部分，保存会覆盖整个文件。`
          : null
      );
    } catch (error) {
      setMessage(describeError(error));
    }
  };

  const save = async () => {
    if (!workspaceId || !openPath) return;
    try {
      await api.writeFile(workspaceId, openPath, content);
      setDirty(false);
      setMessage(null);
      toast("已保存");
      void refreshGit();
    } catch (error) {
      setMessage(describeError(error));
    }
  };

  if (!workspaceId) {
    return (
      <div className="panel">
        <header className="panel-head">
          <h1>文件</h1>
        </header>
        <div className="panel-body">
          <div className="empty-state">
            <Icon name="folder" />
            <p>请先在左侧选择一个工作区。</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel files-panel">
      <header className="panel-head">
        <h1>文件</h1>
        <span className="chip">{workspaceId}</span>
        {git?.isRepo ? <span className="chip">分支 {git.branch ?? "未知"}</span> : null}
        <span className="panel-spacer" />
        <button type="button" className="button" onClick={() => void refreshGit()}>
          <Icon name="refresh" />
          刷新
        </button>
      </header>

      <div className="files-body">
        <nav className="file-tree" aria-label="工作区文件">
          {rows.length === 0 ? <p className="session-empty">工作区是空的。</p> : null}
          {rows.map(({ entry, depth }) => (
            <button
              key={entry.path}
              type="button"
              className={`tree-row${entry.path === openPath ? " tree-active" : ""}`}
              style={{ paddingLeft: `${8 + depth * 14}px` }}
              onClick={() =>
                entry.kind === "dir" ? toggleDir(entry.path) : void openFile(entry.path)
              }
            >
              {entry.kind === "dir" ? (
                <Icon name={expanded.includes(entry.path) ? "chevronDown" : "chevronRight"} />
              ) : (
                <Icon name="file" />
              )}
              <span className="tree-name">{entry.name}</span>
              {entry.kind === "file" && entry.size !== undefined ? (
                <span className="tree-size">{formatBytes(entry.size)}</span>
              ) : null}
              {entry.kind === "link" ? <span className="tree-size">链接</span> : null}
            </button>
          ))}
        </nav>

        <section className="file-editor">
          {openPath ? (
            <>
              <header className="editor-head">
                <span className="editor-path">
                  {openPath}
                  {dirty ? " ●" : ""}
                </span>
                <button
                  type="button"
                  className="button button-primary"
                  disabled={!dirty}
                  onClick={() => void save()}
                >
                  保存
                </button>
              </header>
              {message ? <p className="notice notice-warn">{message}</p> : null}
              <Suspense fallback={<div className="diff-placeholder">正在加载编辑器…</div>}>
                <MonacoEditor
                  value={content}
                  language={languageForPath(openPath)}
                  onChange={(value) => {
                    setContent(value);
                    setDirty(true);
                  }}
                />
              </Suspense>
            </>
          ) : (
            <div className="empty-state">
              <Icon name="file" />
              <p>选择左侧的文件以查看和编辑。</p>
              {message ? <p className="empty-hint">{message}</p> : null}
            </div>
          )}

          {git?.isRepo ? (
            <section className="git-panel">
              <header className="git-head">
                <span>
                  未提交变更：{git.staged.length} 已暂存 · {git.unstaged.length} 未暂存 ·{" "}
                  {git.untracked.length} 未跟踪
                </span>
                <button
                  type="button"
                  className="button button-ghost"
                  onClick={() => setShowDiff((current) => !current)}
                >
                  {showDiff ? "收起 Diff" : "查看 Diff"}
                </button>
              </header>
              {showDiff ? (
                <pre className="git-diff">
                  {diff && diff.trim() !== "" ? diff : "没有未提交的更改。"}
                </pre>
              ) : null}
            </section>
          ) : (
            <p className="git-note">该工作区不是 Git 仓库，或本机未安装 Git。</p>
          )}
        </section>
      </div>
    </div>
  );
}
