import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { HarnessError, type AnyTaskCheckpoint } from "@response-harness/core";

const taskIdPattern = /^[A-Za-z0-9_-]{1,100}$/;

const progressSchema = z.object({
  phase: z.enum([
    "queued",
    "starting",
    "model",
    "tool",
    "waiting_approval",
    "paused",
    "finalizing"
  ]),
  percent: z.number().min(0).max(100),
  currentStep: z.number().int().min(0),
  maxSteps: z.number().int().min(1),
  toolCalls: z.number().int().min(0),
  modelRequests: z.number().int().min(0),
  message: z.string().optional(),
  updatedAt: z.number(),
  workflowStepIndex: z.number().int().min(0).optional(),
  workflowTotalSteps: z.number().int().min(0).optional(),
  workflowStepId: z.string().max(64).optional()
});

const usageSchema = z.object({
  inputTokens: z.number().min(0),
  outputTokens: z.number().min(0),
  totalTokens: z.number().min(0),
  steps: z.number().int().min(0),
  modelRequests: z.number().int().min(0),
  toolCalls: z.number().int().min(0),
  unreportedRequests: z.number().int().min(0),
  usageReported: z.boolean(),
  byModel: z.array(z.unknown())
});

const agentStateSchema = z.object({
  messages: z.array(z.unknown()),
  steps: z.number().int().min(0),
  toolCalls: z.number().int().min(0),
  modelRequests: z.number().int().min(0),
  totalTokens: z.number().min(0),
  usage: z.object({
    inputTokens: z.number().min(0),
    outputTokens: z.number().min(0),
    totalTokens: z.number().min(0)
  }),
  usageReportedRequests: z.number().int().min(0),
  toolCallRecords: z.array(z.unknown()),
  changes: z.array(z.unknown()),
  answer: z.string(),
  finishReason: z.union([
    z.literal("stop"),
    z.literal("length"),
    z.literal("tool_calls"),
    z.literal("content_filter"),
    z.literal("other"),
    z.null()
  ]),
  activeElapsedMs: z.number().min(0)
});

const taskCheckpointSchema = z.object({
  version: z.literal(1),
  taskId: z.string().min(1).max(100),
  savedAt: z.number(),
  state: z.literal("paused"),
  agent: agentStateSchema,
  progress: progressSchema,
  usage: usageSchema
});

const workflowModeSchema = z.enum([
  "chain",
  "parallel",
  "routing",
  "orchestrator_workers",
  "evaluator_optimizer"
]);

const workflowLoopConfigSchema = z.object({
  optimizerStepId: z.string().min(1).max(64),
  evaluatorStepId: z.string().min(1).max(64),
  maxIterations: z.number().int().min(1).max(10),
  passContains: z.string().min(1).max(100)
});

const workflowStepPlanSchema = z
  .object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(100),
    kind: z.enum(["agent", "deterministic"]),
    agentId: z.string().max(200).nullable(),
    promptId: z.string().max(200).nullable(),
    modelId: z.string().max(200).nullable(),
    dependsOn: z.array(z.string().min(1).max(64)).max(100),
    maxRetries: z.number().int().min(0).max(5),
    timeoutMs: z.number().int().min(100).max(3_600_000).nullable(),
    maxSteps: z.number().int().min(1).max(100).nullable()
  })
  .passthrough();

const workflowPlanSchema = z.object({
  workflowId: z.string().min(1).max(200),
  name: z.string().min(1).max(100),
  version: z.number().int().min(1),
  mode: workflowModeSchema,
  failurePolicy: z.enum(["fail_fast", "continue"]),
  maxConcurrency: z.number().int().min(1).max(8),
  requiredSteps: z.array(z.string().min(1).max(64)).max(100).nullable(),
  loop: workflowLoopConfigSchema.nullable(),
  steps: z.array(workflowStepPlanSchema).min(1).max(100)
});

const stepUsageSchema = z.object({
  steps: z.number().int().min(0),
  toolCalls: z.number().int().min(0),
  modelRequests: z.number().int().min(0),
  inputTokens: z.number().min(0),
  outputTokens: z.number().min(0),
  totalTokens: z.number().min(0)
});

const stepErrorSchema = z.object({
  code: z.string().min(1).max(100),
  message: z.string().max(10_000)
});

const workflowStepStateSchema = z.object({
  status: z.enum(["pending", "running", "paused", "completed", "failed", "skipped", "cancelled"]),
  attempts: z.number().int().min(0),
  iteration: z.number().int().min(0).optional(),
  output: z.string().max(100_000).optional(),
  error: stepErrorSchema.optional(),
  decision: z.string().max(500).optional(),
  startedAt: z.number().optional(),
  finishedAt: z.number().optional(),
  durationMs: z.number().min(0).optional(),
  usage: stepUsageSchema.optional()
});

