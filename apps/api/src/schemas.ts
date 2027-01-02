import { z } from "zod";
import {
  agentConfigInputSchema,
  contextSettingsPatchSchema,
  isSafeSubtaskId,
  memorySettingsPatchSchema,
  MemoryScopeSchema,
  promptConfigInputSchema,
  SUBTASK_ID_PATTERN,
  toolConfigInputSchema,
  workflowConfigInputSchema
} from "@response-harness/core";

export {
  agentConfigInputSchema,
  promptConfigInputSchema,
  toolConfigInputSchema,
  workflowConfigInputSchema
};

export const workspaceIdSchema = z
  .string()
  .regex(
    /^[a-zA-Z0-9_-]{1,64}$/,
    "workspaceId must be 1-64 characters using letters, digits, '-' or '_'."
  );

export const createWorkspaceSchema = z.object({ id: workspaceIdSchema }).strict();

export const createSessionSchema = z
  .object({
    title: z.string().min(1).max(200).optional(),
    workspaceId: workspaceIdSchema,
    modelId: z.string().min(1).max(200).optional()
  })
  .strict();

const roleDefinitionSchema = z
  .object({
    id: z.string().min(1).max(48),
    name: z.string().min(1).max(80),
    description: z.string().max(500),
    systemPrompt: z.string().max(8_000),
    allowedTools: z.array(z.string().min(1).max(100)).max(100).nullable(),
    agentId: z.string().min(1).max(200).nullable().optional(),
    modelId: z.string().min(1).max(200).nullable().optional(),
    maxSteps: z.number().int().min(1).max(100).nullable().optional(),
    maxToolCalls: z.number().int().min(1).max(500).nullable().optional()
  })
  .strict();

const subtaskIdSchema = z
  .string()
  .regex(SUBTASK_ID_PATTERN)
  .refine((value) => isSafeSubtaskId(value), { message: "Reserved or invalid subtask id." });

export const plannedSubtaskInputSchema = z
  .object({
    id: subtaskIdSchema,
    title: z.string().min(1).max(200),
    description: z.string().max(4_000).optional(),
    role: z.string().min(1).max(64),
    dependsOn: z.array(z.string().min(1).max(48)).max(12).optional(),
    targetFiles: z.array(z.string().min(1).max(500)).max(40).optional(),
    maxSteps: z.number().int().min(1).max(100).optional(),
    timeoutMs: z.number().int().min(1_000).max(3_600_000).optional()
  })
  .strict();

export const multiAgentOptionsSchema = z
  .object({
    maxConcurrency: z.number().int().min(1).max(6).optional(),
    requirePlanConfirmation: z.boolean().optional(),
    mode: z.enum(["auto", "parallel", "serial"]).optional(),
    planStrategy: z.enum(["deterministic", "model"]).optional(),
    roles: z.array(roleDefinitionSchema).max(16).optional(),
    subtasks: z.array(plannedSubtaskInputSchema).min(1).max(12).optional()
  })
  .strict();

export const planDecisionSchema = z
  .object({
    action: z.enum(["approve", "update", "reject"]),
    tasks: z.array(plannedSubtaskInputSchema).min(1).max(12).optional(),
    summary: z.string().max(2_000).optional(),
    reason: z.string().max(2_000).optional()
  })
  .strict();

export const createTaskSchema = z
  .object({
    sessionId: z.string().min(1).max(100).optional(),
    workspaceId: workspaceIdSchema,
    prompt: z.string().min(1).max(12_000),
    modelId: z.string().min(1).max(200).optional(),
    agentId: z.string().min(1).max(200).optional(),
    workflowId: z.string().min(1).max(200).optional(),
    multiAgent: multiAgentOptionsSchema.optional(),
    memoryOptions: z.object({ enabled: z.boolean() }).strict().optional(),
    autoStart: z.boolean().optional(),
    options: z
      .object({
        maxSteps: z.number().int().min(1).max(100).optional(),
        maxToolCalls: z.number().int().min(1).max(500).optional(),
        maxWallClockMs: z.number().int().min(1_000).max(3_600_000).optional()
      })
      .strict()
      .optional()
  })
  .strict();

