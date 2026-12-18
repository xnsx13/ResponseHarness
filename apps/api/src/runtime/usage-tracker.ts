import type { AgentCheckpointState, AgentResult, UsageStats } from "@response-harness/core";

export interface UsageModelInfo {
  modelId: string | null;
  providerKind: string;
  model: string;
}

export function emptyUsageStats(): UsageStats {
  return {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    steps: 0,
    modelRequests: 0,
    toolCalls: 0,
    unreportedRequests: 0,
    usageReported: true,
    byModel: []
  };
}

/** Builds cumulative usage statistics from an AgentResult without estimating unreported tokens. */
export function usageStatsFromResult(result: AgentResult, model: UsageModelInfo): UsageStats {
  const reportedRequests = Math.max(
    0,
    Math.min(result.modelRequests, result.usageReportedRequests)
  );
  const unreportedRequests = Math.max(0, result.modelRequests - reportedRequests);
  return {
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    totalTokens: result.usage.totalTokens,
    steps: result.steps,
    modelRequests: result.modelRequests,
    toolCalls: result.toolCalls,
    unreportedRequests,
    usageReported: unreportedRequests === 0,
    byModel: [
      {
        ...model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalTokens: result.usage.totalTokens,
        requests: result.modelRequests
      }
    ]
  };
}

export function zeroResultUsage(): AgentResult["usage"] {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
}

/** Builds usage statistics from a checkpoint snapshot at a round boundary. */
export function usageStatsFromState(
  state: AgentCheckpointState,
  model: UsageModelInfo
): UsageStats {
  const reportedRequests = Math.max(0, Math.min(state.modelRequests, state.usageReportedRequests));
  const unreportedRequests = Math.max(0, state.modelRequests - reportedRequests);
  return {
    inputTokens: state.usage.inputTokens,
    outputTokens: state.usage.outputTokens,
    totalTokens: state.usage.totalTokens,
    steps: state.steps,
    modelRequests: state.modelRequests,
    toolCalls: state.toolCalls,
    unreportedRequests,
    usageReported: unreportedRequests === 0,
    byModel: [
      {
        ...model,
        inputTokens: state.usage.inputTokens,
        outputTokens: state.usage.outputTokens,
        totalTokens: state.usage.totalTokens,
        requests: state.modelRequests
      }
    ]
  };
}
