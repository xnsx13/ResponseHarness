import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  DEFAULT_AGENT_DESCRIPTION,
  DEFAULT_AGENT_NAME,
  DEFAULT_PROMPT_DESCRIPTION,
  DEFAULT_PROMPT_NAME,
  DEFAULT_PROMPT_TEMPLATE,
  agentConfigInputSchema,
  effectiveRisk,
  extractPromptVariables,
  promptConfigInputSchema,
  renderPromptTemplate,
  riskRank,
  validatePromptTemplate,
  validateWorkflowDefinition,
  workflowConfigInputSchema,
  effectiveWorkflowSettings,
  normalizeWorkflowStep,
  type AgentConfig,
  type AgentConfigInput,
  type ConfigSection,
  type ConfigSnapshot,
  type ConfigValidationIssue,
  type ConfigValidationResult,
  type EffectiveWorkflowSettings,
  type PromptConfig,
  type PromptConfigInput,
  type PromptVariable,
  type ProviderDescriptor,
  type ToolConfigInput,
  type ToolConfigRecord,
  type ToolConfigView,
  type ToolExample,
  type ToolOrigin,
  type WorkflowConfig,
  type WorkflowConfigInput,
  type WorkflowStep
} from "@response-harness/core";
import {
  HarnessError,
  ToolRegistry,
  type RegisteredTool,
  type RiskLevel
} from "@response-harness/core";
import { createCommandTool, createGitTools, createWorkspaceTools } from "@response-harness/tools";
import type { ModelRegistry } from "./models.js";
import { MEMORY_TOOL_CATALOG_DESCRIPTORS } from "./runtime/memory-tools.js";
import type { ApiSettings } from "./settings.js";
import type { Store } from "./store.js";

export interface ToolCatalogEntry {
  name: string;
  description: string;
  riskLevel: RiskLevel;
  parameters: Record<string, unknown>;
  origin: ToolOrigin;
  namespace?: string;
  category?: string;
  examples?: ToolExample[];
}

/** Tool metadata contributed by extension sources (skill/plugin/MCP). */
export interface ContributedToolDescriptor {
  name: string;
  description: string;
  riskLevel: RiskLevel;
  parameters: Record<string, unknown>;
  origin: ToolOrigin;
  namespace?: string;
  category?: string;
  examples?: ToolExample[];
}

export interface ToolCatalogSearchQuery {
  query?: string;
  origin?: ToolOrigin;
  riskLevel?: RiskLevel;
  category?: string;
  limit?: number;
  offset?: number;
}

export interface ToolCatalogSearchSummary {
  name: string;
  summary: string;
  origin: ToolOrigin;
  riskLevel: RiskLevel;
  enabled: boolean;
  available: boolean;
  namespace?: string;
  category?: string;
  examplesCount: number;
}

export interface ToolCatalogSearchResult {
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
  tools: ToolCatalogSearchSummary[];
}

export interface ResolvedAgent {
  agent: AgentConfig;
  prompt: PromptConfig | undefined;
}

export interface ConfigServiceOptions {
  gitAvailable: boolean;
}

function configError(message: string, issues: ConfigValidationIssue[] = []): HarnessError {
  return new HarnessError("config_invalid", message, {
    ...(issues.length === 0 ? {} : { details: { issues } })
  });
}

function issue(pathValue: string, message: string): ConfigValidationIssue {
  return { path: pathValue, message };
}

/**
 * Owns Stage 1 configuration behavior: seeding, validation, CRUD, task
 * resolution and tool filtering. Persistence stays in Store; model secrets
 * stay in KeyStore and never appear in snapshots.
 */
export class ConfigService {
  private toolCatalogCache: Map<string, ToolCatalogEntry> | null = null;
  private extensionToolProvider: (() => ContributedToolDescriptor[]) | null = null;

  constructor(
    private readonly store: Store,
    private readonly models: ModelRegistry,
    private readonly settings: ApiSettings,
    private readonly options: ConfigServiceOptions
  ) {}

