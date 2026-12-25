import { z } from "zod";
import { DEFAULT_SYSTEM_PROMPT } from "./agent.js";
import type { ModelConfigInfo } from "./contracts.js";
import type { ToolOrigin } from "./extensions.js";
import type { RiskLevel, ToolExample } from "./types.js";

/**
 * Stage 1 configuration domain. These types are shared by the API, the web
 * client and the tests. They are intentionally free of storage details: the
 * API persists them in store.json and validates every write with the schemas
 * below.
 */

export const CONFIG_CENTER_VERSION = 1;
export const DEFAULT_PROMPT_NAME = "Default Coding Agent";
export const DEFAULT_PROMPT_DESCRIPTION =
  "Seeded system prompt for the default coding agent. Edit it in the configuration center.";
export const DEFAULT_PROMPT_TEMPLATE = DEFAULT_SYSTEM_PROMPT;
export const DEFAULT_AGENT_NAME = "Default Agent";
export const DEFAULT_AGENT_DESCRIPTION = "Default single-agent configuration for new tasks.";

/** Prompt placeholders the runtime knows how to fill in. */
export const PROMPT_VARIABLES = ["workspace", "task", "model", "date"] as const;
export type PromptVariable = (typeof PROMPT_VARIABLES)[number];

export interface PromptConfig {
  id: string;
  name: string;
  description: string;
  template: string;
  variables: string[];
  enabled: boolean;
  isDefault: boolean;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export type ToolDiscoveryMode = "all" | "dynamic";

export interface AgentConfig {
  id: string;
  name: string;
  description: string;
  modelId: string | null;
  promptId: string | null;
  /** Null means every enabled tool is available. */
  allowedTools: string[] | null;
  capabilities: string[];
  /**
   * "all" exposes every configured/allowed tool definition to the model.
   * "dynamic" exposes only tool_search/tool_load and activates tools on demand.
   */
  toolDiscovery?: ToolDiscoveryMode;
  enabled: boolean;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ToolConfigRecord {
  name: string;
  enabled: boolean;
  /** An override may only raise the built-in risk level. */
  riskLevel?: RiskLevel;
  description?: string;
  updatedAt: number;
}

export interface WorkflowStep {
  id: string;
  name: string;
  description?: string;
  agentId?: string | null;
  promptId?: string | null;
  dependsOn: string[];
}

export interface WorkflowConfig {
  id: string;
  name: string;
  description: string;
  version: number;
  enabled: boolean;
  steps: WorkflowStep[];
  createdAt: number;
  updatedAt: number;
}

export interface ConfigCenterData {
  version: number;
  prompts: PromptConfig[];
  agents: AgentConfig[];
  tools: ToolConfigRecord[];
  workflows: WorkflowConfig[];
}

export interface ProviderDescriptor {
  kind: "openai-compatible" | "deepseek" | "mock";
  label: string;
  defaultBaseUrl: string;
  defaultModel: string;
  capabilities: string[];
}

export interface ToolConfigView {
  name: string;
  description: string;
  riskLevel: RiskLevel;
  baseRiskLevel: RiskLevel;
  enabled: boolean;
  available: boolean;
  configured: boolean;
  parameters: Record<string, unknown>;
  source: "builtin" | "configured";
  origin: ToolOrigin;
  namespace?: string;
  category?: string;
  examples?: ToolExample[];
  updatedAt?: number;
}

export interface ConfigStatus {
  promptCount: number;
  agentCount: number;
  toolCount: number;
  workflowCount: number;
  enabledModelCount: number;
  missingKeyModelIds: string[];
  configVersion: number;
  keyStorage?: string;
}

export interface ConfigSnapshot {
  version: number;
  models: ModelConfigInfo[];
  providers: ProviderDescriptor[];
  prompts: PromptConfig[];
  agents: AgentConfig[];
  tools: ToolConfigView[];
  workflows: WorkflowConfig[];
  defaults: {
    modelId: string | null;
    promptId: string | null;
    agentId: string | null;
  };
  status: ConfigStatus;
}

export interface ConfigValidationIssue {
  path: string;
  message: string;
}

export interface ConfigValidationResult {
  ok: boolean;
  issues: ConfigValidationIssue[];
}

export type ConfigSection = "prompt" | "agent" | "tool" | "workflow";

export const RISK_LEVELS: RiskLevel[] = ["L0", "L1", "L2", "L3", "L4", "L5"];

export function riskRank(level: RiskLevel): number {
  return RISK_LEVELS.indexOf(level);
}

/** Tool configuration can only make a tool more sensitive, never less. */
export function effectiveRisk(base: RiskLevel, override?: RiskLevel): RiskLevel {
  if (override === undefined) return base;
  return riskRank(override) > riskRank(base) ? override : base;
}

const PROMPT_PLACEHOLDER = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

export function extractPromptVariables(template: string): string[] {
  const found = new Set<string>();
  for (const match of template.matchAll(PROMPT_PLACEHOLDER)) {
    if (match[1]) found.add(match[1]);
  }
  return [...found].sort();
}

export function validatePromptTemplate(template: string): ConfigValidationIssue[] {
  const issues: ConfigValidationIssue[] = [];
  if (template.trim() === "") {
    issues.push({ path: "template", message: "Prompt template cannot be empty." });
    return issues;
  }
  if (template.length > 20_000) {
    issues.push({ path: "template", message: "Prompt template must be at most 20000 characters." });
  }
  const variables = extractPromptVariables(template);
  if (variables.length > 20) {
    issues.push({ path: "template", message: "Prompt template supports at most 20 variables." });
  }
  for (const variable of variables) {
    if (!(PROMPT_VARIABLES as readonly string[]).includes(variable)) {
      issues.push({
        path: "template",
        message: `Unknown prompt variable "{{${variable}}}"; supported variables: ${PROMPT_VARIABLES.join(", ")}.`
      });
    }
  }
  const stripped = template.replace(PROMPT_PLACEHOLDER, "");
  if (stripped.includes("{{") || stripped.includes("}}")) {
    issues.push({
      path: "template",
      message: "Prompt template contains an unmatched {{ or }} placeholder."
    });
  }
  return issues;
}

export function renderPromptTemplate(
  template: string,
  values: Record<PromptVariable, string>
): string {
  return template.replace(PROMPT_PLACEHOLDER, (full, name: string) => {
    if (!(PROMPT_VARIABLES as readonly string[]).includes(name)) return full;
    return values[name as PromptVariable] ?? "";
  });
}

export const promptConfigInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().max(500).optional(),
    template: z.string().min(1).max(20_000),
    enabled: z.boolean().optional(),
    isDefault: z.boolean().optional()
  })
  .strict();

