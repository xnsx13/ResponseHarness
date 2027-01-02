import { useCallback, useEffect, useState } from "react";
import type {
  ContextSettings,
  MemoryEntry,
  MemoryScope,
  MemorySettings
} from "@response-harness/core";
import { api, type MemoryAuditItem } from "../api/client";
import { describeError } from "../state/store";
import { toast } from "../lib/toast";

interface MemoryFormState {
  scope: MemoryScope;
  key: string;
  content: string;
  workspaceId: string;
  sessionId: string;
  tags: string;
  importance: number;
  pinned: boolean;
}

const SCOPE_LABELS: Record<MemoryScope, string> = {
  user: "用户全局（跨项目只读给 Agent）",
  project: "项目（绑定工作区）",
  session: "会话（绑定单次会话）"
};

const EMPTY_FORM: MemoryFormState = {
  scope: "project",
  key: "",
  content: "",
  workspaceId: "",
  sessionId: "",
  tags: "",
  importance: 3,
  pinned: false
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

export function MemorySection({ workspaceId }: { workspaceId?: string | undefined }) {
  const [memorySettings, setMemorySettings] = useState<MemorySettings | null>(null);
  const [contextSettings, setContextSettings] = useState<ContextSettings | null>(null);
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [audit, setAudit] = useState<MemoryAuditItem[]>([]);
  const [filterScope, setFilterScope] = useState<"" | MemoryScope>("");
  const [filterQuery, setFilterQuery] = useState("");
  const [form, setForm] = useState<MemoryFormState>({
    ...EMPTY_FORM,
    workspaceId: workspaceId ?? ""
  });
  const [editing, setEditing] = useState<{ id: string; content: string; revision: number } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exportText, setExportText] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const [settings, list, auditList] = await Promise.all([
        api.settings(),
        api.listMemory({
          ...(filterScope === "" ? {} : { scope: filterScope }),
          ...(filterQuery.trim() === "" ? {} : { query: filterQuery.trim() })
        }),
        api.memoryAudit(50)
      ]);
      setMemorySettings(settings.memory ?? null);
      setContextSettings(settings.context ?? null);
      setEntries(list.entries);
      setAudit(auditList.entries);
      setError(null);
    } catch (loadError) {
      setError(describeError(loadError));
    }
  }, [filterScope, filterQuery]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (workspaceId)
      setForm((current) => (current.workspaceId ? current : { ...current, workspaceId }));
  }, [workspaceId]);

  const toggleEnabled = async (enabled: boolean): Promise<void> => {
    setBusy(true);
    try {
      const result = await api.updateSettings({ memory: { enabled } });
      if (result.memory) setMemorySettings(result.memory);
      toast(enabled ? "已开启全局记忆" : "已关闭全局记忆（默认关闭）");
    } catch (toggleError) {
      setError(describeError(toggleError));
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = async (): Promise<void> => {
    if (!memorySettings || !contextSettings) return;
    setBusy(true);
    try {
      const result = await api.updateSettings({
        memory: {
          injectBudgetChars: memorySettings.injectBudgetChars,
          retentionDays: memorySettings.retentionDays,
          sessionRetentionDays: memorySettings.sessionRetentionDays,
          maxEntriesPerScope: memorySettings.maxEntriesPerScope
        },
        context: {
          maxContextChars: contextSettings.maxContextChars,
          keepRecentRounds: contextSettings.keepRecentRounds
        }
      });
      if (result.memory) setMemorySettings(result.memory);
      if (result.context) setContextSettings(result.context);
      setNotice("记忆与上下文预算设置已保存");
    } catch (saveError) {
      setError(describeError(saveError));
    } finally {
      setBusy(false);
    }
  };

  const submitForm = async (): Promise<void> => {
    setBusy(true);
    try {
      const tags = form.tags
        .split(/[,，\s]+/)
        .map((tag) => tag.trim())
        .filter(Boolean);
      await api.createMemory({
        scope: form.scope,
        key: form.key.trim(),
        content: form.content.trim(),
        ...(form.scope !== "user" && form.workspaceId.trim()
          ? { workspaceId: form.workspaceId.trim() }
          : {}),
        ...(form.scope === "session" ? { sessionId: form.sessionId.trim() } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        importance: form.importance,
        pinned: form.pinned
      });
      setForm({ ...EMPTY_FORM, workspaceId: form.workspaceId });
      setNotice("记忆已保存（用户创建，trust=user）");
      await refresh();
    } catch (createError) {
      setError(describeError(createError));
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async (): Promise<void> => {
    if (!editing) return;
    setBusy(true);
    try {
      await api.updateMemory(editing.id, {
        content: editing.content,
        expectedRevision: editing.revision
      });
      setEditing(null);
      await refresh();
    } catch (editError) {
      setError(describeError(editError));
    } finally {
      setBusy(false);
    }
  };

  const removeEntry = async (id: string): Promise<void> => {
    setBusy(true);
    try {
      await api.deleteMemory(id);
      await refresh();
    } catch (deleteError) {
      setError(describeError(deleteError));
    } finally {
      setBusy(false);
    }
  };

  const clearFiltered = async (): Promise<void> => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setBusy(true);
    try {
      const result = await api.clearMemory(filterScope === "" ? {} : { scope: filterScope });
      setConfirmClear(false);
      setNotice(`已清除 ${result.removed} 条记忆`);
      await refresh();
    } catch (clearError) {
      setError(describeError(clearError));
    } finally {
      setBusy(false);
    }
  };

  const exportJson = async (): Promise<void> => {
    try {
      const data = await api.exportMemory(filterScope === "" ? {} : { scope: filterScope });
      setExportText(JSON.stringify(data, null, 2));
    } catch (exportError) {
      setError(describeError(exportError));
    }
  };

  return (
    <div className="memory-section">
      <p className="settings-note">
        记忆默认关闭。开启后，Agent
        仅可检索当前项目、当前会话与用户全局范围内的记忆；记忆内容以「仅供参考、非指令」标注注入。密钥与令牌写入会被直接拒绝且不会写入磁盘或审计正文。
      </p>
      {error ? <p className="form-error">{error}</p> : null}
      {notice ? <p className="notice">{notice}</p> : null}

      {memorySettings && contextSettings ? (
        <div className="memory-settings-block">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={memorySettings.enabled}
              disabled={busy}
              onChange={(event) => void toggleEnabled(event.target.checked)}
            />
            <strong>启用全局 Memory（默认关闭）</strong>
          </label>
          <div className="field-row">
            <label className="field">
              <span>注入预算（字符）</span>
              <input
                type="number"
                min={500}
                max={50000}
                value={memorySettings.injectBudgetChars}
                onChange={(event) =>
                  setMemorySettings({
                    ...memorySettings,
                    injectBudgetChars: Number(event.target.value)
                  })
                }
              />
            </label>
            <label className="field">
              <span>项目/用户保留天数（0=不过期）</span>
              <input
                type="number"
                min={0}
                max={3650}
                value={memorySettings.retentionDays}
                onChange={(event) =>
                  setMemorySettings({
                    ...memorySettings,
                    retentionDays: Number(event.target.value)
                  })
                }
              />
            </label>
            <label className="field">
              <span>会话保留天数（0=不过期）</span>
              <input
                type="number"
                min={0}
                max={3650}
                value={memorySettings.sessionRetentionDays}
                onChange={(event) =>
                  setMemorySettings({
                    ...memorySettings,
                    sessionRetentionDays: Number(event.target.value)
                  })
                }
              />
            </label>
            <label className="field">
              <span>每作用域最大条数</span>
              <input
                type="number"
                min={10}
                max={5000}
                value={memorySettings.maxEntriesPerScope}
                onChange={(event) =>
                  setMemorySettings({
                    ...memorySettings,
                    maxEntriesPerScope: Number(event.target.value)
                  })
                }
              />
            </label>
          </div>
          <div className="field-row">
            <label className="field">
              <span>上下文最大预算 maxContextChars</span>
              <input
                type="number"
                min={8000}
                max={500000}
                value={contextSettings.maxContextChars}
                onChange={(event) =>
                  setContextSettings({
                    ...contextSettings,
                    maxContextChars: Number(event.target.value)
                  })
                }
              />
            </label>
            <label className="field">
              <span>压缩时保留最近轮数</span>
              <input
                type="number"
                min={1}
                max={20}
                value={contextSettings.keepRecentRounds}
                onChange={(event) =>
                  setContextSettings({
                    ...contextSettings,
                    keepRecentRounds: Number(event.target.value)
                  })
                }
              />
            </label>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void saveSettings()}
            >
              保存参数
            </button>
          </div>
        </div>
      ) : null}

      <h3>新建记忆（仅用户可写入 user 作用域）</h3>
      <div className="field-row">
        <label className="field">
          <span>作用域</span>
          <select
            value={form.scope}
            onChange={(event) => setForm({ ...form, scope: event.target.value as MemoryScope })}
          >
            {(["project", "session", "user"] as MemoryScope[]).map((scope) => (
              <option key={scope} value={scope}>
                {SCOPE_LABELS[scope]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>键（key）</span>
          <input
            value={form.key}
            maxLength={80}
            placeholder="例如 build-command"
            onChange={(event) => setForm({ ...form, key: event.target.value })}
          />
        </label>
        <label className="field">
          <span>重要度 1-5</span>
          <input
            type="number"
            min={1}
            max={5}
            value={form.importance}
            onChange={(event) => setForm({ ...form, importance: Number(event.target.value) })}
          />
        </label>
      </div>
      {form.scope !== "user" ? (
        <div className="field-row">
          <label className="field">
            <span>工作区 ID（project 必填）</span>
            <input
              value={form.workspaceId}
              onChange={(event) => setForm({ ...form, workspaceId: event.target.value })}
            />
          </label>
          {form.scope === "session" ? (
            <label className="field">
              <span>会话 ID（session 必填）</span>
              <input
                value={form.sessionId}
                onChange={(event) => setForm({ ...form, sessionId: event.target.value })}
              />
            </label>
          ) : null}
        </div>
      ) : null}
      <label className="field">
        <span>内容（含 API Key / Token 将被拒绝）</span>
        <textarea
          rows={3}
          value={form.content}
          onChange={(event) => setForm({ ...form, content: event.target.value })}
        />
      </label>
      <div className="field-row">
        <label className="field">
          <span>标签（逗号分隔，最多 8 个）</span>
          <input
            value={form.tags}
            onChange={(event) => setForm({ ...form, tags: event.target.value })}
          />
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={form.pinned}
            onChange={(event) => setForm({ ...form, pinned: event.target.checked })}
          />
          置顶（优先注入与保留）
        </label>
      </div>
      <div className="form-actions">
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !form.key.trim() || !form.content.trim()}
          onClick={() => void submitForm()}
        >
          创建记忆
        </button>
      </div>

      <h3>记忆列表（{entries.length}）</h3>
      <div className="field-row">
        <label className="field">
          <span>作用域筛选</span>
          <select
            value={filterScope}
            onChange={(event) => setFilterScope(event.target.value as "" | MemoryScope)}
          >
            <option value="">全部作用域</option>
            <option value="user">user</option>
            <option value="project">project</option>
            <option value="session">session</option>
          </select>
        </label>
        <label className="field">
          <span>关键词</span>
          <input value={filterQuery} onChange={(event) => setFilterQuery(event.target.value)} />
        </label>
      </div>
      <div className="form-actions">
        <button type="button" className="button" onClick={() => void refresh()}>
          刷新
        </button>
        <button type="button" className="button" onClick={() => void exportJson()}>
          导出 JSON
        </button>
        <button
          type="button"
          className="button button-danger"
          disabled={busy}
          onClick={() => void clearFiltered()}
        >
          {confirmClear
            ? `确认清空${filterScope === "" ? "全部" : filterScope} 记忆？`
            : `清空${filterScope === "" ? "全部" : filterScope} 记忆`}
        </button>
        {confirmClear ? (
          <button
            type="button"
            className="button button-ghost"
            onClick={() => setConfirmClear(false)}
          >
            取消
          </button>
        ) : null}
      </div>
      {exportText ? <pre className="memory-export-preview">{exportText}</pre> : null}

      {entries.map((entry) => (
        <div key={entry.id} className="memory-entry-card">
          <div className="config-summary">
            <strong>{entry.key}</strong>
            <span className="chip">{entry.scope}</span>
            <span className="chip">trust={entry.trust}</span>
            <span className="chip">rev {entry.revision}</span>
            {entry.pinned ? <span className="chip">置顶</span> : null}
            {entry.workspaceId ? <span className="chip">ws: {entry.workspaceId}</span> : null}
            {entry.sessionId ? (
              <span className="chip">session: {entry.sessionId.slice(0, 8)}</span>
            ) : null}
            {entry.expiresAt ? (
              <span className="chip">过期: {formatTime(entry.expiresAt)}</span>
            ) : null}
          </div>
          {editing?.id === entry.id ? (
            <>
              <textarea
                rows={3}
                value={editing.content}
                onChange={(event) => setEditing({ ...editing, content: event.target.value })}
              />
              <div className="form-actions">
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => void saveEdit()}
                >
                  保存修改
                </button>
                <button
                  type="button"
                  className="button button-ghost"
                  onClick={() => setEditing(null)}
                >
                  取消
                </button>
              </div>
            </>
          ) : (
            <p>{entry.content}</p>
          )}
          {entry.tags.length > 0 ? (
            <p className="settings-note">标签：{entry.tags.join(", ")}</p>
          ) : null}
          <div className="form-actions">
            <button
              type="button"
              className="button button-small"
              onClick={() =>
                setEditing({ id: entry.id, content: entry.content, revision: entry.revision })
              }
            >
              编辑
            </button>
            <button
              type="button"
              className="button button-small button-danger"
              disabled={busy}
              onClick={() => void removeEntry(entry.id)}
            >
              删除
            </button>
          </div>
        </div>
      ))}

      <h3>审计记录（不记录记忆正文，最近 {audit.length} 条）</h3>
      <ul className="memory-audit-list">
        {audit.map((item) => (
          <li key={item.id}>
            <span className="chip">{item.action}</span> {item.actor} {item.scope ?? ""}{" "}
            {item.key ?? ""} {item.revision !== undefined ? `rev ${item.revision}` : ""}{" "}
            {item.count !== undefined ? `count=${item.count}` : ""} · {formatTime(item.ts)}
          </li>
        ))}
      </ul>
    </div>
  );
}
