import { randomUUID } from "node:crypto";
import {
  errorInfo,
  HarnessError,
  type ModelConfigInfo,
  type ModelProvider,
  type ModelTestResult,
  type UpsertModelRequest
} from "@response-harness/core";
import {
  createDefaultProviderRegistry,
  normalizeDeepSeekBaseUrl,
  ProviderRegistry,
  withRetries
} from "@response-harness/provider";
import type { KeyStore } from "./keystore.js";
import type { ApiSettings } from "./settings.js";
import type { ModelConfigRecord, Store } from "./store.js";

export interface ModelRegistryOptions {
  /** Overrides provider construction; used by tests. */
  createProvider?: (record: ModelConfigRecord) => ModelProvider;
  /** Replaces the adapter registry; used by tests and future plugins. */
  providers?: ProviderRegistry;
}

/** Turns a provider failure into an actionable, user-facing connection test message. */
export function describeModelTestFailure(error: unknown): string {
  const { code, message } = errorInfo(error, "provider_upstream");
  switch (code) {
    case "provider_auth":
      return "认证失败：API Key 无效或没有访问权限（HTTP 401/403）。";
    case "provider_timeout":
      return "连接超时：请检查网络或代理，必要时增大超时时间。";
    case "provider_aborted":
      return "连接测试超时：请检查网络或代理后重试。";
    case "provider_network":
      return "无法连接模型服务：请检查 Base URL、网络与代理设置。";
    case "provider_rate_limited":
      return "请求被限流（HTTP 429），请稍后重试。";
    case "provider_bad_request":
      return "请求被拒绝：请检查模型名、Base URL 与请求参数。";
    case "provider_unconfigured":
      return "模型配置无效：请检查 Base URL（需以 http:// 或 https:// 开头）与模型名。";
    case "provider_invalid_response":
      return "接口响应无法解析：请确认 Base URL 指向 OpenAI 兼容接口。";
    case "provider_upstream":
      if (message.includes("402")) return "账户余额不足（HTTP 402）：请为服务商账户充值。";
      if (message.includes("404")) return "接口地址不存在（HTTP 404）：请检查 Base URL。";
      return "模型服务返回错误，请稍后重试。";
    default:
      return message;
  }
}

export class ModelRegistry {
  private readonly providers: ProviderRegistry;

  constructor(
    private readonly store: Store,
    private readonly keys: KeyStore,
    private readonly settings: ApiSettings,
    private readonly options: ModelRegistryOptions = {}
  ) {
    this.providers = options.providers ?? createDefaultProviderRegistry();
  }

  private descriptorFor(kind: ModelConfigRecord["kind"]) {
    return this.providers.descriptors().find((descriptor) => descriptor.kind === kind);
  }

  private capabilitiesFor(kind: ModelConfigRecord["kind"], capabilities?: string[]): string[] {
    if (capabilities && capabilities.length > 0) return [...new Set(capabilities)];
    return this.descriptorFor(kind)?.capabilities ?? ["chat"];
  }

  /** Creates the default model from the environment on first run. */
  async seed(): Promise<void> {
    if (this.store.listModelConfigs().length > 0) return;
    const seed = this.settings.seedModel;
    if (!seed) return;
    const record: ModelConfigRecord = {
      id: randomUUID(),
      label: seed.label,
      kind: seed.kind,
      baseUrl: seed.baseUrl,
      model: seed.model,
      temperature: seed.temperature,
      timeoutMs: seed.timeoutMs,
      enabled: true,
      capabilities: this.capabilitiesFor(seed.kind),
      maxRetries: 1,
      isDefault: true,
      createdAt: Date.now()
    };
    await this.store.addModelConfig(record);
    if (seed.apiKey) await this.keys.set(record.id, seed.apiKey);
  }

