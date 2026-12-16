import { HarnessError } from "@response-harness/core";
import type { ModelProvider, ProviderDescriptor } from "@response-harness/core";
import { DeepSeekProvider, DEEPSEEK_DEFAULT_BASE_URL, DEEPSEEK_DEFAULT_MODEL } from "./deepseek.js";
import { ScriptedProvider } from "./mock.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";

export interface ProviderCreateOptions {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  temperature: number;
  topP?: number;
  maxOutputTokens?: number;
  mockDelayMs?: number;
}

export interface ProviderAdapter {
  descriptor: ProviderDescriptor;
  create(options: ProviderCreateOptions): ModelProvider;
}

const OPENAI_DESCRIPTOR: ProviderDescriptor = {
  kind: "openai-compatible",
  label: "OpenAI-compatible",
  defaultBaseUrl: "",
  defaultModel: "",
  capabilities: ["chat", "tools", "streaming"]
};

const DEEPSEEK_DESCRIPTOR: ProviderDescriptor = {
  kind: "deepseek",
  label: "DeepSeek",
  defaultBaseUrl: DEEPSEEK_DEFAULT_BASE_URL,
  defaultModel: DEEPSEEK_DEFAULT_MODEL,
  capabilities: ["chat", "tools", "streaming"]
};

const MOCK_DESCRIPTOR: ProviderDescriptor = {
  kind: "mock",
  label: "Built-in Mock",
  defaultBaseUrl: "",
  defaultModel: "mock-coder",
  capabilities: ["chat", "tools", "streaming", "offline"]
};

/**
 * Provider adapter registry. ModelRegistry resolves a configured model through
 * this registry instead of branching on provider names in Agent runtime code.
 */
export class ProviderRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>();

  register(adapter: ProviderAdapter): this {
    if (this.adapters.has(adapter.descriptor.kind)) {
      throw new Error(`Provider already registered: ${adapter.descriptor.kind}`);
    }
    this.adapters.set(adapter.descriptor.kind, adapter);
    return this;
  }

  descriptors(): ProviderDescriptor[] {
    return [...this.adapters.values()].map((adapter) => ({ ...adapter.descriptor }));
  }

  has(kind: string): boolean {
    return this.adapters.has(kind);
  }

  create(kind: string, options: ProviderCreateOptions): ModelProvider {
    const adapter = this.adapters.get(kind);
    if (!adapter) {
      throw new HarnessError(
        "provider_unconfigured",
        `Unknown provider type "${kind}". Available providers: ${[...this.adapters.keys()].join(", ")}.`
      );
    }
    return adapter.create(options);
  }
}

export function createDefaultProviderRegistry(): ProviderRegistry {
  return new ProviderRegistry()
    .register({
      descriptor: DEEPSEEK_DESCRIPTOR,
      create: (options) =>
        new DeepSeekProvider({
          baseUrl: options.baseUrl,
          model: options.model,
          apiKey: options.apiKey,
          timeoutMs: options.timeoutMs,
          temperature: options.temperature,
          ...(options.topP === undefined ? {} : { topP: options.topP }),
          ...(options.maxOutputTokens === undefined
            ? {}
            : { maxOutputTokens: options.maxOutputTokens })
        })
    })
    .register({
      descriptor: OPENAI_DESCRIPTOR,
      create: (options) =>
        new OpenAICompatibleProvider({
          baseUrl: options.baseUrl,
          model: options.model,
          apiKey: options.apiKey,
          timeoutMs: options.timeoutMs,
          temperature: options.temperature,
          ...(options.topP === undefined ? {} : { topP: options.topP }),
          ...(options.maxOutputTokens === undefined
            ? {}
            : { maxOutputTokens: options.maxOutputTokens })
        })
    })
    .register({
      descriptor: MOCK_DESCRIPTOR,
      create: (options) =>
        new ScriptedProvider({
          model: options.model,
          delayMs: options.mockDelayMs ?? 0
        })
    });
}
