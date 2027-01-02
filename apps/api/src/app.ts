import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import {
  HarnessError,
  isHarnessError,
  type AgentBudget,
  type ApiErrorBody,
  type ErrorCode,
  type FileContent,
  type HealthInfo,
  type ModelProvider,
  type SessionDetail,
  type SessionInfo,
  type TaskDetail,
  type TaskEvent,
  type TaskInfo,
  type TaskOptions,
  type TaskState,
  type WorkflowRunSummary,
  type WorkspaceInfo,
  extensionRefreshSchema,
  extensionToggleSchema,
  mcpServerInputSchema,
  mcpServerUpdateSchema,
  pluginConfigUpdateSchema,
  pluginManifestPayloadSchema
} from "@response-harness/core";
import { AgentOrchestrator } from "@response-harness/core";
import type { PlanDecision } from "@response-harness/core";
import {
  gitDiff,
  gitStatus,
  listDirectory,
  readTextFile,
  writeTextFile
} from "@response-harness/tools";
import { resolveChange } from "./changes.js";
import { ConfigService } from "./config-service.js";
import { EventHub } from "./events.js";
import { ExtensionService } from "./extension-service.js";
import { createFileKeyStore, type KeyCodec } from "./keystore.js";
import { isLoopbackAddress } from "./loopback.js";
import { MemoryService, type MemoryListFilter } from "./memory-service.js";
import { ModelRegistry } from "./models.js";
import { RuntimeEngine } from "./runtime/runtime-engine.js";
import { ACTIVE_TASK_STATES } from "./runtime/task-lifecycle.js";
import {
  agentConfigInputSchema,
  approvalSchema,
  changeSchema,
  configValidateSchema,
  createSessionSchema,
  createTaskSchema,
  memoryClearSchema,
  memoryCreateSchema,
  memoryUpdateSchema,
  planDecisionSchema,
  createWorkspaceSchema,
  promptConfigInputSchema,
  toolConfigInputSchema,
  updateSettingsSchema,
  upsertModelSchema,
  workflowConfigInputSchema,
  workspaceIdSchema,
  writeFileSchema
} from "./schemas.js";
import type { ApiSettings } from "./settings.js";
import { Store, type ModelConfigRecord } from "./store.js";
import { buildTaskDetail } from "./task-view.js";
import {
  assertWorkspaceDirectory,
  createWorkspace,
  listWorkspaces,
  workspacePath
} from "./workspaces.js";

const execFileAsync = promisify(execFile);
const ACTIVE_STATES = ACTIVE_TASK_STATES;
const HEARTBEAT_MS = 15_000;

export interface BuildAppOptions {
  settings: ApiSettings;
  logger?: boolean;
  /** Supplied by the desktop shell so API keys are encrypted by the OS. */
  keyCodec?: KeyCodec;
  /** Skips the git probe; used by tests. */
  gitAvailable?: boolean;
  /** Replaces provider construction; used by tests. */
  providerFactory?: (record: ModelConfigRecord) => ModelProvider;
  /** Overrides the user home directory used for user-level skills/plugins. */
  homeDir?: string;
}

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  invalid_request: 400,
  payload_too_large: 413,
  not_found: 404,
  workspace_not_found: 404,
  workspace_exists: 409,
  workspace_invalid: 400,
  workspace_escape: 400,
  secret_file_blocked: 403,
  file_too_large: 413,
  unsupported_file: 415,
  provider_unconfigured: 503,
  provider_timeout: 504,
  provider_aborted: 499,
  provider_auth: 502,
  provider_rate_limited: 502,
  provider_bad_request: 502,
  provider_upstream: 502,
  provider_network: 502,
  provider_invalid_response: 502,
  provider_truncated: 502,
  config_invalid: 400,
  config_in_use: 409,
  config_unavailable: 503,
  config_forbidden: 403,
  tool_unknown: 400,
  tool_denied: 403,
  tool_invalid_input: 400,
  tool_failed: 500,
  tool_timeout: 504,
  tool_cancelled: 499,
  budget_exceeded: 429,
  task_timeout: 504,
  task_cancelled: 499,
  task_invalid_state: 409,
  task_checkpoint_invalid: 409,
  memory_secret_rejected: 400,
  memory_scope_forbidden: 403,
  workflow_step_failed: 500,
  workflow_completion_failed: 500,
  internal: 500
};

function errorBody(
  code: string,
  message: string,
  requestId: string,
  details?: unknown
): ApiErrorBody {
  return {
    error: {
      code,
      message,
      requestId,
      ...(details === undefined ? {} : { details })
    }
  };
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new HarnessError("invalid_request", "Request body validation failed.", {
      details: { issues: parsed.error.issues }
    });
  }
  return parsed.data;
}

