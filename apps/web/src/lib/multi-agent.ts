import type {
  MultiAgentMode,
  MultiAgentPlanStatus,
  MultiAgentRunPhase,
  MultiAgentSubtaskStatus,
  MultiAgentSummaryInfo
} from "@response-harness/core";

export const MULTI_AGENT_MODE_LABELS: Record<MultiAgentMode, string> = {
  auto: "自动调度",
  parallel: "优先并行",
  serial: "串行执行"
};

export const MULTI_AGENT_PHASE_LABELS: Record<MultiAgentRunPhase, string> = {
  planning: "规划中",
  confirming: "等待计划确认",
  executing: "执行子任务",
  summarizing: "汇总中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消"
};

export const MULTI_AGENT_PLAN_STATUS_LABELS: Record<MultiAgentPlanStatus, string> = {
  awaiting_confirmation: "待确认",
  approved: "已批准",
  rejected: "已拒绝"
};

export const MULTI_AGENT_SUBTASK_STATUS_LABELS: Record<MultiAgentSubtaskStatus, string> = {
  pending: "待执行",
  running: "运行中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  skipped: "已跳过",
  cancelled: "已取消"
};

export const MULTI_AGENT_SUMMARY_STATUS_LABELS: Record<MultiAgentSummaryInfo["status"], string> = {
  completed: "全部完成",
  partial: "部分完成",
  failed: "未完成"
};

export const MULTI_AGENT_PHASE_KIND_LABELS: Record<string, string> = {
  planning: "计划生成",
  confirmation: "计划确认",
  execution: "并行/串行执行",
  summary: "主 Agent 汇总"
};

export const MULTI_AGENT_SKIP_REASON_LABELS: Record<string, string> = {
  dependency_failed: "上游子任务失败，跳过",
  dependency_unresolved: "依赖未满足，跳过",
  budget: "预算耗尽，跳过",
  cancelled: "任务取消，跳过",
  timed_out: "超时，跳过"
};
