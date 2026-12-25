import { useEffect, useState } from "react";
import type {
  AgentConfig,
  ConfigSnapshot,
  ExtensionSnapshot,
  McpServerView,
  PluginDetail,
  PluginStatus,
  PromptConfig,
  RiskLevel,
  ToolConfigView,
  WorkflowConfig,
  WorkflowConfigInput
} from "@response-harness/core";
import { api } from "../api/client";
import { describeError } from "../state/store";
import { toast } from "../lib/toast";
import { Icon } from "./Icons";

type Tab = "prompts" | "agents" | "tools" | "workflows" | "extensions";

interface PromptForm {
  name: string;
  description: string;
  template: string;
  enabled: boolean;
  isDefault: boolean;
}

interface AgentForm {
  name: string;
  description: string;
  modelId: string;
  promptId: string;
  allTools: boolean;
  allowedTools: string[];
  toolDiscovery: "all" | "dynamic";
  capabilities: string;
  enabled: boolean;
  isDefault: boolean;
}

interface WorkflowForm {
  name: string;
  description: string;
  version: string;
  enabled: boolean;
  steps: string;
}

const EMPTY_PROMPT: PromptForm = {
  name: "",
  description: "",
  template: "",
  enabled: true,
  isDefault: false
};

const EMPTY_AGENT: AgentForm = {
  name: "",
  description: "",
  modelId: "",
  promptId: "",
  allTools: true,
  allowedTools: [],
  toolDiscovery: "all",
  capabilities: "coding, tools",
  enabled: true,
  isDefault: false
};

const EMPTY_WORKFLOW: WorkflowForm = {
  name: "",
  description: "",
  version: "1",
  enabled: true,
  steps: JSON.stringify([{ id: "inspect", name: "Inspect project", dependsOn: [] }], null, 2)
};

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "prompts", label: "Prompt" },
  { id: "agents", label: "Agent" },
  { id: "tools", label: "Tool" },
  { id: "workflows", label: "Workflow" },
  { id: "extensions", label: "扩展" }
];

function toPromptForm(prompt: PromptConfig): PromptForm {
  return {
    name: prompt.name,
    description: prompt.description,
    template: prompt.template,
    enabled: prompt.enabled,
    isDefault: prompt.isDefault
  };
}

function toAgentForm(agent: AgentConfig): AgentForm {
  return {
    name: agent.name,
    description: agent.description,
    modelId: agent.modelId ?? "",
    promptId: agent.promptId ?? "",
    allTools: agent.allowedTools === null,
    allowedTools: agent.allowedTools ?? [],
    toolDiscovery: agent.toolDiscovery ?? "all",
    capabilities: agent.capabilities.join(", "),
    enabled: agent.enabled,
    isDefault: agent.isDefault
  };
}

/**
 * Stage 1 configuration management. It only edits configuration; it does not
 * implement the future skill/plugin/MCP ecosystem or a multi-agent executor.
 */