function param(request: FastifyRequest, name: string): string {
  const value = (request.params as Record<string, string | undefined>)[name];
  if (value === undefined) {
    throw new HarnessError("invalid_request", `Missing path parameter "${name}".`);
  }
  return value;
}

function queryValue(request: FastifyRequest, name: string): string | undefined {
  return (request.query as Record<string, string | undefined>)[name];
}

const toolCatalogQuerySchema = z
  .object({
    query: z.string().max(100).optional(),
    origin: z.enum(["builtin", "skill", "plugin", "mcp"]).optional(),
    riskLevel: z.enum(["L0", "L1", "L2", "L3", "L4", "L5"]).optional(),
    category: z.string().min(1).max(64).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
    offset: z.coerce.number().int().min(0).max(1000).optional()
  })
  .strict();

function parseToolCatalogQuery(request: FastifyRequest) {
  const parsed = toolCatalogQuerySchema.safeParse(request.query ?? {});
  if (!parsed.success) {
    throw new HarnessError("invalid_request", "Invalid tool catalog query.", {
      details: { issues: parsed.error.issues }
    });
  }
  return parsed.data;
}

function clampBudget(base: AgentBudget, options: TaskOptions | undefined): AgentBudget {
  const clamp = (requested: number | undefined, max: number): number =>
    requested === undefined ? max : Math.min(Math.max(1, Math.floor(requested)), max);
  return {
    ...base,
    maxSteps: clamp(options?.maxSteps, base.maxSteps),
    maxToolCalls: clamp(options?.maxToolCalls, base.maxToolCalls),
    maxWallClockMs: clamp(options?.maxWallClockMs, base.maxWallClockMs)
  };
}

