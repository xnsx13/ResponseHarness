import { randomUUID } from "node:crypto";
import {
  errorInfo,
  HarnessError,
  type ModelConfigInfo,
  type ModelProvider,
  type ModelTestResult,
  type UpsertModelRequest
} from "@response-harness/core";
import { OpenAICompatibleProvider, ScriptedProvider } from "@response-harness/provider";
import type { KeyStore } from "./keystore.js";
import type { ApiSettings } from "./settings.js";
import type { ModelConfigRecord, Store } from "./store.js";

export interface ModelRegistryOptions {
  /** Overrides provider construction; used by tests. */
  createProvider?: (record: ModelConfigRecord) => ModelProvider;
}

export class ModelRegistry {
  constructor(
    private readonly store: Store,
    private readonly keys: KeyStore,
    private readonly settings: ApiSettings,
    private readonly options: ModelRegistryOptions = {}
  ) {}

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
      hasKey: (await this.keys.get(record.id)) !== null,
      isDefault: record.isDefault,
      createdAt: record.createdAt
    };
  }

  async list(): Promise<ModelConfigInfo[]> {
    return Promise.all(this.store.listModelConfigs().map((record) => this.toInfo(record)));
  }

  defaultId(): string | null {
    const configs = this.store.listModelConfigs();
    return (configs.find((config) => config.isDefault) ?? configs[0])?.id ?? null;
  }

  async create(request: UpsertModelRequest): Promise<ModelConfigInfo> {
    const kind = request.kind ?? "openai-compatible";
    if (kind === "openai-compatible" && !request.baseUrl?.trim()) {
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
      baseUrl: request.baseUrl?.trim() ?? "",
      model: request.model.trim(),
      temperature: request.temperature ?? 0.2,
      timeoutMs: request.timeoutMs ?? 60_000,
      isDefault,
      createdAt: Date.now()
    };
    await this.store.addModelConfig(record);
    if (request.apiKey !== undefined && request.apiKey !== "") {
      await this.keys.set(record.id, request.apiKey);
    }
    return this.toInfo(record);
  }

  async update(id: string, request: UpsertModelRequest): Promise<ModelConfigInfo> {
    const existing = this.store.getModelConfig(id);
    if (!existing) throw new HarnessError("not_found", "The model configuration does not exist.");
    const kind = request.kind ?? existing.kind;
    const baseUrl = request.baseUrl?.trim() ?? existing.baseUrl;
    if (kind === "openai-compatible" && baseUrl === "") {
      throw new HarnessError(
        "invalid_request",
        "baseUrl is required for an OpenAI-compatible model."
      );
    }

    const updated = await this.store.updateModelConfig(id, {
      label: request.label.trim(),
      kind,
      baseUrl,
      model: request.model.trim(),
      temperature: request.temperature ?? existing.temperature,
      timeoutMs: request.timeoutMs ?? existing.timeoutMs,
      ...(request.isDefault === undefined ? {} : { isDefault: request.isDefault })
    });
    if (!updated) throw new HarnessError("not_found", "The model configuration does not exist.");

    if (request.apiKey !== undefined) {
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
      : (configs.find((config) => config.isDefault) ?? configs[0]);
    if (!record) {
      throw new HarnessError(
        id ? "not_found" : "provider_unconfigured",
        id ? `模型 ${id} 不存在。` : "尚未配置模型，请先在设置中添加。"
      );
    }

    if (this.options.createProvider) {
      return { provider: this.options.createProvider(record), record };
    }

    if (record.kind === "mock") {
      return {
        provider: new ScriptedProvider({ delayMs: this.settings.mockDelayMs }),
        record
      };
    }

    const apiKey = (await this.keys.get(record.id)) ?? "";
    try {
      return {
        provider: new OpenAICompatibleProvider({
          baseUrl: record.baseUrl,
          model: record.model,
          apiKey,
          timeoutMs: record.timeoutMs,
          temperature: record.temperature
        }),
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
    try {
      ({ provider } = await this.resolve(id));
    } catch (error) {
      return { ok: false, message: errorInfo(error).message, latencyMs: 0 };
    }

    try {
      await provider.complete({
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
        tools: []
      });
      return { ok: true, message: "连接成功", latencyMs: Date.now() - startedAt };
    } catch (error) {
      return {
        ok: false,
        message: errorInfo(error, "provider_upstream").message,
        latencyMs: Date.now() - startedAt
      };
    }
  }
}
