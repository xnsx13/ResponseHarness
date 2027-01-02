import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode
} from "react";
import { buildTaskDetail } from "@response-harness/core/task-view";
import type {
  ApprovalValue,
  ChangeStatus,
  HealthInfo,
  ModelConfigInfo,
  SessionInfo,
  TaskDetail,
  TaskEvent,
  TaskInfo,
  TaskState,
  ToolPolicy,
  UpsertModelRequest,
  WorkspaceInfo,
  MultiAgentTaskOptions
} from "@response-harness/core";
import { api, ApiError, subscribeTaskEvents, type RuntimeSettingsInfo } from "../api/client";
import { toast } from "../lib/toast";

export type View = "chat" | "files" | "changes" | "settings";

const ACTIVE_STATES = new Set<TaskState>([
  "queued",
  "running",
  "waiting_approval",
  "pausing",
  "paused"
]);
const STORAGE_KEY = "response-harness:ui:v2";

interface State {
  health: HealthInfo | null;
  settings: RuntimeSettingsInfo | null;
  bootstrapError: string | null;
  workspaces: WorkspaceInfo[];
  models: ModelConfigInfo[];
  sessions: SessionInfo[];
  activeSessionId: string | null;
  tasks: TaskInfo[];
  events: Record<string, TaskEvent[]>;
  workspaceId: string;
  modelId: string;
  maxSteps: number | null;
  view: View;
}

interface Persisted {
  workspaceId: string;
  modelId: string;
  maxSteps: number | null;
}

function loadPersisted(): Persisted {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null"
    ) as Partial<Persisted> | null;
    return {
      workspaceId: typeof parsed?.workspaceId === "string" ? parsed.workspaceId : "",
      modelId: typeof parsed?.modelId === "string" ? parsed.modelId : "",
      maxSteps: typeof parsed?.maxSteps === "number" ? parsed.maxSteps : null
    };
  } catch {
    return { workspaceId: "", modelId: "", maxSteps: null };
  }
}

type Action =
  | {
      type: "bootstrap/success";
      health: HealthInfo;
      settings: RuntimeSettingsInfo;
      workspaces: WorkspaceInfo[];
      models: ModelConfigInfo[];
      sessions: SessionInfo[];
    }
  | { type: "bootstrap/failure"; message: string }
  | { type: "sessions/set"; sessions: SessionInfo[] }
  | { type: "models/set"; models: ModelConfigInfo[] }
  | { type: "settings/set"; settings: RuntimeSettingsInfo }
  | { type: "session/selected"; sessionId: string | null }
  | {
      type: "session/loaded";
      sessionId: string;
      tasks: TaskInfo[];
      events: Record<string, TaskEvent[]>;
    }
  | { type: "session/deleted"; sessionId: string }
  | { type: "task/created"; task: TaskInfo }
  | { type: "task/replaced"; task: TaskInfo }
  | { type: "task/events"; taskId: string; events: TaskEvent[] }
  | { type: "events/set"; taskId: string; events: TaskEvent[] }
  | { type: "workspace/set"; workspaceId: string }
  | { type: "workspace/created"; workspace: WorkspaceInfo }
  | { type: "view/set"; view: View }
  | { type: "model/set"; modelId: string }
  | { type: "maxSteps/set"; maxSteps: number | null };

