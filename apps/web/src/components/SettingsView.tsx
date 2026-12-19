import { useState } from "react";
import type { ModelConfigInfo, ToolPolicy, UpsertModelRequest } from "@response-harness/core";
import { formatBytes, formatDuration } from "../lib/format";
import { useHarness } from "../state/store";
import { ConfigurationCenter } from "./ConfigurationCenter";
import { Icon } from "./Icons";

interface ModelForm {
  label: string;
  kind: "openai-compatible" | "deepseek" | "mock";
  baseUrl: string;
  model: string;
  apiKey: string;
  clearKey: boolean;
  temperature: string;
  timeoutMs: string;
  enabled: boolean;
  capabilities: string;
  maxRetries: string;
  topP: string;
  maxOutputTokens: string;
  isDefault: boolean;
}

const EMPTY_FORM: ModelForm = {
  label: "",
  kind: "deepseek",
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  apiKey: "",
  clearKey: false,
  temperature: "0.2",
  timeoutMs: "60000",
  enabled: true,
  capabilities: "chat, tools, streaming",
  maxRetries: "1",
  topP: "",
  maxOutputTokens: "",
  isDefault: false
};

const PRESETS: Array<{
  label: string;
  kind: ModelForm["kind"];
  baseUrl: string;
  model: string;
}> = [
  {
    label: "DeepSeek",
    kind: "deepseek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat"
  },
  {
    label: "OpenAI",
    kind: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini"
  },
  {
    label: "Ollama（本机）",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "llama3.1"
  }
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
    clearKey: false,
    temperature: String(model.temperature),
    timeoutMs: String(model.timeoutMs),
    enabled: model.enabled,
    capabilities: model.capabilities.join(", "),
    maxRetries: String(model.maxRetries),
    topP: model.topP === undefined ? "" : String(model.topP),
    maxOutputTokens: model.maxOutputTokens === undefined ? "" : String(model.maxOutputTokens),
    isDefault: model.isDefault
  };
}

