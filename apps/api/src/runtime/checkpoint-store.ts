import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { HarnessError, type TaskCheckpoint } from "@response-harness/core";

const taskIdPattern = /^[A-Za-z0-9_-]{1,100}$/;

const checkpointSchema = z.object({
  version: z.literal(1),
  taskId: z.string().min(1).max(100),
  savedAt: z.number(),
  state: z.literal("paused"),
  agent: z.object({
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
  }),
  progress: z.object({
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
    updatedAt: z.number()
  }),
  usage: z.object({
    inputTokens: z.number().min(0),
    outputTokens: z.number().min(0),
    totalTokens: z.number().min(0),
    steps: z.number().int().min(0),
    modelRequests: z.number().int().min(0),
    toolCalls: z.number().int().min(0),
    unreportedRequests: z.number().int().min(0),
    usageReported: z.boolean(),
    byModel: z.array(z.unknown())
  })
});

/**
 * Atomic per-task checkpoint files under data/checkpoints. Only paused tasks
 * are resumed from checkpoints; a damaged checkpoint is reported, never
 * silently treated as valid state.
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

  async save(taskId: string, checkpoint: TaskCheckpoint): Promise<void> {
    const file = this.fileFor(taskId);
    await fs.mkdir(this.dir, { recursive: true });
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(checkpoint, null, 2), {
      encoding: "utf8",
      mode: 0o600
    });
    await fs.rename(temporary, file);
  }

  async load(taskId: string): Promise<TaskCheckpoint | null> {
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
    const checkpoint = validated.data as unknown as TaskCheckpoint;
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
