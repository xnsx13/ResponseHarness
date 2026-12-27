import { z } from "zod";
import type { ConfigValidationIssue } from "./config.js";
import { truncateChars } from "./text.js";
import type { ToolErrorInfo } from "./types.js";

/**
 * Stage 6 workflow definition and execution contracts. Stage 1 definitions
 * (id/name/agentId/promptId/dependsOn) stay valid: every new field is optional
 * and execution applies conservative defaults.
 */

export const WORKFLOW_MODES = [
  "chain",
  "parallel",
  "routing",
  "orchestrator_workers",
  "evaluator_optimizer"
] as const;
export type WorkflowMode = (typeof WORKFLOW_MODES)[number];

export const WORKFLOW_FAILURE_POLICIES = ["fail_fast", "continue"] as const;
export type WorkflowFailurePolicy = (typeof WORKFLOW_FAILURE_POLICIES)[number];

export const WORKFLOW_STEP_KINDS = ["agent", "deterministic"] as const;
export type WorkflowStepKind = (typeof WORKFLOW_STEP_KINDS)[number];

export const WORKFLOW_STEP_ROLES = [
  "orchestrator",
  "worker",
  "aggregator",
  "optimizer",
  "evaluator"
] as const;
export type WorkflowStepRole = (typeof WORKFLOW_STEP_ROLES)[number];

export interface WorkflowCondition {
  source: "input" | "step";
  stepId?: string;
  contains?: string;
  equals?: string;
  notContains?: string;
}

export interface WorkflowLoopConfig {
  optimizerStepId: string;
  evaluatorStepId: string;
  maxIterations: number;
  passContains: string;
}

export interface WorkflowStep {
  id: string;
  name: string;
  description?: string;
  agentId?: string | null;
  promptId?: string | null;
  dependsOn: string[];
  /** "agent" (default) runs a single-agent turn; "deterministic" renders a template without a model call. */
  kind?: WorkflowStepKind;
  /** Agent instruction template; supports {{input}}, {{feedback}}, {{steps.<id>.output}}, {{steps.<id>.status}}. */
  instruction?: string;
  /** Deterministic output template; defaults to {{input}}. */
  template?: string;
  role?: WorkflowStepRole;
  when?: WorkflowCondition;
  /** Extra attempts after a retryable failure (0..5). Total attempts = maxRetries + 1. */
  maxRetries?: number;
  timeoutMs?: number;
  maxSteps?: number;
  modelId?: string | null;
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
  mode?: WorkflowMode;
  failurePolicy?: WorkflowFailurePolicy;
  maxConcurrency?: number;
  /** Explicit completion condition: every listed step must complete. Omitted means all steps complete or are condition-skipped. */
  requiredSteps?: string[];
  loop?: WorkflowLoopConfig;
}

export const WORKFLOW_INSTRUCTION_MAX_CHARS = 4_000;
export const WORKFLOW_OUTPUT_INJECTION_CHARS = 8_000;
export const WORKFLOW_PREVIEW_CHARS = 2_000;
export const WORKFLOW_STEP_TIMEOUT_MIN_MS = 100;
export const WORKFLOW_STEP_TIMEOUT_MAX_MS = 3_600_000;
export const WORKFLOW_MAX_CONCURRENCY = 8;

const idPattern = /^[a-zA-Z0-9_-]{1,64}$/;

export const workflowConditionSchema = z
  .object({
    source: z.enum(["input", "step"]),
    stepId: z.string().min(1).max(64).optional(),
    contains: z.string().min(1).max(200).optional(),
    equals: z.string().max(200).optional(),
    notContains: z.string().min(1).max(200).optional()
  })
  .strict();

export const workflowLoopSchema = z
  .object({
    optimizerStepId: z.string().min(1).max(64),
    evaluatorStepId: z.string().min(1).max(64),
    maxIterations: z.number().int().min(1).max(10).optional(),
    passContains: z.string().min(1).max(100).optional()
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
    dependsOn: z.array(z.string().min(1).max(64)).max(100).optional(),
    kind: z.enum(WORKFLOW_STEP_KINDS).optional(),
    instruction: z.string().max(WORKFLOW_INSTRUCTION_MAX_CHARS).optional(),
    template: z.string().max(WORKFLOW_INSTRUCTION_MAX_CHARS).optional(),
    role: z.enum(WORKFLOW_STEP_ROLES).optional(),
    when: workflowConditionSchema.optional(),
    maxRetries: z.number().int().min(0).max(5).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(WORKFLOW_STEP_TIMEOUT_MIN_MS)
      .max(WORKFLOW_STEP_TIMEOUT_MAX_MS)
      .optional(),
    maxSteps: z.number().int().min(1).max(100).optional(),
    modelId: z.string().min(1).max(200).nullable().optional()
  })
  .strict();