function toRequest(form: ModelForm): UpsertModelRequest {
  const temperature = Number(form.temperature);
  const timeoutMs = Number(form.timeoutMs);
  const topP = form.topP.trim() === "" ? undefined : Number(form.topP);
  const maxOutputTokens =
    form.maxOutputTokens.trim() === "" ? undefined : Number(form.maxOutputTokens);
  return {
    label: form.label.trim(),
    kind: form.kind,
    ...(form.kind === "mock" ? {} : { baseUrl: form.baseUrl.trim() }),
    model: form.model.trim(),
    ...(form.kind === "mock"
      ? {}
      : form.clearKey
        ? { apiKey: "" }
        : form.apiKey.trim() === ""
          ? {}
          : { apiKey: form.apiKey.trim() }),
    ...(Number.isFinite(temperature) ? { temperature } : {}),
    ...(Number.isFinite(timeoutMs) ? { timeoutMs } : {}),
    enabled: form.enabled,
    capabilities: form.capabilities
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0),
    maxRetries: Number(form.maxRetries) || 0,
    ...(topP === undefined || !Number.isFinite(topP) ? {} : { topP }),
    ...(maxOutputTokens === undefined || !Number.isFinite(maxOutputTokens)
      ? {}
      : { maxOutputTokens }),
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
  const editingModel =
    editingId !== null && editingId !== "new"
      ? state.models.find((model) => model.id === editingId)
      : undefined;

  const startNew = (preset?: (typeof PRESETS)[number]) => {
    setForm(
      preset
        ? {
            ...EMPTY_FORM,
            label: preset.label,
            kind: preset.kind,
            baseUrl: preset.baseUrl,
            model: preset.model
          }
        : EMPTY_FORM
    );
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
    const temperature = Number(form.temperature);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      setFormError("温度必须是 0 到 2 之间的数字。");
      return;
    }
    const timeoutMs = Number(form.timeoutMs);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 600_000) {
      setFormError("超时必须是 1000 到 600000 之间的整数（毫秒）。");
      return;
    }
    const maxRetries = Number(form.maxRetries);
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 5) {
      setFormError("重试次数必须是 0 到 5 之间的整数。");
      return;
    }
    if (form.topP.trim() !== "") {
      const topP = Number(form.topP);
      if (!Number.isFinite(topP) || topP < 0 || topP > 1) {
        setFormError("topP 必须是 0 到 1 之间的数字。");
        return;
      }
    }
    if (form.maxOutputTokens.trim() !== "") {
      const maxOutputTokens = Number(form.maxOutputTokens);
      if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1) {
        setFormError("最大输出 Token 必须是正整数。");
        return;
      }
    }
    if (form.kind === "openai-compatible" && !form.baseUrl.trim()) {
      setFormError("OpenAI 兼容接口需要填写 Base URL。");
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
        {state.settings?.storeNotice ? (
          <div className="banner banner-error" role="alert">
            <Icon name="alert" />
            <span>数据文件已恢复：{state.settings.storeNotice}</span>
          </div>
        ) : null}

        {(() => {
          const defaultModel = state.models.find((model) => model.isDefault) ?? state.models[0];
          if (!defaultModel || defaultModel.kind === "mock" || defaultModel.hasKey) {
            return null;
          }
          return (
            <div className="banner banner-error" role="alert">
              <Icon name="alert" />
              <span>
                默认模型「{defaultModel.label}」尚未保存 API Key。调用前请配置密钥；
                本程序不会使用假密钥或伪造调用成功。
              </span>
              <button type="button" className="button" onClick={() => startEdit(defaultModel)}>
                配置密钥
              </button>
            </div>
          );
        })()}

        {state.models.length === 0 ? (
          <section className="settings-card onboarding">
            <h2>首次使用：连接一个模型</h2>
            <p className="settings-note">
              Response Harness 不提供公共模型服务。请填写自己的 API Key，或先使用内置 Mock
              离线体验。密钥只保存在本机，不会上传到任何第三方服务器。
            </p>
            <div className="onboarding-actions">
              <button
                type="button"
                className="button button-primary"
                onClick={() => startNew(PRESETS[0])}
              >
                配置 DeepSeek
              </button>
              <button type="button" className="button" onClick={() => startNew()}>
                手动添加
              </button>
            </div>
          </section>
        ) : null}

        <section className="settings-card">
          <div className="settings-card-head">
            <h2>模型服务</h2>
            <button type="button" className="button button-primary" onClick={() => startNew()}>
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
                  {model.kind === "deepseek" ? <span className="chip">DeepSeek</span> : null}
                  {!model.enabled ? <span className="chip">已禁用</span> : null}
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
                    onClick={() => {
                      if (
                        window.confirm(`删除模型「${model.label}」？已保存的密钥也会一并删除。`)
                      ) {
                        void removeModel(model.id);
                      }
                    }}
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
                          kind: preset.kind,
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
                  <option value="deepseek">DeepSeek（专用适配）</option>
                  <option value="mock">内置 Mock（离线调试）</option>
                </select>
              </label>

              {form.kind !== "mock" ? (
                <>
                  <label className="field">
                    <span>
                      接口地址（Base URL）
                      {form.kind === "deepseek" ? "（留空使用官方地址）" : ""}
                    </span>
                    <input
                      value={form.baseUrl}
                      onChange={(event) => setForm({ ...form, baseUrl: event.target.value })}
                      placeholder={
                        form.kind === "deepseek"
                          ? "https://api.deepseek.com/v1"
                          : "https://api.openai.com/v1"
                      }
                    />
                  </label>
                  <label className="field">
                    <span>模型名</span>
                    <input
                      value={form.model}
                      onChange={(event) => setForm({ ...form, model: event.target.value })}
                      placeholder={form.kind === "deepseek" ? "deepseek-chat" : "gpt-4o-mini"}
                    />
                  </label>
                  <label className="field">
                    <span>API Key{editingId === "new" ? "" : "（留空表示不修改）"}</span>
                    <input
                      type="password"
                      value={form.apiKey}
                      onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
                      placeholder="sk-..."
                      autoComplete="off"
                      disabled={form.clearKey}
                    />
                  </label>
                  {editingModel?.hasKey ? (
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={form.clearKey}
                        onChange={(event) =>
                          setForm({ ...form, clearKey: event.target.checked, apiKey: "" })
                        }
                      />
                      <span>清除已保存的密钥</span>
                    </label>
                  ) : null}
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

              <div className="field-row">
                <label className="field">
                  <span>最大重试次数（0-5）</span>
                  <input
                    value={form.maxRetries}
                    onChange={(event) => setForm({ ...form, maxRetries: event.target.value })}
                  />
                </label>
                <label className="field">
                  <span>topP（可选，0-1）</span>
                  <input
                    value={form.topP}
                    onChange={(event) => setForm({ ...form, topP: event.target.value })}
                    placeholder="留空不发送"
                  />
                </label>
                <label className="field">
                  <span>最大输出 Token（可选）</span>
                  <input
                    value={form.maxOutputTokens}
                    onChange={(event) => setForm({ ...form, maxOutputTokens: event.target.value })}
                    placeholder="留空不发送"
                  />
                </label>
              </div>

              <label className="field">
                <span>能力声明（逗号分隔）</span>
                <input
                  value={form.capabilities}
                  onChange={(event) => setForm({ ...form, capabilities: event.target.value })}
                  placeholder="chat, tools, streaming"
                />
              </label>

              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
                />
                <span>启用该模型</span>
              </label>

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

        <ConfigurationCenter workspaceId={state.workspaceId} />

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

        <section className="settings-card">
          <h2>关于</h2>
          <p className="settings-note">
            Response Harness v{health.version} · MIT License。应用在本机运行，不包含遥测，
            不会自动上传会话、文件或密钥。
          </p>
          <p className="settings-note">
            项目主页：
            <a href="https://github.com/xnsx13/ResponseHarness" target="_blank" rel="noreferrer">
              github.com/xnsx13/ResponseHarness
            </a>
          </p>
        </section>
      </div>
    </div>
  );
}