export const approvalSchema = z
  .object({
    approvalId: z.string().min(1).max(100),
    value: z.enum(["allow", "deny", "allow_always"])
  })
  .strict();

export const changeSchema = z
  .object({
    changeId: z.string().min(1).max(100),
    action: z.enum(["accept", "reject"])
  })
  .strict();

export const upsertModelSchema = z
  .object({
    label: z.string().min(1).max(100),
    kind: z.enum(["openai-compatible", "deepseek", "mock"]).optional(),
    baseUrl: z.string().max(500).optional(),
    model: z.string().min(1).max(200),
    apiKey: z.string().max(500).optional(),
    temperature: z.number().min(0).max(2).optional(),
    timeoutMs: z.number().int().min(1_000).max(600_000).optional(),
    enabled: z.boolean().optional(),
    capabilities: z.array(z.string().min(1).max(100)).max(20).optional(),
    maxRetries: z.number().int().min(0).max(5).optional(),
    topP: z.number().min(0).max(1).optional(),
    maxOutputTokens: z.number().int().min(1).max(100_000).optional(),
    isDefault: z.boolean().optional()
  })
  .strict();

export const updateSettingsSchema = z
  .object({
    toolPolicy: z.enum(["allow", "ask", "deny"]).optional(),
    memory: memorySettingsPatchSchema.optional(),
    context: contextSettingsPatchSchema.optional()
  })
  .strict()
  .refine(
    (value) =>
      value.toolPolicy !== undefined || value.memory !== undefined || value.context !== undefined,
    {
      message: "At least one of toolPolicy, memory or context is required."
    }
  );

export const memoryCreateSchema = z
  .object({
    scope: MemoryScopeSchema,
    key: z.string().min(1).max(80),
    content: z.string().min(1).max(4_000),
    workspaceId: workspaceIdSchema.optional(),
    sessionId: z.string().min(1).max(100).optional(),
    tags: z.array(z.string().min(1).max(32)).max(8).optional(),
    importance: z.number().int().min(1).max(5).optional(),
    pinned: z.boolean().optional(),
    retentionDays: z.number().int().min(0).max(3_650).optional()
  })
  .strict();

export const memoryUpdateSchema = z
  .object({
    content: z.string().min(1).max(4_000).optional(),
    tags: z.array(z.string().min(1).max(32)).max(8).optional(),
    importance: z.number().int().min(1).max(5).optional(),
    pinned: z.boolean().optional(),
    retentionDays: z.number().int().min(0).max(3_650).optional(),
    expectedRevision: z.number().int().min(1).optional()
  })
  .strict()
  .refine(
    (value) =>
      value.content !== undefined ||
      value.tags !== undefined ||
      value.importance !== undefined ||
      value.pinned !== undefined ||
      value.retentionDays !== undefined,
    { message: "At least one editable field is required." }
  );

export const memoryClearSchema = z
  .object({
    scope: MemoryScopeSchema.optional(),
    workspaceId: workspaceIdSchema.optional(),
    sessionId: z.string().min(1).max(100).optional()
  })
  .strict();

export const configValidateSchema = z
  .object({
    section: z.enum(["prompt", "agent", "tool", "workflow"]),
    value: z.unknown()
  })
  .strict();

export const writeFileSchema = z
  .object({
    path: z.string().min(1).max(500),
    content: z.string().max(1_000_000)
  })
  .strict();

export type CreateTaskBody = z.infer<typeof createTaskSchema>;
export type CreateSessionBody = z.infer<typeof createSessionSchema>;
export type UpsertModelBody = z.infer<typeof upsertModelSchema>;
