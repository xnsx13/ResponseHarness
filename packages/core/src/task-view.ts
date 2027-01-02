import type {
  ApprovalInfo,
  ChangeInfo,
  ChangeStatus,
  TaskDetail,
  TaskEvent,
  TaskInfo,
  TaskPart
} from "./contracts.js";
import {
  computeMultiAgentCompletion,
  type MultiAgentConflictRecord,
  type MultiAgentPhaseRunInfo,
  type MultiAgentPlan,
  type MultiAgentRunInfo,
  type MultiAgentSubtaskState,
  type MultiAgentSummaryInfo
} from "./multi-agent.js";
import type { RuntimeProgress, TaskLogEntry, UsageStats } from "./runtime.js";
import type { ContextRunInfo, HandoffPackage, MemoryRunInfo } from "./memory.js";
import type { ApprovalValue, FileChange, ToolErrorInfo, ToolCallRecord } from "./types.js";
import type {
  WorkflowCompletionInfo,
  WorkflowDecisionKind,
  WorkflowDecisionRecord,
  WorkflowLoopConfig,
  WorkflowLoopInfo,
  WorkflowMode,
  WorkflowPhase,
  WorkflowRunInfo,
  WorkflowStepRunInfo,
  WorkflowStepStatus,
  WorkflowStepUsage,
  WorkflowSummary
} from "./workflow.js";

interface WorkflowPlannedEvent {
  workflowId: string;
  workflowName: string;
  workflowVersion: number;
  mode: WorkflowMode;
  failurePolicy: WorkflowRunInfo["failurePolicy"];
  maxConcurrency: number;
  requiredSteps: string[];
  requiredStepsExplicit: boolean;
  loop?: WorkflowLoopConfig | null;
  steps: Array<{
    id: string;
    name: string;
    kind: WorkflowStepRunInfo["kind"];
    role?: WorkflowStepRunInfo["role"];
    dependsOn: string[];
  }>;
}

function findWorkflowStep(
  workflow: WorkflowRunInfo,
  stepId: string
): WorkflowStepRunInfo | undefined {
  return workflow.steps.find((step) => step.id === stepId);
}

/**
 * Rebuilds a task view by folding its persisted events. Events are the source
 * of truth, so a reconnecting client and a fresh page load see the same state.
 */