  async seed(): Promise<void> {
    if (this.store.listPrompts().length === 0) {
      const now = Date.now();
      await this.store.addPrompt({
        id: randomUUID(),
        name: DEFAULT_PROMPT_NAME,
        description: DEFAULT_PROMPT_DESCRIPTION,
        template: DEFAULT_PROMPT_TEMPLATE,
        variables: extractPromptVariables(DEFAULT_PROMPT_TEMPLATE),
        enabled: true,
        isDefault: true,
        version: 1,
        createdAt: now,
        updatedAt: now
      });
    }

    if (this.store.listAgents().length === 0) {
      const now = Date.now();
      await this.store.addAgent({
        id: randomUUID(),
        name: DEFAULT_AGENT_NAME,
        description: DEFAULT_AGENT_DESCRIPTION,
        modelId: null,
        promptId: this.defaultPromptId(),
        allowedTools: null,
        capabilities: ["coding", "tools"],
        toolDiscovery: "all",
        enabled: true,
        isDefault: true,
        createdAt: now,
        updatedAt: now
      });
    }
  }

  private defaultPromptId(): string | null {
    const prompts = this.store.listPrompts();
    return (
      (
        prompts.find((prompt) => prompt.isDefault && prompt.enabled) ??
        prompts.find((prompt) => prompt.enabled)
      )?.id ?? null
    );
  }

  private defaultAgentId(): string | null {
    const agents = this.store.listAgents();
    return (
      (
        agents.find((agent) => agent.isDefault && agent.enabled) ??
        agents.find((agent) => agent.enabled)
      )?.id ?? null
    );
  }

  /** Stage 3 extensions register a dynamic source of contributed tools. */
  setExtensionToolProvider(provider: () => ContributedToolDescriptor[]): void {
    this.extensionToolProvider = provider;
  }

  private builtinToolCatalog(): Map<string, ToolCatalogEntry> {
    if (this.toolCatalogCache) return this.toolCatalogCache;
    const workspace = path.join(this.settings.workspaceRoot, "__config_catalog__");
    const catalog = new Map<string, ToolCatalogEntry>();
    const add = (entries: RegisteredTool[]): void => {
      for (const tool of entries) {
        catalog.set(tool.name, {
          name: tool.name,
          description: tool.description,
          riskLevel: tool.riskLevel,
          parameters: tool.parameters,
          origin: "builtin"
        });
      }
    };
    add(createWorkspaceTools(workspace, this.settings.toolLimits).entries());
    if (this.options.gitAvailable) {
      add(
        createGitTools(workspace, {
          gitPath: this.settings.gitPath,
          maxOutputBytes: this.settings.toolLimits.maxDiffBytes
        }).entries()
      );
    }
    if (this.settings.allowCommands) {
      add(createCommandTool(workspace, this.settings.toolLimits).entries());
    }
    for (const tool of MEMORY_TOOL_CATALOG_DESCRIPTORS) {
      catalog.set(tool.name, {
        name: tool.name,
        description: tool.description,
        riskLevel: tool.riskLevel,
        parameters: tool.parameters,
        origin: "builtin",
        namespace: tool.namespace,
        category: tool.category
      });
    }
    this.toolCatalogCache = catalog;
    return catalog;
  }

  /** Built-in catalog used to validate declarative plugin tool aliases. */
  builtinToolCatalogEntries(): ToolCatalogEntry[] {
    return [...this.builtinToolCatalog().values()].map((entry) => ({ ...entry }));
  }

  /** Built-ins plus currently available extension-contributed tools. */
  private toolCatalog(): Map<string, ToolCatalogEntry> {
    const catalog = new Map<string, ToolCatalogEntry>();
    for (const entry of this.builtinToolCatalog().values()) {
      catalog.set(entry.name, { ...entry });
    }
    for (const tool of this.extensionToolProvider?.() ?? []) {
      if (catalog.has(tool.name)) continue;
      catalog.set(tool.name, {
        name: tool.name,
        description: tool.description,
        riskLevel: tool.riskLevel,
        parameters: tool.parameters,
        origin: tool.origin,
        ...(tool.namespace === undefined ? {} : { namespace: tool.namespace }),
        ...(tool.category === undefined ? {} : { category: tool.category }),
        ...(tool.examples === undefined ? {} : { examples: tool.examples })
      });
    }
    return catalog;
  }

