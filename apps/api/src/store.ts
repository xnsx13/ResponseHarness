import type {
  ContextSettings,
  MemorySettings,
  MultiAgentTaskOptions
} from "@response-harness/core";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  AgentBudget,
  AgentConfig,
  ConfigCenterData,
  PromptConfig,
  SessionInfo,
  TaskEvent,
  TaskEventType,
  TaskInfo,
  ExtensionSettings,
  McpServerConfig,
  PluginConfigValue,
  PluginStateRecord,
  ToolConfigRecord,
  ToolPolicy,
  WorkflowConfig
} from "@response-harness/core";
import {
  DEFAULT_CONTEXT_SETTINGS,
  DEFAULT_MEMORY_SETTINGS,
  emptyConfigCenter,
  emptyExtensionSettings,
  normalizeContextSettings,
  normalizeExtensionSettings,
  normalizeMemorySettings
} from "@response-harness/core";

export interface ModelConfigRecord {
  id: string;
  label: string;
  kind: "openai-compatible" | "deepseek" | "mock";
  baseUrl: string;
  model: string;
  temperature: number;
  timeoutMs: number;
  enabled: boolean;
  capabilities: string[];
  maxRetries: number;
  topP?: number;
  maxOutputTokens?: number;
  isDefault: boolean;
  createdAt: number;
}

export interface StoreSettings {
  toolPolicy: ToolPolicy;
  /** Tool names auto-approved per workspace id (allow_always). */
  autoApproved: Record<string, string[]>;
  /** Stage 8 Memory settings (default disabled). */
  memory: MemorySettings;
  /** Stage 8 AR2 context budget settings. */
  context: ContextSettings;
}

export interface StoreData {
  version: 1;
  sessions: SessionInfo[];
  tasks: TaskInfo[];
  modelConfigs: ModelConfigRecord[];
  settings: StoreSettings;
  config: ConfigCenterData;
  extensions: ExtensionSettings;
}

function emptyData(): StoreData {
  return {
    version: 1,
    sessions: [],
    tasks: [],
    modelConfigs: [],
    settings: {
      toolPolicy: "ask",
      autoApproved: {},
      memory: { ...DEFAULT_MEMORY_SETTINGS },
      context: { ...DEFAULT_CONTEXT_SETTINGS }
    },
    config: emptyConfigCenter(),
    extensions: emptyExtensionSettings()
  };
}

function normalizeConfig(raw: unknown): ConfigCenterData {
  if (raw === null || typeof raw !== "object") return emptyConfigCenter();
  const candidate = raw as Partial<ConfigCenterData>;
  if (candidate.version !== 1) return emptyConfigCenter();
  return {
    version: 1,
    prompts: Array.isArray(candidate.prompts) ? candidate.prompts : [],
    agents: Array.isArray(candidate.agents) ? candidate.agents : [],
    tools: Array.isArray(candidate.tools) ? candidate.tools : [],
    workflows: Array.isArray(candidate.workflows) ? candidate.workflows : []
  };
}

export interface CreateTaskInput {
  sessionId: string;
  workspaceId: string;
  modelId: string | null;
  agentId?: string | null;
  prompt: string;
  budget: AgentBudget;
  taskKind?: "agent" | "workflow" | "multi_agent";
  memoryOptions?: { enabled: boolean };
  multiAgentOptions?: MultiAgentTaskOptions;
  workflowId?: string | null;
  workflowName?: string | null;
  workflowVersion?: number | null;
}

/**
 * File-backed persistence for a single local instance: `store.json` holds
 * sessions, task metadata, model configs and settings; task events are
 * appended to `events/<taskId>.jsonl` so they survive restarts and can be
 * replayed for SSE reconnection.
 */
export class Store {
  private data: StoreData = emptyData();
  private readonly storeFile: string;
  private readonly eventsDir: string;
  private readonly seqByTask = new Map<string, number>();
  private readonly appendChains = new Map<string, Promise<void>>();
  private saveChain: Promise<void> = Promise.resolve();
  private fresh = true;
  private recoveryNotice: string | null = null;
  private saveBlocked = false;

  constructor(private readonly dataDir: string) {
    this.storeFile = path.join(dataDir, "store.json");
    this.eventsDir = path.join(dataDir, "events");
  }

  /** True until a previously saved store has been loaded. */
  get isNew(): boolean {
    return this.fresh;
  }

