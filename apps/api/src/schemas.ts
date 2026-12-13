import { z } from "zod";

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

export const createTaskSchema = z
  .object({
    sessionId: z.string().min(1).max(100).optional(),
    workspaceId: workspaceIdSchema,
    prompt: z.string().min(1).max(12_000),
    modelId: z.string().min(1).max(200).optional(),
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
    isDefault: z.boolean().optional()
  })
  .strict();

export const updateSettingsSchema = z
  .object({ toolPolicy: z.enum(["allow", "ask", "deny"]) })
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