export const workflowConfigInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().max(500).optional(),
    version: z.number().int().min(1).max(1_000_000).optional(),
    enabled: z.boolean().optional(),
    mode: z.enum(WORKFLOW_MODES).optional(),
    failurePolicy: z.enum(WORKFLOW_FAILURE_POLICIES).optional(),
    maxConcurrency: z.number().int().min(1).max(WORKFLOW_MAX_CONCURRENCY).nullable().optional(),
    requiredSteps: z.array(z.string().min(1).max(64)).max(100).nullable().optional(),
    loop: workflowLoopSchema.nullable().optional(),
    steps: z.array(workflowStepInputSchema).min(1).max(100)
  })
  .strict();

export type WorkflowConfigInput = z.infer<typeof workflowConfigInputSchema>;

export function defaultWorkflowMaxConcurrency(mode: WorkflowMode): number {
  return mode === "parallel" || mode === "orchestrator_workers" ? 2 : 1;
}

export interface EffectiveWorkflowSettings {
  mode: WorkflowMode;
  failurePolicy: WorkflowFailurePolicy;
  maxConcurrency: number;
  requiredSteps: string[] | null;
  loop: WorkflowLoopConfig | null;
}

export function effectiveWorkflowSettings(workflow: {
  mode?: WorkflowMode;
  failurePolicy?: WorkflowFailurePolicy;
  maxConcurrency?: number | null;
  requiredSteps?: string[] | null;
  loop?: {
    optimizerStepId: string;
    evaluatorStepId: string;
    maxIterations?: number;
    passContains?: string;
  } | null;
}): EffectiveWorkflowSettings {
  const mode = workflow.mode ?? "chain";
  const loop = workflow.loop
    ? {
        optimizerStepId: workflow.loop.optimizerStepId,
        evaluatorStepId: workflow.loop.evaluatorStepId,
        maxIterations: workflow.loop.maxIterations ?? 3,
        passContains: workflow.loop.passContains ?? "PASS"
      }
    : null;
  return {
    mode,
    failurePolicy: workflow.failurePolicy ?? "fail_fast",
    maxConcurrency: workflow.maxConcurrency ?? defaultWorkflowMaxConcurrency(mode),
    requiredSteps:
      workflow.requiredSteps === undefined || workflow.requiredSteps === null
        ? null
        : [...new Set(workflow.requiredSteps)],
    loop
  };
}

export interface EffectiveWorkflowStep {
  kind: WorkflowStepKind;
  maxRetries: number;
  timeoutMs: number | null;
  maxSteps: number | null;
  role: WorkflowStepRole | null;
  modelId: string | null;
}

export function effectiveStepSettings(step: WorkflowStep): EffectiveWorkflowStep {
  return {
    kind: step.kind ?? "agent",
    maxRetries: step.maxRetries ?? 0,
    timeoutMs: step.timeoutMs ?? null,
    maxSteps: step.maxSteps ?? null,
    role: step.role ?? null,
    modelId: step.modelId ?? null
  };
}

/* Template rendering and validation */

const PLACEHOLDER_PATTERN = /\{\{\s*([^}]*?)\s*\}\}/g;
const STEP_VARIABLE_PATTERN = /^steps\.([a-zA-Z0-9_-]+)\.(output|status)$/;

export interface WorkflowTemplateContext {
  input: string;
  feedback?: string;
  steps: ReadonlyMap<string, { output?: string; status: string }>;
}

export function renderWorkflowTemplate(template: string, context: WorkflowTemplateContext): string {
  return template.replace(PLACEHOLDER_PATTERN, (full, rawName: string) => {
    const name = rawName.trim();
    if (name === "input") return context.input;
    if (name === "feedback") return context.feedback ?? "";
    const match = STEP_VARIABLE_PATTERN.exec(name);
    if (match) {
      const stepId = match[1] as string;
      const field = match[2] as string;
      const step = context.steps.get(stepId);
      if (!step) return "";
      if (field === "status") return step.status;
      return truncateChars(step.output ?? "", WORKFLOW_OUTPUT_INJECTION_CHARS).text;
    }
    return full;
  });
}

