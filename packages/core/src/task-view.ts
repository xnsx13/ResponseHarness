import type {
  ApprovalInfo,
  ChangeInfo,
  ChangeStatus,
  TaskDetail,
  TaskEvent,
  TaskInfo,
  TaskPart
} from "./contracts.js";
import type { ApprovalValue, FileChange, ToolCallRecord } from "./types.js";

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
      case "task.finished": {
        const payload = event.payload as {
          answer?: string;
          stopReason?: string;
          error?: TaskDetail["error"];
          usage?: TaskDetail["usage"];
          steps?: number;
          toolCalls?: number;
          modelRequests?: number;
          durationMs?: number;
        };
        if (payload.stopReason) stopReason = payload.stopReason;
        if (payload.error) error = payload.error;
        if (payload.usage) usage = payload.usage;
        steps = payload.steps ?? 0;
        toolCalls = payload.toolCalls ?? 0;
        modelRequests = payload.modelRequests ?? 0;
        durationMs = payload.durationMs ?? null;
        if (payload.answer) answer = payload.answer;
        break;
      }
      default:
        break;
    }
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
    steps,
    toolCalls,
    modelRequests,
    durationMs
  };
}
