import type { TaskState, ToolCallStatus } from "@response-harness/core";

export type UiStatus = "running" | "ready" | "error" | "stopped" | "timeout" | "budget";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes} 分 ${seconds} 秒`;
}

export function formatClock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

export type DateGroup = "今天" | "昨天" | "更早";

export function dateGroup(timestamp: number, now = Date.now()): DateGroup {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfYesterday = startOfToday.getTime() - 24 * 60 * 60 * 1000;
  if (timestamp >= startOfToday.getTime()) return "今天";
  if (timestamp >= startOfYesterday) return "昨天";
  return "更早";
}

export function isActiveState(state: TaskState): boolean {
  return (
    state === "queued" ||
    state === "running" ||
    state === "waiting_approval" ||
    state === "pausing" ||
    state === "paused"
  );
}

export function uiStatusFor(state: TaskState): UiStatus {
  if (isActiveState(state)) return "running";
  switch (state) {
    case "completed":
      return "ready";
    case "failed":
      return "error";
    case "cancelled":
    case "paused":
      return "stopped";
    case "timed_out":
      return "timeout";
    default:
      return "budget";
  }
}

/** Maps machine-readable task errors to actionable Chinese text. */
export function describeErrorHint(code: string, message: string): string {
  switch (code) {
    case "provider_auth":
      return "模型认证失败：请在设置中检查 API Key 与模型权限。";
    case "provider_network":
      return "无法连接模型服务：请检查 Base URL、网络或代理设置。";
    case "provider_timeout":
      return "模型服务响应超时：请检查网络或增大超时时间。";
    case "provider_rate_limited":
      return "模型服务限流（HTTP 429）：请稍后重试。";
    case "provider_bad_request":
      return "模型服务拒绝了请求：请检查模型名与参数。";
    case "provider_invalid_response":
      return "模型响应格式无法解析：请确认接口兼容 OpenAI Chat Completions。";
    case "provider_unconfigured":
      return message || "尚未配置可用的模型。";
    case "budget_exceeded":
      return "已达到本次任务的运行预算上限。";
    case "task_timeout":
      return "任务运行超时，已被停止。";
    case "tool_timeout":
      return "工具执行超时。";
    case "internal":
      return "内部错误，请重试或在设置中查看数据目录。";
    default:
      return message;
  }
}

export const UI_STATUS_LABELS: Record<UiStatus, string> = {
  running: "运行中",
  ready: "就绪",
  error: "出错",
  stopped: "已停止",
  timeout: "超时",
  budget: "超出预算"
};

export const TASK_STATE_LABELS: Record<TaskState, string> = {
  queued: "排队中",
  running: "运行中",
  waiting_approval: "等待审批",
  pausing: "暂停中",
  paused: "已暂停",
  completed: "已完成",
  max_steps: "达到最大步数",
  max_tool_calls: "达到最大工具调用数",
  max_model_requests: "达到最大模型请求数",
  max_tokens: "达到最大 Token 数",
  max_changed_files: "达到最大修改文件数",
  timed_out: "超过最长运行时间",
  cancelled: "已取消",
  failed: "执行失败"
};

export const TOOL_STATUS_LABELS: Record<ToolCallStatus, string> = {
  pending: "等待中",
  awaiting_approval: "待审批",
  running: "运行中",
  success: "完成",
  error: "失败",
  denied: "已拒绝",
  timeout: "超时",
  cancelled: "已取消"
};

export const APPROVAL_VALUE_LABELS: Record<string, string> = {
  allow: "允许一次",
  allow_always: "始终允许该工具",
  deny: "已拒绝",
  cancelled: "已取消"
};

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  md: "markdown",
  css: "css",
  scss: "scss",
  html: "html",
  py: "python",
  rs: "rust",
  go: "go",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  sh: "shell",
  bash: "shell",
  yml: "yaml",
  yaml: "yaml",
  toml: "ini",
  ini: "ini",
  sql: "sql",
  xml: "xml"
};

export function languageForPath(filePath: string): string {
  const extension = filePath.split(".").pop()?.toLowerCase() ?? "";
  return LANGUAGE_BY_EXTENSION[extension] ?? "plaintext";
}

export function newId(): string {
  return crypto.randomUUID();
}
