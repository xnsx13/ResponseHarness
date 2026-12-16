import path from "node:path";
import type { AgentBudget, ToolPolicy } from "@response-harness/core";
import { DEFAULT_WORKSPACE_TOOL_LIMITS, type WorkspaceToolLimits } from "@response-harness/tools";

export type ProviderKind = "openai" | "deepseek" | "mock";

export interface SeedModel {
  label: string;
  kind: "openai-compatible" | "deepseek" | "mock";
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  timeoutMs: number;
}

export interface ApiSettings {
  host: string;
  port: number;
  workspaceRoot: string;
  dataDir: string;
  webDist: string | null;
  gitPath: string;
  version: string;
  budget: AgentBudget;
  toolLimits: WorkspaceToolLimits;
  toolPolicy: ToolPolicy;
  providerKind: ProviderKind;
  seedModel: SeedModel | null;
  mockDelayMs: number;
  allowCommands: boolean;
}

function readBoolean(env: NodeJS.ProcessEnv, key: string, fallback: boolean): boolean {
  const raw = env[key]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return fallback;
  return !["0", "false", "no", "off"].includes(raw);
}

function readNumber(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(
      `Environment variable ${key} must be a non-negative number, received "${raw}".`
    );
  }
  return value;
}

function readPolicy(raw: string | undefined): ToolPolicy {
  return raw === "allow" || raw === "deny" || raw === "ask" ? raw : "ask";
}

export function loadSettings(env: NodeJS.ProcessEnv = process.env): ApiSettings {
  const providerKind: ProviderKind =
    env.HARNESS_PROVIDER === "mock"
      ? "mock"
      : env.HARNESS_PROVIDER === "openai"
        ? "openai"
        : "deepseek";
  const maxTotalTokens = readNumber(env, "MAX_TOTAL_TOKENS", 0);
  const baseUrl =
    env.MODEL_BASE_URL?.trim() ||
    (providerKind === "deepseek" ? "https://api.deepseek.com/v1" : "");
  const modelName = env.MODEL_NAME?.trim() || (providerKind === "deepseek" ? "deepseek-chat" : "");
  const apiKey = env.MODEL_API_KEY?.trim() ?? "";
  const temperature = readNumber(env, "MODEL_TEMPERATURE", 0.2);
  const timeoutMs = readNumber(env, "REQUEST_TIMEOUT_MS", 60_000);

  const seedModel: SeedModel | null =
    providerKind === "mock"
      ? {
          label: "内置 Mock（离线开发）",
          kind: "mock",
          baseUrl: "",
          model: "mock-coder",
          apiKey: "",
          temperature,
          timeoutMs
        }
      : baseUrl && modelName
        ? {
            label: providerKind === "deepseek" ? "DeepSeek" : modelName,
            kind: providerKind === "deepseek" ? "deepseek" : "openai-compatible",
            baseUrl,
            model: modelName,
            apiKey,
            temperature,
            timeoutMs
          }
        : null;

  return {
    host: env.HOST?.trim() || "127.0.0.1",
    port: readNumber(env, "PORT", 3210),
    workspaceRoot: path.resolve(env.WORKSPACE_ROOT?.trim() || "./workspaces"),
    dataDir: path.resolve(env.HARNESS_DATA_DIR?.trim() || "./data"),
    webDist: env.WEB_DIST?.trim() ? path.resolve(env.WEB_DIST.trim()) : null,
    gitPath: env.HARNESS_GIT_PATH?.trim() || "git",
    version: "0.2.0",
    budget: {
      maxSteps: readNumber(env, "MAX_AGENT_STEPS", 8),
      maxToolCalls: readNumber(env, "MAX_TOOL_CALLS", 20),
      maxModelRequests: readNumber(env, "MAX_MODEL_REQUESTS", 12),
      maxTotalTokens: maxTotalTokens > 0 ? maxTotalTokens : null,
      maxWallClockMs: readNumber(env, "MAX_WALL_CLOCK_MS", 240_000),
      maxToolTimeoutMs: readNumber(env, "MAX_TOOL_TIMEOUT_MS", 30_000),
      maxToolOutputBytes: readNumber(env, "MAX_TOOL_OUTPUT_BYTES", 12_000),
      maxChangedFiles: readNumber(env, "MAX_CHANGED_FILES", 8),
      maxAnswerChars: readNumber(env, "MAX_ANSWER_CHARS", 12_000)
    },
    toolLimits: {
      maxFileBytes: readNumber(env, "MAX_FILE_BYTES", DEFAULT_WORKSPACE_TOOL_LIMITS.maxFileBytes),
      maxListEntries: readNumber(
        env,
        "MAX_LIST_ENTRIES",
        DEFAULT_WORKSPACE_TOOL_LIMITS.maxListEntries
      ),
      maxSearchResults: readNumber(
        env,
        "MAX_SEARCH_RESULTS",
        DEFAULT_WORKSPACE_TOOL_LIMITS.maxSearchResults
      ),
      maxSearchFiles: readNumber(
        env,
        "MAX_SEARCH_FILES",
        DEFAULT_WORKSPACE_TOOL_LIMITS.maxSearchFiles
      ),
      maxSearchDepth: readNumber(
        env,
        "MAX_SEARCH_DEPTH",
        DEFAULT_WORKSPACE_TOOL_LIMITS.maxSearchDepth
      ),
      maxOutputBytes: readNumber(
        env,
        "MAX_TOOL_OUTPUT_BYTES",
        DEFAULT_WORKSPACE_TOOL_LIMITS.maxOutputBytes
      ),
      maxDiffBytes: readNumber(env, "MAX_DIFF_BYTES", DEFAULT_WORKSPACE_TOOL_LIMITS.maxDiffBytes)
    },
    toolPolicy: readPolicy(env.HARNESS_TOOL_POLICY),
    providerKind,
    seedModel,
    mockDelayMs: readNumber(env, "HARNESS_MOCK_DELAY_MS", 0),
    allowCommands: readBoolean(env, "HARNESS_ALLOW_COMMANDS", true)
  };
}