export const agentConfigInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().max(500).optional(),
    modelId: z.string().min(1).max(200).nullable().optional(),
    promptId: z.string().min(1).max(200).nullable().optional(),
    allowedTools: z.array(z.string().min(1).max(100)).max(100).nullable().optional(),
    capabilities: z.array(z.string().min(1).max(100)).max(50).optional(),
    toolDiscovery: z.enum(["all", "dynamic"]).optional(),
    enabled: z.boolean().optional(),
    isDefault: z.boolean().optional()
  })
  .strict();

export const toolConfigInputSchema = z
  .object({
    enabled: z.boolean().optional(),
    riskLevel: z.enum(["L0", "L1", "L2", "L3", "L4", "L5"]).optional(),
    description: z.string().max(500).optional()
  })
  .strict();

export const workflowStepInputSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]+$/, "Step id must use letters, digits, '-' or '_'."),
    name: z.string().trim().min(1).max(100),
    description: z.string().max(500).optional(),
    agentId: z.string().min(1).max(200).nullable().optional(),
    promptId: z.string().min(1).max(200).nullable().optional(),
    dependsOn: z.array(z.string().min(1).max(64)).max(100).optional()
  })
  .strict();

export const workflowConfigInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().max(500).optional(),
    version: z.number().int().min(1).max(1_000_000).optional(),
    enabled: z.boolean().optional(),
    steps: z.array(workflowStepInputSchema).min(1).max(100)
  })
  .strict();

export type PromptConfigInput = z.infer<typeof promptConfigInputSchema>;
export type AgentConfigInput = z.infer<typeof agentConfigInputSchema>;
export type ToolConfigInput = z.infer<typeof toolConfigInputSchema>;
export type WorkflowConfigInput = z.infer<typeof workflowConfigInputSchema>;

/** Validates step ids, dependencies, cycles and optional agent/prompt references. */
export function validateWorkflowDefinition(
  workflow: Pick<WorkflowConfig, "steps">,
  refs: { agentIds?: ReadonlySet<string>; promptIds?: ReadonlySet<string> } = {}
): ConfigValidationIssue[] {
  const issues: ConfigValidationIssue[] = [];
  const ids = new Set<string>();
  for (const [index, step] of workflow.steps.entries()) {
    if (ids.has(step.id)) {
      issues.push({ path: `steps.${index}.id`, message: `Duplicate step id "${step.id}".` });
    }
    ids.add(step.id);
  }
  for (const [index, step] of workflow.steps.entries()) {
    for (const dependency of step.dependsOn) {
      if (!ids.has(dependency)) {
        issues.push({
          path: `steps.${index}.dependsOn`,
          message: `Step "${step.id}" depends on unknown step "${dependency}".`
        });
      }
      if (dependency === step.id) {
        issues.push({
          path: `steps.${index}.dependsOn`,
          message: `Step "${step.id}" cannot depend on itself.`
        });
      }
    }
    if (step.agentId && refs.agentIds && !refs.agentIds.has(step.agentId)) {
      issues.push({
        path: `steps.${index}.agentId`,
        message: `Step "${step.id}" references unknown agent "${step.agentId}".`
      });
    }
    if (step.promptId && refs.promptIds && !refs.promptIds.has(step.promptId)) {
      issues.push({
        path: `steps.${index}.promptId`,
        message: `Step "${step.id}" references unknown prompt "${step.promptId}".`
      });
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const byId = new Map(workflow.steps.map((step) => [step.id, step]));
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return false;
    if (visited.has(id)) return true;
    visiting.add(id);
    const step = byId.get(id);
    for (const dependency of step?.dependsOn ?? []) {
      if (byId.has(dependency) && !visit(dependency)) return false;
    }
    visiting.delete(id);
    visited.add(id);
    return true;
  };
  for (const step of workflow.steps) {
    if (!visit(step.id)) {
      issues.push({
        path: "steps",
        message: `Workflow contains a dependency cycle involving "${step.id}".`
      });
      break;
    }
  }
  return issues;
}

export function emptyConfigCenter(): ConfigCenterData {
  return {
    version: CONFIG_CENTER_VERSION,
    prompts: [],
    agents: [],
    tools: [],
    workflows: []
  };
}