/** Returns plain issue messages for a workflow template. */
export function validateWorkflowTemplate(
  template: string,
  stepId: string,
  stepIds: ReadonlySet<string>,
  ancestors: ReadonlySet<string>
): string[] {
  const issues: string[] = [];
  if (template.length > WORKFLOW_INSTRUCTION_MAX_CHARS) {
    issues.push(`Template must be at most ${WORKFLOW_INSTRUCTION_MAX_CHARS} characters.`);
  }
  let match: RegExpExecArray | null;
  PLACEHOLDER_PATTERN.lastIndex = 0;
  while ((match = PLACEHOLDER_PATTERN.exec(template)) !== null) {
    const name = (match[1] ?? "").trim();
    if (name === "input" || name === "feedback") continue;
    const variable = STEP_VARIABLE_PATTERN.exec(name);
    if (!variable) {
      issues.push(
        `Unknown workflow template variable "{{${name}}}"; supported: {{input}}, {{feedback}}, {{steps.<id>.output}}, {{steps.<id>.status}}.`
      );
      continue;
    }
    const referenced = variable[1] as string;
    if (referenced === stepId) {
      issues.push(`Step "${stepId}" template cannot reference its own output.`);
      continue;
    }
    if (!stepIds.has(referenced)) {
      issues.push(`Template references unknown step "${referenced}".`);
      continue;
    }
    if (!ancestors.has(referenced)) {
      issues.push(
        `Template references step "${referenced}" which is not an upstream dependency of step "${stepId}".`
      );
    }
  }
  const stripped = template.replace(PLACEHOLDER_PATTERN, "");
  if (stripped.includes("{{") || stripped.includes("}}")) {
    issues.push("Template contains an unmatched {{ or }} placeholder.");
  }
  return issues;
}

export interface WorkflowConditionContext {
  input: string;
  steps: ReadonlyMap<string, { output?: string; status: string }>;
}

export function evaluateWorkflowCondition(
  condition: WorkflowCondition,
  context: WorkflowConditionContext
): boolean {
  if (condition.stepId !== undefined && condition.source === "step") {
    const step = context.steps.get(condition.stepId);
    if (!step) return false;
    const text = step.output ?? "";
    return matchesCondition(text, condition);
  }
  return matchesCondition(context.input, condition);
}

function matchesCondition(text: string, condition: WorkflowCondition): boolean {
  const lower = text.toLowerCase();
  if (condition.equals !== undefined && text.trim() !== condition.equals.trim()) return false;
  if (condition.contains !== undefined && !lower.includes(condition.contains.toLowerCase())) {
    return false;
  }
  if (condition.notContains !== undefined && lower.includes(condition.notContains.toLowerCase())) {
    return false;
  }
  return true;
}

/* Definition validation */

