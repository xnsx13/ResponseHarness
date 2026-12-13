import { useState } from "react";
import type { ModelConfigInfo, ToolPolicy, UpsertModelRequest } from "@response-harness/core";
import { formatBytes, formatDuration } from "../lib/format";
import { useHarness } from "../state/store";
import { Icon } from "./Icons";

interface ModelForm {
  label: string;
  kind: "openai-compatible" | "mock";
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: string;
  timeoutMs: string;
  isDefault: boolean;
}

const EMPTY_FORM: ModelForm = {
  label: "",
  kind: "openai-compatible",
  baseUrl: "",
  model: "",
  apiKey: "",
  temperature: "0.2",
  timeoutMs: "60000",
  isDefault: false
};

const PRESETS: Array<{ label: string; baseUrl: string; model: string }> = [
  { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { label: "Ollama（本机）", baseUrl: "http://127.0.0.1:11434/v1", model: "llama3.1" }
];

const POLICIES: Array<{ value: ToolPolicy; label: string; hint: string }> = [
  { value: "ask", label: "写入需审批", hint: "读文件自动执行，写文件前先询问你。" },
  { value: "allow", label: "自动允许", hint: "所有工具直接执行，变更事后在「变更」里回滚。" },
  { value: "deny", label: "全部禁止", hint: "Agent 只能对话，不能调用任何工具。" }
];

function toForm(model: ModelConfigInfo): ModelForm {
  return {
    label: model.label,
    kind: model.kind,
    baseUrl: model.baseUrl,
    model: model.model,
    apiKey: "",
    temperature: String(model.temperature),
    timeoutMs: String(model.timeoutMs),
    isDefault: model.isDefault
  };
}

function toRequest(form: ModelForm): UpsertModelRequest {
  const temperature = Number(form.temperature);
  const timeoutMs = Number(form.timeoutMs);
  return {
    label: form.label.trim(),
    kind: form.kind,
    ...(form.kind === "openai-compatible" ? { baseUrl: form.baseUrl.trim() } : {}),
    model: form.model.trim(),
    ...(form.apiKey === "" ? {} : { apiKey: form.apiKey }),
    ...(Number.isFinite(temperature) ? { temperature } : {}),
    ...(Number.isFinite(timeoutMs) ? { timeoutMs } : {}),
    isDefault: form.isDefault
  };
}

export function SettingsView() {
  const { state, reload, setToolPolicy, saveModel, removeModel, testModel } = useHarness();
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<ModelForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testResults, setTestResults] = useState<Record<string, string>>({});

  const health = state.health;
  const limits = health?.limits;

  const startNew = () => {
    setForm(EMPTY_FORM);
    setFormError(null);
    setEditingId("new");
  };

  const startEdit = (model: ModelConfigInfo) => {
    setForm(toForm(model));
    setFormError(null);
    setEditingId(model.id);
  };

  const submit = async () => {
    if (!form.label.trim() || !form.model.trim()) {
      setFormError("名称和模型名不能为空。");
      return;
    }
    setSaving(true);
    const error = await saveModel(editingId === "new" ? null : editingId, toRequest(form));
    setSaving(false);
    if (error) {
      setFormError(error);
      return;
    }
    setEditingId(null);
    setFormError(null);
  };

  if (!health) {
    return (
      <div className="panel">
        <header className="panel-head">
          <h1>设置</h1>
        </header>
        <div className="panel-body">
          <div className="empty-state">
            <Icon name="alert" />
            <p>{state.bootstrapError ?? "正在连接后端…"}</p>
            <button type="button" className="button" onClick={() => void reload()}>
              <Icon name="refresh" />
              重试
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel">
      <header className="panel-head">
        <h1>设置</h1>
        <span className="chip">v{health.version}</span>
      </header>

      <div className="panel-body settings">
        <section className="settings-card">
          <div className="settings-card-head">
            <h2>模型服务</h2>
            <button type="button" className="button button-primary" onClick={startNew}>
              <Icon name="plus" />
              添加模型
            </button>
          </div>

          <ul className="model-list">
            {state.models.map((model) => (
              <li key={model.id} className="model-item">
                <div className="model-main">
                  <span className="model-label">{model.label}</span>
                  {model.isDefault ? <span className="chip">默认</span> : null}
                  {model.kind === "mock" ? <span className="chip">Mock</span> : null}
                  {model.hasKey ? <span className="chip">已存密钥</span> : null}
                </div>
                <div className="model-meta">
                  {model.kind === "mock"
                    ? "内置脚本，不调用真实模型"
                    : `${model.baseUrl} · ${model.model}`}
                </div>
                {testResults[model.id] ? (
                  <p className="model-test">{testResults[model.id]}</p>
                ) : null}
                <div className="model-actions">
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      setTestResults((current) => ({ ...current, [model.id]: "测试中…" }));
                      void testModel(model.id).then((message) =>
                        setTestResults((current) => ({ ...current, [model.id]: message }))
                      );
                    }}
                  >
                    测试连接
                  </button>
                  <button type="button" className="button" onClick={() => startEdit(model)}>
                    编辑
                  </button>
                  <button
                    type="button"
                    className="button button-danger"
                    onClick={() => void removeModel(model.id)}
                  >
                    删除
                  </button>
                </div>
              </li>
            ))}
            {state.models.length === 0 ? (
              <li className="model-empty">还没有配置模型，点击「添加模型」开始。</li>
            ) : null}
          </ul>

          {editingId !== null ? (
            <form
              className="model-form"
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <h3>{editingId === "new" ? "添加模型" : "编辑模型"}</h3>

              {editingId === "new" ? (
                <div className="preset-row">
                  {PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="button button-ghost"
                      onClick={() =>
                        setForm((current) => ({
                          ...current,
                          label: current.label || preset.label,
                          baseUrl: preset.baseUrl,
                          model: preset.model
                        }))
                      }
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <label className="field">
                <span>显示名称</span>
                <input
                  value={form.label}
                  onChange={(event) => setForm({ ...form, label: event.target.value })}
                  placeholder="例如：DeepSeek"
                />
              </label>

              <label className="field">
                <span>类型</span>
                <select
                  value={form.kind}
                  onChange={(event) =>
                    setForm({ ...form, kind: event.target.value as ModelForm["kind"] })
                  }
                >
                  <option value="openai-compatible">OpenAI 兼容接口</option>
                  <option value="mock">内置 Mock（离线调试）</option>
                </select>
              </label>

              {form.kind === "openai-compatible" ? (
                <>
                  <label className="field">
                    <span>接口地址（Base URL）</span>
                    <input
                      value={form.baseUrl}
                      onChange={(event) => setForm({ ...form, baseUrl: event.target.value })}
                      placeholder="https://api.deepseek.com/v1"
                    />
                  </label>
                  <label className="field">
                    <span>模型名</span>
                    <input
                      value={form.model}
                      onChange={(event) => setForm({ ...form, model: event.target.value })}
                      placeholder="deepseek-chat"
                    />
                  </label>
                  <label className="field">
                    <span>
                      API Key{editingId === "new" ? "" : "（留空表示不修改，填写空格表示清空）"}
                    </span>
                    <input
                      type="password"
                      value={form.apiKey}
                      onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
                      placeholder="sk-..."
                      autoComplete="off"
                    />
                  </label>
                </>
              ) : (
                <label className="field">
                  <span>模型名</span>
                  <input
                    value={form.model}
                    onChange={(event) => setForm({ ...form, model: event.target.value })}
                    placeholder="mock-coder"
                  />
                </label>
              )}

              <div className="field-row">
                <label className="field">
                  <span>温度</span>
                  <input
                    value={form.temperature}
                    onChange={(event) => setForm({ ...form, temperature: event.target.value })}
                  />
                </label>
                <label className="field">
                  <span>超时（毫秒）</span>
                  <input
                    value={form.timeoutMs}
                    onChange={(event) => setForm({ ...form, timeoutMs: event.target.value })}
                  />
                </label>
              </div>

              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={(event) => setForm({ ...form, isDefault: event.target.checked })}
                />
                <span>设为默认模型</span>
              </label>

              {formError ? <p className="form-error">{formError}</p> : null}

              <div className="form-actions">
                <button type="submit" className="button button-primary" disabled={saving}>
                  {saving ? "保存中…" : "保存"}
                </button>
                <button type="button" className="button" onClick={() => setEditingId(null)}>
                  取消
                </button>
              </div>
            </form>
          ) : null}

          <p className="settings-note">
            密钥存储：{state.settings?.keyStorage ?? "未知"}
            。密钥只保存在本机，不会返回给界面，也不会进入模型上下文。
          </p>
        </section>

        <section className="settings-card">
          <h2>工具策略</h2>
          <div className="policy-list">
            {POLICIES.map((policy) => (
              <label key={policy.value} className="policy-item">
                <input
                  type="radio"
                  name="tool-policy"
                  checked={state.settings?.toolPolicy === policy.value}
                  onChange={() => void setToolPolicy(policy.value)}
                />
                <span>
                  <strong>{policy.label}</strong>
                  <small>{policy.hint}</small>
                </span>
              </label>
            ))}
          </div>
        </section>

        {limits ? (
          <section className="settings-card">
            <h2>预算（服务端强制）</h2>
            <dl className="settings-list">
              <div>
                <dt>最大步数</dt>
                <dd>{limits.maxSteps}</dd>
              </div>
              <div>
                <dt>最大工具调用</dt>
                <dd>{limits.maxToolCalls}</dd>
              </div>
              <div>
                <dt>最大模型请求</dt>
                <dd>{limits.maxModelRequests}</dd>
              </div>
              <div>
                <dt>最大 Token</dt>
                <dd>{limits.maxTotalTokens ?? "不限"}</dd>
              </div>
              <div>
                <dt>最长运行时间</dt>
                <dd>{formatDuration(limits.maxWallClockMs)}</dd>
              </div>
              <div>
                <dt>单工具超时</dt>
                <dd>{formatDuration(limits.maxToolTimeoutMs)}</dd>
              </div>
              <div>
                <dt>工具输出上限</dt>
                <dd>{formatBytes(limits.maxToolOutputBytes)}</dd>
              </div>
              <div>
                <dt>最多修改文件</dt>
                <dd>{limits.maxChangedFiles}</dd>
              </div>
              <div>
                <dt>单文件大小上限</dt>
                <dd>{formatBytes(limits.maxFileBytes)}</dd>
              </div>
            </dl>
          </section>
        ) : null}

        <section className="settings-card">
          <h2>安全边界</h2>
          <ul className="settings-bullets">
            <li>文件工具只能访问选定的工作区目录，拒绝绝对路径与符号链接。</li>
            <li>
              命令执行（run_command）在「写入需审批」策略下逐条审批，工作目录限制在工作区；环境变量中的
              Harness 与模型密钥会被清除。
            </li>
            <li>凭据文件（.env、*.pem、id_rsa 等）不可读写。</li>
            <li>Git 工具只读，并禁用仓库钩子。</li>
            <li>本程序仅供本机可信开发使用，不含鉴权与多租户隔离。</li>
          </ul>
          {state.settings ? (
            <p className="settings-note">
              数据目录：{state.settings.dataDir}；Git 工具：
              {state.settings.gitAvailable ? "可用" : "未检测到"}；命令执行：
              {state.settings.commandsEnabled ? "已启用" : "已禁用"}
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
