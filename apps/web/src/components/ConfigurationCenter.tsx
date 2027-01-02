import { useEffect, useState } from "react";
import type {
  AgentConfig,
  ConfigSnapshot,
  ExtensionSnapshot,
  McpServerInput,
  McpServerUpdateInput,
  McpServerView,
  PluginDetail,
  PluginStatus,
  PromptConfig,
  RiskLevel,
  ToolConfigView,
  WorkflowConfig,
  WorkflowConfigInput,
  WorkflowFailurePolicy,
  WorkflowMode,
  WorkflowRunSummary
} from "@response-harness/core";
import { api } from "../api/client";
import { describeError } from "../state/store";
import { toast } from "../lib/toast";
import {
  WORKFLOW_FAILURE_POLICY_LABELS,
  WORKFLOW_MODE_LABELS,
  WORKFLOW_RUN_STATE_LABELS
} from "../lib/workflow";
import { Icon } from "./Icons";
import { MemorySection } from "./MemorySection";

type Tab = "prompts" | "agents" | "tools" | "workflows" | "extensions" | "memory";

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
  mode: WorkflowMode;
  failurePolicy: WorkflowFailurePolicy;
  maxConcurrency: string;
  requiredSteps: string;
  optimizerStepId: string;
  evaluatorStepId: string;
  maxIterations: string;
  passContains: string;
  steps: string;
}

const WORKFLOW_MODE_VALUES: WorkflowMode[] = [
  "chain",
  "parallel",
  "routing",
  "orchestrator_workers",
  "evaluator_optimizer"
];