  private async toInfo(record: ModelConfigRecord): Promise<ModelConfigInfo> {
    return {
      id: record.id,
      label: record.label,
      kind: record.kind,
      baseUrl: record.baseUrl,
      model: record.model,
      temperature: record.temperature,
      timeoutMs: record.timeoutMs,
      enabled: record.enabled ?? true,
      capabilities: record.capabilities ?? this.capabilitiesFor(record.kind),
      maxRetries: record.maxRetries ?? 0,
      ...(record.topP === undefined ? {} : { topP: record.topP }),
      ...(record.maxOutputTokens === undefined ? {} : { maxOutputTokens: record.maxOutputTokens }),
      hasKey: (await this.keys.get(record.id)) !== null,
      isDefault: record.isDefault,
      createdAt: record.createdAt
    };
  }

  async list(): Promise<ModelConfigInfo[]> {
    return Promise.all(this.store.listModelConfigs().map((record) => this.toInfo(record)));
  }

  defaultId(): string | null {
    const configs = this.store.listModelConfigs().filter((config) => config.enabled !== false);
    return (configs.find((config) => config.isDefault) ?? configs[0])?.id ?? null;
  }

  providerCatalog() {
    return this.providers.descriptors();
  }

  async create(request: UpsertModelRequest): Promise<ModelConfigInfo> {
    const kind = request.kind ?? "openai-compatible";
    const enabled = request.enabled ?? true;
    if (request.isDefault === true && !enabled) {
      throw new HarnessError("config_invalid", "A disabled model cannot be the default model.");
    }
    const baseUrl =
      kind === "deepseek"
        ? normalizeDeepSeekBaseUrl(request.baseUrl)
        : (request.baseUrl?.trim() ?? "");
    if (kind === "openai-compatible" && baseUrl === "") {
      throw new HarnessError(
        "invalid_request",
        "baseUrl is required for an OpenAI-compatible model."
      );
    }
    const isDefault = request.isDefault ?? this.store.listModelConfigs().length === 0;
    const record: ModelConfigRecord = {
      id: randomUUID(),
      label: request.label.trim(),
      kind,
      baseUrl,
      model: request.model.trim(),
      temperature: request.temperature ?? 0.2,
      timeoutMs: request.timeoutMs ?? 60_000,
      enabled,
      capabilities: this.capabilitiesFor(kind, request.capabilities),
      maxRetries: Math.max(0, Math.min(5, request.maxRetries ?? 0)),
      ...(request.topP === undefined ? {} : { topP: request.topP }),
      ...(request.maxOutputTokens === undefined
        ? {}
        : { maxOutputTokens: request.maxOutputTokens }),
      isDefault,
      createdAt: Date.now()
    };
    await this.store.addModelConfig(record);
    if (record.kind !== "mock" && request.apiKey !== undefined && request.apiKey !== "") {
      await this.keys.set(record.id, request.apiKey);
    }
    return this.toInfo(record);
  }