export function ConfigurationCenter({ workspaceId }: { workspaceId?: string }) {
  const [snapshot, setSnapshot] = useState<ConfigSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("prompts");

  const refresh = async (): Promise<void> => {
    try {
      setSnapshot(await api.config());
      setError(null);
    } catch (loadError) {
      setError(describeError(loadError));
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  if (!snapshot) {
    return (
      <section className="settings-card">
        <h2>配置中心</h2>
        {error ? <p className="form-error">{error}</p> : <p className="settings-note">加载中…</p>}
      </section>
    );
  }

  return (
    <section className="settings-card">
      <div className="settings-card-head">
        <h2>配置中心</h2>
        <button type="button" className="button" onClick={() => void refresh()}>
          <Icon name="refresh" />
          刷新
        </button>
      </div>
      <p className="settings-note">
        统一管理 Prompt、Agent、Tool、Workflow 与受控扩展。配置保存在本机；API Key
        仍由独立密钥存储保存， 不会出现在任何配置响应中。Workflow 本阶段只定义和校验，不执行多 Agent
        流程。
      </p>

      <div className="config-summary">
        <span className="chip">Prompt {snapshot.status.promptCount}</span>
        <span className="chip">Agent {snapshot.status.agentCount}</span>
        <span className="chip">Tool {snapshot.status.toolCount}</span>
        <span className="chip">Workflow {snapshot.status.workflowCount}</span>
        <span className="chip">启用模型 {snapshot.status.enabledModelCount}</span>
      </div>
      {snapshot.status.missingKeyModelIds.length > 0 ? (
        <div className="banner banner-error" role="alert">
          <Icon name="alert" />
          <span>有模型缺少 API Key，调用前需要先在模型设置中配置。</span>
        </div>
      ) : null}

      <div className="config-tabs" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`button ${tab === item.id ? "button-primary" : "button-ghost"}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "prompts" ? (
        <PromptSection snapshot={snapshot} refresh={refresh} />
      ) : tab === "agents" ? (
        <AgentSection snapshot={snapshot} refresh={refresh} />
      ) : tab === "tools" ? (
        <ToolSection snapshot={snapshot} refresh={refresh} />
      ) : tab === "workflows" ? (
        <WorkflowSection snapshot={snapshot} refresh={refresh} />
      ) : (
        <ExtensionSection workspaceId={workspaceId} />
      )}
    </section>
  );
}

function PromptSection({
  snapshot,
  refresh
}: {
  snapshot: ConfigSnapshot;
  refresh: () => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<PromptForm>(EMPTY_PROMPT);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const start = (prompt?: PromptConfig) => {
    setForm(prompt ? toPromptForm(prompt) : EMPTY_PROMPT);
    setEditingId(prompt?.id ?? "new");
    setError(null);
  };

  const save = async () => {
    if (!form.name.trim() || !form.template.trim()) {
      setError("名称和 Prompt 内容不能为空。");
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: form.name.trim(),
        description: form.description.trim(),
        template: form.template,
        enabled: form.enabled,
        isDefault: form.isDefault
      };
      if (editingId === "new") await api.createPrompt(body);
      else if (editingId) await api.updatePrompt(editingId, body);
      setEditingId(null);
      await refresh();
      toast("Prompt 已保存");
    } catch (saveError) {
      setError(describeError(saveError));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (prompt: PromptConfig) => {
    if (!window.confirm(`删除 Prompt「${prompt.name}」？`)) return;
    try {
      await api.deletePrompt(prompt.id);
      await refresh();
      toast("Prompt 已删除");
    } catch (removeError) {
      toast(`删除失败：${describeError(removeError)}`);
    }
  };

  return (
    <div className="config-section">
      <div className="settings-card-head">
        <h3>Prompt 模板</h3>
        <button type="button" className="button button-primary" onClick={() => start()}>
          <Icon name="plus" />
          新建 Prompt
        </button>
      </div>
      <p className="settings-note">
        支持变量：{"{{workspace}}"}、{"{{task}}"}、{"{{model}}"}、{"{{date}}"}。保存时变量会被校验。
      </p>
      <ul className="config-list">
        {snapshot.prompts.map((prompt) => (
          <li key={prompt.id} className="config-item">
            <div>
              <strong>{prompt.name}</strong> <span className="chip">v{prompt.version}</span>
              {prompt.isDefault ? <span className="chip">默认</span> : null}
              {!prompt.enabled ? <span className="chip">已禁用</span> : null}
              <div className="model-meta">{prompt.description || "无描述"}</div>
            </div>
            <div className="model-actions">
              <button type="button" className="button" onClick={() => start(prompt)}>
                编辑
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => void remove(prompt)}
              >
                删除
              </button>
            </div>
          </li>
        ))}
        {snapshot.prompts.length === 0 ? <li className="model-empty">没有 Prompt。</li> : null}
      </ul>

      {editingId !== null ? (
        <form
          className="config-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h3>{editingId === "new" ? "新建 Prompt" : "编辑 Prompt"}</h3>
          <label className="field">
            <span>名称</span>
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </label>
          <label className="field">
            <span>描述</span>
            <input
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </label>
          <label className="field">
            <span>模板内容</span>
            <textarea
              rows={10}
              value={form.template}
              onChange={(event) => setForm({ ...form, template: event.target.value })}
              placeholder="You are Response Harness..."
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
            />
            <span>启用</span>
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.isDefault}
              onChange={(event) => setForm({ ...form, isDefault: event.target.checked })}
            />
            <span>设为默认 Prompt</span>
          </label>
          {error ? <p className="form-error">{error}</p> : null}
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
    </div>
  );
}

function AgentSection({
  snapshot,
  refresh
}: {
  snapshot: ConfigSnapshot;
  refresh: () => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<AgentForm>(EMPTY_AGENT);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const start = (agent?: AgentConfig) => {
    setForm(agent ? toAgentForm(agent) : EMPTY_AGENT);
    setEditingId(agent?.id ?? "new");
    setError(null);
  };

  const save = async () => {
    if (!form.name.trim()) {
      setError("Agent 名称不能为空。");
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: form.name.trim(),
        description: form.description.trim(),
        modelId: form.modelId || null,
        promptId: form.promptId || null,
        allowedTools: form.allTools ? null : form.allowedTools,
        toolDiscovery: form.toolDiscovery,
        capabilities: form.capabilities
          .split(",")
          .map((value) => value.trim())
          .filter((value) => value.length > 0),
        enabled: form.enabled,
        isDefault: form.isDefault
      };
      if (editingId === "new") await api.createAgent(body);
      else if (editingId) await api.updateAgent(editingId, body);
      setEditingId(null);
      await refresh();
      toast("Agent 已保存");
    } catch (saveError) {
      setError(describeError(saveError));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (agent: AgentConfig) => {
    if (!window.confirm(`删除 Agent「${agent.name}」？`)) return;
    try {
      await api.deleteAgent(agent.id);
      await refresh();
      toast("Agent 已删除");
    } catch (removeError) {
      toast(`删除失败：${describeError(removeError)}`);
    }
  };

  return (
    <div className="config-section">
      <div className="settings-card-head">
        <h3>Agent 配置</h3>
        <button type="button" className="button button-primary" onClick={() => start()}>
          <Icon name="plus" />
          新建 Agent
        </button>
      </div>
      <p className="settings-note">
        默认 Agent 会自动用于新任务；任务也可以显式引用其他 Agent。工具权限只能收窄全局启用的工具，
        风险等级只能上调，不能绕过审批。
      </p>
      <ul className="config-list">
        {snapshot.agents.map((agent) => (
          <li key={agent.id} className="config-item">
            <div>
              <strong>{agent.name}</strong>
              {agent.isDefault ? <span className="chip">默认</span> : null}
              {!agent.enabled ? <span className="chip">已禁用</span> : null}
              <div className="model-meta">
                {snapshot.models.find((model) => model.id === agent.modelId)?.label ?? "默认模型"} ·{" "}
                {snapshot.prompts.find((prompt) => prompt.id === agent.promptId)?.name ??
                  "默认 Prompt"}{" "}
                · {agent.allowedTools === null ? "全部工具" : `${agent.allowedTools.length} 个工具`}
                · {agent.toolDiscovery === "dynamic" ? "动态工具发现" : "全量工具定义"}
              </div>
            </div>
            <div className="model-actions">
              <button type="button" className="button" onClick={() => start(agent)}>
                编辑
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => void remove(agent)}
              >
                删除
              </button>
            </div>
          </li>
        ))}
        {snapshot.agents.length === 0 ? <li className="model-empty">没有 Agent。</li> : null}
      </ul>

      {editingId !== null ? (
        <form
          className="config-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h3>{editingId === "new" ? "新建 Agent" : "编辑 Agent"}</h3>
          <label className="field">
            <span>名称</span>
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </label>
          <label className="field">
            <span>描述</span>
            <input
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </label>
          <div className="field-row">
            <label className="field">
              <span>模型（留空使用默认）</span>
              <select
                value={form.modelId}
                onChange={(event) => setForm({ ...form, modelId: event.target.value })}
              >
                <option value="">默认模型</option>
                {snapshot.models.map((model) => (
                  <option key={model.id} value={model.id} disabled={!model.enabled}>
                    {model.label}
                    {model.enabled ? "" : "（已禁用）"}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Prompt（留空使用默认）</span>
              <select
                value={form.promptId}
                onChange={(event) => setForm({ ...form, promptId: event.target.value })}
              >
                <option value="">默认 Prompt</option>
                {snapshot.prompts.map((prompt) => (
                  <option key={prompt.id} value={prompt.id} disabled={!prompt.enabled}>
                    {prompt.name}
                    {prompt.enabled ? "" : "（已禁用）"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            <span>工具发现方式</span>
            <select
              value={form.toolDiscovery}
              onChange={(event) =>
                setForm({
                  ...form,
                  toolDiscovery: event.target.value === "dynamic" ? "dynamic" : "all"
                })
              }
            >
              <option value="all">全量工具定义（默认）</option>
              <option value="dynamic">按需动态发现（仅先暴露 tool_search / tool_load）</option>
            </select>
          </label>
          <label className="field">
            <span>能力声明（逗号分隔）</span>
            <input
              value={form.capabilities}
              onChange={(event) => setForm({ ...form, capabilities: event.target.value })}
              placeholder="coding, tools"
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.allTools}
              onChange={(event) => setForm({ ...form, allTools: event.target.checked })}
            />
            <span>允许所有已启用工具</span>
          </label>
          {!form.allTools ? (
            <div className="config-tool-grid">
              {snapshot.tools.map((tool) => (
                <label key={tool.name} className="checkbox">
                  <input
                    type="checkbox"
                    checked={form.allowedTools.includes(tool.name)}
                    disabled={!tool.available || !tool.enabled}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        allowedTools: event.target.checked
                          ? [...form.allowedTools, tool.name]
                          : form.allowedTools.filter((name) => name !== tool.name)
                      })
                    }
                  />
                  <span>
                    {tool.name}（{tool.riskLevel}）
                  </span>
                </label>
              ))}
            </div>
          ) : null}
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
            />
            <span>启用</span>
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.isDefault}
              onChange={(event) => setForm({ ...form, isDefault: event.target.checked })}
            />
            <span>设为默认 Agent</span>
          </label>
          {error ? <p className="form-error">{error}</p> : null}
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
    </div>
  );
}

function ToolSection({
  snapshot,
  refresh
}: {
  snapshot: ConfigSnapshot;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  const patch = async (
    tool: ToolConfigView,
    body: { enabled?: boolean; riskLevel?: RiskLevel }
  ) => {
    setBusy(tool.name);
    try {
      await api.updateToolConfig(tool.name, body);
      await refresh();
      toast(`已更新 ${tool.name}`);
    } catch (error) {
      toast(`更新失败：${describeError(error)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="config-section">
      <h3>Tool 策略</h3>
      <p className="settings-note">
        工具开关只影响可用性；风险等级只能上调。命令类工具仍按每次审批执行，配置不能绕过 Phase 3
        安全边界。
      </p>
      <ul className="config-list">
        {snapshot.tools.map((tool) => (
          <li key={tool.name} className="config-item">
            <div>
              <strong>{tool.name}</strong> <span className="chip">基线 {tool.baseRiskLevel}</span>
              {tool.configured ? <span className="chip">已配置</span> : null}
              {!tool.available ? <span className="chip">当前不可用</span> : null}
              <div className="model-meta">{tool.description}</div>
            </div>
            <div className="config-inline">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={tool.enabled}
                  disabled={busy === tool.name}
                  onChange={(event) => void patch(tool, { enabled: event.target.checked })}
                />
                <span>启用</span>
              </label>
              <select
                value={tool.riskLevel}
                disabled={busy === tool.name}
                aria-label={`${tool.name} 风险等级`}
                onChange={(event) =>
                  void patch(tool, { riskLevel: event.target.value as RiskLevel })
                }
              >
                {(["L0", "L1", "L2", "L3", "L4", "L5"] as const).map((level) => (
                  <option
                    key={level}
                    value={level}
                    disabled={Number(level.slice(1)) < Number(tool.baseRiskLevel.slice(1))}
                  >
                    {level}
                  </option>
                ))}
              </select>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function WorkflowSection({
  snapshot,
  refresh
}: {
  snapshot: ConfigSnapshot;
  refresh: () => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<WorkflowForm>(EMPTY_WORKFLOW);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const start = (workflow?: WorkflowConfig) => {
    setForm(
      workflow
        ? {
            name: workflow.name,
            description: workflow.description,
            version: String(workflow.version),
            enabled: workflow.enabled,
            steps: JSON.stringify(workflow.steps, null, 2)
          }
        : EMPTY_WORKFLOW
    );
    setEditingId(workflow?.id ?? "new");
    setError(null);
  };

  const save = async () => {
    let steps: unknown;
    try {
      steps = JSON.parse(form.steps);
      if (!Array.isArray(steps)) throw new Error("steps must be an array");
    } catch {
      setError("步骤必须是合法的 JSON 数组。");
      return;
    }
    setSaving(true);
    try {
      const body: WorkflowConfigInput = {
        name: form.name.trim(),
        description: form.description.trim(),
        version: Number(form.version) || 1,
        enabled: form.enabled,
        steps: steps as WorkflowConfigInput["steps"]
      };
      if (editingId === "new") await api.createWorkflow(body);
      else if (editingId) await api.updateWorkflow(editingId, body);
      setEditingId(null);
      await refresh();
      toast("Workflow 已保存");
    } catch (saveError) {
      setError(describeError(saveError));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (workflow: WorkflowConfig) => {
    if (!window.confirm(`删除 Workflow「${workflow.name}」？`)) return;
    try {
      await api.deleteWorkflow(workflow.id);
      await refresh();
      toast("Workflow 已删除");
    } catch (removeError) {
      toast(`删除失败：${describeError(removeError)}`);
    }
  };

  return (
    <div className="config-section">
      <div className="settings-card-head">
        <h3>Workflow 定义</h3>
        <button type="button" className="button button-primary" onClick={() => start()}>
          <Icon name="plus" />
          新建 Workflow
        </button>
      </div>
      <p className="settings-note">
        本阶段只保存并校验步骤与依赖，不执行 Workflow，也不实现多 Agent 调度。步骤字段：
        id、name、description、agentId、promptId、dependsOn。
      </p>
      <ul className="config-list">
        {snapshot.workflows.map((workflow) => (
          <li key={workflow.id} className="config-item">
            <div>
              <strong>{workflow.name}</strong> <span className="chip">v{workflow.version}</span>
              {!workflow.enabled ? <span className="chip">已禁用</span> : null}
              <div className="model-meta">
                {workflow.steps.length} 个步骤 · {workflow.description || "无描述"}
              </div>
            </div>
            <div className="model-actions">
              <button type="button" className="button" onClick={() => start(workflow)}>
                编辑
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => void remove(workflow)}
              >
                删除
              </button>
            </div>
          </li>
        ))}
        {snapshot.workflows.length === 0 ? (
          <li className="model-empty">没有 Workflow 定义。</li>
        ) : null}
      </ul>

      {editingId !== null ? (
        <form
          className="config-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h3>{editingId === "new" ? "新建 Workflow" : "编辑 Workflow"}</h3>
          <label className="field">
            <span>名称</span>
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </label>
          <label className="field">
            <span>描述</span>
            <input
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </label>
          <div className="field-row">
            <label className="field">
              <span>版本</span>
              <input
                value={form.version}
                onChange={(event) => setForm({ ...form, version: event.target.value })}
              />
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
              />
              <span>启用</span>
            </label>
          </div>
          <label className="field">
            <span>步骤 JSON</span>
            <textarea
              rows={10}
              value={form.steps}
              onChange={(event) => setForm({ ...form, steps: event.target.value })}
            />
          </label>
          {error ? <p className="form-error">{error}</p> : null}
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
    </div>
  );
}

interface McpForm {
  id: string;
  name: string;
  command: string;
  args: string;
  enabled: boolean;
  timeoutMs: string;
}

const EMPTY_MCP: McpForm = {
  id: "",
  name: "",
  command: "",
  args: "[]",
  enabled: true,
  timeoutMs: "30000"
};

const MCP_STATUS_LABELS: Record<McpServerView["status"], string> = {
  connected: "已连接",
  error: "连接错误",
  disabled: "已禁用",
  stopped: "未连接"
};

const PLUGIN_STATUS_LABELS: Record<PluginStatus, string> = {
  discovered: "已发现（未启用）",
  enabled: "已启用",
  disabled: "已禁用",
  invalid: "校验失败"
};

function buildConfigDraft(detail: PluginDetail): Record<string, string | boolean> {
  const draft: Record<string, string | boolean> = {};
  const plugin = detail.plugin;
  if (!plugin) return draft;
  for (const field of plugin.configSchema) {
    const raw = plugin.configValues[field.key] ?? field.default;
    if (field.type === "boolean") {
      draft[field.key] = raw === true;
    } else if (field.type === "string-list") {
      draft[field.key] = Array.isArray(raw) ? raw.join(", ") : "";
    } else {
      draft[field.key] = typeof raw === "string" || typeof raw === "number" ? String(raw) : "";
    }
  }
  return draft;
}

function configDraftToValues(
  detail: PluginDetail,
  draft: Record<string, string | boolean>
): { ok: true; values: Record<string, unknown> } | { ok: false; message: string } {
  const plugin = detail.plugin;
  if (!plugin) return { ok: false, message: "插件不存在。" };
  const values: Record<string, unknown> = {};
  for (const field of plugin.configSchema) {
    const raw = draft[field.key];
    const label = field.title || field.key;
    if (field.type === "boolean") {
      values[field.key] = raw === true;
    } else if (field.type === "number") {
      const text = typeof raw === "string" ? raw.trim() : "";
      if (text === "") continue;
      const parsed = Number(text);
      if (!Number.isFinite(parsed)) {
        return { ok: false, message: `配置项「${label}」必须是数字。` };
      }
      values[field.key] = parsed;
    } else if (field.type === "string-list") {
      const text = typeof raw === "string" ? raw : "";
      values[field.key] = text
        .split(/[,\n]/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
    } else {
      const text = typeof raw === "string" ? raw : "";
      if (text === "" && !field.required) continue;
      if (text === "" && field.required) {
        return { ok: false, message: `配置项「${label}」不能为空。` };
      }
      values[field.key] = text;
    }
  }
  return { ok: true, values };
}

function PluginDetailPanel({
  id,
  workspaceId,
  onBack,
  onChanged
}: {
  id: string;
  workspaceId?: string;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<PluginDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [configDraft, setConfigDraft] = useState<Record<string, string | boolean>>({});
  const [configError, setConfigError] = useState<string | null>(null);
  const [manifestText, setManifestText] = useState("");
  const [upgradeError, setUpgradeError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    setBusy("load");
    try {
      const next = await api.pluginDetail(id, workspaceId);
      setDetail(next);
      setConfigDraft(buildConfigDraft(next));
      setManifestText(next.manifest === null ? "" : JSON.stringify(next.manifest, null, 2));
      setError(null);
    } catch (loadError) {
      setError(describeError(loadError));
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, workspaceId]);

  const toggle = async (enabled: boolean): Promise<void> => {
    setBusy("toggle");
    setActionError(null);
    try {
      await api.setPluginEnabled(id, enabled, workspaceId);
      toast(`Plugin ${id} 已${enabled ? "启用" : "禁用"}`);
      await load();
      onChanged();
    } catch (toggleError) {
      setActionError(describeError(toggleError));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const saveConfig = async (): Promise<void> => {
    if (!detail?.plugin) return;
    const converted = configDraftToValues(detail, configDraft);
    if (!converted.ok) {
      setConfigError(converted.message);
      return;
    }
    setBusy("config");
    setConfigError(null);
    try {
      await api.updatePluginConfig(id, converted.values, workspaceId);
      toast("插件配置已保存");
      await load();
      onChanged();
    } catch (saveError) {
      setConfigError(describeError(saveError));
    } finally {
      setBusy(null);
    }
  };

  const upgrade = async (): Promise<void> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(manifestText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("清单必须是 JSON 对象");
      }
    } catch (parseError) {
      setUpgradeError(
        `清单 JSON 无效：${parseError instanceof Error ? parseError.message : "解析失败"}`
      );
      return;
    }
    setBusy("upgrade");
    setUpgradeError(null);
    try {
      await api.upgradePlugin(id, parsed as Record<string, unknown>, workspaceId);
      toast("插件升级成功");
      await load();
      onChanged();
    } catch (upgradeFailure) {
      setUpgradeError(describeError(upgradeFailure));
      await load();
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  const rollback = async (): Promise<void> => {
    if (!window.confirm(`将 Plugin「${id}」回滚到上一版本？`)) return;
    setBusy("rollback");
    setActionError(null);
    try {
      await api.rollbackPlugin(id, workspaceId);
      toast("插件已回滚");
      await load();
      onChanged();
    } catch (rollbackError) {
      setActionError(describeError(rollbackError));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const uninstall = async (): Promise<void> => {
    if (!window.confirm(`卸载 Plugin「${id}」并删除其目录？此操作不可撤销。`)) return;
    setBusy("uninstall");
    setActionError(null);
    try {
      await api.uninstallPlugin(id, workspaceId);
      toast("插件已卸载");
      onChanged();
      onBack();
    } catch (uninstallError) {
      setActionError(describeError(uninstallError));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const setField = (key: string, value: string | boolean): void => {
    setConfigDraft((previous) => ({ ...previous, [key]: value }));
  };

  if (!detail) {
    return (
      <div className="config-section">
        <div className="settings-card-head">
          <h3>插件详情：{id}</h3>
          <button type="button" className="button" onClick={onBack}>
            返回插件列表
          </button>
        </div>
        {error ? <p className="form-error">{error}</p> : <p className="settings-note">加载中…</p>}
      </div>
    );
  }

  const plugin = detail.plugin;
  if (!plugin) {
    return (
      <div className="config-section">
        <div className="settings-card-head">
          <h3>插件详情：{id}</h3>
          <button type="button" className="button" onClick={onBack}>
            返回插件列表
          </button>
        </div>
        <p className="form-error">{error ?? "插件不存在。"}</p>
      </div>
    );
  }

  const hasWorkspace = workspaceId !== undefined && workspaceId !== "";
  const canManage = hasWorkspace && plugin.source === "project-agents";
  const disabledAction = busy !== null;

  return (
    <div className="config-section">
      <div className="settings-card-head">
        <h3>
          插件详情：{plugin.name} <span className="chip">{plugin.id}</span>
        </h3>
        <button type="button" className="button" onClick={onBack}>
          返回插件列表
        </button>
      </div>
      <div className="config-summary">
        <span className="chip">{PLUGIN_STATUS_LABELS[plugin.status]}</span>
        <span className="chip">v{plugin.version || "-"}</span>
        <span className="chip">Schema v{plugin.schemaVersion}</span>
        <span className="chip">{plugin.source}</span>
        {plugin.previousVersion ? (
          <span className="chip">可回滚到 v{plugin.previousVersion}</span>
        ) : null}
        {plugin.lastOperation ? (
          <span className="chip">最近操作 {plugin.lastOperation}</span>
        ) : null}
      </div>
      <p className="settings-note">{plugin.description || "无描述"}</p>
      <div className="model-meta">
        位置：{plugin.location} · 启用：{plugin.enabled ? "是" : "否"} · 兼容性：
        {plugin.compatibility
          ? `${
              plugin.compatibility.minAppVersion
                ? `>= ${plugin.compatibility.minAppVersion}`
                : "任意版本"
            }${
              plugin.compatibility.maxAppVersion ? ` <= ${plugin.compatibility.maxAppVersion}` : ""
            }${
              plugin.compatibility.platforms
                ? ` · 平台 ${plugin.compatibility.platforms.join(", ")}`
                : ""
            }`
          : "未声明"}
      </div>
      {!canManage ? (
        <p className="settings-note">
          升级、回滚和卸载仅支持当前工作区下的项目级 Plugin（.agents/plugins）。
        </p>
      ) : null}
      {error ? <p className="form-error">{error}</p> : null}
      {actionError ? <p className="form-error">{actionError}</p> : null}

      {plugin.conflicts.length > 0 ? (
        <div className="banner banner-error" role="alert">
          <Icon name="alert" />
          <span>冲突：{plugin.conflicts.join("；")}</span>
        </div>
      ) : null}
      {plugin.issues.length > 0 ? (
        <div className="banner banner-error" role="alert">
          <Icon name="alert" />
          <span>诊断：{plugin.issues.join("；")}</span>
        </div>
      ) : null}

      <h4>生命周期操作</h4>
      <div className="form-actions">
        <button
          type="button"
          className="button button-primary"
          disabled={disabledAction || plugin.status === "invalid"}
          onClick={() => void toggle(!plugin.enabled)}
        >
          {plugin.enabled ? "禁用" : "启用"}
        </button>
        <button
          type="button"
          className="button"
          disabled={
            disabledAction || !canManage || !plugin.previousVersion || plugin.status === "invalid"
          }
          onClick={() => void rollback()}
        >
          回滚到 v{plugin.previousVersion ?? "-"}
        </button>
        <button
          type="button"
          className="button button-danger"
          disabled={disabledAction || !canManage}
          onClick={() => void uninstall()}
        >
          卸载
        </button>
      </div>

      <PreviewList
        title="权限"
        empty="无权限声明"
        items={plugin.permissions.map((permission) => permission)}
      />

      <PreviewList
        title="Prompt 贡献"
        empty="无 Prompt"
        items={plugin.prompts.map((prompt) => `${prompt.id}：${prompt.text}`)}
      />
      <PreviewList
        title="工具别名贡献"
        empty="无工具别名"
        items={plugin.tools.map(
          (tool) => `${tool.name} → ${tool.extends} [${tool.riskLevel}] ${tool.description}`
        )}
      />
      <PreviewList
        title="命令贡献"
        empty="无命令"
        items={plugin.commands.map(
          (command) =>
            `${command.name}（${command.title}）：${command.description} / ${command.template}`
        )}
      />
      <PreviewList
        title="资源贡献"
        empty="无资源"
        items={plugin.resources.map(
          (resource) =>
            `${resource.id}（${resource.title}）：${resource.description} / ${resource.content}`
        )}
      />

      <h4>配置项</h4>
      {plugin.configSchema.length === 0 ? (
        <p className="settings-note">此插件未声明配置项。</p>
      ) : (
        <form
          className="config-form"
          onSubmit={(event) => {
            event.preventDefault();
            void saveConfig();
          }}
        >
          {plugin.configSchema.map((field) => {
            const raw = configDraft[field.key];
            const label = field.title || field.key;
            return (
              <div key={field.key} className="field">
                <span>
                  {label} <span className="chip">{field.key}</span>{" "}
                  <span className="chip">{field.type}</span>
                  {field.required ? <span className="chip">必填</span> : null}
                </span>
                {field.type === "boolean" ? (
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={raw === true}
                      disabled={disabledAction}
                      onChange={(event) => setField(field.key, event.target.checked)}
                    />
                    <span>启用</span>
                  </label>
                ) : field.type === "string" && field.options ? (
                  <select
                    value={typeof raw === "string" ? raw : ""}
                    disabled={disabledAction}
                    onChange={(event) => setField(field.key, event.target.value)}
                  >
                    <option value="">（未设置）</option>
                    {field.options.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : field.type === "string-list" && field.options ? (
                  <div className="config-tool-grid">
                    {field.options.map((option) => {
                      const selected = (typeof raw === "string" ? raw : "")
                        .split(",")
                        .map((item) => item.trim())
                        .filter((item) => item.length > 0);
                      return (
                        <label key={option} className="checkbox">
                          <input
                            type="checkbox"
                            checked={selected.includes(option)}
                            disabled={disabledAction}
                            onChange={(event) => {
                              const next = event.target.checked
                                ? [...selected, option]
                                : selected.filter((item) => item !== option);
                              setField(field.key, next.join(", "));
                            }}
                          />
                          <span>{option}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <input
                    type={field.type === "number" ? "number" : "text"}
                    value={typeof raw === "string" ? raw : ""}
                    disabled={disabledAction}
                    onChange={(event) => setField(field.key, event.target.value)}
                  />
                )}
                <span className="model-meta">
                  {field.description || "无说明"}
                  {field.default !== undefined ? ` · 默认 ${JSON.stringify(field.default)}` : ""}
                  {field.min !== undefined ? ` · min ${field.min}` : ""}
                  {field.max !== undefined ? ` · max ${field.max}` : ""}
                  {field.maxLength !== undefined ? ` · maxLength ${field.maxLength}` : ""}
                  {field.pattern !== undefined ? ` · pattern ${field.pattern}` : ""}
                </span>
              </div>
            );
          })}
          {configError ? <p className="form-error">{configError}</p> : null}
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={disabledAction}>
              保存配置
            </button>
          </div>
        </form>
      )}

      <h4>升级清单</h4>
      <div className="config-form">
        <label className="field">
          <span>目标 plugin.json（提交后校验失败会自动回滚到当前版本）</span>
          <textarea
            rows={12}
            value={manifestText}
            disabled={disabledAction}
            onChange={(event) => setManifestText(event.target.value)}
          />
        </label>
        {upgradeError ? <p className="form-error">{upgradeError}</p> : null}
        <div className="form-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={disabledAction || !canManage || plugin.status === "invalid"}
            onClick={() => void upgrade()}
          >
            升级到清单版本
          </button>
        </div>
      </div>

      <h4>审计记录</h4>
      {detail.audit.length === 0 ? (
        <p className="settings-note">暂无审计记录。</p>
      ) : (
        <ul className="config-list">
          {detail.audit.map((entry, index) => (
            <li key={`${entry.ts}:${index}`} className="config-item">
              <div>
                <strong>{entry.action}</strong> <span className="chip">{entry.target}</span>
                <div className="model-meta">
                  {new Date(entry.ts).toLocaleString()} {entry.detail ?? ""}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PreviewList({ title, empty, items }: { title: string; empty: string; items: string[] }) {
  return (
    <>
      <h4>{title}</h4>
      {items.length === 0 ? (
        <p className="settings-note">{empty}</p>
      ) : (
        <ul className="config-list">
          {items.map((item, index) => (
            <li key={index} className="config-item">
              <div className="model-meta" style={{ whiteSpace: "pre-wrap" }}>
                {item}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ExtensionSection({ workspaceId }: { workspaceId?: string }) {
  const [snapshot, setSnapshot] = useState<ExtensionSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selectedPluginId, setSelectedPluginId] = useState<string | null>(null);
  const [form, setForm] = useState<McpForm>(EMPTY_MCP);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async (forceRefresh: boolean): Promise<void> => {
    setBusy("refresh");
    try {
      const next = forceRefresh
        ? await api.refreshExtensions(workspaceId)
        : await api.extensions(workspaceId);
      setSnapshot(next);
      setError(null);
    } catch (loadError) {
      setError(describeError(loadError));
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  const toggleSkill = async (name: string, enabled: boolean): Promise<void> => {
    setBusy(`skill:${name}`);
    try {
      setSnapshot(await api.setSkillEnabled(name, enabled, workspaceId));
      toast(`Skill ${name} 已${enabled ? "启用" : "禁用"}`);
    } catch (toggleError) {
      toast(`更新 Skill 失败：${describeError(toggleError)}`);
    } finally {
      setBusy(null);
    }
  };

  const togglePlugin = async (id: string, enabled: boolean): Promise<void> => {
    setBusy(`plugin:${id}`);
    try {
      setSnapshot(await api.setPluginEnabled(id, enabled, workspaceId));
      toast(`Plugin ${id} 已${enabled ? "启用" : "禁用"}`);
    } catch (toggleError) {
      toast(`更新 Plugin 失败：${describeError(toggleError)}`);
      await load(false);
    } finally {
      setBusy(null);
    }
  };

  const toggleServer = async (server: McpServerView, enabled: boolean): Promise<void> => {
    setBusy(`mcp:${server.id}`);
    try {
      setSnapshot(
        await api.updateMcpServer(server.id, {
          name: server.name,
          command: server.command,
          args: server.args,
          enabled,
          timeoutMs: server.timeoutMs
        })
      );
      toast(`MCP 服务 ${server.id} 已${enabled ? "启用" : "禁用"}`);
    } catch (toggleError) {
      toast(`更新 MCP 服务失败：${describeError(toggleError)}`);
    } finally {
      setBusy(null);
    }
  };

  const removeServer = async (server: McpServerView): Promise<void> => {
    if (!window.confirm(`删除 MCP 服务「${server.id}」？`)) return;
    setBusy(`mcp:${server.id}`);
    try {
      setSnapshot(await api.deleteMcpServer(server.id));
      toast("MCP 服务已删除");
    } catch (removeError) {
      toast(`删除 MCP 服务失败：${describeError(removeError)}`);
    } finally {
      setBusy(null);
    }
  };

  const addServer = async () => {
    if (!form.name.trim() || !form.command.trim()) {
      setFormError("名称和命令不能为空。");
      return;
    }
    let args: string[];
    try {
      const parsed = JSON.parse(form.args.trim() === "" ? "[]" : form.args);
      if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
        throw new Error("args must be an array of strings");
      }
      args = parsed as string[];
    } catch {
      setFormError('参数必须是 JSON 字符串数组，例如 ["server.js"]。');
      return;
    }
    const timeoutMs = Number(form.timeoutMs);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) {
      setFormError("超时必须是 100 到 120000 之间的整数（毫秒）。");
      return;
    }
    setSaving(true);
    try {
      const next = await api.createMcpServer({
        ...(form.id.trim() === "" ? {} : { id: form.id.trim() }),
        name: form.name.trim(),
        command: form.command.trim(),
        args,
        enabled: form.enabled,
        timeoutMs
      });
      setSnapshot(next);
      setForm(EMPTY_MCP);
      setFormError(null);
      toast("MCP 服务已添加");
    } catch (saveError) {
      setFormError(describeError(saveError));
    } finally {
      setSaving(false);
    }
  };

  if (!snapshot) {
    return (
      <div className="config-section">
        <h3>扩展</h3>
        {error ? <p className="form-error">{error}</p> : <p className="settings-note">加载中…</p>}
      </div>
    );
  }

  if (selectedPluginId) {
    return (
      <PluginDetailPanel
        id={selectedPluginId}
        workspaceId={workspaceId}
        onBack={() => {
          setSelectedPluginId(null);
          void load(false);
        }}
        onChanged={() => {
          void load(false);
        }}
      />
    );
  }

  return (
    <div className="config-section">
      <div className="settings-card-head">
        <h3>扩展（Skills / Plugins / MCP）</h3>
        <button
          type="button"
          className="button"
          disabled={busy === "refresh"}
          onClick={() => void load(true)}
        >
          <Icon name="refresh" />
          重新扫描
        </button>
      </div>
      <p className="settings-note">
        路线 B 受控扩展：Skills 从项目与用户目录读取 SKILL.md；Plugins 只解析声明式
        plugin.json，不加载 Cordis 插件模块，不提供 L2/L3；MCP 通过独立 stdio 客户端接入，工具默认
        L2 并走现有审批策略。当前工作区：{workspaceId || "未选择"}。
      </p>
      <div className="config-summary">
        <span className="chip">Skill {snapshot.counts.skills}</span>
        <span className="chip">Plugin {snapshot.counts.plugins}</span>
        <span className="chip">MCP {snapshot.counts.mcpServers}</span>
        <span className="chip">MCP 工具 {snapshot.counts.mcpTools}</span>
      </div>
      {error ? <p className="form-error">{error}</p> : null}

      {snapshot.issues.length > 0 ? (
        <div className="banner banner-error" role="alert">
          <Icon name="alert" />
          <span>
            发现 {snapshot.issues.length} 个扩展问题：
            {snapshot.issues
              .slice(0, 3)
              .map((issue) => `${issue.location ?? issue.kind}: ${issue.message}`)
              .join("；")}
          </span>
        </div>
      ) : null}

      <h4>Skills</h4>
      {snapshot.skills.length === 0 ? (
        <p className="settings-note">
          未发现技能。可在工作区 .agents/skills/&lt;name&gt;/SKILL.md 或 .dsh/skills 放置技能。
        </p>
      ) : (
        <ul className="config-list">
          {snapshot.skills.map((skill) => (
            <li key={skill.name} className="config-item">
              <div>
                <strong>{skill.name}</strong> <span className="chip">{skill.source}</span>
                {skill.version ? <span className="chip">v{skill.version}</span> : null}
                {skill.conflicts.length > 0 ? (
                  <span className="chip">冲突 {skill.conflicts.length}</span>
                ) : null}
                <div className="model-meta">{skill.description}</div>
                <div className="model-meta">
                  {skill.location} · {skill.bytes} bytes
                  {skill.conflicts.length > 0
                    ? ` · 被覆盖：${skill.conflicts
                        .map((item) => `${item.source} ${item.location}`)
                        .join("；")}`
                    : ""}
                </div>
              </div>
              <div className="config-inline">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={skill.enabled}
                    disabled={busy === `skill:${skill.name}`}
                    onChange={(event) => void toggleSkill(skill.name, event.target.checked)}
                  />
                  <span>启用</span>
                </label>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h4>Plugins（声明式）</h4>
      <p className="settings-note">
        新发现的 Plugin 默认禁用，仅在明确启用并通过清单、权限与工具风险校验后生效。
      </p>
      {snapshot.plugins.length === 0 ? (
        <p className="settings-note">
          未发现声明式插件。目录约定：.agents/plugins/&lt;id&gt;/plugin.json。
        </p>
      ) : (
        <ul className="config-list">
          {snapshot.plugins.map((plugin) => (
            <li key={`${plugin.status}:${plugin.id}:${plugin.location}`} className="config-item">
              <div>
                <strong>{plugin.name}</strong> <span className="chip">{plugin.id}</span>
                <span className="chip">{PLUGIN_STATUS_LABELS[plugin.status]}</span>
                {plugin.version ? <span className="chip">v{plugin.version}</span> : null}
                <span className="chip">{plugin.source}</span>
                <div className="model-meta">{plugin.description || "无描述"}</div>
                <div className="model-meta">
                  {plugin.location}
                  {plugin.status === "invalid"
                    ? ""
                    : ` · 权限：${plugin.permissions.join(", ") || "无"} · 提示 ${
                        plugin.prompts.length
                      } · 工具 ${
                        plugin.tools
                          .map((tool) => `${tool.name}→${tool.extends}(${tool.riskLevel})`)
                          .join(", ") || "无"
                      }`}
                </div>
                {plugin.issues.length > 0 ? (
                  <div className="form-error">{plugin.issues.join("；")}</div>
                ) : null}
              </div>
              <div className="config-inline">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={plugin.enabled}
                    disabled={
                      !workspaceId || plugin.status === "invalid" || busy === `plugin:${plugin.id}`
                    }
                    onChange={(event) => void togglePlugin(plugin.id, event.target.checked)}
                  />
                  <span>启用</span>
                </label>
                <button
                  type="button"
                  className="button"
                  onClick={() => setSelectedPluginId(plugin.id)}
                >
                  详情
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h4>MCP 服务</h4>
      {snapshot.mcpServers.length === 0 ? (
        <p className="settings-note">尚未配置 MCP 服务。可添加本地 stdio MCP server。</p>
      ) : (
        <ul className="config-list">
          {snapshot.mcpServers.map((server) => (
            <li key={server.id} className="config-item">
              <div>
                <strong>{server.name}</strong> <span className="chip">{server.id}</span>
                <span className="chip">{MCP_STATUS_LABELS[server.status]}</span>
                {server.serverInfo ? (
                  <span className="chip">
                    {server.serverInfo.name} {server.serverInfo.version}
                  </span>
                ) : null}
                <div className="model-meta">
                  {server.command} {server.args.join(" ")} · 超时 {server.timeoutMs} ms
                </div>
                {server.error ? <div className="form-error">{server.error}</div> : null}
                <div className="model-meta">
                  工具：
                  {server.tools.length > 0
                    ? server.tools.map((tool) => `${tool.name} [${tool.riskLevel}]`).join(", ")
                    : "无"}
                </div>
                <div className="model-meta">
                  资源：
                  {server.resources.length > 0
                    ? server.resources
                        .map((resource) => `${resource.name} (${resource.uri})`)
                        .join(", ")
                    : "无"}
                </div>
              </div>
              <div className="config-inline">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={server.enabled}
                    disabled={busy === `mcp:${server.id}`}
                    onChange={(event) => void toggleServer(server, event.target.checked)}
                  />
                  <span>启用</span>
                </label>
                <button
                  type="button"
                  className="button button-danger"
                  disabled={busy === `mcp:${server.id}`}
                  onClick={() => void removeServer(server)}
                >
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h4>添加 MCP 服务</h4>
      <div className="config-form">
        <div className="field-row">
          <label className="field">
            <span>ID（可选，小写字母/数字/_/-）</span>
            <input
              value={form.id}
              onChange={(event) => setForm({ ...form, id: event.target.value })}
              placeholder="留空自动生成"
            />
          </label>
          <label className="field">
            <span>名称</span>
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Local MCP"
            />
          </label>
        </div>
        <label className="field">
          <span>命令（不经过 Shell）</span>
          <input
            value={form.command}
            onChange={(event) => setForm({ ...form, command: event.target.value })}
            placeholder="node"
          />
        </label>
        <label className="field">
          <span>参数（JSON 字符串数组）</span>
          <input
            value={form.args}
            onChange={(event) => setForm({ ...form, args: event.target.value })}
            placeholder='["path/to/server.js"]'
          />
        </label>
        <div className="field-row">
          <label className="field">
            <span>工具超时（毫秒）</span>
            <input
              value={form.timeoutMs}
              onChange={(event) => setForm({ ...form, timeoutMs: event.target.value })}
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
            />
            <span>启用</span>
          </label>
        </div>
        {formError ? <p className="form-error">{formError}</p> : null}
        <div className="form-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={saving}
            onClick={() => void addServer()}
          >
            {saving ? "保存中…" : "添加 MCP 服务"}
          </button>
        </div>
      </div>
    </div>
  );
}