const WORKFLOW_FAILURE_VALUES: WorkflowFailurePolicy[] = ["fail_fast", "continue"];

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
  mode: "chain",
  failurePolicy: "fail_fast",
  maxConcurrency: "",
  requiredSteps: "",
  optimizerStepId: "",
  evaluatorStepId: "",
  maxIterations: "3",
  passContains: "PASS",
  steps: JSON.stringify(
    [
      {
        id: "prepare",
        name: "Prepare input",
        kind: "deterministic",
        template: "{{input}}",
        dependsOn: []
      },
      {
        id: "work",
        name: "Work on task",
        kind: "agent",
        instruction: "Use the prepared input:\n{{steps.prepare.output}}",
        dependsOn: ["prepare"]
      }
    ],
    null,
    2
  )
};

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "prompts", label: "Prompt" },
  { id: "agents", label: "Agent" },
  { id: "tools", label: "Tool" },
  { id: "workflows", label: "Workflow" },
  { id: "extensions", label: "扩展" },
  { id: "memory", label: "记忆" }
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
 * Configuration management for prompts, agents, tools, workflows and extensions.
 * Agent presets can also be referenced by multi-agent role definitions
 * (`role.agentId`) to supply default model, prompt and tool allowlists.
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
        仍由独立密钥存储保存， 不会出现在任何配置响应中。Workflow
        支持串行链、受控并行、条件路由、编排者-工作者与评估-优化循环，可按步骤执行并在任务中暂停、恢复或取消；不实现多
        Agent 协作。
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
      ) : tab === "memory" ? (
        <MemorySection workspaceId={workspaceId} />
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
  const [runsFor, setRunsFor] = useState<string | null>(null);
  const [runs, setRuns] = useState<WorkflowRunSummary[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);

  const start = (workflow?: WorkflowConfig) => {
    setForm(
      workflow
        ? {
            name: workflow.name,
            description: workflow.description,
            version: String(workflow.version),
            enabled: workflow.enabled,
            mode: workflow.mode ?? "chain",
            failurePolicy: workflow.failurePolicy ?? "fail_fast",
            maxConcurrency:
              workflow.maxConcurrency === undefined ? "" : String(workflow.maxConcurrency),
            requiredSteps: (workflow.requiredSteps ?? []).join(", "),
            optimizerStepId: workflow.loop?.optimizerStepId ?? "",
            evaluatorStepId: workflow.loop?.evaluatorStepId ?? "",
            maxIterations: String(workflow.loop?.maxIterations ?? 3),
            passContains: workflow.loop?.passContains ?? "PASS",
            steps: JSON.stringify(workflow.steps, null, 2)
          }
        : EMPTY_WORKFLOW
    );
    setEditingId(workflow?.id ?? "new");
    setError(null);
  };

  const loadRuns = async (workflowId: string) => {
    setRunsFor(workflowId);
    setRunsLoading(true);
    try {
      const response = await api.workflowRuns(workflowId);
      setRuns(response.runs);
    } catch (loadError) {
      toast(`运行历史加载失败：${describeError(loadError)}`);
      setRuns([]);
    } finally {
      setRunsLoading(false);
    }
  };

  const toggleRuns = (workflow: WorkflowConfig) => {
    if (runsFor === workflow.id) {
      setRunsFor(null);
      return;
    }
    void loadRuns(workflow.id);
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
      const requiredSteps = form.requiredSteps
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== "");
      const body: WorkflowConfigInput = {
        name: form.name.trim(),
        description: form.description.trim(),
        version: Number(form.version) || 1,
        enabled: form.enabled,
        mode: form.mode,
        failurePolicy: form.failurePolicy,
        ...(form.maxConcurrency.trim() === ""
          ? editingId === "new"
            ? {}
            : { maxConcurrency: null }
          : { maxConcurrency: Number(form.maxConcurrency) }),
        ...(requiredSteps.length === 0
          ? editingId === "new"
            ? {}
            : { requiredSteps: null }
          : { requiredSteps }),
        ...(form.mode === "evaluator_optimizer"
          ? {
              loop: {
                optimizerStepId: form.optimizerStepId.trim(),
                evaluatorStepId: form.evaluatorStepId.trim(),
                maxIterations: Number(form.maxIterations) || 3,
                passContains: form.passContains.trim() || "PASS"
              }
            }
          : editingId === "new"
            ? {}
            : { loop: null }),
        steps: steps as WorkflowConfigInput["steps"]
      };
      if (editingId === "new") await api.createWorkflow(body);
      else if (editingId) await api.updateWorkflow(editingId, body);
      setEditingId(null);
      await refresh();
      if (runsFor !== null) void loadRuns(runsFor);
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
      if (runsFor === workflow.id) setRunsFor(null);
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
        步骤可复用 Agent（复用统一工具权限、审批、预算与事件日志）或使用确定性模板 （0
        次模型调用），模板变量支持 {"{{input}}"}、{"{{feedback}}"}、{"{{steps.<id>.output}}"} 与{" "}
        {"{{steps.<id>.status}}"}；路由与失败策略决策、循环轮次和汇总结果会写入任务事件与检查点。
      </p>
      <ul className="config-list">
        {snapshot.workflows.map((workflow) => (
          <li key={workflow.id} className="config-item workflow-config-item">
            <div className="config-item-row">
              <div>
                <strong>{workflow.name}</strong> <span className="chip">v{workflow.version}</span>
                <span className="chip">{WORKFLOW_MODE_LABELS[workflow.mode ?? "chain"]}</span>
                <span className="chip">
                  {WORKFLOW_FAILURE_POLICY_LABELS[workflow.failurePolicy ?? "fail_fast"]}
                </span>
                {!workflow.enabled ? <span className="chip">已禁用</span> : null}
                <div className="model-meta">
                  {workflow.steps.length} 个步骤 · 并发上限 {workflow.maxConcurrency ?? "默认"} ·{" "}
                  {workflow.description || "无描述"}
                </div>
              </div>
              <div className="model-actions">
                <button type="button" className="button" onClick={() => toggleRuns(workflow)}>
                  {runsFor === workflow.id ? "收起运行" : "历史运行"}
                </button>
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
            </div>
            {runsFor === workflow.id ? (
              <div className="workflow-runs">
                {runsLoading ? (
                  <p className="workflow-runs-empty">加载运行历史…</p>
                ) : runs.length === 0 ? (
                  <p className="workflow-runs-empty">暂无运行记录。</p>
                ) : (
                  <ul>
                    {runs.map((run) => (
                      <li key={run.taskId} className="workflow-run-item">
                        <time>{new Date(run.createdAt).toLocaleString()}</time>
                        <span className="chip">{WORKFLOW_MODE_LABELS[run.mode]}</span>
                        <span>{WORKFLOW_RUN_STATE_LABELS[run.state] ?? run.state}</span>
                        <span>
                          {run.stepsCompleted}/{run.stepsTotal} 步
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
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
          <div className="field-row">
            <label className="field">
              <span>执行模式</span>
              <select
                value={form.mode}
                onChange={(event) => setForm({ ...form, mode: event.target.value as WorkflowMode })}
              >
                {WORKFLOW_MODE_VALUES.map((mode) => (
                  <option key={mode} value={mode}>
                    {WORKFLOW_MODE_LABELS[mode]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>失败策略</span>
              <select
                value={form.failurePolicy}
                onChange={(event) =>
                  setForm({
                    ...form,
                    failurePolicy: event.target.value as WorkflowFailurePolicy
                  })
                }
              >
                {WORKFLOW_FAILURE_VALUES.map((policy) => (
                  <option key={policy} value={policy}>
                    {WORKFLOW_FAILURE_POLICY_LABELS[policy]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="field-row">
            <label className="field">
              <span>并发上限（留空使用模式默认值）</span>
              <input
                value={form.maxConcurrency}
                inputMode="numeric"
                placeholder="1-8"
                onChange={(event) => setForm({ ...form, maxConcurrency: event.target.value })}
              />
            </label>
            <label className="field">
              <span>必选步骤（逗号分隔，留空表示全部）</span>
              <input
                value={form.requiredSteps}
                onChange={(event) => setForm({ ...form, requiredSteps: event.target.value })}
              />
            </label>
          </div>
          {form.mode === "evaluator_optimizer" ? (
            <>
              <div className="field-row">
                <label className="field">
                  <span>优化者步骤 ID</span>
                  <input
                    value={form.optimizerStepId}
                    onChange={(event) => setForm({ ...form, optimizerStepId: event.target.value })}
                  />
                </label>
                <label className="field">
                  <span>评估者步骤 ID</span>
                  <input
                    value={form.evaluatorStepId}
                    onChange={(event) => setForm({ ...form, evaluatorStepId: event.target.value })}
                  />
                </label>
              </div>
              <div className="field-row">
                <label className="field">
                  <span>最大迭代次数（1-10）</span>
                  <input
                    value={form.maxIterations}
                    inputMode="numeric"
                    onChange={(event) => setForm({ ...form, maxIterations: event.target.value })}
                  />
                </label>
                <label className="field">
                  <span>通过关键字</span>
                  <input
                    value={form.passContains}
                    onChange={(event) => setForm({ ...form, passContains: event.target.value })}
                  />
                </label>
              </div>
            </>
          ) : null}
          <label className="field">
            <span>
              步骤
              JSON（id、name、kind、instruction、template、role、when、dependsOn、maxRetries、timeoutMs、maxSteps、agentId、promptId、modelId）
            </span>
            <textarea
              rows={12}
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
  transport: "stdio" | "streamable-http" | "sse";
  command: string;
  args: string;
  url: string;
  authType: "none" | "bearer" | "oauth-client-credentials";
  authToken: string;
  clearAuthToken: boolean;
  oauthTokenUrl: string;
  oauthClientId: string;
  oauthScope: string;
  allowPrivate: boolean;
  allowedHosts: string;
  maxResultChars: string;
  enabled: boolean;
  timeoutMs: string;
}

const EMPTY_MCP: McpForm = {
  id: "",
  name: "",
  transport: "stdio",
  command: "",
  args: "[]",
  url: "",
  authType: "none",
  authToken: "",
  clearAuthToken: false,
  oauthTokenUrl: "",
  oauthClientId: "",
  oauthScope: "",
  allowPrivate: false,
  allowedHosts: "",
  maxResultChars: "524288",
  enabled: true,
  timeoutMs: "30000"
};

function mcpFormFromView(server: McpServerView): McpForm {
  const auth = server.auth ?? { type: "none" };
  return {
    id: server.id,
    name: server.name,
    transport: server.transport ?? "stdio",
    command: server.command,
    args: JSON.stringify(server.args),
    url: server.url ?? "",
    authType: auth.type,
    authToken: "",
    clearAuthToken: false,
    oauthTokenUrl: auth.type === "oauth-client-credentials" ? auth.tokenUrl : "",
    oauthClientId: auth.type === "oauth-client-credentials" ? auth.clientId : "",
    oauthScope: auth.type === "oauth-client-credentials" ? (auth.scope ?? "") : "",
    allowPrivate: server.network?.allowPrivate === true,
    allowedHosts: (server.network?.allowedHosts ?? []).join(", "),
    maxResultChars: String(server.maxResultChars ?? 524_288),
    enabled: server.enabled,
    timeoutMs: String(server.timeoutMs)
  };
}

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
  const [editingMcpId, setEditingMcpId] = useState<string | null>(null);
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
      setSnapshot(await api.updateMcpServer(server.id, { enabled }));
      toast(`MCP 服务 ${server.id} 已${enabled ? "启用" : "禁用"}`);
    } catch (toggleError) {
      toast(`更新 MCP 服务失败：${describeError(toggleError)}`);
    } finally {
      setBusy(null);
    }
  };

  const reconnectServer = async (server: McpServerView): Promise<void> => {
    setBusy(`mcp:${server.id}`);
    try {
      setSnapshot(await api.reconnectMcpServer(server.id));
      toast(`MCP 服务 ${server.id} 已重连`);
    } catch (reconnectError) {
      toast(`MCP 重连失败：${describeError(reconnectError)}`);
    } finally {
      setBusy(null);
    }
  };

  const healthServer = async (server: McpServerView): Promise<void> => {
    setBusy(`mcp:${server.id}`);
    try {
      setSnapshot(await api.checkMcpServerHealth(server.id));
      toast(`MCP 服务 ${server.id} 健康检查已完成`);
    } catch (healthError) {
      toast(`健康检查失败：${describeError(healthError)}`);
    } finally {
      setBusy(null);
    }
  };

  const removeServer = async (server: McpServerView): Promise<void> => {
    if (!window.confirm(`删除 MCP 服务「${server.id}」？`)) return;
    setBusy(`mcp:${server.id}`);
    try {
      setSnapshot(await api.deleteMcpServer(server.id));
      if (editingMcpId === server.id) {
        setEditingMcpId(null);
        setForm(EMPTY_MCP);
      }
      toast("MCP 服务已删除");
    } catch (removeError) {
      toast(`删除 MCP 服务失败：${describeError(removeError)}`);
    } finally {
      setBusy(null);
    }
  };

  const buildMcpPayload = ():
    { ok: true; value: McpServerInput & McpServerUpdateInput } | { ok: false; message: string } => {
    if (!form.name.trim()) return { ok: false, message: "名称不能为空。" };
    const timeoutMs = Number(form.timeoutMs);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) {
      return { ok: false, message: "超时必须是 100 到 120000 之间的整数（毫秒）。" };
    }
    const maxResultChars = Number(form.maxResultChars);
    if (!Number.isInteger(maxResultChars) || maxResultChars < 1024 || maxResultChars > 524288) {
      return { ok: false, message: "结果上限必须是 1024 到 524288 之间的整数（字符）。" };
    }

    let args: string[] = [];
    if (form.transport === "stdio") {
      if (!form.command.trim()) return { ok: false, message: "本地 stdio 模式命令不能为空。" };
      try {
        const parsed: unknown = JSON.parse(form.args.trim() === "" ? "[]" : form.args);
        if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
          throw new Error("args must be an array of strings");
        }
        args = parsed as string[];
      } catch {
        return { ok: false, message: '参数必须是 JSON 字符串数组，例如 ["server.js"]。' };
      }
    } else {
      if (!form.url.trim()) return { ok: false, message: "远程 MCP 必须填写 URL。" };
      try {
        const parsedUrl = new URL(form.url.trim());
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:")
          throw new Error("scheme");
      } catch {
        return {
          ok: false,
          message: "远程 MCP URL 必须是合法的 http(s) 地址（非回环地址强制 https）。"
        };
      }
    }

    if (form.authType !== "none" && form.transport === "stdio") {
      return { ok: false, message: "Bearer / OAuth 认证仅适用于远程 HTTP/SSE MCP。" };
    }
    if (form.authType === "oauth-client-credentials") {
      if (!form.oauthTokenUrl.trim() || !form.oauthClientId.trim()) {
        return { ok: false, message: "OAuth Client Credentials 必须填写 Token URL 和 Client ID。" };
      }
    }

    const allowedHosts = form.allowedHosts
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter((item) => item !== "");
    const network =
      form.allowPrivate || allowedHosts.length > 0
        ? {
            ...(form.allowPrivate ? { allowPrivate: true } : {}),
            ...(allowedHosts.length > 0 ? { allowedHosts } : {})
          }
        : undefined;

    const auth: McpServerInput["auth"] =
      form.transport === "stdio" || form.authType === "none"
        ? { type: "none" }
        : form.authType === "bearer"
          ? { type: "bearer" }
          : {
              type: "oauth-client-credentials",
              tokenUrl: form.oauthTokenUrl.trim(),
              clientId: form.oauthClientId.trim(),
              ...(form.oauthScope.trim() ? { scope: form.oauthScope.trim() } : {})
            };

    const authToken =
      form.clearAuthToken || form.authType === "none"
        ? null
        : form.authToken.trim() !== ""
          ? form.authToken.trim()
          : undefined;

    const value: McpServerInput & McpServerUpdateInput = {
      name: form.name.trim(),
      transport: form.transport,
      command: form.transport === "stdio" ? form.command.trim() : undefined,
      args: form.transport === "stdio" ? args : undefined,
      url: form.transport === "stdio" ? undefined : form.url.trim(),
      auth,
      authToken,
      network,
      maxResultChars,
      enabled: form.enabled,
      timeoutMs
    };
    return { ok: true, value };
  };

  const saveServer = async () => {
    const built = buildMcpPayload();
    if (!built.ok) {
      setFormError(built.message);
      return;
    }
    setSaving(true);
    try {
      if (editingMcpId) {
        const next = await api.updateMcpServer(editingMcpId, built.value);
        setSnapshot(next);
        toast("MCP 服务已更新");
      } else {
        const next = await api.createMcpServer({
          ...built.value,
          ...(form.id.trim() === "" ? {} : { id: form.id.trim() })
        });
        setSnapshot(next);
        toast("MCP 服务已添加");
      }
      setEditingMcpId(null);
      setForm(EMPTY_MCP);
      setFormError(null);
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
      <p className="settings-note">
        安全提示：MCP 不是安全沙箱。所有 MCP 工具（含宣称只读的工具）以及 resource_read、prompt_get
        均固定为 L2
        风险并需审批，返回内容一律作为不可信外部数据处理，不会自动注入系统提示词或提升权限。
      </p>
      {snapshot.mcpServers.length === 0 ? (
        <p className="settings-note">
          尚未配置 MCP 服务。可添加本地 stdio 或远程 Streamable HTTP / SSE MCP server。
        </p>
      ) : (
        <ul className="config-list">
          {snapshot.mcpServers.map((server) => {
            const transport = server.transport ?? "stdio";
            return (
              <li key={server.id} className="config-item">
                <div>
                  <strong>{server.name}</strong> <span className="chip">{server.id}</span>
                  <span className="chip">{MCP_STATUS_LABELS[server.status]}</span>
                  <span className="chip">{transport}</span>
                  <span className="chip">认证 {server.auth?.type ?? "none"}</span>
                  {(server.auth?.type ?? "none") !== "none" ? (
                    <span className="chip">
                      {server.hasAuthToken ? "密钥已保存" : "未保存密钥"}
                    </span>
                  ) : null}
                  {server.serverInfo ? (
                    <span className="chip">
                      {server.serverInfo.name} {server.serverInfo.version}
                    </span>
                  ) : null}
                  <div className="model-meta">
                    {transport === "stdio"
                      ? `${server.command} ${server.args.join(" ")}`
                      : (server.url ?? "")}{" "}
                    · 超时 {server.timeoutMs} ms · 结果上限 {server.maxResultChars ?? 524288} 字符
                  </div>
                  <div className="model-meta">
                    重连 {server.reconnectCount} 次 · 调用 {server.toolCallCount} 次 / 错误{" "}
                    {server.toolErrorCount} 次
                    {server.lastHealthCheckAt
                      ? ` · 上次健康检查 ${new Date(server.lastHealthCheckAt).toLocaleTimeString()}`
                      : ""}
                  </div>
                  {server.error ? <div className="form-error">{server.error}</div> : null}
                  <div className="model-meta">
                    工具：
                    {server.tools.length > 0
                      ? server.tools.map((tool) => `${tool.name} [${tool.riskLevel}]`).join(", ")
                      : "无"}
                  </div>
                  <div className="model-meta">
                    资源 {server.resources.length} 个 · 提示模板 {server.prompts.length} 个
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
                    className="button"
                    disabled={busy === `mcp:${server.id}` || !server.enabled}
                    onClick={() => void reconnectServer(server)}
                  >
                    重连
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={busy === `mcp:${server.id}` || !server.enabled}
                    onClick={() => void healthServer(server)}
                  >
                    健康检查
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={busy === `mcp:${server.id}`}
                    onClick={() => {
                      setEditingMcpId(server.id);
                      setForm(mcpFormFromView(server));
                      setFormError(null);
                    }}
                  >
                    编辑
                  </button>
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
            );
          })}
        </ul>
      )}

      <h4>{editingMcpId ? `编辑 MCP 服务（${editingMcpId}）` : "添加 MCP 服务"}</h4>
      <div className="config-form">
        <div className="field-row">
          {!editingMcpId ? (
            <label className="field">
              <span>ID（可选，小写字母/数字/_/-）</span>
              <input
                value={form.id}
                onChange={(event) => setForm({ ...form, id: event.target.value })}
                placeholder="留空自动生成"
              />
            </label>
          ) : null}
          <label className="field">
            <span>名称</span>
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Local MCP"
            />
          </label>
          <label className="field">
            <span>传输方式</span>
            <select
              value={form.transport}
              onChange={(event) =>
                setForm({
                  ...form,
                  transport: event.target.value as McpForm["transport"],
                  authType: event.target.value === "stdio" ? "none" : form.authType
                })
              }
            >
              <option value="stdio">stdio（本地子进程）</option>
              <option value="streamable-http">Streamable HTTP（远程）</option>
              <option value="sse">HTTP + SSE（旧版远程）</option>
            </select>
          </label>
        </div>
        {form.transport === "stdio" ? (
          <>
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
          </>
        ) : (
          <>
            <label className="field">
              <span>远程 URL（非回环地址强制 https；内网地址默认拦截）</span>
              <input
                value={form.url}
                onChange={(event) => setForm({ ...form, url: event.target.value })}
                placeholder="https://mcp.example.com/mcp"
              />
            </label>
            <div className="field-row">
              <label className="field">
                <span>认证方式</span>
                <select
                  value={form.authType}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      authType: event.target.value as McpForm["authType"],
                      clearAuthToken: false
                    })
                  }
                >
                  <option value="none">无认证</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="oauth-client-credentials">OAuth Client Credentials</option>
                </select>
              </label>
              {form.authType !== "none" ? (
                <label className="field">
                  <span>
                    {form.authType === "bearer" ? "Bearer Token" : "Client Secret"}
                    {editingMcpId
                      ? "（留空保持不变，密钥存于本机 KeyStore）"
                      : "（存于本机 KeyStore）"}
                  </span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={form.authToken}
                    onChange={(event) =>
                      setForm({ ...form, authToken: event.target.value, clearAuthToken: false })
                    }
                    placeholder="留空不修改"
                  />
                </label>
              ) : null}
            </div>
            {form.authType === "oauth-client-credentials" ? (
              <div className="field-row">
                <label className="field">
                  <span>Token URL</span>
                  <input
                    value={form.oauthTokenUrl}
                    onChange={(event) => setForm({ ...form, oauthTokenUrl: event.target.value })}
                    placeholder="https://auth.example.com/oauth/token"
                  />
                </label>
                <label className="field">
                  <span>Client ID</span>
                  <input
                    value={form.oauthClientId}
                    onChange={(event) => setForm({ ...form, oauthClientId: event.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Scope（可选）</span>
                  <input
                    value={form.oauthScope}
                    onChange={(event) => setForm({ ...form, oauthScope: event.target.value })}
                  />
                </label>
              </div>
            ) : null}
            {form.authType !== "none" ? (
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={form.clearAuthToken}
                  onChange={(event) =>
                    setForm({ ...form, clearAuthToken: event.target.checked, authToken: "" })
                  }
                />
                <span>保存时清除已存密钥（Token / Secret）</span>
              </label>
            ) : null}
            <div className="field-row">
              <label className="field">
                <span>允许的主机白名单（逗号分隔，支持 *.example.com，可选）</span>
                <input
                  value={form.allowedHosts}
                  onChange={(event) => setForm({ ...form, allowedHosts: event.target.value })}
                  placeholder="mcp.example.com, *.trusted.example.com"
                />
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={form.allowPrivate}
                  onChange={(event) => setForm({ ...form, allowPrivate: event.target.checked })}
                />
                <span>允许内网私网 IP（元数据/链路本地地址仍禁止）</span>
              </label>
            </div>
          </>
        )}
        <div className="field-row">
          <label className="field">
            <span>工具超时（毫秒）</span>
            <input
              value={form.timeoutMs}
              onChange={(event) => setForm({ ...form, timeoutMs: event.target.value })}
            />
          </label>
          <label className="field">
            <span>单次结果字符上限</span>
            <input
              value={form.maxResultChars}
              onChange={(event) => setForm({ ...form, maxResultChars: event.target.value })}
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
            onClick={() => void saveServer()}
          >
            {saving ? "保存中…" : editingMcpId ? "保存修改" : "添加 MCP 服务"}
          </button>
          {editingMcpId ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                setEditingMcpId(null);
                setForm(EMPTY_MCP);
                setFormError(null);
              }}
            >
              取消编辑
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
