import type {
  WorkflowDecisionKind,
  WorkflowFailurePolicy,
  WorkflowMode,
  WorkflowPhase,
  WorkflowStepRole,
  WorkflowStepStatus
} from "@response-harness/core";

export const WORKFLOW_MODE_LABELS: Record<WorkflowMode, string> = {
  chain: "串行链",
  parallel: "受控并行",
  routing: "条件路由",
  orchestrator_workers: "编排者-工作者",
  evaluator_optimizer: "评估-优化循环"
};

export const WORKFLOW_FAILURE_POLICY_LABELS: Record<WorkflowFailurePolicy, string> = {
  fail_fast: "快速失败",
  continue: "继续独立步骤"
};

export const WORKFLOW_PHASE_LABELS: Record<WorkflowPhase, string> = {
  planning: "规划中",
  running: "运行中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消"
};

export const WORKFLOW_STEP_STATUS_LABELS: Record<WorkflowStepStatus, string> = {
  pending: "待执行",
  running: "运行中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  skipped: "已跳过",
  cancelled: "已取消"
};

export const WORKFLOW_STEP_ROLE_LABELS: Record<WorkflowStepRole, string> = {
  orchestrator: "编排者",
  worker: "工作者",
  aggregator: "汇总者",
  optimizer: "优化者",
  evaluator: "评估者"
};

export const WORKFLOW_DECISION_KIND_LABELS: Record<WorkflowDecisionKind, string> = {
  route: "路由",
  loop: "循环",
  failure_policy: "失败策略",
  completion: "完成判定"
};

export const WORKFLOW_STEP_DECISION_LABELS: Record<string, string> = {
  condition: "条件未命中，已跳过",
  dependency_failed: "上游步骤失败，已跳过",
  dependency_unresolved: "依赖未满足，已跳过",
  failure_policy: "失败策略中止，已跳过",
  budget: "预算耗尽，已跳过",
  timed_out: "超时，已跳过",
  cancelled: "任务取消，已跳过"
};

export const WORKFLOW_RUN_STATE_LABELS: Record<string, string> = {
  queued: "排队中",
  starting: "启动中",
  running: "运行中",
  waiting_approval: "等待审批",
  pausing: "暂停中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  timed_out: "已超时",
  max_steps: "达到步数上限",
  max_tool_calls: "达到工具上限",
  max_model_requests: "达到请求上限",
  max_tokens: "达到 Token 上限",
  max_changed_files: "达到变更上限"
};

export function workflowStepDecisionLabel(decision: string): string {
  return WORKFLOW_STEP_DECISION_LABELS[decision] ?? decision;
}