function mergeEvents(existing: TaskEvent[], incoming: TaskEvent[]): TaskEvent[] {
  if (incoming.length === 0) return existing;
  const bySeq = new Map(existing.map((event) => [event.seq, event]));
  for (const event of incoming) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((left, right) => left.seq - right.seq);
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "bootstrap/success": {
      const workspaceIds = new Set(action.workspaces.map((workspace) => workspace.id));
      const enabledModels = action.models.filter((model) => model.enabled);
      const enabledModelIds = new Set(enabledModels.map((model) => model.id));
      const defaultModel = enabledModels.find((model) => model.isDefault) ?? enabledModels[0];
      return {
        ...state,
        health: action.health,
        settings: action.settings,
        workspaces: action.workspaces,
        models: action.models,
        sessions: action.sessions,
        bootstrapError: null,
        workspaceId: workspaceIds.has(state.workspaceId)
          ? state.workspaceId
          : (action.workspaces[0]?.id ?? ""),
        modelId: enabledModelIds.has(state.modelId) ? state.modelId : (defaultModel?.id ?? ""),
        maxSteps:
          state.maxSteps !== null && state.maxSteps <= action.health.limits.maxSteps
            ? state.maxSteps
            : null
      };
    }
    case "bootstrap/failure":
      return { ...state, bootstrapError: action.message };
    case "sessions/set":
      return { ...state, sessions: action.sessions };
    case "models/set": {
      const enabledModels = action.models.filter((model) => model.enabled);
      const enabledModelIds = new Set(enabledModels.map((model) => model.id));
      const fallback = enabledModels.find((model) => model.isDefault) ?? enabledModels[0];
      return {
        ...state,
        models: action.models,
        modelId: enabledModelIds.has(state.modelId) ? state.modelId : (fallback?.id ?? "")
      };
    }
    case "settings/set":
      return { ...state, settings: action.settings };
    case "session/selected":
      return { ...state, activeSessionId: action.sessionId, view: "chat" };
    case "session/loaded":
      return {
        ...state,
        activeSessionId: action.sessionId,
        tasks: action.tasks,
        events: action.events
      };
    case "session/deleted": {
      const sessions = state.sessions.filter((session) => session.id !== action.sessionId);
      const removed = state.activeSessionId === action.sessionId;
      const events = { ...state.events };
      if (removed) for (const task of state.tasks) delete events[task.id];
      return {
        ...state,
        sessions,
        events,
        tasks: removed ? [] : state.tasks,
        activeSessionId: removed ? null : state.activeSessionId
      };
    }
    case "task/created":
      return state.tasks.some((task) => task.id === action.task.id)
        ? state
        : { ...state, tasks: [...state.tasks, action.task] };
    case "task/replaced":
      return {
        ...state,
        tasks: state.tasks.map((task) => (task.id === action.task.id ? action.task : task))
      };
    case "task/events": {
      const existing = state.events[action.taskId] ?? [];
      const merged = mergeEvents(existing, action.events);
      const lastSeq = merged[merged.length - 1]?.seq ?? 0;
      const stateEvent = [...action.events].reverse().find((event) => event.type === "task.state");
      const nextState = stateEvent?.payload.state as TaskState | undefined;
      return {
        ...state,
        events: { ...state.events, [action.taskId]: merged },
        tasks: state.tasks.map((task) =>
          task.id === action.taskId
            ? {
                ...task,
                lastSeq: Math.max(task.lastSeq, lastSeq),
                ...(nextState === undefined ? {} : { state: nextState })
              }
            : task
        )
      };
    }
    case "events/set":
      return { ...state, events: { ...state.events, [action.taskId]: action.events } };
    case "workspace/set":
      return { ...state, workspaceId: action.workspaceId };
    case "workspace/created":
      return {
        ...state,
        workspaces: [...state.workspaces, action.workspace].sort((left, right) =>
          left.id.localeCompare(right.id)
        ),
        workspaceId: action.workspace.id
      };
    case "view/set":
      return { ...state, view: action.view };
    case "model/set":
      return { ...state, modelId: action.modelId };
    case "maxSteps/set":
      return { ...state, maxSteps: action.maxSteps };
    default:
      return state;
  }
}

function initialState(): State {
  const persisted = loadPersisted();
  return {
    health: null,
    settings: null,
    bootstrapError: null,
    workspaces: [],
    models: [],
    sessions: [],
    activeSessionId: null,
    tasks: [],
    events: {},
    workspaceId: persisted.workspaceId,
    modelId: persisted.modelId,
    maxSteps: persisted.maxSteps,
    view: "chat"
  };
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) return `${error.message}（${error.code}）`;
  if (error instanceof Error) return error.message;
  return "未知错误";
}

interface HarnessContextValue {
  state: State;
  tasks: TaskDetail[];
  activeSession: SessionInfo | null;
  runningTaskId: string | null;
  reload(): Promise<void>;
  send(
    text: string,
    workflowId?: string,
    multiAgent?: MultiAgentTaskOptions,
    memoryOptions?: { enabled: boolean }
  ): Promise<void>;
  stop(taskId?: string): Promise<void>;
  pauseTask(taskId: string): Promise<void>;
  resumeTask(taskId: string): Promise<void>;
  startTask(taskId: string): Promise<void>;
  newSession(): void;
  selectSession(sessionId: string): void;
  deleteSession(sessionId: string): Promise<void>;
  setWorkspace(workspaceId: string): void;
  createWorkspace(id: string): Promise<string | null>;
  setView(view: View): void;
  setModel(modelId: string): void;
  setMaxSteps(maxSteps: number | null): void;
  respondApproval(taskId: string, approvalId: string, value: ApprovalValue): Promise<void>;
  resolveChange(taskId: string, changeId: string, action: "accept" | "reject"): Promise<void>;
  setToolPolicy(policy: ToolPolicy): Promise<void>;
  saveModel(id: string | null, body: UpsertModelRequest): Promise<string | null>;
  removeModel(id: string): Promise<void>;
  testModel(id: string): Promise<string>;
}

const HarnessContext = createContext<HarnessContextValue | null>(null);