export function buildTaskDetail(task: TaskInfo, events: TaskEvent[]): TaskDetail {
  const parts: TaskPart[] = [];
  const partIndex = new Map<string, number>();
  const approvals = new Map<string, ApprovalInfo>();
  const changes = new Map<string, ChangeInfo>();

  let answer = "";
  let stopReason: string | undefined;
  let error: TaskDetail["error"];
  let usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let steps = 0;
  let toolCalls = 0;
  let modelRequests = 0;
  let durationMs: number | null = null;
  const logs: TaskLogEntry[] = [];
  let progress: RuntimeProgress | null = null;
  let usageStats: UsageStats | null = null;
  let workflow: WorkflowRunInfo | null = null;
  let multiAgent: MultiAgentRunInfo | null = null;
  let memory = null as MemoryRunInfo | null;
  let context = null as ContextRunInfo | null;
  let handoff = null as HandoffPackage | null;

  const upsertPart = (part: TaskPart): void => {
    const index = partIndex.get(part.id);
    if (index === undefined) {
      partIndex.set(part.id, parts.length);
      parts.push(part);
    } else {
      parts[index] = part;
    }
  };

  for (const event of events) {
    switch (event.type) {
      case "message.delta": {
        const { messageId, delta } = event.payload as { messageId: string; delta: string };
        const index = partIndex.get(messageId);
        const previous =
          index === undefined ? "" : ((parts[index] as { text?: string }).text ?? "");
        upsertPart({ kind: "text", id: messageId, text: previous + delta });
        break;
      }
      case "message.completed": {
        const { messageId, text } = event.payload as { messageId: string; text: string };
        if (text) {
          upsertPart({ kind: "text", id: messageId, text });
          answer = text;
        }
        break;
      }
      case "tool.created":
      case "tool.updated": {
        const record = event.payload.record as ToolCallRecord;
        upsertPart({ kind: "tool", id: record.id, record });
        break;
      }
      case "approval.requested": {
        const payload = event.payload as {
          approvalId: string;
          toolCallId: string;
          toolName: string;
          riskLevel: ApprovalInfo["riskLevel"];
          argsPreview: string;
        };
        approvals.set(payload.approvalId, {
          id: payload.approvalId,
          taskId: task.id,
          toolCallId: payload.toolCallId,
          toolName: payload.toolName,
          riskLevel: payload.riskLevel,
          argsPreview: payload.argsPreview,
          status: "pending",
          createdAt: event.ts
        });
        break;
      }
      case "approval.resolved": {
        const payload = event.payload as {
          approvalId: string;
          value: ApprovalValue | "cancelled";
        };
        const approval = approvals.get(payload.approvalId);
        if (approval) {
          approval.status = "resolved";
          approval.value = payload.value;
          approval.resolvedAt = event.ts;
        }
        break;
      }
      case "file.changed": {
        const change = event.payload.change as FileChange;
        const id = `chg-${event.seq}`;
        changes.set(id, {
          ...change,
          id,
          taskId: task.id,
          status: "pending",
          createdAt: event.ts,
          updatedAt: event.ts
        });
        break;
      }
      case "change.updated": {
        const payload = event.payload as { changeId: string; status: ChangeStatus };
        const change = changes.get(payload.changeId);
        if (change) {
          change.status = payload.status;
          change.updatedAt = event.ts;
        }
        break;
      }
      case "task.progress": {
        const next = event.payload.progress as RuntimeProgress | undefined;
        if (next) progress = next;
        break;
      }
      case "task.log": {
        const entry = event.payload.entry as TaskLogEntry | undefined;
        if (entry) logs.push(entry);
        break;
      }
      case "task.paused": {
        const next = event.payload.progress as RuntimeProgress | undefined;
        if (next) progress = next;
        if (workflow) workflow.phase = "paused";
        if (multiAgent) multiAgent.phase = "paused";
        break;
      }
      case "task.resumed": {
        const next = event.payload.progress as RuntimeProgress | undefined;
        if (next) progress = next;
        if (workflow && workflow.phase === "paused") workflow.phase = "running";
        if (multiAgent && multiAgent.phase === "paused") multiAgent.phase = "executing";
        break;
      }
      case "usage.updated": {
        const next = event.payload.usageStats as UsageStats | undefined;
        if (next) {
          usageStats = next;
          usage = {
            inputTokens: next.inputTokens,
            outputTokens: next.outputTokens,
            totalTokens: next.totalTokens
          };
          steps = next.steps;
          toolCalls = next.toolCalls;
          modelRequests = next.modelRequests;
        }
        break;
      }
      case "workflow.planned": {
        const run = event.payload.run as WorkflowPlannedEvent;
        const completion: WorkflowCompletionInfo = {
          requiredSteps: [...run.requiredSteps],
          explicit: run.requiredStepsExplicit,
          satisfied: null
        };
        const loop: WorkflowLoopInfo | undefined = run.loop
          ? {
              optimizerStepId: run.loop.optimizerStepId,
              evaluatorStepId: run.loop.evaluatorStepId,
              iteration: 0,
              maxIterations: run.loop.maxIterations,
              passed: null
            }
          : undefined;
        workflow = {
          workflowId: run.workflowId,
          workflowName: run.workflowName,
          workflowVersion: run.workflowVersion,
          mode: run.mode,
          failurePolicy: run.failurePolicy,
          maxConcurrency: run.maxConcurrency,
          phase: "planning",
          steps: run.steps.map((step) => ({
            id: step.id,
            name: step.name,
            kind: step.kind,
            ...(step.role === undefined ? {} : { role: step.role }),
            dependsOn: [...step.dependsOn],
            status: "pending" as WorkflowStepStatus,
            attempts: 0
          })),
          ...(loop === undefined ? {} : { loop }),
          decisions: [],
          completion
        };
        break;
      }
      case "workflow.phase": {
        if (!workflow) break;
        const payload = event.payload as { phase: WorkflowPhase };
        workflow.phase = payload.phase;
        break;
      }
      case "workflow.step.started": {
        if (!workflow) break;
        const payload = event.payload as {
          stepId: string;
          attempt: number;
          iteration?: number;
          startedAt?: number;
        };
        const step = findWorkflowStep(workflow, payload.stepId);
        if (step) {
          step.status = "running";
          step.attempts = Math.max(step.attempts, payload.attempt);
          if (payload.iteration !== undefined) step.iteration = payload.iteration;
          step.startedAt = payload.startedAt ?? event.ts;
          delete step.error;
          delete step.decision;
        }
        break;
      }
      case "workflow.step.retrying": {
        if (!workflow) break;
        const payload = event.payload as {
          stepId: string;
          attempt: number;
          error?: ToolErrorInfo;
        };
        const step = findWorkflowStep(workflow, payload.stepId);
        if (step) {
          step.status = "running";
          step.attempts = Math.max(step.attempts, payload.attempt);
          if (payload.error) step.error = payload.error;
        }
        break;
      }
      case "workflow.step.completed": {
        if (!workflow) break;
        const payload = event.payload as {
          stepId: string;
          attempt: number;
          iteration?: number;
          outputPreview?: string;
          outputChars?: number;
          durationMs?: number;
          usage?: WorkflowStepUsage;
          finishedAt?: number;
        };
        const step = findWorkflowStep(workflow, payload.stepId);
        if (step) {
          step.status = "completed";
          step.attempts = Math.max(step.attempts, payload.attempt);
          if (payload.iteration !== undefined) step.iteration = payload.iteration;
          if (payload.outputPreview !== undefined) step.outputPreview = payload.outputPreview;
          if (payload.outputChars !== undefined) step.outputChars = payload.outputChars;
          if (payload.durationMs !== undefined) step.durationMs = payload.durationMs;
          if (payload.usage !== undefined) step.usage = payload.usage;
          step.finishedAt = payload.finishedAt ?? event.ts;
          delete step.error;
        }
        break;
      }
      case "workflow.step.failed": {
        if (!workflow) break;
        const payload = event.payload as {
          stepId: string;
          attempt: number;
          error?: ToolErrorInfo;
          finishedAt?: number;
        };
        const step = findWorkflowStep(workflow, payload.stepId);
        if (step) {
          step.status = "failed";
          step.attempts = Math.max(step.attempts, payload.attempt);
          if (payload.error) step.error = payload.error;
          step.finishedAt = payload.finishedAt ?? event.ts;
        }
        break;
      }
      case "workflow.step.paused": {
        if (!workflow) break;
        const payload = event.payload as { stepId: string; attempt?: number };
        const step = findWorkflowStep(workflow, payload.stepId);
        if (step) {
          step.status = "paused";
          if (payload.attempt !== undefined)
            step.attempts = Math.max(step.attempts, payload.attempt);
        }
        break;
      }
      case "workflow.step.skipped": {
        if (!workflow) break;
        const payload = event.payload as { stepId: string; reason?: string };
        const step = findWorkflowStep(workflow, payload.stepId);
        if (step) {
          step.status = "skipped";
          if (payload.reason !== undefined) step.decision = payload.reason;
          step.finishedAt = event.ts;
        }
        break;
      }
      case "workflow.step.cancelled": {
        if (!workflow) break;
        const payload = event.payload as { stepId: string; attempt?: number };
        const step = findWorkflowStep(workflow, payload.stepId);
        if (step) {
          step.status = "cancelled";
          if (payload.attempt !== undefined)
            step.attempts = Math.max(step.attempts, payload.attempt);
          step.finishedAt = event.ts;
        }
        break;
      }
      case "workflow.decision": {
        if (!workflow) break;
        const payload = event.payload as {
          kind: WorkflowDecisionKind;
          stepId?: string;
          decision: string;
          reason: string;
        };
        workflow.decisions.push({
          ts: event.ts,
          kind: payload.kind,
          ...(payload.stepId === undefined ? {} : { stepId: payload.stepId }),
          decision: payload.decision,
          reason: payload.reason
        });
        break;
      }
      case "workflow.loop.iteration": {
        if (!workflow) break;
        const payload = event.payload as {
          optimizerStepId: string;
          evaluatorStepId: string;
          iteration: number;
          maxIterations: number;
          passed: boolean;
        };
        workflow.loop = {
          optimizerStepId: payload.optimizerStepId,
          evaluatorStepId: payload.evaluatorStepId,
          iteration: payload.iteration,
          maxIterations: payload.maxIterations,
          passed: payload.passed
        };
        const optimizer = findWorkflowStep(workflow, payload.optimizerStepId);
        const evaluator = findWorkflowStep(workflow, payload.evaluatorStepId);
        if (optimizer) optimizer.iteration = payload.iteration;
        if (evaluator) evaluator.iteration = payload.iteration;
        break;
      }
      case "workflow.summary": {
        if (!workflow) break;
        const summary = event.payload.summary as WorkflowSummary;
        workflow.summary = summary;
        workflow.decisions = [...summary.decisions];
        workflow.completion = {
          ...workflow.completion,
          requiredSteps: [...summary.requiredSteps],
          satisfied: summary.completionSatisfied
        };
        if (summary.loop) workflow.loop = summary.loop;
        for (const summaryStep of summary.steps) {
          const step = findWorkflowStep(workflow, summaryStep.id);
          if (!step) continue;
          step.status = summaryStep.status;
          step.attempts = Math.max(step.attempts, summaryStep.attempts);
          if (summaryStep.outputPreview !== undefined)
            step.outputPreview = summaryStep.outputPreview;
          if (summaryStep.error !== undefined) step.error = summaryStep.error;
          else delete step.error;
          if (summaryStep.durationMs !== undefined) step.durationMs = summaryStep.durationMs;
          if (summaryStep.usage !== undefined) step.usage = summaryStep.usage;
        }
        break;
      }
      case "workflow.finished": {
        if (!workflow) break;
        const payload = event.payload as { status?: string };
        workflow.phase =
          payload.status === "completed"
            ? "completed"
            : payload.status === "cancelled"
              ? "cancelled"
              : "failed";
        break;
      }
      case "plan.created": {
        const payload = event.payload as {
          plan: MultiAgentPlan;
          conflicts?: MultiAgentConflictRecord[];
          maxConcurrency?: number;
        };
        const plan = payload.plan;
        if (multiAgent) {
          // A planning phase may have already started before plan.created: update
          // in place so its phase entry (and close event) are preserved.
          const subtasks: Record<string, MultiAgentSubtaskState> = {};
          for (const taskItem of plan.tasks) {
            subtasks[taskItem.id] = multiAgent.subtasks[taskItem.id] ?? {
              status: "pending",
              attempts: 0
            };
          }
          multiAgent.plan = plan;
          multiAgent.mode = plan.mode;
          multiAgent.maxConcurrency =
            payload.maxConcurrency ??
            task.multiAgentOptions?.maxConcurrency ??
            multiAgent.maxConcurrency;
          multiAgent.planConflicts = payload.conflicts ?? [];
          multiAgent.subtasks = subtasks;
          multiAgent.phase = plan.status === "awaiting_confirmation" ? "confirming" : "executing";
          if (multiAgent.planHistory.length === 0) {
            multiAgent.planHistory.push({
              version: plan.version,
              ts: event.ts,
              reason: "初始计划生成",
              source: "planner"
            });
          }
          multiAgent.completion = computeMultiAgentCompletion(subtasks);
          break;
        }
        const subtasks: Record<string, MultiAgentSubtaskState> = Object.create(null);
        for (const taskItem of plan.tasks) {
          subtasks[taskItem.id] = { status: "pending", attempts: 0 };
        }
        multiAgent = {
          phase: plan.status === "awaiting_confirmation" ? "confirming" : "executing",
          maxConcurrency: payload.maxConcurrency ?? task.multiAgentOptions?.maxConcurrency ?? 3,
          mode: plan.mode,
          plan,
          planConflicts: payload.conflicts ?? [],
          planHistory: [
            {
              version: plan.version,
              ts: event.ts,
              reason: "初始计划生成",
              source: "planner"
            }
          ],
          runtimeConflicts: [],
          subtasks,
          agents: Object.create(null),
          phases: [],
          completion: computeMultiAgentCompletion(subtasks)
        };
        break;
      }
      case "plan.updated": {
        if (!multiAgent) break;
        const payload = event.payload as {
          plan: MultiAgentPlan;
          conflicts?: MultiAgentConflictRecord[];
          reason?: string;
          source?: "planner" | "user" | "conflict";
        };
        const nextSubtasks: Record<string, MultiAgentSubtaskState> = {};
        for (const item of payload.plan.tasks) {
          nextSubtasks[item.id] = multiAgent.subtasks[item.id] ?? {
            status: "pending",
            attempts: 0
          };
        }
        multiAgent.plan = payload.plan;
        multiAgent.mode = payload.plan.mode;
        multiAgent.subtasks = nextSubtasks;
        if (payload.conflicts !== undefined) multiAgent.planConflicts = payload.conflicts;
        multiAgent.planHistory.push({
          version: payload.plan.version,
          ts: event.ts,
          reason: payload.reason ?? "计划已更新",
          source: payload.source ?? "user"
        });
        multiAgent.completion = computeMultiAgentCompletion(nextSubtasks);
        break;
      }
      case "plan.approved": {
        if (multiAgent?.plan) multiAgent.plan.status = "approved";
        break;
      }
      case "plan.rejected": {
        if (multiAgent?.plan) multiAgent.plan.status = "rejected";
        if (multiAgent) multiAgent.phase = "cancelled";
        break;
      }
      case "phase.started": {
        if (!multiAgent) {
          const subtasks: Record<string, MultiAgentSubtaskState> = Object.create(null);
          multiAgent = {
            phase: "planning",
            maxConcurrency: task.multiAgentOptions?.maxConcurrency ?? 3,
            mode: task.multiAgentOptions?.mode ?? "auto",
            plan: null,
            planConflicts: [],
            planHistory: [],
            runtimeConflicts: [],
            subtasks,
            agents: Object.create(null),
            phases: [],
            completion: computeMultiAgentCompletion(subtasks)
          };
        }
        const payload = event.payload as {
          phaseId: string;
          name: string;
          kind: MultiAgentPhaseRunInfo["kind"];
        };
        multiAgent.phases.push({
          id: payload.phaseId,
          name: payload.name,
          kind: payload.kind,
          status: "running",
          startedAt: event.ts
        });
        if (multiAgent.phase !== "paused") {
          multiAgent.phase =
            payload.kind === "planning"
              ? "planning"
              : payload.kind === "confirmation"
                ? "confirming"
                : payload.kind === "execution"
                  ? "executing"
                  : "summarizing";
        }
        break;
      }
      case "phase.completed": {
        if (!multiAgent) break;
        const payload = event.payload as {
          phaseId: string;
          status: MultiAgentPhaseRunInfo["status"];
        };
        for (let index = multiAgent.phases.length - 1; index >= 0; index -= 1) {
          const item = multiAgent.phases[index] as MultiAgentPhaseRunInfo;
          if (item.id === payload.phaseId && item.status === "running") {
            item.status = payload.status;
            item.finishedAt = event.ts;
            break;
          }
        }
        break;
      }
      case "agent.spawned": {
        if (!multiAgent) break;
        const payload = event.payload as {
          agentRunId: string;
          subtaskId: string;
          role: string;
          modelId: string | null;
          allowedTools: string[] | null;
        };
        const subtaskState = multiAgent.subtasks[payload.subtaskId] ?? {
          status: "pending" as const,
          attempts: 0
        };
        subtaskState.agentRunId = payload.agentRunId;
        multiAgent.subtasks[payload.subtaskId] = subtaskState;
        multiAgent.agents[payload.agentRunId] = {
          agentRunId: payload.agentRunId,
          subtaskId: payload.subtaskId,
          role: payload.role,
          modelId: payload.modelId,
          allowedTools: payload.allowedTools,
          status: subtaskState.status,
          attempt: subtaskState.attempts
        };
        multiAgent.completion = computeMultiAgentCompletion(multiAgent.subtasks);
        break;
      }
      case "agent.started": {
        if (!multiAgent) break;
        const payload = event.payload as { agentRunId: string; subtaskId: string; attempt: number };
        const subtask = multiAgent.subtasks[payload.subtaskId];
        if (subtask) {
          subtask.status = "running";
          subtask.attempts = Math.max(subtask.attempts, payload.attempt);
          subtask.agentRunId = payload.agentRunId;
          subtask.startedAt = subtask.startedAt ?? event.ts;
        }
        const agent = multiAgent.agents[payload.agentRunId];
        if (agent) {
          agent.status = "running";
          agent.attempt = payload.attempt;
          agent.startedAt = agent.startedAt ?? event.ts;
        }
        break;
      }
      case "agent.completed": {
        if (!multiAgent) break;
        const payload = event.payload as {
          agentRunId: string;
          subtaskId: string;
          output: string;
          changedFiles?: string[];
          usage?: MultiAgentSubtaskState["usage"];
          durationMs?: number;
          modelId?: string | null;
        };
        const subtask = multiAgent.subtasks[payload.subtaskId];
        if (subtask) {
          subtask.status = "completed";
          subtask.output = payload.output;
          subtask.changedFiles = payload.changedFiles ?? [];
          if (payload.usage) subtask.usage = payload.usage;
          if (payload.durationMs !== undefined) subtask.durationMs = payload.durationMs;
          if (payload.modelId !== undefined) subtask.modelId = payload.modelId;
          subtask.finishedAt = event.ts;
          delete subtask.error;
        }
        const agent = multiAgent.agents[payload.agentRunId];
        if (agent) {
          agent.status = "completed";
          agent.finishedAt = event.ts;
          if (payload.durationMs !== undefined) agent.durationMs = payload.durationMs;
        }
        multiAgent.completion = computeMultiAgentCompletion(multiAgent.subtasks);
        break;
      }
      case "agent.failed": {
        if (!multiAgent) break;
        const payload = event.payload as {
          agentRunId: string;
          subtaskId: string;
          error: { code: string; message: string };
          durationMs?: number;
        };
        const subtask = multiAgent.subtasks[payload.subtaskId];
        if (subtask) {
          subtask.status = "failed";
          subtask.error = payload.error;
          if (payload.durationMs !== undefined) subtask.durationMs = payload.durationMs;
          subtask.finishedAt = event.ts;
        }
        const agent = multiAgent.agents[payload.agentRunId];
        if (agent) {
          agent.status = "failed";
          agent.finishedAt = event.ts;
          if (payload.durationMs !== undefined) agent.durationMs = payload.durationMs;
        }
        multiAgent.completion = computeMultiAgentCompletion(multiAgent.subtasks);
        break;
      }
      case "agent.cancelled": {
        if (!multiAgent) break;
        const payload = event.payload as {
          agentRunId?: string;
          subtaskId: string;
          reason?: string;
          status?: "cancelled" | "timed_out";
        };
        const subtask = multiAgent.subtasks[payload.subtaskId];
        if (subtask && subtask.status !== "completed") {
          subtask.status = payload.status === "timed_out" ? "failed" : "cancelled";
          subtask.decision = payload.reason;
          subtask.finishedAt = event.ts;
        }
        if (payload.agentRunId) {
          const agent = multiAgent.agents[payload.agentRunId];
          if (agent && agent.status !== "completed") {
            agent.status = subtask?.status ?? "cancelled";
            agent.finishedAt = event.ts;
          }
        }
        multiAgent.completion = computeMultiAgentCompletion(multiAgent.subtasks);
        break;
      }
      case "agent.paused": {
        if (!multiAgent) break;
        const payload = event.payload as { subtaskId: string; agentRunId?: string };
        const subtask = multiAgent.subtasks[payload.subtaskId];
        if (subtask && subtask.status === "running") subtask.status = "paused";
        const agentKey = payload.agentRunId ?? subtask?.agentRunId;
        if (agentKey) {
          const agent = multiAgent.agents[agentKey];
          if (agent && agent.status === "running") agent.status = "paused";
        }
        multiAgent.completion = computeMultiAgentCompletion(multiAgent.subtasks);
        break;
      }
      case "agent.skipped": {
        if (!multiAgent) break;
        const payload = event.payload as { subtaskId: string; reason?: string };
        const subtask = multiAgent.subtasks[payload.subtaskId];
        if (subtask && subtask.status === "pending") {
          subtask.status = "skipped";
          if (payload.reason !== undefined) subtask.decision = payload.reason;
          subtask.finishedAt = event.ts;
        }
        multiAgent.completion = computeMultiAgentCompletion(multiAgent.subtasks);
        break;
      }
      case "agent.conflict": {
        if (!multiAgent) break;
        const payload = event.payload as { conflict: MultiAgentConflictRecord };
        if (payload.conflict) multiAgent.runtimeConflicts.push(payload.conflict);
        break;
      }
      case "summary.completed": {
        if (!multiAgent) break;
        const payload = event.payload as { summary: MultiAgentSummaryInfo };
        if (payload.summary) multiAgent.summary = payload.summary;
        break;
      }
      case "task.finished": {
        const payload = event.payload as {
          status?: string;
          answer?: string;
          stopReason?: string;
          error?: TaskDetail["error"];
          usage?: TaskDetail["usage"];
          usageStats?: UsageStats;
          steps?: number;
          toolCalls?: number;
          modelRequests?: number;
          durationMs?: number;
          progress?: RuntimeProgress;
        };
        if (payload.stopReason) stopReason = payload.stopReason;
        if (payload.error) error = payload.error;
        if (payload.usage) usage = payload.usage;
        if (payload.usageStats) usageStats = payload.usageStats;
        if (payload.progress) progress = payload.progress;
        steps = payload.steps ?? 0;
        toolCalls = payload.toolCalls ?? 0;
        modelRequests = payload.modelRequests ?? 0;
        durationMs = payload.durationMs ?? null;
        if (payload.answer) answer = payload.answer;
        if (multiAgent) {
          if (payload.status === "cancelled") {
            multiAgent.phase = "cancelled";
          } else if (payload.status === "completed") {
            multiAgent.phase = "completed";
          } else {
            multiAgent.phase = "failed";
          }
          if (payload.status !== "completed") {
            for (const sub of Object.values(multiAgent.subtasks)) {
              if (sub.status === "running" || sub.status === "paused") {
                sub.status = payload.status === "cancelled" ? "cancelled" : "failed";
                sub.decision =
                  sub.decision ??
                  (payload.status === "cancelled" ? "cancelled" : (payload.status ?? "failed"));
              } else if (sub.status === "pending") {
                sub.status = "skipped";
                sub.decision =
                  sub.decision ??
                  (payload.status === "cancelled" ? "cancelled" : (payload.status ?? "failed"));
              } else {
                continue;
              }
              sub.finishedAt = sub.finishedAt ?? event.ts;
            }
          }
          for (const agent of Object.values(multiAgent.agents)) {
            if (
              agent.status === "pending" ||
              agent.status === "running" ||
              agent.status === "paused"
            ) {
              agent.status =
                multiAgent.subtasks[agent.subtaskId]?.status ??
                (payload.status === "cancelled" ? "cancelled" : "failed");
              agent.finishedAt = agent.finishedAt ?? event.ts;
            }
          }
          for (const phase of multiAgent.phases) {
            if (phase.status === "running") {
              phase.status =
                payload.status === "completed"
                  ? "completed"
                  : payload.status === "cancelled"
                    ? "cancelled"
                    : "failed";
              phase.finishedAt = phase.finishedAt ?? event.ts;
            }
          }
          multiAgent.completion = computeMultiAgentCompletion(multiAgent.subtasks);
        }
        if (workflow && workflow.phase !== "completed" && workflow.phase !== "cancelled") {
          if (payload.status === "cancelled") {
            workflow.phase = "cancelled";
            // A task cancelled while paused has no executor teardown events:
            // close out paused/running/pending steps so the view is consistent.
            for (const step of workflow.steps) {
              if (step.status === "paused" || step.status === "running") {
                step.status = "cancelled";
                step.finishedAt = event.ts;
              } else if (step.status === "pending") {
                step.status = "skipped";
                step.decision = "cancelled";
                step.finishedAt = event.ts;
              }
            }
            workflow.decisions.push({
              ts: event.ts,
              kind: "completion",
              decision: "failed",
              reason: "The workflow was cancelled."
            });
          } else if (!["completed", "cancelled", "failed"].includes(workflow.phase)) {
            workflow.phase = "failed";
          }
        }
        break;
      }
      case "memory.injected": {
        const payload = event.payload as unknown as Pick<
          MemoryRunInfo,
          "injectedCount" | "injected" | "omittedCount"
        > & { enabled?: boolean };
        memory = {
          enabled: payload.enabled ?? true,
          injectedCount: payload.injectedCount ?? 0,
          injected: Array.isArray(payload.injected) ? structuredClone(payload.injected) : [],
          omittedCount: payload.omittedCount ?? 0,
          writes: memory?.writes ?? 0,
          deletes: memory?.deletes ?? 0,
          searchHits: memory?.searchHits ?? 0
        };
        break;
      }
      case "memory.updated": {
        const payload = event.payload as { action?: string; count?: number };
        const base: MemoryRunInfo = memory ?? {
          enabled: true,
          injectedCount: 0,
          injected: [],
          omittedCount: 0,
          writes: 0,
          deletes: 0,
          searchHits: 0
        };
        memory = {
          ...base,
          writes: base.writes + (payload.action === "write" ? 1 : 0),
          deletes: base.deletes + (payload.action === "delete" ? 1 : 0),
          searchHits: base.searchHits + (payload.action === "search" ? (payload.count ?? 0) : 0)
        };
        break;
      }
      case "context.compressed": {
        const payload = event.payload as {
          maxContextChars?: number;
          beforeChars?: number;
          afterChars?: number;
          compactedGroups?: number;
        };
        context = {
          maxContextChars: payload.maxContextChars ?? context?.maxContextChars ?? 0,
          compactions: (context?.compactions ?? 0) + 1,
          lastBeforeChars: payload.beforeChars ?? 0,
          lastAfterChars: payload.afterChars ?? 0,
          totalCompactedGroups:
            (context?.totalCompactedGroups ?? 0) + (payload.compactedGroups ?? 0)
        };
        break;
      }
      case "handoff.created": {
        const payload = event.payload as { handoff?: HandoffPackage };
        if (payload.handoff) handoff = structuredClone(payload.handoff);
        break;
      }
      default:
        break;
    }
  }

  const isTerminal = !["queued", "running", "waiting_approval", "pausing", "paused"].includes(
    task.state
  );
  const resolvedUsageStats: UsageStats = usageStats ?? {
    ...usage,
    steps,
    modelRequests,
    toolCalls,
    unreportedRequests: 0,
    usageReported: usage.totalTokens > 0,
    byModel: []
  };
  const resolvedProgress: RuntimeProgress = progress ?? {
    phase: isTerminal ? "finalizing" : task.state === "paused" ? "paused" : "queued",
    percent: isTerminal ? 100 : 0,
    currentStep: steps,
    maxSteps: task.budget.maxSteps,
    toolCalls,
    modelRequests,
    updatedAt: task.updatedAt
  };
  if (isTerminal && resolvedProgress.percent < 100) {
    resolvedProgress.percent = 100;
  }

  return {
    ...task,
    parts,
    approvals: [...approvals.values()],
    changes: [...changes.values()],
    answer,
    ...(stopReason === undefined ? {} : { stopReason }),
    ...(error === undefined ? {} : { error }),
    usage,
    usageStats: resolvedUsageStats,
    progress: resolvedProgress,
    logs,
    steps,
    toolCalls,
    modelRequests,
    durationMs,
    ...(workflow === null ? {} : { workflow }),
    ...(multiAgent === null ? {} : { multiAgent }),
    ...(memory === null ? {} : { memory }),
    ...(context === null ? {} : { context }),
    ...(handoff === null ? {} : { handoff })
  };
}