  async update(id: string, request: UpsertModelRequest): Promise<ModelConfigInfo> {
    const existing = this.store.getModelConfig(id);
    if (!existing) throw new HarnessError("not_found", "The model configuration does not exist.");
    const kind = request.kind ?? existing.kind;
    const baseUrl =
      kind === "deepseek"
        ? normalizeDeepSeekBaseUrl(
            request.baseUrl ?? (existing.kind === "deepseek" ? existing.baseUrl : undefined)
          )
        : (request.baseUrl?.trim() ?? existing.baseUrl);
    if (kind === "openai-compatible" && baseUrl === "") {
      throw new HarnessError(
        "invalid_request",
        "baseUrl is required for an OpenAI-compatible model."
      );
    }

    const enabled = request.enabled ?? existing.enabled ?? true;
    if (request.isDefault === true && !enabled) {
      throw new HarnessError("config_invalid", "A disabled model cannot be the default model.");
    }
    const updated = await this.store.updateModelConfig(id, {
      label: request.label.trim(),
      kind,
      baseUrl,
      model: request.model.trim(),
      temperature: request.temperature ?? existing.temperature,
      timeoutMs: request.timeoutMs ?? existing.timeoutMs,
      enabled,
      capabilities:
        request.capabilities === undefined
          ? (existing.capabilities ?? this.capabilitiesFor(kind))
          : this.capabilitiesFor(kind, request.capabilities),
      maxRetries:
        request.maxRetries === undefined
          ? (existing.maxRetries ?? 0)
          : Math.max(0, Math.min(5, request.maxRetries)),
      ...(request.topP === undefined
        ? existing.topP === undefined
          ? {}
          : { topP: existing.topP }
        : { topP: request.topP }),
      ...(request.maxOutputTokens === undefined
        ? existing.maxOutputTokens === undefined
          ? {}
          : { maxOutputTokens: existing.maxOutputTokens }
        : { maxOutputTokens: request.maxOutputTokens }),
      ...(request.isDefault === undefined ? {} : { isDefault: request.isDefault })
    });
    if (!updated) throw new HarnessError("not_found", "The model configuration does not exist.");

    if (updated.kind === "mock") {
      // The offline fixture never calls a remote API; do not keep an old secret.
      await this.keys.delete(id);
    } else if (request.apiKey !== undefined) {
      if (request.apiKey === "") await this.keys.delete(id);
      else await this.keys.set(id, request.apiKey);
    }
    return this.toInfo(updated);
  }

  async remove(id: string): Promise<void> {
    const removed = await this.store.removeModelConfig(id);
    if (!removed) throw new HarnessError("not_found", "The model configuration does not exist.");
    await this.keys.delete(id);
  }

  async resolve(
    id?: string | null
  ): Promise<{ provider: ModelProvider; record: ModelConfigRecord }> {
    const configs = this.store.listModelConfigs();
    const record = id
      ? this.store.getModelConfig(id)
      : (configs.find((config) => config.isDefault && config.enabled !== false) ??
        configs.find((config) => config.enabled !== false));
    if (!record) {
      throw new HarnessError(
        id ? "not_found" : "provider_unconfigured",
        id ? `模型 ${id} 不存在。` : "尚未配置模型，请先在设置中添加。"
      );
    }

    if (record.enabled === false) {
      throw new HarnessError("config_unavailable", `模型「${record.label}」已禁用。`);
    }

    if (this.options.createProvider) {
      return { provider: this.options.createProvider(record), record };
    }

    const apiKey = (await this.keys.get(record.id)) ?? "";
    try {
      const provider = this.providers.create(record.kind, {
        baseUrl: record.baseUrl,
        model: record.model,
        apiKey,
        timeoutMs: record.timeoutMs,
        temperature: record.temperature,
        ...(record.topP === undefined ? {} : { topP: record.topP }),
        ...(record.maxOutputTokens === undefined
          ? {}
          : { maxOutputTokens: record.maxOutputTokens }),
        mockDelayMs: this.settings.mockDelayMs
      });
      return {
        provider: withRetries(provider, record.maxRetries ?? 0),
        record
      };
    } catch (error) {
      throw new HarnessError(
        "provider_unconfigured",
        error instanceof Error ? error.message : "模型配置无效。"
      );
    }
  }

  async test(id: string): Promise<ModelTestResult> {
    const startedAt = Date.now();
    let provider: ModelProvider;
    let timeoutMs: number;
    try {
      ({
        provider,
        record: { timeoutMs }
      } = await this.resolve(id));
    } catch (error) {
      return { ok: false, message: describeModelTestFailure(error), latencyMs: 0 };
    }

    // Connection tests should fail fast instead of leaving the settings page
    // waiting for the full per-request budget.
    const testTimeoutMs = Math.max(1_000, Math.min(timeoutMs, 20_000));
    try {
      await provider.complete({
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
        tools: [],
        signal: AbortSignal.timeout(testTimeoutMs)
      });
      return { ok: true, message: "连接成功", latencyMs: Date.now() - startedAt };
    } catch (error) {
      return {
        ok: false,
        message: describeModelTestFailure(error),
        latencyMs: Date.now() - startedAt
      };
    }
  }
}
