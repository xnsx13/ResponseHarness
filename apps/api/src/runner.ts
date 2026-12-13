import {
  Agent,
  errorInfo,
  ToolRegistry,
  type AgentEvent,
  type AgentResult,
  type ApprovalDecision,
  type ApprovalValue,
  type TaskEventType,
  type TaskInfo,
  type TaskState
} from "@response-harness/core";
import { createCommandTool, createGitTools, createWorkspaceTools } from "@response-harness/tools";
import type { ConfigService } from "./config-service.js";
import type { EventHub } from "./events.js";
import type { ModelRegistry } from "./models.js";
import type { ApiSettings } from "./settings.js";
import type { Store } from "./store.js";
import { assertWorkspaceDirectory, workspacePath } from "./workspaces.js";

const ACTIVE_STATES = new Set<TaskState>(["queued", "running", "waiting_approval"]);
const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

interface ActiveTask {
  controller: AbortController;
  approvals: Map<string, (decision: ApprovalDecision) => void>;
  done: Promise<void>;
}

export interface TaskRunnerDeps {
  settings: ApiSettings;
  store: Store;
  hub: EventHub;
  models: ModelRegistry;
  config: ConfigService;
  gitAvailable: boolean;
}

/**
 * Runs tasks in the background. Every observable step is appended to the task
 * event log and then fanned out to live subscribers, so the log stays the
 * single source of truth for both the UI and later replay.
 */
export class TaskRunner {
  private readonly active = new Map<string, ActiveTask>();

  constructor(private readonly deps: TaskRunnerDeps) {}

  isActive(taskId: string): boolean {
    return this.active.has(taskId);
  }

  start(task: TaskInfo): void {
    const entry: ActiveTask = {
      controller: new AbortController(),
      approvals: new Map(),
      done: Promise.resolve()
    };
    this.active.set(task.id, entry);
    entry.done = this.run(task, entry).finally(() => {
      this.active.delete(task.id);
    });
  }

  /** Cancels every running task and waits for their event logs to settle. */
  async shutdown(): Promise<void> {
    const running = [...this.active.values()];
    for (const entry of running) {
      entry.controller.abort();
      for (const resolve of [...entry.approvals.values()]) resolve({ value: "cancelled" });
      entry.approvals.clear();
    }
    await Promise.allSettled(running.map((entry) => entry.done));
  }

  cancel(taskId: string): boolean {
    const entry = this.active.get(taskId);
    if (!entry) return false;
    entry.controller.abort();
    for (const resolve of [...entry.approvals.values()]) resolve({ value: "cancelled" });
    entry.approvals.clear();
    return true;
  }

  respondApproval(taskId: string, approvalId: string, value: ApprovalValue): boolean {
    const entry = this.active.get(taskId);
    const resolve = entry?.approvals.get(approvalId);
    if (!entry || !resolve) return false;
    entry.approvals.delete(approvalId);
    resolve({ value });
    return true;
  }

  /** A task that was running when the process stopped can never resume, so it is closed as cancelled. */
  async recoverInterrupted(): Promise<void> {
    const { store } = this.deps;
    for (const task of store.listAllTasks()) {
      if (!ACTIVE_STATES.has(task.state)) continue;
      await this.finish(task.id, {
        status: "cancelled",
        answer: "",
        stopReason: "Stopped: the server restarted while the task was running.",
        usage: ZERO_USAGE,
        steps: 0,
        toolCalls: 0,
        modelRequests: 0,
        durationMs: 0
      });
    }
  }

  private record(
    taskId: string,
    type: TaskEventType,
    payload: Record<string, unknown>
  ): Promise<void> {
    const { store, hub } = this.deps;
    return store.appendEvent(taskId, type, payload).then((event) => {
      hub.publish(event);
    });
  }

  private fire(taskId: string, type: TaskEventType, payload: Record<string, unknown>): void {
    void this.record(taskId, type, payload).catch((error: unknown) => {
      console.error(`[harness] failed to persist ${type} for task ${taskId}`, error);
    });
  }

  private async setState(taskId: string, state: TaskState): Promise<void> {
    await this.record(taskId, "task.state", { state });
    await this.deps.store.updateTask(taskId, { state });
  }

  private fireState(taskId: string, state: TaskState): void {
    void this.setState(taskId, state).catch((error: unknown) => {
      console.error(`[harness] failed to persist task state for ${taskId}`, error);
    });
  }

  private async finish(taskId: string, summary: Record<string, unknown>): Promise<void> {
    const state = summary.status as TaskState;
    // Both events are appended before the stored state changes, so a client
    // that observes a terminal state can always fold the full event log.
    await this.record(taskId, "task.state", { state });
    await this.record(taskId, "task.finished", summary);
    await this.deps.store.updateTask(taskId, { state, finishedAt: Date.now() });
  }