  /** Human-readable description when a damaged store file was quarantined. */
  get notice(): string | null {
    return this.recoveryNotice;
  }

  /**
   * Copies a damaged store aside before the empty store overwrites it. If the
   * backup cannot be made, writes are blocked so the original file survives.
   */
  private async preserveDamagedStore(reason: string): Promise<void> {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = `${this.storeFile}.corrupt-${stamp}`;
    try {
      await fs.copyFile(this.storeFile, backup);
      this.recoveryNotice = `store.json ${reason}，已备份为 ${path.basename(backup)} 并重置为空数据。`;
      console.warn(`[harness] ${this.recoveryNotice}`);
    } catch (error) {
      this.fresh = false;
      this.saveBlocked = true;
      this.recoveryNotice = `store.json ${reason}，且无法创建备份；已阻止写入以保护原文件。`;
      console.warn(`[harness] ${this.recoveryNotice}`, error);
    }
  }

  async init(): Promise<void> {
    await fs.mkdir(this.eventsDir, { recursive: true });

    let raw: string | null = null;
    let lastError: unknown;
    for (let attempt = 0; attempt < 3 && raw === null; attempt += 1) {
      try {
        raw = await fs.readFile(this.storeFile, "utf8");
      } catch (error) {
        lastError = error;
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") return;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    if (raw === null) {
      const code = (lastError as NodeJS.ErrnoException | undefined)?.code;
      await this.preserveDamagedStore(`无法读取（${code ?? "unknown"}）`);
      return;
    }

    let parsed: StoreData;
    try {
      parsed = JSON.parse(raw) as StoreData;
    } catch {
      await this.preserveDamagedStore("不是有效的 JSON");
      return;
    }
    if (!parsed || parsed.version !== 1) {
      await this.preserveDamagedStore("版本不受支持");
      return;
    }

    this.fresh = false;
    this.data = {
      version: 1,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      modelConfigs: Array.isArray(parsed.modelConfigs)
        ? parsed.modelConfigs.map((model) => ({
            ...model,
            enabled: model.enabled ?? true,
            capabilities: Array.isArray(model.capabilities) ? model.capabilities : [],
            maxRetries: model.maxRetries ?? 0
          }))
        : [],
      settings: {
        toolPolicy: parsed.settings?.toolPolicy ?? "ask",
        autoApproved:
          parsed.settings?.autoApproved && typeof parsed.settings.autoApproved === "object"
            ? parsed.settings.autoApproved
            : {},
        memory: normalizeMemorySettings(parsed.settings?.memory),
        context: normalizeContextSettings(parsed.settings?.context)
      },
      config: normalizeConfig(parsed.config),
      extensions: normalizeExtensionSettings(parsed.extensions)
    };
    for (const task of this.data.tasks) {
      if (task.agentId === undefined) task.agentId = null;
      if (task.taskKind === undefined) task.taskKind = "agent";
      if (task.workflowId === undefined) task.workflowId = null;
      if (task.workflowName === undefined) task.workflowName = null;
      if (task.workflowVersion === undefined) task.workflowVersion = null;
      if (task.pauseRequested === undefined) task.pauseRequested = false;
      if (task.pausedAt === undefined) task.pausedAt = null;
      if (task.resumedAt === undefined) task.resumedAt = null;
    }
  }

  get settings(): StoreSettings {
    return this.data.settings;
  }

  async updateSettings(
    patch: Partial<Omit<StoreSettings, "memory" | "context">> & {
      memory?: Partial<MemorySettings>;
      context?: Partial<ContextSettings>;
    }
  ): Promise<StoreSettings> {
    this.data.settings = {
      ...this.data.settings,
      ...patch,
      memory: normalizeMemorySettings(
        patch.memory ? { ...this.data.settings.memory, ...patch.memory } : this.data.settings.memory
      ),
      context: normalizeContextSettings(
        patch.context
          ? { ...this.data.settings.context, ...patch.context }
          : this.data.settings.context
      )
    };
    await this.save();
    return this.data.settings;
  }

  save(): Promise<void> {
    if (this.saveBlocked) {
      return Promise.reject(
        new Error(this.recoveryNotice ?? "store.json 无法写入：原文件备份失败，已进入只读保护。")
      );
    }
    this.saveChain = this.saveChain.then(async () => {
      const temporary = `${this.storeFile}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(this.data, null, 2), {
        encoding: "utf8",
        mode: 0o600
      });
      await fs.rename(temporary, this.storeFile);
    });
    return this.saveChain;
  }

  /* Sessions */

  listSessions(): SessionInfo[] {
    return [...this.data.sessions].sort((left, right) => right.updatedAt - left.updatedAt);
  }

  getSession(id: string): SessionInfo | undefined {
    return this.data.sessions.find((session) => session.id === id);
  }

  createSession(input: {
    title: string;
    workspaceId: string;
    modelId: string | null;
  }): SessionInfo {
    const now = Date.now();
    const session: SessionInfo = {
      id: randomUUID(),
      title: input.title,
      workspaceId: input.workspaceId,
      modelId: input.modelId,
      createdAt: now,
      updatedAt: now
    };
    this.data.sessions.unshift(session);
    return session;
  }

  async touchSession(id: string, patch: Partial<SessionInfo> = {}): Promise<void> {
    const session = this.getSession(id);
    if (!session) return;
    Object.assign(session, patch, { updatedAt: Date.now() });
    await this.save();
  }

  async deleteSession(id: string): Promise<string[]> {
    const taskIds = this.data.tasks.filter((task) => task.sessionId === id).map((task) => task.id);
    this.data.sessions = this.data.sessions.filter((session) => session.id !== id);
    this.data.tasks = this.data.tasks.filter((task) => task.sessionId !== id);
    for (const taskId of taskIds) await this.deleteEvents(taskId);
    await this.save();
    return taskIds;
  }

  /* Tasks */

  createTask(input: CreateTaskInput): TaskInfo {
    const now = Date.now();
    const task: TaskInfo = {
      id: randomUUID(),
      sessionId: input.sessionId,
      workspaceId: input.workspaceId,
      modelId: input.modelId,
      agentId: input.agentId ?? null,
      taskKind: input.taskKind ?? "agent",
      ...(input.memoryOptions === undefined ? {} : { memoryOptions: input.memoryOptions }),
      ...(input.multiAgentOptions === undefined
        ? {}
        : { multiAgentOptions: input.multiAgentOptions }),
      workflowId: input.workflowId ?? null,
      workflowName: input.workflowName ?? null,
      workflowVersion: input.workflowVersion ?? null,
      prompt: input.prompt,
      state: "queued",
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
      budget: input.budget,
      lastSeq: 0,
      pauseRequested: false,
      pausedAt: null,
      resumedAt: null
    };
    this.data.tasks.push(task);
    return task;
  }

  getTask(id: string): TaskInfo | undefined {
    return this.data.tasks.find((task) => task.id === id);
  }

  listTasks(sessionId: string): TaskInfo[] {
    return this.data.tasks
      .filter((task) => task.sessionId === sessionId)
      .sort((left, right) => left.createdAt - right.createdAt);
  }

  listAllTasks(): TaskInfo[] {
    return [...this.data.tasks];
  }

  listWorkflowRuns(workflowId?: string): TaskInfo[] {
    return this.data.tasks
      .filter(
        (task) =>
          task.taskKind === "workflow" &&
          task.workflowId !== null &&
          task.workflowId !== undefined &&
          (workflowId === undefined || task.workflowId === workflowId)
      )
      .sort((left, right) => right.createdAt - left.createdAt);
  }

  async updateTask(id: string, patch: Partial<TaskInfo>): Promise<TaskInfo | undefined> {
    const task = this.getTask(id);
    if (!task) return undefined;
    Object.assign(task, patch, { updatedAt: Date.now() });
    await this.save();
    return task;
  }

  /* Events */

  private eventsFile(taskId: string): string {
    return path.join(this.eventsDir, `${taskId}.jsonl`);
  }

  readEvents(taskId: string, afterSeq = 0): TaskEvent[] {
    return this.readEventsSync(taskId, afterSeq);
  }

  private readEventsSync(taskId: string, afterSeq: number): TaskEvent[] {
    const file = this.eventsFile(taskId);
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      return [];
    }
    const events: TaskEvent[] = [];
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue;
      try {
        const event = JSON.parse(line) as TaskEvent;
        if (event.seq > afterSeq) events.push(event);
      } catch {
        // Ignore a partially written trailing line.
      }
    }
    return events;
  }

  lastSeq(taskId: string): number {
    const cached = this.seqByTask.get(taskId);
    if (cached !== undefined) return cached;
    const events = this.readEventsSync(taskId, 0);
    const last = events.length > 0 ? (events[events.length - 1]?.seq ?? 0) : 0;
    this.seqByTask.set(taskId, last);
    return last;
  }

  appendEvent(
    taskId: string,
    type: TaskEventType,
    payload: Record<string, unknown>
  ): Promise<TaskEvent> {
    const previous = this.appendChains.get(taskId) ?? Promise.resolve();
    const next = previous.then(async () => {
      const seq = this.lastSeq(taskId) + 1;
      const event: TaskEvent = { taskId, seq, type, ts: Date.now(), payload };
      this.seqByTask.set(taskId, seq);
      await fs.appendFile(this.eventsFile(taskId), `${JSON.stringify(event)}\n`, "utf8");
      const task = this.getTask(taskId);
      if (task) task.lastSeq = seq;
      return event;
    });
    this.appendChains.set(
      taskId,
      next.then(
        () => undefined,
        () => undefined
      )
    );
    return next;
  }

  async deleteEvents(taskId: string): Promise<void> {
    this.seqByTask.delete(taskId);
    this.appendChains.delete(taskId);
    await fs.rm(this.eventsFile(taskId), { force: true });
  }

  /* Model configs */

  listModelConfigs(): ModelConfigRecord[] {
    return [...this.data.modelConfigs].sort((left, right) => left.createdAt - right.createdAt);
  }

  getModelConfig(id: string): ModelConfigRecord | undefined {
    return this.data.modelConfigs.find((config) => config.id === id);
  }

  async addModelConfig(record: ModelConfigRecord): Promise<ModelConfigRecord> {
    if (record.isDefault) {
      for (const config of this.data.modelConfigs) config.isDefault = false;
    }
    this.data.modelConfigs.push(record);
    await this.save();
    return record;
  }

  async updateModelConfig(
    id: string,
    patch: Partial<ModelConfigRecord>
  ): Promise<ModelConfigRecord | undefined> {
    const config = this.getModelConfig(id);
    if (!config) return undefined;
    if (patch.isDefault) {
      for (const other of this.data.modelConfigs) other.isDefault = false;
    }
    Object.assign(config, patch);
    await this.save();
    return config;
  }

  async removeModelConfig(id: string): Promise<boolean> {
    const before = this.data.modelConfigs.length;
    this.data.modelConfigs = this.data.modelConfigs.filter((config) => config.id !== id);
    if (this.data.modelConfigs.length === before) return false;
    await this.save();
    return true;
  }
  /* Stage 3 extension settings */

  get extensionSettings(): ExtensionSettings {
    return this.data.extensions;
  }

  async setSkillEnabled(name: string, enabled: boolean): Promise<void> {
    this.data.extensions.skills = { ...this.data.extensions.skills, [name]: enabled };
    await this.save();
  }

  async setPluginEnabled(id: string, enabled: boolean): Promise<void> {
    this.data.extensions.plugins = { ...this.data.extensions.plugins, [id]: enabled };
    await this.save();
  }

  async clearPluginEnabled(id: string): Promise<void> {
    const next = { ...this.data.extensions.plugins };
    delete next[id];
    this.data.extensions.plugins = next;
    await this.save();
  }

  async setPluginConfig(id: string, values: Record<string, PluginConfigValue>): Promise<void> {
    const next = { ...this.data.extensions.pluginConfigs };
    if (Object.keys(values).length === 0) delete next[id];
    else next[id] = { ...values };
    this.data.extensions.pluginConfigs = next;
    await this.save();
  }

  async setPluginState(id: string, state: PluginStateRecord | undefined): Promise<void> {
    const next = { ...this.data.extensions.pluginStates };
    if (state === undefined) delete next[id];
    else next[id] = state;
    this.data.extensions.pluginStates = next;
    await this.save();
  }

  async upsertMcpServer(config: McpServerConfig): Promise<void> {
    const index = this.data.extensions.mcpServers.findIndex((item) => item.id === config.id);
    if (index >= 0) this.data.extensions.mcpServers[index] = { ...config, args: [...config.args] };
    else this.data.extensions.mcpServers.push({ ...config, args: [...config.args] });
    await this.save();
  }

  async removeMcpServer(id: string): Promise<boolean> {
    const before = this.data.extensions.mcpServers.length;
    this.data.extensions.mcpServers = this.data.extensions.mcpServers.filter(
      (item) => item.id !== id
    );
    if (this.data.extensions.mcpServers.length === before) return false;
    await this.save();
    return true;
  }

  /* Stage 1 configuration center */

  get config(): ConfigCenterData {
    return this.data.config;
  }

  listPrompts(): PromptConfig[] {
    return [...this.data.config.prompts].sort((left, right) => left.createdAt - right.createdAt);
  }

  getPrompt(id: string): PromptConfig | undefined {
    return this.data.config.prompts.find((prompt) => prompt.id === id);
  }

  async addPrompt(prompt: PromptConfig): Promise<PromptConfig> {
    if (prompt.isDefault) {
      for (const other of this.data.config.prompts) other.isDefault = false;
    }
    this.data.config.prompts.push(prompt);
    await this.save();
    return prompt;
  }

  async updatePrompt(id: string, prompt: PromptConfig): Promise<PromptConfig | undefined> {
    const index = this.data.config.prompts.findIndex((item) => item.id === id);
    if (index < 0) return undefined;
    if (prompt.isDefault) {
      for (const other of this.data.config.prompts) {
        if (other.id !== id) other.isDefault = false;
      }
    }
    this.data.config.prompts[index] = prompt;
    await this.save();
    return prompt;
  }

  async removePrompt(id: string): Promise<boolean> {
    const before = this.data.config.prompts.length;
    this.data.config.prompts = this.data.config.prompts.filter((prompt) => prompt.id !== id);
    if (this.data.config.prompts.length === before) return false;
    await this.save();
    return true;
  }

  listAgents(): AgentConfig[] {
    return [...this.data.config.agents].sort((left, right) => left.createdAt - right.createdAt);
  }

  getAgent(id: string): AgentConfig | undefined {
    return this.data.config.agents.find((agent) => agent.id === id);
  }

  async addAgent(agent: AgentConfig): Promise<AgentConfig> {
    if (agent.isDefault) {
      for (const other of this.data.config.agents) other.isDefault = false;
    }
    this.data.config.agents.push(agent);
    await this.save();
    return agent;
  }

  async updateAgent(id: string, agent: AgentConfig): Promise<AgentConfig | undefined> {
    const index = this.data.config.agents.findIndex((item) => item.id === id);
    if (index < 0) return undefined;
    if (agent.isDefault) {
      for (const other of this.data.config.agents) {
        if (other.id !== id) other.isDefault = false;
      }
    }
    this.data.config.agents[index] = agent;
    await this.save();
    return agent;
  }

  async removeAgent(id: string): Promise<boolean> {
    const before = this.data.config.agents.length;
    this.data.config.agents = this.data.config.agents.filter((agent) => agent.id !== id);
    if (this.data.config.agents.length === before) return false;
    await this.save();
    return true;
  }

  listToolConfigs(): ToolConfigRecord[] {
    return [...this.data.config.tools].sort((left, right) => left.name.localeCompare(right.name));
  }

  getToolConfig(name: string): ToolConfigRecord | undefined {
    return this.data.config.tools.find((tool) => tool.name === name);
  }

  async upsertToolConfig(tool: ToolConfigRecord): Promise<ToolConfigRecord> {
    const index = this.data.config.tools.findIndex((item) => item.name === tool.name);
    if (index >= 0) this.data.config.tools[index] = tool;
    else this.data.config.tools.push(tool);
    await this.save();
    return tool;
  }

  listWorkflows(): WorkflowConfig[] {
    return [...this.data.config.workflows].sort((left, right) => left.createdAt - right.createdAt);
  }

  getWorkflow(id: string): WorkflowConfig | undefined {
    return this.data.config.workflows.find((workflow) => workflow.id === id);
  }

  async addWorkflow(workflow: WorkflowConfig): Promise<WorkflowConfig> {
    this.data.config.workflows.push(workflow);
    await this.save();
    return workflow;
  }

  async updateWorkflow(id: string, workflow: WorkflowConfig): Promise<WorkflowConfig | undefined> {
    const index = this.data.config.workflows.findIndex((item) => item.id === id);
    if (index < 0) return undefined;
    this.data.config.workflows[index] = workflow;
    await this.save();
    return workflow;
  }

  async removeWorkflow(id: string): Promise<boolean> {
    const before = this.data.config.workflows.length;
    this.data.config.workflows = this.data.config.workflows.filter(
      (workflow) => workflow.id !== id
    );
    if (this.data.config.workflows.length === before) return false;
    await this.save();
    return true;
  }
}