async function probeGit(gitPath: string): Promise<boolean> {
  try {
    await execFileAsync(gitPath, ["--version"], { timeout: 5_000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { settings } = options;

  const store = new Store(settings.dataDir);
  await store.init();
  if (store.isNew) {
    await store.updateSettings({ toolPolicy: settings.toolPolicy });
  }
  const keys = createFileKeyStore(path.join(settings.dataDir, "keys.json"), options.keyCodec);
  const models = new ModelRegistry(
    store,
    keys,
    settings,
    options.providerFactory === undefined ? {} : { createProvider: options.providerFactory }
  );
  await models.seed();

  const hub = new EventHub();
  const gitAvailable = options.gitAvailable ?? (await probeGit(settings.gitPath));
  const config = new ConfigService(store, models, settings, { gitAvailable });
  await config.seed();
  const extensions = new ExtensionService({
    settings,
    store,
    keys,
    builtinTools: () => config.builtinToolCatalogEntries(),
    ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir })
  });
  await extensions.init();
  config.setExtensionToolProvider(() => extensions.toolCatalogEntries());
  await extensions.refresh(null);
  const memory = new MemoryService(settings.dataDir, () => store.settings.memory);
  await memory.init();
  const runner = new RuntimeEngine({
    settings,
    store,
    hub,
    models,
    config,
    gitAvailable,
    extensions,
    memory
  });
  await runner.recoverInterrupted();

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 4 * 1024 * 1024,
    requestTimeout: 0,
    connectionTimeout: 0,
    // Use the socket address for trust decisions. Do not trust
    // X-Forwarded-For / X-Real-IP, which clients can spoof.
    trustProxy: false
  });

  app.addHook("onClose", async () => {
    await runner.shutdown();
    await extensions.close();
  });

  // Configuration changes contain model endpoints and tool policy. The API is
  // local-first and has no account system yet, so reject configuration writes
  // from non-loopback clients instead of pretending there is real auth.
  app.addHook("preHandler", async (request) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return;
    // Use the matched route pattern, not the raw URL: percent-encoded paths can
    // reach the same handler while evading a raw-string check.
    const pathname = (request.routeOptions.url ?? "").replace(/\/$/, "");
    if (!/^\/api\/v1\/(settings|models|config|extensions|memory)(\/|$)/.test(pathname)) return;
    if (pathname === "/api/v1/config/validate") return;
    if (!isLoopbackAddress(request.ip)) {
      throw new HarnessError(
        "config_forbidden",
        "Configuration writes are restricted to loopback clients."
      );
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (isHarnessError(error)) {
      const status = STATUS_BY_CODE[error.code] ?? 500;
      request.log.warn({ code: error.code, status }, error.message);
      return reply
        .code(status)
        .send(
          errorBody(
            error.code,
            error.message,
            request.id,
            error.code === "invalid_request" ? error.details : undefined
          )
        );
    }

    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : 500;
    if (statusCode === 413) {
      return reply
        .code(413)
        .send(errorBody("payload_too_large", "The request body is too large.", request.id));
    }
    if (statusCode >= 400 && statusCode < 500) {
      return reply
        .code(statusCode)
        .send(errorBody("invalid_request", "The request could not be processed.", request.id));
    }
    request.log.error(error);
    return reply.code(500).send(errorBody("internal", "Internal server error.", request.id));
  });

  const requireTask = (id: string): TaskInfo => {
    const task = store.getTask(id);
    if (!task) throw new HarnessError("not_found", "The task does not exist.");
    return task;
  };

  const requireWorkspace = async (id: string | undefined): Promise<string> => {
    const parsed = workspaceIdSchema.safeParse(id);
    if (!parsed.success) {
      throw new HarnessError("invalid_request", "Invalid workspace id.");
    }
    const absolute = workspacePath(settings.workspaceRoot, parsed.data);
    await assertWorkspaceDirectory(absolute);
    return absolute;
  };

  const optionalExtensionWorkspace = async (
    workspaceId: string | undefined
  ): Promise<{ id: string; dir: string } | null> => {
    if (workspaceId === undefined || workspaceId === "") return null;
    const dir = await requireWorkspace(workspaceId);
    return { id: workspaceId, dir };
  };

  const requiredPluginWorkspace = async (
    workspaceId: string | undefined
  ): Promise<{ id: string; dir: string }> => {
    const workspace = await optionalExtensionWorkspace(workspaceId);
    if (!workspace) {
      throw new HarnessError(
        "invalid_request",
        'Plugin write operations require a valid "workspace" query parameter.'
      );
    }
    return workspace;
  };

  const detailOf = (task: TaskInfo): TaskDetail => buildTaskDetail(task, store.readEvents(task.id));

  /* Health and settings */

  app.get("/health", async (): Promise<HealthInfo> => {
    const defaultId = models.defaultId();
    const record = defaultId ? store.getModelConfig(defaultId) : undefined;
    return {
      status: "ok",
      name: "Response Harness",
      version: settings.version,
      provider: {
        kind: record?.kind ?? settings.providerKind,
        model: record?.model ?? "",
        configured: record !== undefined,
        hasKey: record ? (await keys.get(record.id)) !== null : false
      },
      limits: {
        ...settings.budget,
        maxFileBytes: settings.toolLimits.maxFileBytes,
        maxListEntries: settings.toolLimits.maxListEntries,
        maxSearchResults: settings.toolLimits.maxSearchResults,
        maxDiffBytes: settings.toolLimits.maxDiffBytes
      },
      settings: {
        toolPolicy: store.settings.toolPolicy,
        gitAvailable,
        commandsEnabled: settings.allowCommands,
        dataDir: settings.dataDir
      }
    };
  });

  app.get("/api/v1/settings", async () => ({
    toolPolicy: store.settings.toolPolicy,
    memory: store.settings.memory,
    context: store.settings.context,
    gitAvailable,
    commandsEnabled: settings.allowCommands,
    dataDir: settings.dataDir,
    keyStorage: keys.describe(),
    storeNotice: store.notice
  }));

  app.put("/api/v1/settings", async (request) => {
    const body = parseBody(updateSettingsSchema, request.body);
    const updated = await store.updateSettings({
      ...(body.toolPolicy === undefined ? {} : { toolPolicy: body.toolPolicy }),
      ...(body.memory === undefined ? {} : { memory: body.memory }),
      ...(body.context === undefined ? {} : { context: body.context })
    });
    return { toolPolicy: updated.toolPolicy, memory: updated.memory, context: updated.context };
  });

  /* Stage 8 Memory */

  const memoryFilterFromQuery = (request: FastifyRequest): MemoryListFilter => {
    const scopeRaw = queryValue(request, "scope");
    const scope: "user" | "project" | "session" | undefined =
      scopeRaw === undefined || scopeRaw === ""
        ? undefined
        : scopeRaw === "user" || scopeRaw === "project" || scopeRaw === "session"
          ? scopeRaw
          : (() => {
              throw new HarnessError("invalid_request", "Invalid memory scope filter.");
            })();
    const workspaceId = queryValue(request, "workspaceId");
    const sessionId = queryValue(request, "sessionId");
    const query = queryValue(request, "query");
    return {
      ...(scope === undefined ? {} : { scope }),
      ...(workspaceId === undefined ? {} : { workspaceId }),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(query === undefined ? {} : { query })
    };
  };

  app.get("/api/v1/memory", async (request) => ({
    entries: memory.list(memoryFilterFromQuery(request))
  }));

  app.post("/api/v1/memory", async (request, reply) => {
    const body = parseBody(memoryCreateSchema, request.body);
    if (body.scope === "project") {
      if (!body.workspaceId) {
        throw new HarnessError("invalid_request", "Project-scoped memory requires workspaceId.");
      }
      await requireWorkspace(body.workspaceId);
    }
    if (body.scope === "session") {
      if (!body.sessionId || !store.getSession(body.sessionId)) {
        throw new HarnessError(
          "invalid_request",
          "Session-scoped memory requires an existing sessionId."
        );
      }
      if (body.workspaceId) {
        const session = store.getSession(body.sessionId);
        if (session && session.workspaceId !== body.workspaceId) {
          throw new HarnessError("invalid_request", "Session belongs to a different workspace.");
        }
      }
    }
    const result = await memory.create({
      ...body,
      actor: "user",
      source: "user",
      trust: "user"
    });
    return reply.code(201).send(result);
  });

  app.put("/api/v1/memory/:id", async (request) => {
    const body = parseBody(memoryUpdateSchema, request.body);
    const { expectedRevision, ...patch } = body;
    const entry = await memory.update(param(request, "id"), patch, {
      actor: "user",
      ...(expectedRevision === undefined ? {} : { expectedRevision })
    });
    return { entry };
  });

  app.delete("/api/v1/memory/:id", async (request) => {
    const removed = await memory.delete(param(request, "id"), "user");
    return { ok: true, id: removed.id };
  });

  app.post("/api/v1/memory/clear", async (request) => {
    const body = parseBody(memoryClearSchema, request.body);
    const removed = await memory.clear(body);
    return { removed };
  });

  app.get("/api/v1/memory/export", async (request, reply) => {
    const data = memory.exportData(memoryFilterFromQuery(request));
    if (queryValue(request, "download") === "1") {
      reply.header("content-disposition", 'attachment; filename="harness-memory-export.json"');
    }
    return data;
  });

  app.get("/api/v1/memory/audit", async (request) => {
    const rawLimit = queryValue(request, "limit");
    const limit = rawLimit === undefined ? 100 : Number.parseInt(rawLimit, 10);
    if (!Number.isFinite(limit) || limit < 1 || limit > 500) {
      throw new HarnessError(
        "invalid_request",
        "Audit limit must be an integer between 1 and 500."
      );
    }
    return { entries: memory.auditLog(limit) };
  });

  /* Stage 1 configuration center */

  app.get("/api/v1/config", async () => config.snapshot());
  app.get("/api/v1/config/status", async () => ({
    ...(await config.status()),
    keyStorage: keys.describe()
  }));
  app.get("/api/v1/providers", async () => ({ providers: config.providers() }));

  app.post("/api/v1/config/validate", async (request) => {
    const body = parseBody(configValidateSchema, request.body);
    return config.validate(body.section, body.value);
  });

  app.get("/api/v1/config/prompts", async () => ({ prompts: store.listPrompts() }));
  app.post("/api/v1/config/prompts", async (request, reply) => {
    const body = parseBody(promptConfigInputSchema, request.body);
    return reply.code(201).send(await config.createPrompt(body));
  });
  app.put("/api/v1/config/prompts/:id", async (request) => {
    const body = parseBody(promptConfigInputSchema, request.body);
    return config.updatePrompt(param(request, "id"), body);
  });
  app.delete("/api/v1/config/prompts/:id", async (request, reply) => {
    await config.removePrompt(param(request, "id"));
    return reply.code(204).send();
  });

  app.get("/api/v1/config/agents", async () => ({ agents: store.listAgents() }));
  app.post("/api/v1/config/agents", async (request, reply) => {
    const body = parseBody(agentConfigInputSchema, request.body);
    return reply.code(201).send(await config.createAgent(body));
  });
  app.put("/api/v1/config/agents/:id", async (request) => {
    const body = parseBody(agentConfigInputSchema, request.body);
    return config.updateAgent(param(request, "id"), body);
  });
  app.delete("/api/v1/config/agents/:id", async (request, reply) => {
    await config.removeAgent(param(request, "id"));
    return reply.code(204).send();
  });

  app.get("/api/v1/config/tools", async () => ({ tools: config.toolViewsForApi() }));
  app.get("/api/v1/config/tools/catalog", async (request) =>
    config.searchToolCatalog(parseToolCatalogQuery(request))
  );
  app.put("/api/v1/config/tools/:name", async (request) => {
    const body = parseBody(toolConfigInputSchema, request.body);
    return config.updateTool(param(request, "name"), body);
  });

  app.get("/api/v1/config/workflows", async () => ({ workflows: store.listWorkflows() }));
  app.post("/api/v1/config/workflows", async (request, reply) => {
    const body = parseBody(workflowConfigInputSchema, request.body);
    return reply.code(201).send(await config.createWorkflow(body));
  });
  app.put("/api/v1/config/workflows/:id", async (request) => {
    const body = parseBody(workflowConfigInputSchema, request.body);
    return config.updateWorkflow(param(request, "id"), body);
  });
  app.delete("/api/v1/config/workflows/:id", async (request, reply) => {
    await config.removeWorkflow(param(request, "id"));
    return reply.code(204).send();
  });

  app.get("/api/v1/config/workflows/:id/runs", async (request) => {
    const workflow = store.getWorkflow(param(request, "id"));
    if (!workflow) throw new HarnessError("not_found", "The workflow does not exist.");
    const limitRaw = Number(queryValue(request, "limit") ?? 20);
    const limit = Number.isFinite(limitRaw) ? Math.min(50, Math.max(1, Math.floor(limitRaw))) : 20;
    const runs: WorkflowRunSummary[] = store
      .listWorkflowRuns(workflow.id)
      .slice(0, limit)
      .map((task) => {
        const detail = detailOf(task);
        const workflowRun = detail.workflow;
        return {
          taskId: task.id,
          sessionId: task.sessionId,
          workspaceId: task.workspaceId,
          workflowId: task.workflowId ?? workflow.id,
          workflowName: task.workflowName ?? workflow.name,
          workflowVersion: task.workflowVersion ?? workflow.version,
          mode: workflowRun?.mode ?? "chain",
          state: detail.state,
          createdAt: task.createdAt,
          startedAt: detail.startedAt ?? task.startedAt,
          finishedAt: detail.finishedAt ?? task.finishedAt,
          stepsCompleted:
            workflowRun?.steps.filter((step) => step.status === "completed").length ?? 0,
          stepsTotal: workflowRun?.steps.length ?? 0
        };
      });
    return { runs };
  });

  /* Stage 3 extensions: Skills / declarative plugins / MCP */

  app.get("/api/v1/extensions", async (request) => {
    const workspace = await optionalExtensionWorkspace(queryValue(request, "workspace"));
    return extensions.refreshFromApi(workspace);
  });

  app.post("/api/v1/extensions/refresh", async (request) => {
    const body = parseBody(extensionRefreshSchema, request.body ?? {});
    const workspace = await optionalExtensionWorkspace(body.workspaceId);
    return extensions.refreshFromApi(workspace);
  });

  app.get("/api/v1/extensions/audit", async (request) => {
    const raw = Number(queryValue(request, "limit") ?? 100);
    return { entries: extensions.auditLog(Number.isFinite(raw) ? raw : 100) };
  });

  app.put("/api/v1/extensions/skills/:name", async (request) => {
    const body = parseBody(extensionToggleSchema, request.body);
    const workspaceId = queryValue(request, "workspace");
    if (workspaceId !== undefined && workspaceId !== "") {
      await extensions.refresh(await optionalExtensionWorkspace(workspaceId));
    }
    return extensions.setSkillEnabled(param(request, "name"), body.enabled);
  });

  app.put("/api/v1/extensions/plugins/:id", async (request) => {
    const body = parseBody(extensionToggleSchema, request.body);
    const workspace = await requiredPluginWorkspace(queryValue(request, "workspace"));
    return extensions.setPluginEnabled(param(request, "id"), body.enabled, workspace);
  });

  /* Stage 4 plugin detail, configuration and lifecycle */

  app.get("/api/v1/extensions/plugins/:id", async (request) => {
    const workspace = await optionalExtensionWorkspace(queryValue(request, "workspace"));
    return extensions.pluginDetail(param(request, "id"), workspace ?? undefined);
  });

  app.post("/api/v1/extensions/plugins/install", async (request, reply) => {
    const body = parseBody(pluginManifestPayloadSchema, request.body);
    const workspace = await requiredPluginWorkspace(queryValue(request, "workspace"));
    const snapshot = await extensions.installPlugin(body.manifest, workspace);
    return reply.code(201).send(snapshot);
  });

  app.put("/api/v1/extensions/plugins/:id/config", async (request) => {
    const body = parseBody(pluginConfigUpdateSchema, request.body);
    const workspace = await requiredPluginWorkspace(queryValue(request, "workspace"));
    return extensions.setPluginConfig(param(request, "id"), body.values, workspace);
  });

  app.post("/api/v1/extensions/plugins/:id/upgrade", async (request) => {
    const body = parseBody(pluginManifestPayloadSchema, request.body);
    const workspace = await requiredPluginWorkspace(queryValue(request, "workspace"));
    return extensions.upgradePlugin(param(request, "id"), body.manifest, workspace);
  });

  app.post("/api/v1/extensions/plugins/:id/rollback", async (request) => {
    const workspace = await requiredPluginWorkspace(queryValue(request, "workspace"));
    return extensions.rollbackPlugin(param(request, "id"), workspace);
  });

  app.delete("/api/v1/extensions/plugins/:id", async (request) => {
    const workspace = await requiredPluginWorkspace(queryValue(request, "workspace"));
    return extensions.uninstallPlugin(param(request, "id"), workspace);
  });

  app.post("/api/v1/extensions/mcp", async (request, reply) => {
    const body = parseBody(mcpServerInputSchema, request.body);
    const snapshot = await extensions.createMcpServer(body);
    return reply.code(201).send(snapshot);
  });

  app.put("/api/v1/extensions/mcp/:id", async (request) => {
    const id = param(request, "id");
    const rawBody =
      request.body !== null && typeof request.body === "object"
        ? (request.body as Record<string, unknown>)
        : request.body;
    const existing = store.extensionSettings.mcpServers.find((server) => server.id === id);
    let candidate = rawBody;
    if (existing && rawBody !== null && typeof rawBody === "object") {
      const b = rawBody as Record<string, unknown>;
      const transport =
        typeof b.transport === "string" ? b.transport : (existing.transport ?? "stdio");
      candidate = {
        ...b,
        ...(b.transport === undefined ? { transport } : {}),
        ...(b.command === undefined && transport === "stdio" && existing.command !== undefined
          ? { command: existing.command }
          : {}),
        ...(b.url === undefined && transport !== "stdio" && existing.url !== undefined
          ? { url: existing.url }
          : {})
      };
    }
    const body = parseBody(mcpServerUpdateSchema, candidate);
    return extensions.updateMcpServer(id, body);
  });

  app.delete("/api/v1/extensions/mcp/:id", async (request) =>
    extensions.removeMcpServer(param(request, "id"))
  );

  app.post("/api/v1/extensions/mcp/:id/reconnect", async (request) =>
    extensions.reconnectMcpServer(param(request, "id"))
  );

  app.post("/api/v1/extensions/mcp/:id/health", async (request) =>
    extensions.checkMcpServerHealth(param(request, "id"))
  );

  /* Workspaces, files and git */

  app.get("/api/v1/workspaces", async (): Promise<{ workspaces: WorkspaceInfo[] }> => ({
    workspaces: await listWorkspaces(settings.workspaceRoot)
  }));

  app.post("/api/v1/workspaces", async (request, reply) => {
    const body = parseBody(createWorkspaceSchema, request.body);
    const workspace = await createWorkspace(settings.workspaceRoot, body.id);
    return reply.code(201).send(workspace);
  });

  app.get("/api/v1/workspaces/:id/files", async (request) => {
    const workspace = await requireWorkspace(param(request, "id"));
    const listing = await listDirectory(
      workspace,
      queryValue(request, "path") || ".",
      settings.toolLimits.maxListEntries
    );
    return listing;
  });

  app.get("/api/v1/workspaces/:id/file", async (request): Promise<FileContent> => {
    const workspace = await requireWorkspace(param(request, "id"));
    const target = queryValue(request, "path");
    if (!target) throw new HarnessError("invalid_request", "A path query parameter is required.");
    const file = await readTextFile(
      workspace,
      target,
      settings.toolLimits.maxFileBytes,
      settings.toolLimits.maxFileBytes
    );
    return {
      path: target,
      content: file.content,
      size: file.size,
      truncated: file.truncated,
      binary: false
    };
  });

  app.put("/api/v1/workspaces/:id/file", async (request) => {
    const workspace = await requireWorkspace(param(request, "id"));
    const body = parseBody(writeFileSchema, request.body);
    const outcome = await writeTextFile(workspace, body.path, body.content, settings.toolLimits);
    return {
      path: body.path,
      changed: outcome.changed,
      bytes: Buffer.byteLength(body.content, "utf8")
    };
  });

  app.get("/api/v1/workspaces/:id/git/status", async (request) => {
    const workspace = await requireWorkspace(param(request, "id"));
    if (!gitAvailable) {
      return { isRepo: false, branch: null, staged: [], unstaged: [], untracked: [] };
    }
    return gitStatus(workspace, { gitPath: settings.gitPath });
  });

  app.get("/api/v1/workspaces/:id/git/diff", async (request) => {
    const workspace = await requireWorkspace(param(request, "id"));
    if (!gitAvailable) return { isRepo: false, diff: "", truncated: false };
    return gitDiff(
      workspace,
      {
        gitPath: settings.gitPath,
        maxOutputBytes: settings.toolLimits.maxDiffBytes
      },
      undefined,
      queryValue(request, "path")
    );
  });

  /* Sessions */

  app.get("/api/v1/sessions", async (): Promise<{ sessions: SessionInfo[] }> => ({
    sessions: store.listSessions()
  }));

  app.post("/api/v1/sessions", async (request, reply) => {
    const body = parseBody(createSessionSchema, request.body);
    await requireWorkspace(body.workspaceId);
    const session = store.createSession({
      title: body.title?.trim() || "新会话",
      workspaceId: body.workspaceId,
      modelId: body.modelId ?? models.defaultId()
    });
    await store.save();
    return reply.code(201).send(session);
  });

  app.get("/api/v1/sessions/:id", async (request): Promise<SessionDetail> => {
    const session = store.getSession(param(request, "id"));
    if (!session) throw new HarnessError("not_found", "The session does not exist.");
    return {
      ...session,
      tasks: store.listTasks(session.id).map((task) => detailOf(task))
    };
  });

  app.delete("/api/v1/sessions/:id", async (request, reply) => {
    const id = param(request, "id");
    const session = store.getSession(id);
    if (!session) throw new HarnessError("not_found", "The session does not exist.");
    for (const task of store.listTasks(id)) await runner.cancelTask(task.id);
    await store.deleteSession(id);
    return reply.code(204).send();
  });

  /* Tasks */

  app.post("/api/v1/tasks", async (request, reply) => {
    const body = parseBody(createTaskSchema, request.body);
    await requireWorkspace(body.workspaceId);
    const resolvedAgent = config.resolveAgent(body.agentId);
    if (body.workflowId && body.multiAgent) {
      throw new HarnessError("invalid_request", "workflowId and multiAgent cannot be combined.");
    }
    if (body.multiAgent) {
      const orchestrator = new AgentOrchestrator({
        ...(body.multiAgent.maxConcurrency !== undefined
          ? { maxConcurrency: body.multiAgent.maxConcurrency }
          : {}),
        ...(body.multiAgent.mode !== undefined ? { mode: body.multiAgent.mode } : {}),
        ...(body.multiAgent.roles !== undefined ? { roles: body.multiAgent.roles } : {})
      });
      if (body.multiAgent.subtasks) {
        orchestrator.buildPlan({ goal: body.prompt, tasks: body.multiAgent.subtasks });
      }
      for (const role of body.multiAgent.roles ?? []) {
        if (role.modelId) await models.resolve(role.modelId);
        if (role.agentId) config.resolveAgent(role.agentId);
      }
    }
    const workflow = body.workflowId ? config.resolveWorkflow(body.workflowId) : null;
    const effectiveModelId = body.modelId ?? resolvedAgent.agent.modelId ?? null;
    await models.resolve(effectiveModelId);

    let sessionId = body.sessionId;
    if (sessionId) {
      const session = store.getSession(sessionId);
      if (!session) throw new HarnessError("not_found", "The session does not exist.");
      if (session.workspaceId !== body.workspaceId) {
        throw new HarnessError("invalid_request", "The session belongs to another workspace.");
      }
    } else {
      const session = store.createSession({
        title: body.prompt.trim().slice(0, 40) || "新会话",
        workspaceId: body.workspaceId,
        modelId: effectiveModelId ?? models.defaultId()
      });
      sessionId = session.id;
    }

    const task = store.createTask({
      sessionId,
      workspaceId: body.workspaceId,
      modelId: effectiveModelId ?? models.defaultId(),
      agentId: resolvedAgent.agent.id,
      prompt: body.prompt,
      budget: clampBudget(settings.budget, body.options),
      ...(body.memoryOptions === undefined ? {} : { memoryOptions: body.memoryOptions }),
      ...(workflow !== null
        ? {
            taskKind: "workflow" as const,
            workflowId: workflow.id,
            workflowName: workflow.name,
            workflowVersion: workflow.version
          }
        : body.multiAgent
          ? {
              taskKind: "multi_agent" as const,
              multiAgentOptions: body.multiAgent
            }
          : {})
    });
    await store.save();
    await runner.announceCreated(task);
    if (body.autoStart !== false) runner.start(task);
    return reply.code(201).send(task);
  });

  app.post("/api/v1/tasks/:id/start", async (request) => runner.startTask(param(request, "id")));

  app.post("/api/v1/tasks/:id/pause", async (request) => runner.pauseTask(param(request, "id")));

  app.post("/api/v1/tasks/:id/resume", async (request) => runner.resumeTask(param(request, "id")));

  app.get("/api/v1/tasks/:id", async (request): Promise<TaskDetail> =>
    detailOf(requireTask(param(request, "id")))
  );

  app.get("/api/v1/tasks/:id/handoff", async (request) => {
    const task = requireTask(param(request, "id"));
    const detail = detailOf(task);
    if (!detail.handoff) {
      throw new HarnessError("not_found", "No handoff package is available for this task yet.");
    }
    return { handoff: detail.handoff };
  });

  app.get("/api/v1/tasks/:id/log", async (request) => {
    const task = requireTask(param(request, "id"));
    return { events: store.readEvents(task.id) };
  });

  app.post("/api/v1/tasks/:id/cancel", async (request) => {
    const task = requireTask(param(request, "id"));
    return runner.cancelTask(task.id);
  });

  app.post("/api/v1/tasks/:id/approvals", async (request) => {
    const task = requireTask(param(request, "id"));
    const body = parseBody(approvalSchema, request.body);
    if (!runner.respondApproval(task.id, body.approvalId, body.value)) {
      throw new HarnessError("not_found", "The approval request is no longer pending.");
    }
    return { ok: true };
  });

  app.post("/api/v1/tasks/:id/plan", async (request) => {
    const task = requireTask(param(request, "id"));
    const body = parseBody(planDecisionSchema, request.body) as PlanDecision;
    return runner.respondPlan(task.id, body);
  });

  app.post("/api/v1/tasks/:id/changes", async (request) => {
    const task = requireTask(param(request, "id"));
    const body = parseBody(changeSchema, request.body);
    const workspace = await requireWorkspace(task.workspaceId);
    const change = await resolveChange(
      store,
      store.getTask(task.id) ?? task,
      workspace,
      body.changeId,
      body.action,
      (event) => hub.publish(event)
    );
    return change;
  });

  app.get("/api/v1/tasks/:id/events", async (request, reply) => {
    const task = requireTask(param(request, "id"));
    const raw = queryValue(request, "after_seq") ?? request.headers["last-event-id"];
    const afterSeq = Number(Array.isArray(raw) ? raw[0] : raw);
    reply.hijack();
    streamEvents(task, Number.isFinite(afterSeq) && afterSeq > 0 ? afterSeq : 0, reply);
    return reply;
  });

  function streamEvents(task: TaskInfo, afterSeq: number, reply: FastifyReply): void {
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });

    let lastSent = afterSeq;
    let closed = false;
    let replaying = true;
    const buffered: TaskEvent[] = [];

    const send = (event: TaskEvent): boolean => {
      if (closed || event.seq <= lastSent) return false;
      lastSent = event.seq;
      res.write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      return event.type === "task.finished";
    };

    const close = (): void => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    };

    const unsubscribe = hub.subscribe(task.id, (event) => {
      if (replaying) {
        buffered.push(event);
        return;
      }
      if (send(event)) close();
    });

    const heartbeat = setInterval(() => {
      if (!closed) res.write(": ping\n\n");
    }, HEARTBEAT_MS);

    let finished = false;
    for (const event of store.readEvents(task.id, afterSeq)) {
      if (send(event)) finished = true;
    }
    replaying = false;
    for (const event of buffered) {
      if (send(event)) finished = true;
    }
    if (finished || !ACTIVE_STATES.has(task.state)) close();

    res.on("close", close);
  }

  /* Models */

  app.get("/api/v1/models", async () => ({ models: await models.list() }));

  app.post("/api/v1/models", async (request, reply) => {
    const body = parseBody(upsertModelSchema, request.body);
    const model = await models.create(body);
    return reply.code(201).send(model);
  });

  app.put("/api/v1/models/:id", async (request) => {
    const body = parseBody(upsertModelSchema, request.body);
    return models.update(param(request, "id"), body);
  });

  app.delete("/api/v1/models/:id", async (request, reply) => {
    await models.remove(param(request, "id"));
    return reply.code(204).send();
  });

  app.post("/api/v1/models/:id/test", async (request) => models.test(param(request, "id")));

  /* Static frontend */

  const webDist = settings.webDist;
  const staticEnabled =
    webDist !== null &&
    (await fs.stat(path.join(webDist, "index.html")).catch(() => null)) !== null;

  if (staticEnabled && webDist) {
    // Wildcard serving keeps rebuilt assets available without restarting the API.
    await app.register(fastifyStatic, { root: webDist, prefix: "/" });
  }

  app.setNotFoundHandler((request, reply) => {
    if (staticEnabled && !request.url.startsWith("/api/") && request.method === "GET") {
      return reply.sendFile("index.html");
    }
    return reply
      .code(404)
      .send(
        errorBody("not_found", `Route ${request.method} ${request.url} not found.`, request.id)
      );
  });

  return app;
}
