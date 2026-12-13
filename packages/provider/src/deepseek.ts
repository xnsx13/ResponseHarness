import { OpenAICompatibleProvider, type OpenAICompatibleOptions } from "./openai-compatible.js";

/** Official DeepSeek endpoint. The /v1 suffix is accepted by the OpenAI-compatible API. */
export const DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com/v1";
export const DEEPSEEK_DEFAULT_MODEL = "deepseek-chat";

/**
 * Normalizes the base URL users type for DeepSeek. A bare host is upgraded to
 * the /v1 API root; custom proxies and explicit paths are left untouched.
 */
export function normalizeDeepSeekBaseUrl(input: string | undefined): string {
  const raw = input?.trim() ?? "";
  if (raw === "") return DEEPSEEK_DEFAULT_BASE_URL;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // The parent constructor reports the canonical configuration error.
    return raw;
  }
  if (url.pathname.endsWith("/chat/completions")) {
    url.pathname = url.pathname.slice(0, -"/chat/completions".length);
  }
  if (
    url.hostname.toLowerCase() === "api.deepseek.com" &&
    (url.pathname === "" || url.pathname === "/")
  ) {
    url.pathname = "/v1";
  }
  return url.toString().replace(/\/+$/, "");
}

export interface DeepSeekProviderOptions extends Omit<
  OpenAICompatibleOptions,
  "baseUrl" | "model"
> {
  baseUrl?: string;
  model?: string;
}

/**
 * DeepSeek speaks the OpenAI Chat Completions protocol. This adapter only
 * pins the official defaults and normalizes the base URL; request validation,
 * streaming, timeouts and error classification are shared with the generic
 * provider so behaviour stays consistent across services.
 */
export class DeepSeekProvider extends OpenAICompatibleProvider {
  override readonly kind: string = "deepseek";

  constructor(options: DeepSeekProviderOptions) {
    super({
      ...options,
      baseUrl: normalizeDeepSeekBaseUrl(options.baseUrl),
      model: options.model?.trim() || DEEPSEEK_DEFAULT_MODEL
    });
  }
}