  private async persistAutoApproval(workspaceId: string, toolName: string): Promise<void> {
    const { store } = this.deps;
    const current = store.settings.autoApproved[workspaceId] ?? [];
    if (current.includes(toolName)) return;
    await store.updateSettings({
      autoApproved: { ...store.settings.autoApproved, [workspaceId]: [...current, toolName] }
    });
  }

  private handleAgentEvent(taskId: string, event: AgentEvent): void {
    switch (event.type) {
      case "message.delta":
        this.fire(taskId, "message.delta", { messageId: event.messageId, delta: event.delta });
        break;
      case "message.completed":
        this.fire(taskId, "message.completed", { messageId: event.messageId, text: event.text });
        break;
      case "tool.created":
        this.fire(taskId, "tool.created", { record: event.record });
        break;
      case "tool.updated":
        this.fire(taskId, "tool.updated", { record: event.record });
        break;
      case "approval.requested":
        this.fire(taskId, "approval.requested", {
          approvalId: event.approvalId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          riskLevel: event.riskLevel,
          argsPreview: event.argsPreview
        });
        this.fireState(taskId, "waiting_approval");
        break;
      case "approval.resolved":
        this.fire(taskId, "approval.resolved", {
          approvalId: event.approvalId,
          value: event.value
        });
        this.fireState(taskId, "running");
        break;
      case "file.changed":
        this.fire(taskId, "file.changed", { change: event.change });
        break;
    }
  }

  private async run(task: TaskInfo, entry: ActiveTask): Promise<void> {
    const { settings, store, models, config, gitAvailable } = this.deps;

    try {
      await this.record(task.id, "task.started", {});
      await this.deps.store.updateTask(task.id, { startedAt: Date.now() });
      await this.setState(task.id, "running");

      const workspace = workspacePath(settings.workspaceRoot, task.workspaceId);
      await assertWorkspaceDirectory(workspace);
      const { provider, record } = await models.resolve(task.modelId);
      const resolvedAgent = config.resolveAgent(task.agentId);

      const baseRegistry = new ToolRegistry();
      for (const tool of createWorkspaceTools(workspace, settings.toolLimits).entries()) {
        baseRegistry.register(tool);
      }
      if (gitAvailable) {
        const gitTools = createGitTools(workspace, {
          gitPath: settings.gitPath,
          maxOutputBytes: settings.toolLimits.maxDiffBytes
        });
        for (const tool of gitTools.entries()) baseRegistry.register(tool);
      }
      if (settings.allowCommands) {
        for (const tool of createCommandTool(workspace, settings.toolLimits).entries()) {
          baseRegistry.register(tool);
        }
      }
      const registry = config.applyToolConfig(baseRegistry, resolvedAgent.agent);
      const systemPrompt = config.systemPrompt(resolvedAgent, {
        workspace: task.workspaceId,
        task: task.prompt,
        model: record.model
      });

      const agent = new Agent({
        provider,
        tools: registry,
        budget: task.budget,
        systemPrompt,
        ...(resolvedAgent.agent.allowedTools === null
          ? {}
          : { allowedTools: resolvedAgent.agent.allowedTools })
      });
      const result = await agent.run(task.prompt, {
        taskId: task.id,
        signal: entry.controller.signal,
        toolPolicy: store.settings.toolPolicy,
        autoApprovedTools: store.settings.autoApproved[task.workspaceId] ?? [],
        onAutoApprove: (toolName) => {
          void this.persistAutoApproval(task.workspaceId, toolName).catch((error: unknown) => {
            console.error(`[harness] failed to persist auto approval for ${toolName}`, error);
          });
        },
        emit: (event) => this.handleAgentEvent(task.id, event),
        approve: (request) =>
          new Promise<ApprovalDecision>((resolve) => {
            entry.approvals.set(request.approvalId, resolve);
          })
      });

      await this.finish(task.id, summarizeResult(result));
    } catch (error) {
      const cancelled = entry.controller.signal.aborted;
      await this.finish(task.id, {
        status: cancelled ? "cancelled" : "failed",
        answer: "",
        ...(cancelled
          ? { stopReason: "Stopped: the task was cancelled." }
          : { error: errorInfo(error, "internal") }),
        usage: ZERO_USAGE,
        steps: 0,
        toolCalls: 0,
        modelRequests: 0,
        durationMs: 0
      });
    }
  }
}

function summarizeResult(result: AgentResult): Record<string, unknown> {
  return {
    status: result.status,
    answer: result.answer,
    ...(result.stopReason === undefined ? {} : { stopReason: result.stopReason }),
    ...(result.error === undefined ? {} : { error: result.error }),
    usage: result.usage,
    steps: result.steps,
    toolCalls: result.toolCalls,
    modelRequests: result.modelRequests,
    durationMs: result.durationMs
  };
}
