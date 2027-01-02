import type {
  AgentConfig,
  AgentConfigInput,
  ApiErrorBody,
  ChangeInfo,
  ConfigSection,
  ConfigSnapshot,
  ConfigStatus,
  CreateSessionRequest,
  ExtensionAuditEntry,
  ExtensionSnapshot,
  McpServerInput,
  McpServerUpdateInput,
  PluginDetail,
  CreateTaskRequest,
  ContextSettings,
  FileContent,
  FileEntry,
  GitDiffInfo,
  GitStatusInfo,
  HandoffPackage,
  HealthInfo,
  MemoryEntry,
  MemoryScope,
  MemorySettings,
  ModelConfigInfo,
  ModelTestResult,
  PlanDecision,
  PromptConfig,
  PromptConfigInput,
  ProviderDescriptor,
  SessionDetail,
  SessionInfo,
  TaskDetail,
  TaskEvent,
  TaskEventType,
  TaskInfo,
  ToolConfigInput,
  ToolConfigView,
  ToolPolicy,
  UpsertModelRequest,
  WorkflowConfig,
  WorkflowConfigInput,
  WorkflowRunSummary,
  WorkspaceInfo
} from "@response-harness/core";

export class ApiError extends Error {
  readonly code: string;
  readonly requestId?: string;
  readonly status?: number;

  constructor(code: string, message: string, requestId?: string, status?: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    if (requestId !== undefined) this.requestId = requestId;
    if (status !== undefined) this.status = status;
  }
}

export interface RuntimeSettingsInfo {
  toolPolicy: ToolPolicy;
  memory?: MemorySettings;
  context?: ContextSettings;
  gitAvailable: boolean;
  commandsEnabled: boolean;
  dataDir: string;
  keyStorage: string;
  /** Set when a damaged store file was quarantined at startup. */
  storeNotice: string | null;
}

export interface MemoryAuditItem {
  id: string;
  ts: number;
  action: string;
  actor: "user" | "agent";
  entryId?: string;
  scope?: MemoryScope;
  key?: string;
  workspaceId?: string | null;
  sessionId?: string | null;
  taskId?: string | null;
  revision?: number;
  count?: number;
  detail?: string;
}

export interface MemoryFilterQuery {
  scope?: MemoryScope;
  workspaceId?: string;
  sessionId?: string;
  query?: string;
}

function memoryQueryString(filter: MemoryFilterQuery): string {
  const params = new URLSearchParams();
  if (filter.scope) params.set("scope", filter.scope);
  if (filter.workspaceId) params.set("workspaceId", filter.workspaceId);
  if (filter.sessionId) params.set("sessionId", filter.sessionId);
  if (filter.query) params.set("query", filter.query);
  const text = params.toString();
  return text ? `?${text}` : "";
}

export interface DirectoryListing {
  entries: FileEntry[];
  remaining: number;
}