const decisionRecordSchema = z.object({
  ts: z.number(),
  kind: z.enum(["route", "loop", "failure_policy", "completion"]),
  stepId: z.string().max(64).optional(),
  decision: z.string().max(500),
  reason: z.string().max(10_000)
});

const allocationSchema = z.object({
  maxSteps: z.number().int().min(0),
  maxToolCalls: z.number().int().min(0),
  maxModelRequests: z.number().int().min(0),
  maxTotalTokens: z.number().min(0).nullable(),
  maxChangedFiles: z.number().int().min(0)
});

const activeStepSchema = z.object({
  stepId: z.string().min(1).max(64),
  attempt: z.number().int().min(1),
  iteration: z.number().int().min(0).optional(),
  agent: agentStateSchema,
  allocation: allocationSchema
});

const loopStateSchema = z.object({
  optimizerStepId: z.string().min(1).max(64),
  evaluatorStepId: z.string().min(1).max(64),
  iteration: z.number().int().min(0),
  maxIterations: z.number().int().min(1).max(10),
  passContains: z.string().min(1).max(100),
  feedback: z.string(),
  passed: z.boolean().nullable(),
  phase: z.enum(["optimizer", "evaluator", "done"]),
  lastOptimizerOutput: z.string().optional(),
  lastEvaluatorOutput: z.string().optional()
});

const ledgerSchema = z.object({
  steps: z.number().int().min(0),
  toolCalls: z.number().int().min(0),
  modelRequests: z.number().int().min(0),
  inputTokens: z.number().min(0),
  outputTokens: z.number().min(0),
  totalTokens: z.number().min(0),
  changedFiles: z.array(z.string().max(1000)).max(1000)
});

const workflowStateSchema = z.object({
  plan: workflowPlanSchema,
  steps: z.record(workflowStepStateSchema),
  loop: loopStateSchema.optional(),
  activeSteps: z.array(activeStepSchema).max(100),
  decisions: z.array(decisionRecordSchema).max(1000),
  ledger: ledgerSchema,
  elapsedMs: z.number().min(0),
  completionSatisfied: z.boolean().nullable()
});

const workflowCheckpointSchema = z.object({
  version: z.literal(2),
  taskId: z.string().min(1).max(100),
  savedAt: z.number(),
  state: z.literal("paused"),
  kind: z.literal("workflow"),
  workflow: workflowStateSchema,
  progress: progressSchema,
  usage: usageSchema
});

const checkpointSchema = z.discriminatedUnion("version", [
  taskCheckpointSchema,
  workflowCheckpointSchema
]);

/**
 * Atomic per-task checkpoint files under data/checkpoints. Version 1 stores a
 * single-agent checkpoint (Stage 2); version 2 stores workflow execution state
 * (Stage 6). A damaged checkpoint is reported, never silently treated as valid.
 */
export class CheckpointStore {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "checkpoints");
  }

  private fileFor(taskId: string): string {
    if (!taskIdPattern.test(taskId)) {
      throw new HarnessError("task_checkpoint_invalid", "Invalid task id for checkpoint access.");
    }
    return path.join(this.dir, `${taskId}.json`);
  }

  async save(taskId: string, checkpoint: AnyTaskCheckpoint): Promise<void> {
    const file = this.fileFor(taskId);
    await fs.mkdir(this.dir, { recursive: true });
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(checkpoint, null, 2), {
      encoding: "utf8",
      mode: 0o600
    });
    await fs.rename(temporary, file);
  }

  async load(taskId: string): Promise<AnyTaskCheckpoint | null> {
    const file = this.fileFor(taskId);
    let raw: string;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new HarnessError("task_checkpoint_invalid", "The task checkpoint is not valid JSON.");
    }
    const validated = checkpointSchema.safeParse(parsed);
    if (!validated.success) {
      throw new HarnessError("task_checkpoint_invalid", "The task checkpoint is malformed.", {
        details: { issues: validated.error.issues.slice(0, 5) }
      });
    }
    const checkpoint = validated.data as unknown as AnyTaskCheckpoint;
    if (checkpoint.taskId !== taskId) {
      throw new HarnessError(
        "task_checkpoint_invalid",
        "The task checkpoint belongs to another task."
      );
    }
    return checkpoint;
  }

  async remove(taskId: string): Promise<void> {
    await fs.rm(this.fileFor(taskId), { force: true });
  }
}