export function HarnessProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const streams = useRef(new Map<string, () => void>());

  const detachAll = useCallback(() => {
    for (const close of streams.current.values()) close();
    streams.current.clear();
  }, []);

  const attach = useCallback((taskId: string) => {
    if (streams.current.has(taskId)) return;
    const lastSeq = stateRef.current.tasks.find((task) => task.id === taskId)?.lastSeq ?? 0;
    const close = subscribeTaskEvents(
      taskId,
      lastSeq,
      (event) => dispatch({ type: "task/events", taskId, events: [event] }),
      () => {
        streams.current.delete(taskId);
        setTimeout(() => {
          void api
            .task(taskId)
            .then((detail) => {
              dispatch({ type: "task/replaced", task: detail });
              if (ACTIVE_STATES.has(detail.state)) attach(taskId);
            })
            .catch(() => {
              // The task is gone; nothing to resume.
            });
        }, 600);
      }
    );
    streams.current.set(taskId, close);
  }, []);

  const loadSession = useCallback(
    async (sessionId: string) => {
      detachAll();
      const detail = await api.session(sessionId);
      const logs = await Promise.all(detail.tasks.map((task) => api.taskLog(task.id)));
      const events: Record<string, TaskEvent[]> = {};
      detail.tasks.forEach((task, index) => {
        events[task.id] = logs[index]?.events ?? [];
      });
      dispatch({ type: "session/loaded", sessionId, tasks: detail.tasks, events });
      for (const task of detail.tasks) {
        if (ACTIVE_STATES.has(task.state)) attach(task.id);
      }
    },
    [attach, detachAll]
  );

  const reload = useCallback(async () => {
    try {
      const [health, settings, workspaces, models, sessions] = await Promise.all([
        api.health(),
        api.settings(),
        api.workspaces(),
        api.models(),
        api.sessions()
      ]);
      dispatch({
        type: "bootstrap/success",
        health,
        settings,
        workspaces: workspaces.workspaces,
        models: models.models,
        sessions: sessions.sessions
      });
    } catch (error) {
      dispatch({ type: "bootstrap/failure", message: describeError(error) });
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const persisted: Persisted = {
      workspaceId: state.workspaceId,
      modelId: state.modelId,
      maxSteps: state.maxSteps
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    } catch {
      // Preferences are a convenience; the server holds the real state.
    }
  }, [state.workspaceId, state.modelId, state.maxSteps]);

  useEffect(() => detachAll, [detachAll]);

  const tasks = useMemo(
    () => state.tasks.map((task) => buildTaskDetail(task, state.events[task.id] ?? [])),
    [state.tasks, state.events]
  );

  const activeSession = useMemo(
    () => state.sessions.find((session) => session.id === state.activeSessionId) ?? null,
    [state.sessions, state.activeSessionId]
  );

  const runningTaskId = useMemo(
    () => state.tasks.find((task) => ACTIVE_STATES.has(task.state))?.id ?? null,
    [state.tasks]
  );

  const send = useCallback(
    async (
      text: string,
      workflowId?: string,
      multiAgent?: MultiAgentTaskOptions,
      memoryOptions?: { enabled: boolean }
    ) => {
      const prompt = text.trim();
      const current = stateRef.current;
      if (!prompt || !current.workspaceId) return;
      try {
        const task = await api.createTask({
          workspaceId: current.workspaceId,
          prompt,
          ...(current.activeSessionId === null ? {} : { sessionId: current.activeSessionId }),
          ...(current.modelId === "" ? {} : { modelId: current.modelId }),
          ...(workflowId === undefined || workflowId === "" ? {} : { workflowId }),
          ...(multiAgent === undefined ? {} : { multiAgent }),
          ...(memoryOptions === undefined ? {} : { memoryOptions }),
          ...(current.maxSteps === null ? {} : { options: { maxSteps: current.maxSteps } })
        });
        const sessions = await api.sessions();
        dispatch({ type: "sessions/set", sessions: sessions.sessions });
        if (task.sessionId === stateRef.current.activeSessionId) {
          dispatch({ type: "task/created", task });
        } else {
          dispatch({
            type: "session/loaded",
            sessionId: task.sessionId,
            tasks: [task],
            events: {}
          });
        }
        attach(task.id);
      } catch (error) {
        toast(`任务创建失败：${describeError(error)}`);
      }
    },
    [attach]
  );

  const stop = useCallback(async (taskId?: string) => {
    const running =
      taskId === undefined
        ? stateRef.current.tasks.find((task) => ACTIVE_STATES.has(task.state))
        : stateRef.current.tasks.find((task) => task.id === taskId);
    if (!running) return;
    try {
      await api.cancelTask(running.id);
    } catch (error) {
      toast(`取消失败：${describeError(error)}`);
    }
  }, []);

  const pauseTask = useCallback(async (taskId: string) => {
    try {
      await api.pauseTask(taskId);
    } catch (error) {
      toast(`暂停失败：${describeError(error)}`);
    }
  }, []);

  const resumeTask = useCallback(async (taskId: string) => {
    try {
      await api.resumeTask(taskId);
    } catch (error) {
      toast(`恢复失败：${describeError(error)}`);
    }
  }, []);

  const startTask = useCallback(async (taskId: string) => {
    try {
      await api.startTask(taskId);
    } catch (error) {
      toast(`启动失败：${describeError(error)}`);
    }
  }, []);

  const selectSession = useCallback(
    (sessionId: string) => {
      dispatch({ type: "session/selected", sessionId });
      void loadSession(sessionId).catch((error: unknown) => {
        toast(`会话加载失败：${describeError(error)}`);
      });
    },
    [loadSession]
  );

  const deleteSession = useCallback(async (sessionId: string) => {
    try {
      await api.deleteSession(sessionId);
      dispatch({ type: "session/deleted", sessionId });
    } catch (error) {
      toast(`删除失败：${describeError(error)}`);
    }
  }, []);

  const respondApproval = useCallback(
    async (taskId: string, approvalId: string, value: ApprovalValue) => {
      try {
        await api.respondApproval(taskId, approvalId, value);
      } catch (error) {
        toast(`审批失败：${describeError(error)}`);
      }
    },
    []
  );

  const resolveChange = useCallback(
    async (taskId: string, changeId: string, action: "accept" | "reject") => {
      try {
        await api.resolveChange(taskId, changeId, action);
        const log = await api.taskLog(taskId);
        dispatch({ type: "events/set", taskId, events: log.events });
        toast(action === "accept" ? "已接受变更" : "已回滚变更");
      } catch (error) {
        toast(`操作失败：${describeError(error)}`);
      }
    },
    []
  );

  const setToolPolicy = useCallback(async (policy: ToolPolicy) => {
    try {
      await api.updateSettings(policy);
      dispatch({ type: "settings/set", settings: await api.settings() });
      toast("已更新工具策略");
    } catch (error) {
      toast(`更新失败：${describeError(error)}`);
    }
  }, []);

  const saveModel = useCallback(async (id: string | null, body: UpsertModelRequest) => {
    try {
      if (id === null) await api.createModel(body);
      else await api.updateModel(id, body);
      const models = await api.models();
      dispatch({ type: "models/set", models: models.models });
      return null;
    } catch (error) {
      return describeError(error);
    }
  }, []);

  const removeModel = useCallback(async (id: string) => {
    try {
      await api.deleteModel(id);
      const models = await api.models();
      dispatch({ type: "models/set", models: models.models });
    } catch (error) {
      toast(`删除失败：${describeError(error)}`);
    }
  }, []);

  const testModel = useCallback(async (id: string) => {
    try {
      const result = await api.testModel(id);
      return result.ok ? `连接成功（${result.latencyMs} ms）` : `连接失败：${result.message}`;
    } catch (error) {
      return `连接失败：${describeError(error)}`;
    }
  }, []);

  const value = useMemo<HarnessContextValue>(
    () => ({
      state,
      tasks,
      activeSession,
      runningTaskId,
      reload,
      send,
      stop,
      pauseTask,
      resumeTask,
      startTask,
      newSession: () => {
        detachAll();
        dispatch({ type: "session/selected", sessionId: null });
      },
      selectSession,
      deleteSession,
      setWorkspace: (workspaceId) => dispatch({ type: "workspace/set", workspaceId }),
      createWorkspace: async (id) => {
        try {
          const workspace = await api.createWorkspace(id);
          dispatch({ type: "workspace/created", workspace });
          return null;
        } catch (error) {
          return describeError(error);
        }
      },
      setView: (view) => dispatch({ type: "view/set", view }),
      setModel: (modelId) => dispatch({ type: "model/set", modelId }),
      setMaxSteps: (maxSteps) => dispatch({ type: "maxSteps/set", maxSteps }),
      respondApproval,
      resolveChange,
      setToolPolicy,
      saveModel,
      removeModel,
      testModel
    }),
    [
      state,
      tasks,
      activeSession,
      runningTaskId,
      reload,
      send,
      stop,
      pauseTask,
      resumeTask,
      startTask,
      detachAll,
      selectSession,
      deleteSession,
      respondApproval,
      resolveChange,
      setToolPolicy,
      saveModel,
      removeModel,
      testModel
    ]
  );

  return <HarnessContext.Provider value={value}>{children}</HarnessContext.Provider>;
}

export function useHarness(): HarnessContextValue {
  const value = useContext(HarnessContext);
  if (!value) throw new Error("useHarness must be used inside HarnessProvider.");
  return value;
}

export type { ChangeStatus };