function workspaceQuery(workspaceId?: string): string {
  return workspaceId === undefined || workspaceId === ""
    ? ""
    : `?workspace=${encodeURIComponent(workspaceId)}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(120_000)
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new ApiError("client_timeout", "请求超时：本机服务长时间没有响应。");
    }
    throw new ApiError("network_error", "无法连接本机服务：请确认应用仍在运行。");
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const body = data as ApiErrorBody | null;
    throw new ApiError(
      body?.error?.code ?? "http_error",
      body?.error?.message ?? `请求失败（HTTP ${response.status}）`,
      body?.error?.requestId,
      response.status
    );
  }
  if (text && data === null) {
    throw new ApiError("invalid_response", "服务返回了无法解析的响应。");
  }
  return data as T;
}

function json(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  };
}

const workspace = (id: string): string => `/api/v1/workspaces/${encodeURIComponent(id)}`;

export const api = {
  health: (): Promise<HealthInfo> => request<HealthInfo>("/health"),
  settings: (): Promise<RuntimeSettingsInfo> => request<RuntimeSettingsInfo>("/api/v1/settings"),
  updateSettings: (
    patch:
      | ToolPolicy
      | {
          toolPolicy?: ToolPolicy;
          memory?: Partial<MemorySettings>;
          context?: Partial<ContextSettings>;
        }
  ): Promise<{ toolPolicy: ToolPolicy; memory?: MemorySettings; context?: ContextSettings }> =>
    request<{ toolPolicy: ToolPolicy; memory?: MemorySettings; context?: ContextSettings }>(
      "/api/v1/settings",
      {
        ...json(typeof patch === "string" ? { toolPolicy: patch } : patch),
        method: "PUT"
      }
    ),

  listMemory: (filter: MemoryFilterQuery = {}): Promise<{ entries: MemoryEntry[] }> =>
    request<{ entries: MemoryEntry[] }>(`/api/v1/memory${memoryQueryString(filter)}`),
  createMemory: (body: {
    scope: MemoryScope;
    key: string;
    content: string;
    workspaceId?: string;
    sessionId?: string;
    tags?: string[];
    importance?: number;
    pinned?: boolean;
    retentionDays?: number;
  }): Promise<{ entry: MemoryEntry; superseded: MemoryEntry | null }> =>
    request<{ entry: MemoryEntry; superseded: MemoryEntry | null }>("/api/v1/memory", json(body)),
  updateMemory: (
    id: string,
    body: {
      content?: string;
      tags?: string[];
      importance?: number;
      pinned?: boolean;
      retentionDays?: number;
      expectedRevision?: number;
    }
  ): Promise<{ entry: MemoryEntry }> =>
    request<{ entry: MemoryEntry }>(`/api/v1/memory/${encodeURIComponent(id)}`, {
      ...json(body),
      method: "PUT"
    }),
  deleteMemory: (id: string): Promise<{ ok: boolean; id: string }> =>
    request<{ ok: boolean; id: string }>(`/api/v1/memory/${encodeURIComponent(id)}`, {
      method: "DELETE"
    }),
  clearMemory: (
    body: { scope?: MemoryScope; workspaceId?: string; sessionId?: string } = {}
  ): Promise<{ removed: number }> =>
    request<{ removed: number }>("/api/v1/memory/clear", json(body)),
  exportMemory: (
    filter: MemoryFilterQuery = {}
  ): Promise<{ version: 1; exportedAt: number; entries: MemoryEntry[] }> =>
    request<{ version: 1; exportedAt: number; entries: MemoryEntry[] }>(
      `/api/v1/memory/export${memoryQueryString(filter)}`
    ),
  memoryAudit: (limit = 100): Promise<{ entries: MemoryAuditItem[] }> =>
    request<{ entries: MemoryAuditItem[] }>(`/api/v1/memory/audit?limit=${limit}`),
  taskHandoff: (id: string): Promise<{ handoff: HandoffPackage }> =>
    request<{ handoff: HandoffPackage }>(`/api/v1/tasks/${encodeURIComponent(id)}/handoff`),

  workspaces: (): Promise<{ workspaces: WorkspaceInfo[] }> =>
    request<{ workspaces: WorkspaceInfo[] }>("/api/v1/workspaces"),
  createWorkspace: (id: string): Promise<WorkspaceInfo> =>
    request<WorkspaceInfo>("/api/v1/workspaces", json({ id })),

  listFiles: (workspaceId: string, path: string): Promise<DirectoryListing> =>
    request<DirectoryListing>(`${workspace(workspaceId)}/files?path=${encodeURIComponent(path)}`),
  readFile: (workspaceId: string, path: string): Promise<FileContent> =>
    request<FileContent>(`${workspace(workspaceId)}/file?path=${encodeURIComponent(path)}`),
  writeFile: (workspaceId: string, path: string, content: string): Promise<{ changed: boolean }> =>
    request<{ changed: boolean }>(`${workspace(workspaceId)}/file`, {
      ...json({ path, content }),
      method: "PUT"
    }),

  gitStatus: (workspaceId: string): Promise<GitStatusInfo> =>
    request<GitStatusInfo>(`${workspace(workspaceId)}/git/status`),
  gitDiff: (workspaceId: string, path?: string): Promise<GitDiffInfo> =>
    request<GitDiffInfo>(
      `${workspace(workspaceId)}/git/diff${path ? `?path=${encodeURIComponent(path)}` : ""}`
    ),

  sessions: (): Promise<{ sessions: SessionInfo[] }> =>
    request<{ sessions: SessionInfo[] }>("/api/v1/sessions"),
  createSession: (body: CreateSessionRequest): Promise<SessionInfo> =>
    request<SessionInfo>("/api/v1/sessions", json(body)),
  session: (id: string): Promise<SessionDetail> =>
    request<SessionDetail>(`/api/v1/sessions/${encodeURIComponent(id)}`),
  deleteSession: (id: string): Promise<void> =>
    request<void>(`/api/v1/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),

  createTask: (body: CreateTaskRequest): Promise<TaskInfo> =>
    request<TaskInfo>("/api/v1/tasks", json(body)),
  task: (id: string): Promise<TaskDetail> =>
    request<TaskDetail>(`/api/v1/tasks/${encodeURIComponent(id)}`),
  taskLog: (id: string): Promise<{ events: TaskEvent[] }> =>
    request<{ events: TaskEvent[] }>(`/api/v1/tasks/${encodeURIComponent(id)}/log`),
  cancelTask: (id: string): Promise<{ cancelled: boolean; state: string }> =>
    request<{ cancelled: boolean; state: string }>(
      `/api/v1/tasks/${encodeURIComponent(id)}/cancel`,
      { method: "POST" }
    ),
  startTask: (id: string): Promise<TaskInfo> =>
    request<TaskInfo>(`/api/v1/tasks/${encodeURIComponent(id)}/start`, { method: "POST" }),
  pauseTask: (id: string): Promise<TaskInfo> =>
    request<TaskInfo>(`/api/v1/tasks/${encodeURIComponent(id)}/pause`, { method: "POST" }),
  resumeTask: (id: string): Promise<TaskInfo> =>
    request<TaskInfo>(`/api/v1/tasks/${encodeURIComponent(id)}/resume`, { method: "POST" }),
  respondPlan: (
    taskId: string,
    body: PlanDecision
  ): Promise<{ ok: true; plan: import("@response-harness/core").MultiAgentPlan }> =>
    request<{ ok: true; plan: import("@response-harness/core").MultiAgentPlan }>(
      `/api/v1/tasks/${encodeURIComponent(taskId)}/plan`,
      json(body)
    ),
  respondApproval: (
    taskId: string,
    approvalId: string,
    value: "allow" | "deny" | "allow_always"
  ): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>(
      `/api/v1/tasks/${encodeURIComponent(taskId)}/approvals`,
      json({ approvalId, value })
    ),
  resolveChange: (
    taskId: string,
    changeId: string,
    action: "accept" | "reject"
  ): Promise<ChangeInfo> =>
    request<ChangeInfo>(
      `/api/v1/tasks/${encodeURIComponent(taskId)}/changes`,
      json({ changeId, action })
    ),

  models: (): Promise<{ models: ModelConfigInfo[] }> =>
    request<{ models: ModelConfigInfo[] }>("/api/v1/models"),
  createModel: (body: UpsertModelRequest): Promise<ModelConfigInfo> =>
    request<ModelConfigInfo>("/api/v1/models", json(body)),
  updateModel: (id: string, body: UpsertModelRequest): Promise<ModelConfigInfo> =>
    request<ModelConfigInfo>(`/api/v1/models/${encodeURIComponent(id)}`, {
      ...json(body),
      method: "PUT"
    }),
  deleteModel: (id: string): Promise<void> =>
    request<void>(`/api/v1/models/${encodeURIComponent(id)}`, { method: "DELETE" }),
  testModel: (id: string): Promise<ModelTestResult> =>
    request<ModelTestResult>(`/api/v1/models/${encodeURIComponent(id)}/test`, { method: "POST" }),

  config: (): Promise<ConfigSnapshot> => request<ConfigSnapshot>("/api/v1/config"),
  configStatus: (): Promise<ConfigStatus> => request<ConfigStatus>("/api/v1/config/status"),
  providers: (): Promise<{ providers: ProviderDescriptor[] }> =>
    request<{ providers: ProviderDescriptor[] }>("/api/v1/providers"),
  validateConfig: (
    section: ConfigSection,
    value: unknown
  ): Promise<{ ok: boolean; issues: Array<{ path: string; message: string }> }> =>
    request("/api/v1/config/validate", json({ section, value })),

  createPrompt: (body: PromptConfigInput): Promise<PromptConfig> =>
    request<PromptConfig>("/api/v1/config/prompts", json(body)),
  updatePrompt: (id: string, body: PromptConfigInput): Promise<PromptConfig> =>
    request<PromptConfig>(`/api/v1/config/prompts/${encodeURIComponent(id)}`, {
      ...json(body),
      method: "PUT"
    }),
  deletePrompt: (id: string): Promise<void> =>
    request<void>(`/api/v1/config/prompts/${encodeURIComponent(id)}`, { method: "DELETE" }),

  createAgent: (body: AgentConfigInput): Promise<AgentConfig> =>
    request<AgentConfig>("/api/v1/config/agents", json(body)),
  updateAgent: (id: string, body: AgentConfigInput): Promise<AgentConfig> =>
    request<AgentConfig>(`/api/v1/config/agents/${encodeURIComponent(id)}`, {
      ...json(body),
      method: "PUT"
    }),
  deleteAgent: (id: string): Promise<void> =>
    request<void>(`/api/v1/config/agents/${encodeURIComponent(id)}`, { method: "DELETE" }),

  updateToolConfig: (name: string, body: ToolConfigInput): Promise<ToolConfigView> =>
    request<ToolConfigView>(`/api/v1/config/tools/${encodeURIComponent(name)}`, {
      ...json(body),
      method: "PUT"
    }),

  createWorkflow: (body: WorkflowConfigInput): Promise<WorkflowConfig> =>
    request<WorkflowConfig>("/api/v1/config/workflows", json(body)),
  updateWorkflow: (id: string, body: WorkflowConfigInput): Promise<WorkflowConfig> =>
    request<WorkflowConfig>(`/api/v1/config/workflows/${encodeURIComponent(id)}`, {
      ...json(body),
      method: "PUT"
    }),
  deleteWorkflow: (id: string): Promise<void> =>
    request<void>(`/api/v1/config/workflows/${encodeURIComponent(id)}`, { method: "DELETE" }),
  workflowRuns: (id: string): Promise<{ runs: WorkflowRunSummary[] }> =>
    request<{ runs: WorkflowRunSummary[] }>(
      `/api/v1/config/workflows/${encodeURIComponent(id)}/runs`
    ),

  extensions: (workspaceId?: string): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(
      `/api/v1/extensions${
        workspaceId === undefined || workspaceId === ""
          ? ""
          : `?workspace=${encodeURIComponent(workspaceId)}`
      }`
    ),
  refreshExtensions: (workspaceId?: string): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(
      "/api/v1/extensions/refresh",
      json(workspaceId === undefined || workspaceId === "" ? {} : { workspaceId })
    ),
  extensionAudit: (limit = 100): Promise<{ entries: ExtensionAuditEntry[] }> =>
    request<{ entries: ExtensionAuditEntry[] }>(
      `/api/v1/extensions/audit?limit=${encodeURIComponent(String(limit))}`
    ),
  setSkillEnabled: (
    name: string,
    enabled: boolean,
    workspaceId?: string
  ): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(
      `/api/v1/extensions/skills/${encodeURIComponent(name)}${
        workspaceId === undefined || workspaceId === ""
          ? ""
          : `?workspace=${encodeURIComponent(workspaceId)}`
      }`,
      { ...json({ enabled }), method: "PUT" }
    ),
  setPluginEnabled: (
    id: string,
    enabled: boolean,
    workspaceId?: string
  ): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(
      `/api/v1/extensions/plugins/${encodeURIComponent(id)}${workspaceQuery(workspaceId)}`,
      { ...json({ enabled }), method: "PUT" }
    ),
  pluginDetail: (id: string, workspaceId?: string): Promise<PluginDetail> =>
    request<PluginDetail>(
      `/api/v1/extensions/plugins/${encodeURIComponent(id)}${workspaceQuery(workspaceId)}`
    ),
  installPlugin: (
    manifest: Record<string, unknown>,
    workspaceId?: string
  ): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(
      `/api/v1/extensions/plugins/install${workspaceQuery(workspaceId)}`,
      json({ manifest })
    ),
  updatePluginConfig: (
    id: string,
    values: Record<string, unknown>,
    workspaceId?: string
  ): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(
      `/api/v1/extensions/plugins/${encodeURIComponent(id)}/config${workspaceQuery(workspaceId)}`,
      { ...json({ values }), method: "PUT" }
    ),
  upgradePlugin: (
    id: string,
    manifest: Record<string, unknown>,
    workspaceId?: string
  ): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(
      `/api/v1/extensions/plugins/${encodeURIComponent(id)}/upgrade${workspaceQuery(workspaceId)}`,
      json({ manifest })
    ),
  rollbackPlugin: (id: string, workspaceId?: string): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(
      `/api/v1/extensions/plugins/${encodeURIComponent(id)}/rollback${workspaceQuery(workspaceId)}`,
      { method: "POST" }
    ),
  uninstallPlugin: (id: string, workspaceId?: string): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(
      `/api/v1/extensions/plugins/${encodeURIComponent(id)}${workspaceQuery(workspaceId)}`,
      { method: "DELETE" }
    ),
  createMcpServer: (body: McpServerInput): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>("/api/v1/extensions/mcp", json(body)),
  updateMcpServer: (id: string, body: McpServerUpdateInput): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(`/api/v1/extensions/mcp/${encodeURIComponent(id)}`, {
      ...json(body),
      method: "PUT"
    }),
  deleteMcpServer: (id: string): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(`/api/v1/extensions/mcp/${encodeURIComponent(id)}`, {
      method: "DELETE"
    }),
  reconnectMcpServer: (id: string): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(`/api/v1/extensions/mcp/${encodeURIComponent(id)}/reconnect`, {
      method: "POST"
    }),
  checkMcpServerHealth: (id: string): Promise<ExtensionSnapshot> =>
    request<ExtensionSnapshot>(`/api/v1/extensions/mcp/${encodeURIComponent(id)}/health`, {
      method: "POST"
    })
};