/** Validates step ids, dependencies, cycles, references, templates, conditions and mode structure. */
export function validateWorkflowDefinition(
  workflow: Pick<
    WorkflowConfig,
    "steps" | "mode" | "failurePolicy" | "maxConcurrency" | "requiredSteps" | "loop"
  >,
  refs: {
    agentIds?: ReadonlySet<string>;
    promptIds?: ReadonlySet<string>;
    modelIds?: ReadonlySet<string>;
  } = {}
): ConfigValidationIssue[] {
  const issues: ConfigValidationIssue[] = [];
  const ids = new Set<string>();
  for (const [index, step] of workflow.steps.entries()) {
    if (ids.has(step.id)) {
      issues.push({ path: `steps.${index}.id`, message: `Duplicate step id "${step.id}".` });
    }
    ids.add(step.id);
  }

  const byId = new Map(workflow.steps.map((step) => [step.id, step]));
  const ancestorCache = new Map<string, Set<string>>();
  const ancestorsOf = (id: string): Set<string> => {
    const cached = ancestorCache.get(id);
    if (cached) return cached;
    const result = new Set<string>();
    const stack = [...(byId.get(id)?.dependsOn ?? [])];
    while (stack.length > 0) {
      const current = stack.pop() as string;
      if (result.has(current)) continue;
      result.add(current);
      for (const next of byId.get(current)?.dependsOn ?? []) stack.push(next);
    }
    ancestorCache.set(id, result);
    return result;
  };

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
    if (step.modelId && refs.modelIds && !refs.modelIds.has(step.modelId)) {
      issues.push({
        path: `steps.${index}.modelId`,
        message: `Step "${step.id}" references unknown model "${step.modelId}".`
      });
    }
    const kind = step.kind ?? "agent";
    const ancestors = ancestorsOf(step.id);
    if (kind === "deterministic") {
      const template = step.template ?? "{{input}}";
      for (const message of validateWorkflowTemplate(template, step.id, ids, ancestors)) {
        issues.push({ path: `steps.${index}.template`, message });
      }
    } else if (step.instruction !== undefined) {
      for (const message of validateWorkflowTemplate(step.instruction, step.id, ids, ancestors)) {
        issues.push({ path: `steps.${index}.instruction`, message });
      }
    }
    if (step.when) {
      const hasMatcher =
        step.when.contains !== undefined ||
        step.when.equals !== undefined ||
        step.when.notContains !== undefined;
      if (!hasMatcher) {
        issues.push({
          path: `steps.${index}.when`,
          message: `Step "${step.id}" condition requires contains, equals or notContains.`
        });
      }
      if (step.when.source === "step") {
        if (!step.when.stepId) {
          issues.push({
            path: `steps.${index}.when.stepId`,
            message: `Step "${step.id}" step condition requires stepId.`
          });
        } else if (step.when.stepId === step.id) {
          issues.push({
            path: `steps.${index}.when.stepId`,
            message: `Step "${step.id}" condition cannot reference itself.`
          });
        } else if (!ids.has(step.when.stepId)) {
          issues.push({
            path: `steps.${index}.when.stepId`,
            message: `Step "${step.id}" condition references unknown step "${step.when.stepId}".`
          });
        } else if (!ancestors.has(step.when.stepId)) {
          issues.push({
            path: `steps.${index}.when.stepId`,
            message: `Step "${step.id}" condition step "${step.when.stepId}" must be an upstream dependency.`
          });
        }
      } else if (step.when.stepId !== undefined) {
        issues.push({
          path: `steps.${index}.when.stepId`,
          message: `Step "${step.id}" input condition cannot set stepId.`
        });
      }
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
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

  if (workflow.requiredSteps) {
    const seen = new Set<string>();
    for (const [index, id] of workflow.requiredSteps.entries()) {
      if (seen.has(id)) {
        issues.push({
          path: `requiredSteps.${index}`,
          message: `Duplicate required step "${id}".`
        });
      }
      seen.add(id);
      if (!ids.has(id)) {
        issues.push({
          path: `requiredSteps.${index}`,
          message: `requiredSteps references unknown step "${id}".`
        });
      }
    }
  }

  const mode = workflow.mode ?? "chain";
  if (mode === "parallel") {
    const steps = workflow.steps;
    let concurrentPair = false;
    for (let i = 0; i < steps.length && !concurrentPair; i += 1) {
      for (let j = i + 1; j < steps.length; j += 1) {
        const left = steps[i] as WorkflowStep;
        const right = steps[j] as WorkflowStep;
        const leftAfterRight = ancestorsOf(left.id).has(right.id);
        const rightAfterLeft = ancestorsOf(right.id).has(left.id);
        if (!leftAfterRight && !rightAfterLeft) {
          concurrentPair = true;
          break;
        }
      }
    }
    if (!concurrentPair) {
      issues.push({
        path: "mode",
        message: "parallel mode requires at least two independent steps that can run concurrently."
      });
    }
  } else if (mode === "routing") {
    if (!workflow.steps.some((step) => step.when !== undefined)) {
      issues.push({
        path: "mode",
        message: "routing mode requires at least one step with a when condition."
      });
    }
  } else if (mode === "orchestrator_workers") {
    const orchestrators = workflow.steps.filter((step) => step.role === "orchestrator");
    const workers = workflow.steps.filter((step) => step.role === "worker");
    if (orchestrators.length !== 1) {
      issues.push({
        path: "mode",
        message: "orchestrator_workers mode requires exactly one step with role orchestrator."
      });
    }
    if (workers.length === 0) {
      issues.push({
        path: "mode",
        message: "orchestrator_workers mode requires at least one step with role worker."
      });
    }
    const orchestratorId = orchestrators.length === 1 ? orchestrators[0]?.id : undefined;
    if (orchestratorId) {
      for (const worker of workers) {
        if (!ancestorsOf(worker.id).has(orchestratorId)) {
          issues.push({
            path: "mode",
            message: `Worker step "${worker.id}" must depend on orchestrator step "${orchestratorId}".`
          });
        }
      }
    }
  } else if (mode === "evaluator_optimizer") {
    const loop = workflow.loop;
    if (!loop) {
      issues.push({
        path: "loop",
        message: "evaluator_optimizer mode requires a loop configuration."
      });
    } else {
      const optimizer = byId.get(loop.optimizerStepId);
      const evaluator = byId.get(loop.evaluatorStepId);
      if (!optimizer) {
        issues.push({
          path: "loop.optimizerStepId",
          message: `Loop optimizer step "${loop.optimizerStepId}" does not exist.`
        });
      }
      if (!evaluator) {
        issues.push({
          path: "loop.evaluatorStepId",
          message: `Loop evaluator step "${loop.evaluatorStepId}" does not exist.`
        });
      }
      if (loop.optimizerStepId === loop.evaluatorStepId) {
        issues.push({
          path: "loop",
          message: "Loop optimizer and evaluator steps must be different."
        });
      }
      if (optimizer && optimizer.role !== "optimizer") {
        issues.push({
          path: "loop.optimizerStepId",
          message: `Loop optimizer step "${loop.optimizerStepId}" must have role optimizer.`
        });
      }
      if (evaluator && evaluator.role !== "evaluator") {
        issues.push({
          path: "loop.evaluatorStepId",
          message: `Loop evaluator step "${loop.evaluatorStepId}" must have role evaluator.`
        });
      }
      if (optimizer && ancestorsOf(optimizer.id).has(loop.evaluatorStepId)) {
        issues.push({
          path: "loop.optimizerStepId",
          message: "Loop optimizer step cannot depend on the evaluator step."
        });
      }
      for (const step of workflow.steps) {
        if (step.id === loop.evaluatorStepId) continue;
        if (step.dependsOn.includes(loop.optimizerStepId)) {
          issues.push({
            path: "steps",
            message: `Step "${step.id}" must depend on the evaluator step instead of the optimizer step.`
          });
        }
      }
    }
  } else if (mode !== "chain" && !(WORKFLOW_MODES as readonly string[]).includes(mode)) {
    issues.push({ path: "mode", message: `Unknown workflow mode "${String(mode)}".` });
  }

  return issues;
}

/* Execution/view contracts */

export type WorkflowPhase =
  "planning" | "running" | "paused" | "completed" | "failed" | "cancelled";
export type WorkflowStepStatus =
  "pending" | "running" | "paused" | "completed" | "failed" | "skipped" | "cancelled";

export interface WorkflowStepUsage {
  steps: number;
  toolCalls: number;
  modelRequests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface WorkflowStepRunInfo {
  id: string;
  name: string;
  kind: WorkflowStepKind;
  role?: WorkflowStepRole;
  dependsOn: string[];
  status: WorkflowStepStatus;
  attempts: number;
  iteration?: number;
  outputPreview?: string;
  outputChars?: number;
  error?: ToolErrorInfo;
  decision?: string;
  startedAt?: number;
  finishedAt?: number;
  durationMs?: number;
  usage?: WorkflowStepUsage;
}

export type WorkflowDecisionKind = "route" | "loop" | "failure_policy" | "completion";

export interface WorkflowDecisionRecord {
  ts: number;
  kind: WorkflowDecisionKind;
  stepId?: string;
  decision: string;
  reason: string;
}

export interface WorkflowLoopInfo {
  optimizerStepId: string;
  evaluatorStepId: string;
  iteration: number;
  maxIterations: number;
  passed: boolean | null;
}

export interface WorkflowCompletionInfo {
  requiredSteps: string[];
  explicit: boolean;
  satisfied: boolean | null;
}

export interface WorkflowSummaryStep {
  id: string;
  name: string;
  status: WorkflowStepStatus;
  attempts: number;
  outputPreview?: string;
  error?: ToolErrorInfo;
  durationMs?: number;
  usage?: WorkflowStepUsage;
}

export interface WorkflowSummary {
  status: string;
  answer: string;
  completedSteps: string[];
  failedSteps: string[];
  skippedSteps: string[];
  requiredSteps: string[];
  completionSatisfied: boolean;
  decisions: WorkflowDecisionRecord[];
  loop?: WorkflowLoopInfo;
  steps: WorkflowSummaryStep[];
}

export interface WorkflowRunInfo {
  workflowId: string;
  workflowName: string;
  workflowVersion: number;
  mode: WorkflowMode;
  failurePolicy: WorkflowFailurePolicy;
  maxConcurrency: number;
  phase: WorkflowPhase;
  steps: WorkflowStepRunInfo[];
  loop?: WorkflowLoopInfo;
  decisions: WorkflowDecisionRecord[];
  completion: WorkflowCompletionInfo;
  summary?: WorkflowSummary;
}

/** Compact workflow run entry for history lists. */
export interface WorkflowRunSummary {
  taskId: string;
  sessionId: string;
  workspaceId: string;
  workflowId: string;
  workflowName: string;
  workflowVersion: number;
  mode: WorkflowMode;
  state: string;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  stepsCompleted: number;
  stepsTotal: number;
}

/** Persisted per-step state inside workflow checkpoints. */
export interface WorkflowStepCheckpointState {
  status: WorkflowStepStatus;
  attempts: number;
  iteration?: number;
  output?: string;
  error?: ToolErrorInfo;
  decision?: string;
  startedAt?: number;
  finishedAt?: number;
  durationMs?: number;
  usage?: WorkflowStepUsage;
}

/** Budget slice reserved for one running agent step. */
export interface WorkflowStepBudgetAllocation {
  maxSteps: number;
  maxToolCalls: number;
  maxModelRequests: number;
  maxTotalTokens: number | null;
  maxChangedFiles: number;
}

/** Normalized step plan snapshotted for a run (checkpointed for deterministic resume). */
export interface WorkflowRunStepPlan {
  id: string;
  name: string;
  description?: string;
  kind: WorkflowStepKind;
  instruction?: string;
  template?: string;
  role?: WorkflowStepRole;
  agentId: string | null;
  promptId: string | null;
  modelId: string | null;
  dependsOn: string[];
  when?: WorkflowCondition;
  maxRetries: number;
  timeoutMs: number | null;
  maxSteps: number | null;
}

export interface WorkflowRunPlan {
  workflowId: string;
  name: string;
  version: number;
  mode: WorkflowMode;
  failurePolicy: WorkflowFailurePolicy;
  maxConcurrency: number;
  requiredSteps: string[] | null;
  loop: WorkflowLoopConfig | null;
  steps: WorkflowRunStepPlan[];
}

export function normalizeWorkflowStep(step: WorkflowStep): WorkflowStep {
  return {
    id: step.id,
    name: step.name,
    ...(step.description === undefined ? {} : { description: step.description }),
    agentId: step.agentId ?? null,
    promptId: step.promptId ?? null,
    dependsOn: [...new Set(step.dependsOn ?? [])],
    ...(step.kind === undefined ? {} : { kind: step.kind }),
    ...(step.instruction === undefined ? {} : { instruction: step.instruction }),
    ...(step.template === undefined ? {} : { template: step.template }),
    ...(step.role === undefined ? {} : { role: step.role }),
    ...(step.when === undefined ? {} : { when: { ...step.when } }),
    ...(step.maxRetries === undefined ? {} : { maxRetries: step.maxRetries }),
    ...(step.timeoutMs === undefined ? {} : { timeoutMs: step.timeoutMs }),
    ...(step.maxSteps === undefined ? {} : { maxSteps: step.maxSteps }),
    ...(step.modelId === undefined ? {} : { modelId: step.modelId })
  };
}

export function buildWorkflowRunPlan(workflow: WorkflowConfig): WorkflowRunPlan {
  const settings = effectiveWorkflowSettings(workflow);
  return {
    workflowId: workflow.id,
    name: workflow.name,
    version: workflow.version,
    mode: settings.mode,
    failurePolicy: settings.failurePolicy,
    maxConcurrency: settings.maxConcurrency,
    requiredSteps: settings.requiredSteps,
    loop: settings.loop,
    steps: workflow.steps.map((step) => {
      const effective = effectiveStepSettings(step);
      return {
        id: step.id,
        name: step.name,
        ...(step.description === undefined ? {} : { description: step.description }),
        kind: effective.kind,
        ...(step.instruction === undefined ? {} : { instruction: step.instruction }),
        ...(step.template === undefined ? {} : { template: step.template }),
        ...(effective.role === null ? {} : { role: effective.role }),
        agentId: step.agentId ?? null,
        promptId: step.promptId ?? null,
        modelId: effective.modelId,
        dependsOn: [...new Set(step.dependsOn ?? [])],
        ...(step.when === undefined ? {} : { when: { ...step.when } }),
        maxRetries: effective.maxRetries,
        timeoutMs: effective.timeoutMs,
        maxSteps: effective.maxSteps
      };
    })
  };
}