  toolNames(): string[] {
    return [...this.toolCatalog().keys()].sort();
  }

  toolViewsForApi(): ToolConfigView[] {
    return this.toolViews();
  }

  /**
   * Compact, paginated tool catalog search for discovery UIs and clients.
   * Full parameter schemas are only returned by the detail view / tool_load.
   * The built-in catalog is cached; extension contributions are read live so
   * plugin/MCP enable/disable/refresh invalidates visibility immediately.
   */
  searchToolCatalog(query: ToolCatalogSearchQuery): ToolCatalogSearchResult {
    const needle = query.query?.trim().toLowerCase() ?? "";
    const limit = Math.min(50, Math.max(1, Math.floor(query.limit ?? 20)));
    const offset = Math.max(0, Math.floor(query.offset ?? 0));
    const matched = this.toolViews().filter((tool) => {
      if (query.origin !== undefined && tool.origin !== query.origin) return false;
      if (query.riskLevel !== undefined && tool.riskLevel !== query.riskLevel) return false;
      if (query.category !== undefined && tool.category !== query.category) return false;
      if (needle === "") return true;
      return [tool.name, tool.description, tool.namespace ?? "", tool.category ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
    const page = matched.slice(offset, offset + limit).map((tool): ToolCatalogSearchSummary => {
      const oneLine = tool.description.replace(/\s+/g, " ").trim();
      return {
        name: tool.name,
        summary: oneLine.length > 200 ? `${oneLine.slice(0, 197)}...` : oneLine,
        origin: tool.origin,
        riskLevel: tool.riskLevel,
        enabled: tool.enabled,
        available: tool.available,
        ...(tool.namespace === undefined ? {} : { namespace: tool.namespace }),
        ...(tool.category === undefined ? {} : { category: tool.category }),
        examplesCount: tool.examples?.length ?? 0
      };
    });
    return {
      total: matched.length,
      offset,
      limit,
      nextOffset: offset + page.length < matched.length ? offset + page.length : null,
      tools: page
    };
  }

  private toolViews(): ToolConfigView[] {
    const catalog = this.toolCatalog();
    const overrides = new Map(this.store.listToolConfigs().map((tool) => [tool.name, tool]));
    const views: ToolConfigView[] = [];
    for (const tool of catalog.values()) {
      const override = overrides.get(tool.name);
      views.push({
        name: tool.name,
        description: override?.description?.trim() || tool.description,
        riskLevel: effectiveRisk(tool.riskLevel, override?.riskLevel),
        baseRiskLevel: tool.riskLevel,
        enabled: override?.enabled ?? true,
        available: true,
        configured: override !== undefined,
        parameters: tool.parameters,
        source: override === undefined ? "builtin" : "configured",
        origin: tool.origin,
        ...(tool.namespace === undefined ? {} : { namespace: tool.namespace }),
        ...(tool.category === undefined ? {} : { category: tool.category }),
        ...(tool.examples === undefined ? {} : { examples: tool.examples }),
        ...(override === undefined ? {} : { updatedAt: override.updatedAt })
      });
      overrides.delete(tool.name);
    }
    for (const override of overrides.values()) {
      views.push({
        name: override.name,
        description: override.description ?? "",
        riskLevel: override.riskLevel ?? "L0",
        baseRiskLevel: "L0",
        enabled: override.enabled,
        available: false,
        configured: true,
        parameters: {},
        source: "configured",
        origin: "builtin",
        updatedAt: override.updatedAt
      });
    }
    return views.sort((left, right) => left.name.localeCompare(right.name));
  }

  async snapshot(): Promise<ConfigSnapshot> {
    const models = await this.models.list();
    const prompts = this.store.listPrompts();
    const agents = this.store.listAgents();
    return {
      version: 1,
      models,
      providers: this.models.providerCatalog(),
      prompts,
      agents,
      tools: this.toolViews(),
      workflows: this.store.listWorkflows(),
      defaults: {
        modelId: this.models.defaultId(),
        promptId: this.defaultPromptId(),
        agentId: this.defaultAgentId()
      },
      status: {
        promptCount: prompts.length,
        agentCount: agents.length,
        toolCount: this.toolCatalog().size,
        workflowCount: this.store.listWorkflows().length,
        enabledModelCount: models.filter((model) => model.enabled).length,
        missingKeyModelIds: models
          .filter((model) => model.kind !== "mock" && !model.hasKey)
          .map((model) => model.id),
        configVersion: 1
      }
    };
  }

  async status(): Promise<ConfigSnapshot["status"]> {
    return (await this.snapshot()).status;
  }

  /* Prompts */

  async createPrompt(input: PromptConfigInput): Promise<PromptConfig> {
    const issues = validatePromptTemplate(input.template);
    if (issues.length > 0) throw configError("Prompt validation failed.", issues);
    const enabled = input.enabled ?? true;
    if (input.isDefault === true && !enabled) {
      throw configError("A disabled prompt cannot be the default prompt.");
    }
    const now = Date.now();
    return this.store.addPrompt({
      id: randomUUID(),
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      template: input.template,
      variables: extractPromptVariables(input.template),
      enabled,
      isDefault: input.isDefault ?? (this.store.listPrompts().length === 0 && enabled),
      version: 1,
      createdAt: now,
      updatedAt: now
    });
  }

  async updatePrompt(id: string, input: PromptConfigInput): Promise<PromptConfig> {
    const existing = this.store.getPrompt(id);
    if (!existing) throw new HarnessError("not_found", "The prompt does not exist.");
    const issues = validatePromptTemplate(input.template);
    if (issues.length > 0) throw configError("Prompt validation failed.", issues);
    const enabled = input.enabled ?? existing.enabled;
    if ((input.isDefault ?? existing.isDefault) && !enabled) {
      throw configError("A disabled prompt cannot be the default prompt.");
    }
    const updated = await this.store.updatePrompt(id, {
      ...existing,
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      template: input.template,
      variables: extractPromptVariables(input.template),
      enabled,
      isDefault: input.isDefault ?? (enabled ? existing.isDefault : false),
      version: existing.version + 1,
      updatedAt: Date.now()
    });
    if (!updated) throw new HarnessError("not_found", "The prompt does not exist.");
    return updated;
  }

  async removePrompt(id: string): Promise<void> {
    if (!this.store.getPrompt(id)) {
      throw new HarnessError("not_found", "The prompt does not exist.");
    }
    if (this.store.listAgents().some((agent) => agent.promptId === id)) {
      throw new HarnessError("config_in_use", "The prompt is still referenced by an agent.");
    }
    if (
      this.store
        .listWorkflows()
        .some((workflow) => workflow.steps.some((step) => step.promptId === id))
    ) {
      throw new HarnessError("config_in_use", "The prompt is still referenced by a workflow.");
    }
    await this.store.removePrompt(id);
    await this.ensurePromptDefault();
  }

  private async ensurePromptDefault(): Promise<void> {
    if (this.store.listPrompts().some((prompt) => prompt.isDefault && prompt.enabled)) return;
    const next = this.store.listPrompts().find((prompt) => prompt.enabled);
    if (!next) return;
    await this.store.updatePrompt(next.id, { ...next, isDefault: true, updatedAt: Date.now() });
  }

  /* Agents */

  private agentIssues(input: AgentConfigInput): ConfigValidationIssue[] {
    const issues: ConfigValidationIssue[] = [];
    if (input.modelId && !this.store.getModelConfig(input.modelId)) {
      issues.push(issue("modelId", `Unknown model "${input.modelId}".`));
    }
    if (input.promptId && !this.store.getPrompt(input.promptId)) {
      issues.push(issue("promptId", `Unknown prompt "${input.promptId}".`));
    }
    const knownTools = new Set(this.toolNames());
    for (const tool of input.allowedTools ?? []) {
      if (!knownTools.has(tool)) {
        issues.push(issue("allowedTools", `Unknown tool "${tool}".`));
      }
    }
    if (input.isDefault === true && input.enabled === false) {
      issues.push(issue("isDefault", "A disabled agent cannot be the default agent."));
    }
    return issues;
  }

  async createAgent(input: AgentConfigInput): Promise<AgentConfig> {
    const issues = this.agentIssues(input);
    if (issues.length > 0) throw configError("Agent validation failed.", issues);
    const enabled = input.enabled ?? true;
    const now = Date.now();
    return this.store.addAgent({
      id: randomUUID(),
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      modelId: input.modelId ?? null,
      promptId: input.promptId === undefined ? this.defaultPromptId() : input.promptId,
      allowedTools:
        input.allowedTools === undefined || input.allowedTools === null
          ? null
          : [...new Set(input.allowedTools)],
      capabilities: [...new Set(input.capabilities ?? [])],
      toolDiscovery: input.toolDiscovery ?? "all",
      enabled,
      isDefault: input.isDefault ?? (this.store.listAgents().length === 0 && enabled),
      createdAt: now,
      updatedAt: now
    });
  }

  async updateAgent(id: string, input: AgentConfigInput): Promise<AgentConfig> {
    const existing = this.store.getAgent(id);
    if (!existing) throw new HarnessError("not_found", "The agent does not exist.");
    const issues = this.agentIssues(input);
    if (issues.length > 0) throw configError("Agent validation failed.", issues);
    const enabled = input.enabled ?? existing.enabled;
    if ((input.isDefault ?? existing.isDefault) && !enabled) {
      throw configError("A disabled agent cannot be the default agent.");
    }
    const updated = await this.store.updateAgent(id, {
      ...existing,
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      modelId: input.modelId === undefined ? existing.modelId : input.modelId,
      promptId: input.promptId === undefined ? existing.promptId : input.promptId,
      allowedTools:
        input.allowedTools === undefined
          ? existing.allowedTools
          : input.allowedTools === null
            ? null
            : [...new Set(input.allowedTools)],
      capabilities:
        input.capabilities === undefined ? existing.capabilities : [...new Set(input.capabilities)],
      toolDiscovery: input.toolDiscovery ?? existing.toolDiscovery ?? "all",
      enabled,
      isDefault: input.isDefault ?? (enabled ? existing.isDefault : false),
      updatedAt: Date.now()
    });
    if (!updated) throw new HarnessError("not_found", "The agent does not exist.");
    return updated;
  }

  async removeAgent(id: string): Promise<void> {
    if (!this.store.getAgent(id)) {
      throw new HarnessError("not_found", "The agent does not exist.");
    }
    if (
      this.store
        .listWorkflows()
        .some((workflow) => workflow.steps.some((step) => step.agentId === id))
    ) {
      throw new HarnessError("config_in_use", "The agent is still referenced by a workflow.");
    }
    await this.store.removeAgent(id);
    await this.ensureAgentDefault();
  }

  private async ensureAgentDefault(): Promise<void> {
    if (this.store.listAgents().some((agent) => agent.isDefault && agent.enabled)) return;
    const next = this.store.listAgents().find((agent) => agent.enabled);
    if (!next) return;
    await this.store.updateAgent(next.id, { ...next, isDefault: true, updatedAt: Date.now() });
  }

  /* Tools */

  async updateTool(name: string, input: ToolConfigInput): Promise<ToolConfigView> {
    const base = this.toolCatalog().get(name);
    if (!base) throw new HarnessError("not_found", `Unknown tool "${name}".`);
    if (input.riskLevel && riskRank(input.riskLevel) < riskRank(base.riskLevel)) {
      throw configError(
        `Tool risk cannot be lowered below its built-in level (${base.riskLevel}).`,
        [issue("riskLevel", "Risk overrides may only raise the built-in risk level.")]
      );
    }
    const existing = this.store.getToolConfig(name);
    const record: ToolConfigRecord = {
      name,
      enabled: input.enabled ?? existing?.enabled ?? true,
      ...(input.riskLevel === undefined
        ? existing?.riskLevel === undefined
          ? {}
          : { riskLevel: existing.riskLevel }
        : { riskLevel: input.riskLevel }),
      ...(input.description === undefined
        ? existing?.description === undefined
          ? {}
          : { description: existing.description }
        : { description: input.description.trim() }),
      updatedAt: Date.now()
    };
    await this.store.upsertToolConfig(record);
    const view = this.toolViews().find((tool) => tool.name === name);
    if (!view) throw new HarnessError("internal", "The tool configuration could not be read back.");
    return view;
  }

  /* Workflows */

  private normalizeSteps(input: WorkflowConfigInput): WorkflowStep[] {
    return input.steps.map((step) =>
      normalizeWorkflowStep({
        ...(step as Omit<WorkflowStep, "dependsOn">),
        dependsOn: [...new Set(step.dependsOn ?? [])]
      })
    );
  }

  private buildWorkflowCandidate(
    input: WorkflowConfigInput,
    existing?: WorkflowConfig
  ): {
    steps: WorkflowStep[];
    mode: EffectiveWorkflowSettings["mode"];
    failurePolicy: EffectiveWorkflowSettings["failurePolicy"];
    maxConcurrency: number;
    requiredSteps: string[] | null;
    loop: EffectiveWorkflowSettings["loop"];
  } {
    const mode = input.mode ?? existing?.mode ?? "chain";
    const loopInput =
      input.loop !== undefined
        ? input.loop
        : input.mode === undefined || input.mode === "evaluator_optimizer"
          ? existing?.loop
          : undefined;
    const settings = effectiveWorkflowSettings({
      mode,
      failurePolicy: input.failurePolicy ?? existing?.failurePolicy,
      maxConcurrency:
        input.maxConcurrency === undefined ? existing?.maxConcurrency : input.maxConcurrency,
      requiredSteps:
        input.requiredSteps === undefined
          ? existing?.requiredSteps
          : input.requiredSteps === null
            ? null
            : [...input.requiredSteps],
      loop: loopInput
    });
    return {
      steps: this.normalizeSteps(input),
      mode: settings.mode,
      failurePolicy: settings.failurePolicy,
      maxConcurrency: settings.maxConcurrency,
      requiredSteps: settings.requiredSteps,
      loop: settings.loop
    };
  }

  private workflowIssues(candidate: {
    steps: WorkflowStep[];
    mode?: EffectiveWorkflowSettings["mode"];
    failurePolicy?: EffectiveWorkflowSettings["failurePolicy"];
    maxConcurrency?: number;
    requiredSteps?: string[] | null;
    loop?: EffectiveWorkflowSettings["loop"];
  }): ConfigValidationIssue[] {
    const agentIds = new Set(this.store.listAgents().map((agent) => agent.id));
    const promptIds = new Set(this.store.listPrompts().map((prompt) => prompt.id));
    const modelIds = new Set(this.store.listModelConfigs().map((model) => model.id));
    return validateWorkflowDefinition(
      {
        steps: candidate.steps,
        ...(candidate.mode === undefined ? {} : { mode: candidate.mode }),
        ...(candidate.failurePolicy === undefined
          ? {}
          : { failurePolicy: candidate.failurePolicy }),
        ...(candidate.maxConcurrency === undefined
          ? {}
          : { maxConcurrency: candidate.maxConcurrency }),
        ...(candidate.requiredSteps === null || candidate.requiredSteps === undefined
          ? {}
          : { requiredSteps: candidate.requiredSteps }),
        ...(candidate.loop === null || candidate.loop === undefined ? {} : { loop: candidate.loop })
      },
      { agentIds, promptIds, modelIds }
    );
  }

  async createWorkflow(input: WorkflowConfigInput): Promise<WorkflowConfig> {
    const candidate = this.buildWorkflowCandidate(input);
    const issues = this.workflowIssues(candidate);
    if (issues.length > 0) throw configError("Workflow validation failed.", issues);
    const now = Date.now();
    return this.store.addWorkflow({
      id: randomUUID(),
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      version: input.version ?? 1,
      enabled: input.enabled ?? true,
      steps: candidate.steps,
      mode: candidate.mode,
      failurePolicy: candidate.failurePolicy,
      maxConcurrency: candidate.maxConcurrency,
      ...(candidate.requiredSteps === null ? {} : { requiredSteps: candidate.requiredSteps }),
      ...(candidate.loop === null ? {} : { loop: candidate.loop }),
      createdAt: now,
      updatedAt: now
    });
  }

  async updateWorkflow(id: string, input: WorkflowConfigInput): Promise<WorkflowConfig> {
    const existing = this.store.getWorkflow(id);
    if (!existing) throw new HarnessError("not_found", "The workflow does not exist.");
    const candidate = this.buildWorkflowCandidate(input, existing);
    const issues = this.workflowIssues(candidate);
    if (issues.length > 0) throw configError("Workflow validation failed.", issues);
    const updated = await this.store.updateWorkflow(id, {
      ...existing,
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      version: input.version ?? existing.version + 1,
      enabled: input.enabled ?? existing.enabled,
      steps: candidate.steps,
      mode: candidate.mode,
      failurePolicy: candidate.failurePolicy,
      maxConcurrency: candidate.maxConcurrency,
      ...(candidate.requiredSteps === null
        ? { requiredSteps: undefined }
        : { requiredSteps: candidate.requiredSteps }),
      ...(candidate.loop === null ? { loop: undefined } : { loop: candidate.loop }),
      updatedAt: Date.now()
    });
    if (!updated) throw new HarnessError("not_found", "The workflow does not exist.");
    return updated;
  }

  async removeWorkflow(id: string): Promise<void> {
    const removed = await this.store.removeWorkflow(id);
    if (!removed) throw new HarnessError("not_found", "The workflow does not exist.");
  }

  /** Resolves a workflow for task creation/execution; disabled workflows are rejected unless allowed. */
  resolveWorkflow(workflowId: string, options: { allowDisabled?: boolean } = {}): WorkflowConfig {
    const workflow = this.store.getWorkflow(workflowId);
    if (!workflow) {
      throw new HarnessError("not_found", `Workflow "${workflowId}" does not exist.`);
    }
    if (!workflow.enabled && !options.allowDisabled) {
      throw new HarnessError("config_unavailable", `Workflow "${workflow.name}" is disabled.`);
    }
    return workflow;
  }

  /* Validation */

  validate(section: ConfigSection, value: unknown): ConfigValidationResult {
    const issues: ConfigValidationIssue[] = [];
    if (section === "prompt") {
      const parsed = promptConfigInputSchema.safeParse(value);
      if (!parsed.success) {
        issues.push(
          ...parsed.error.issues.map((item) => issue(item.path.join(".") || "(root)", item.message))
        );
      } else {
        issues.push(...validatePromptTemplate(parsed.data.template));
      }
    } else if (section === "agent") {
      const parsed = agentConfigInputSchema.safeParse(value);
      if (!parsed.success) {
        issues.push(
          ...parsed.error.issues.map((item) => issue(item.path.join(".") || "(root)", item.message))
        );
      } else {
        issues.push(...this.agentIssues(parsed.data));
      }
    } else if (section === "workflow") {
      const parsed = workflowConfigInputSchema.safeParse(value);
      if (!parsed.success) {
        issues.push(
          ...parsed.error.issues.map((item) => issue(item.path.join(".") || "(root)", item.message))
        );
      } else {
        issues.push(...this.workflowIssues(this.buildWorkflowCandidate(parsed.data)));
      }
    } else {
      const withName =
        typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
      const name = typeof withName.name === "string" ? withName.name : "";
      const base = this.toolCatalog().get(name);
      if (!base) {
        issues.push(issue("name", `Unknown tool "${name}".`));
      } else if (
        typeof withName.riskLevel === "string" &&
        riskRank(withName.riskLevel as RiskLevel) < riskRank(base.riskLevel)
      ) {
        issues.push(issue("riskLevel", "Risk overrides may only raise the built-in level."));
      }
    }
    return { ok: issues.length === 0, issues };
  }

  /* Task resolution */

  private resolveAgentRecord(agentId?: string | null): AgentConfig {
    const agents = this.store.listAgents();
    const agent = agentId
      ? this.store.getAgent(agentId)
      : (agents.find((item) => item.isDefault && item.enabled) ??
        agents.find((item) => item.enabled));
    if (!agent) {
      throw new HarnessError(
        agentId ? "not_found" : "config_unavailable",
        agentId ? `Agent "${agentId}" does not exist.` : "No enabled agent is configured."
      );
    }
    if (!agent.enabled) {
      throw new HarnessError("config_unavailable", `Agent "${agent.name}" is disabled.`);
    }
    return agent;
  }

  resolveAgent(agentId?: string | null): ResolvedAgent {
    const agent = this.resolveAgentRecord(agentId);
    const prompts = this.store.listPrompts();
    const prompt = agent.promptId
      ? this.store.getPrompt(agent.promptId)
      : (prompts.find((item) => item.isDefault && item.enabled) ??
        prompts.find((item) => item.enabled));
    if (agent.promptId && !prompt) {
      throw new HarnessError("config_unavailable", "The agent references a missing prompt.");
    }
    if (prompt && !prompt.enabled) {
      throw new HarnessError("config_unavailable", `Prompt "${prompt.name}" is disabled.`);
    }
    return { agent, prompt };
  }

  /** Resolves the agent/prompt used by one workflow step, honoring step overrides. */
  resolveStepAgent(
    fallbackAgentId: string | null | undefined,
    step: { agentId?: string | null; promptId?: string | null }
  ): ResolvedAgent {
    if (step.promptId) {
      const agent = this.resolveAgentRecord(step.agentId ?? fallbackAgentId);
      const prompt = this.store.getPrompt(step.promptId);
      if (!prompt) {
        throw new HarnessError(
          "config_unavailable",
          `Workflow step references a missing prompt "${step.promptId}".`
        );
      }
      if (!prompt.enabled) {
        throw new HarnessError("config_unavailable", `Prompt "${prompt.name}" is disabled.`);
      }
      return { agent, prompt };
    }
    return this.resolveAgent(step.agentId ?? fallbackAgentId ?? undefined);
  }

  effectiveModelId(agentId: string | null | undefined, requested: string | null): string | null {
    if (requested) return requested;
    return this.resolveAgent(agentId).agent.modelId;
  }

  systemPrompt(
    resolved: ResolvedAgent,
    values: {
      workspace: string;
      task: string;
      model: string;
    }
  ): string {
    const template = resolved.prompt?.template ?? DEFAULT_PROMPT_TEMPLATE;
    const variables: Record<PromptVariable, string> = {
      workspace: values.workspace,
      task: values.task,
      model: values.model,
      date: new Date().toISOString()
    };
    return renderPromptTemplate(template, variables);
  }

  /** Applies enable/disable, description and risk overrides to an assembled registry. */
  applyToolConfig(base: ToolRegistry, agent: AgentConfig): ToolRegistry {
    const overrides = new Map(this.store.listToolConfigs().map((tool) => [tool.name, tool]));
    const allowed = agent.allowedTools === null ? null : new Set(agent.allowedTools);
    const effective = new ToolRegistry();
    for (const tool of base.entries()) {
      const override = overrides.get(tool.name);
      if (override?.enabled === false) continue;
      if (allowed && !allowed.has(tool.name)) continue;
      const riskLevel = effectiveRisk(tool.riskLevel, override?.riskLevel);
      const description = override?.description?.trim();
      effective.register({
        ...tool,
        ...(description ? { description } : {}),
        riskLevel
      });
    }
    return effective;
  }

  providers(): ProviderDescriptor[] {
    return this.models.providerCatalog();
  }
}