const TASK_EVENT_TYPES: TaskEventType[] = [
  "task.created",
  "task.queued",
  "task.started",
  "task.state",
  "task.paused",
  "task.resumed",
  "task.progress",
  "task.log",
  "task.checkpoint",
  "usage.updated",
  "message.delta",
  "message.completed",
  "tool.created",
  "tool.updated",
  "approval.requested",
  "approval.resolved",
  "file.changed",
  "change.updated",
  "workflow.planned",
  "workflow.phase",
  "workflow.step.started",
  "workflow.step.completed",
  "workflow.step.failed",
  "workflow.step.retrying",
  "workflow.step.paused",
  "workflow.step.skipped",
  "workflow.step.cancelled",
  "workflow.decision",
  "workflow.loop.iteration",
  "workflow.summary",
  "workflow.finished",
  "plan.created",
  "plan.updated",
  "plan.approved",
  "plan.rejected",
  "phase.started",
  "phase.completed",
  "agent.spawned",
  "agent.started",
  "agent.completed",
  "agent.failed",
  "agent.cancelled",
  "agent.paused",
  "agent.skipped",
  "agent.conflict",
  "summary.completed",
  "memory.injected",
  "memory.updated",
  "context.compressed",
  "handoff.created",
  "task.finished"
];

/**
 * Subscribes to a task event stream. The server replays everything after
 * `afterSeq` and then pushes live events, so a reconnect never loses a step.
 */
export function subscribeTaskEvents(
  taskId: string,
  afterSeq: number,
  onEvent: (event: TaskEvent) => void,
  onClosed: () => void
): () => void {
  const source = new EventSource(
    `/api/v1/tasks/${encodeURIComponent(taskId)}/events?after_seq=${afterSeq}`
  );
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    source.close();
  };

  for (const type of TASK_EVENT_TYPES) {
    source.addEventListener(type, (message) => {
      const event = JSON.parse((message as MessageEvent<string>).data) as TaskEvent;
      onEvent(event);
      if (event.type === "task.finished") {
        close();
        onClosed();
      }
    });
  }
  source.onerror = () => {
    close();
    onClosed();
  };

  return close;
}
