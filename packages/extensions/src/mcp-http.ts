import http from "node:http";
import https from "node:https";
import net from "node:net";
import { HarnessError, redactSecrets, type McpServerConfig } from "@response-harness/core";
import {
  assertMcpUrlPolicy,
  bareHostname,
  createPinnedLookup,
  isLoopbackHostname,
  resolveMcpTargetAddresses,
  resolveSameOriginUrl,
  type LookupAllFn
} from "./mcp-network.js";
import type { McpConnectOptions, McpInitializeResult, McpRequestOptions } from "./mcp.js";

const MCP_PROTOCOL_VERSION = "2025-03-26";
const CONNECT_TIMEOUT_MS = 5_000;
const MAX_HTTP_BYTES = 4 * 1024 * 1024;
const MAX_SSE_BUFFER_CHARS = 4 * 1024 * 1024;
const MAX_REDIRECTS = 2;
const MAX_ERROR_SNIPPET = 400;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}

interface RawHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  streamStoppedEarly?: boolean;
}

export interface SseEvent {
  event: string;
  data: string;
}

interface RawRequestOptions {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  maxBytes?: number;
  redirectsLeft?: number;
  /** Receives complete SSE events; return true to stop and resolve early. */
  onSseEvent?: (event: SseEvent) => boolean;
  /** Keep the socket open after the callback indicates success (legacy GET SSE). */
  keepOpenAfterEndpoint?: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function boundedText(value: unknown, max: number, fallback = ""): string {
  return typeof value === "string" ? value.slice(0, max) : fallback;
}

export function redactMcpSecrets(
  text: string,
  secrets: readonly (string | null | undefined)[]
): string {
  let out = redactSecrets(text);
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    out = out.split(secret).join("[REDACTED]");
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) out = out.split(encoded).join("[REDACTED]");
  }
  return out;
}

export function parseSseBlock(block: string): SseEvent | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (rawLine === "" || rawLine.startsWith(":")) continue;
    const colon = rawLine.indexOf(":");
    const field = colon === -1 ? rawLine : rawLine.slice(0, colon);
    let value = colon === -1 ? "" : rawLine.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value.slice(0, 64);
    else if (field === "data") dataLines.push(value);
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
}

export class SseParser {
  private buffer = "";

  push(chunk: string): SseEvent[] {
    this.buffer += chunk;
    if (this.buffer.length > MAX_SSE_BUFFER_CHARS) {
      throw new HarnessError(
        "tool_failed",
        "MCP SSE stream exceeded the maximum frame buffer size."
      );
    }
    const events: SseEvent[] = [];
    for (;;) {
      const match = /\r?\n\r?\n/.exec(this.buffer);
      if (!match || match.index === undefined) break;
      const rawBlock = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      const parsed = parseSseBlock(rawBlock);
      if (parsed) events.push(parsed);
    }
    return events;
  }
}

function headerText(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function matchRpcResponse(value: unknown, id: number): Record<string, unknown> | undefined {
  if (isPlainObject(value) && value.id === id) return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (isPlainObject(item) && item.id === id) return item;
    }
  }
  return undefined;
}

export interface McpHttpConnectionOptions extends McpConnectOptions {
  transportKind: "streamable-http" | "sse";
}

/** One MCP connection over Streamable HTTP or legacy HTTP+SSE. */
export class McpHttpConnection {
  private sessionId: string | null = null;
  private protocolVersion = "2024-11-05";
  private postUrl = "";
  private nextId = 1;
  private closed = false;
  private disconnected = false;
  private intentionalClose = false;
  private initialized = false;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly activeRequests = new Set<http.ClientRequest>();
  private legacyStreamRequest: http.ClientRequest | null = null;
  private oauthToken: { value: string; expiresAt: number } | null = null;
  private oauthInflight: Promise<string> | null = null;
  onClose?: (error: HarnessError) => void;

  constructor(
    private readonly config: McpServerConfig,
    private readonly options: McpHttpConnectionOptions
  ) {
    this.postUrl = config.url ?? "";
  }

  isAlive(): boolean {
    return !this.closed && !this.disconnected;
  }

  private get serverLabel(): string {
    return `MCP server "${this.config.id}"`;
  }

  private async secrets(): Promise<Array<string | null>> {
    const stored = this.options.resolveSecret
      ? await this.options.resolveSecret(this.config.id).catch(() => null)
      : null;
    return [stored, this.oauthToken?.value ?? null];
  }

  private async safeMessage(error: unknown): Promise<string> {
    const raw = error instanceof Error ? error.message : "Unknown error.";
    return redactMcpSecrets(raw, await this.secrets()).slice(0, 800);
  }

  async start(): Promise<McpInitializeResult> {
    if (this.initialized || this.closed) {
      throw new HarnessError(
        "tool_failed",
        `${this.serverLabel} HTTP connection already started or closed.`
      );
    }
    if (!this.config.url) {
      throw new HarnessError("config_invalid", `${this.serverLabel} has no url configured.`);
    }
    try {
      assertMcpUrlPolicy(this.config.url, this.config.network);
      if (this.options.transportKind === "sse") {
        await this.openLegacySseStream();
      }
      const rawInit = await this.request(
        "initialize",
        {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "response-harness", version: this.options.version }
        },
        { timeoutMs: CONNECT_TIMEOUT_MS }
      );
      if (!isPlainObject(rawInit)) {
        throw new HarnessError(
          "tool_failed",
          `${this.serverLabel} returned an invalid initialize result.`
        );
      }
      if (typeof rawInit.protocolVersion === "string" && rawInit.protocolVersion.trim() !== "") {
        this.protocolVersion = rawInit.protocolVersion.slice(0, 32);
      }
      const serverInfoRaw = rawInit.serverInfo;
      const serverInfo = isPlainObject(serverInfoRaw)
        ? {
            name: boundedText(serverInfoRaw.name, 100, "mcp-server"),
            version: boundedText(serverInfoRaw.version, 40, "")
          }
        : null;
      const capabilities = isPlainObject(rawInit.capabilities) ? rawInit.capabilities : {};
      this.initialized = true;
      this.notify("notifications/initialized", {});
      return { serverInfo, capabilities };
    } catch (error) {
      const message = await this.safeMessage(error);
      const code = error instanceof HarnessError ? error.code : "tool_failed";
      this.close();
      throw new HarnessError(
        code,
        message.includes("initialization failed")
          ? message
          : `${this.serverLabel} initialization failed: ${message}`
      );
    }
  }

  private async openLegacySseStream(): Promise<void> {
    const baseUrl = this.config.url as string;
    this.postUrl = baseUrl;
    const auth = await this.authHeaders();
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => {
        finish(
          new HarnessError(
            "tool_timeout",
            `${this.serverLabel} timed out waiting for legacy SSE endpoint event.`
          )
        );
      }, CONNECT_TIMEOUT_MS);
      timer.unref?.();

      let endpointResolved = false;
      void this.requestRaw({
        method: "GET",
        url: baseUrl,
        headers: { accept: "text/event-stream", ...auth },
        timeoutMs: 30 * 60_000,
        maxBytes: Number.MAX_SAFE_INTEGER,
        onSseEvent: (event) => {
          if (event.event === "endpoint" && !endpointResolved) {
            try {
              const nextPost = resolveSameOriginUrl(baseUrl, event.data.trim());
              assertMcpUrlPolicy(nextPost, this.config.network);
              this.postUrl = nextPost;
              endpointResolved = true;
              finish();
            } catch (error) {
              finish(
                error instanceof Error
                  ? error
                  : new HarnessError("tool_denied", "Invalid SSE endpoint.")
              );
            }
            return false;
          }
          if (event.event === "message" || event.event === "") {
            this.handleRpcText(event.data);
          }
          return false;
        }
      })
        .then(async (res) => {
          if (this.closed || this.intentionalClose) return;
          if (res.status < 200 || res.status >= 300) {
            const snippet = redactMcpSecrets(
              res.body.slice(0, MAX_ERROR_SNIPPET),
              await this.secrets()
            );
            const failure = new HarnessError(
              "tool_failed",
              `${this.serverLabel} SSE endpoint returned HTTP ${res.status}${snippet ? `: ${snippet}` : ""}`
            );
            finish(failure);
            this.disconnect(failure);
            return;
          }
          const failure = new HarnessError(
            "tool_failed",
            endpointResolved
              ? `${this.serverLabel} legacy SSE stream ended unexpectedly.`
              : `${this.serverLabel} legacy SSE stream ended before endpoint event.`
          );
          finish(failure);
          this.disconnect(failure);
        })
        .catch(async (error: unknown) => {
          if (this.closed || this.intentionalClose) return;
          const message = await this.safeMessage(error);
          const failure = new HarnessError(
            "tool_failed",
            `${this.serverLabel} SSE stream closed: ${message}`
          );
          finish(failure);
          this.disconnect(failure);
        });
    });
  }

  async request(
    method: string,
    params: Record<string, unknown>,
    options: McpRequestOptions
  ): Promise<unknown> {
    if (!this.isAlive()) {
      throw new HarnessError("tool_failed", `${this.serverLabel} is not connected.`);
    }
    if (options.signal?.aborted) {
      throw new HarnessError("tool_cancelled", `MCP request "${method}" was cancelled.`);
    }
    const id = this.nextId++;
    if (this.options.transportKind === "sse") {
      return this.requestViaLegacyPost(id, method, params, options);
    }
    return this.postRpcAndWait(
      { jsonrpc: "2.0", id, method, params },
      options.timeoutMs,
      options.signal
    );
  }

  notify(method: string, params: Record<string, unknown>): void {
    if (!this.isAlive()) return;
    const url = this.options.transportKind === "sse" ? this.postUrl : (this.config.url as string);
    void this.postHttpJson(url, { jsonrpc: "2.0", method, params }, this.config.timeoutMs).catch(
      () => undefined
    );
  }

  private requestViaLegacyPost(
    id: number,
    method: string,
    params: Record<string, unknown>,
    options: McpRequestOptions
  ): Promise<unknown> {
    const url = this.postUrl;
    return new Promise<unknown>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const onAbort = (): void => {
        settleReject(new HarnessError("tool_cancelled", `MCP request "${method}" was cancelled.`));
      };
      const cleanup = (): void => {
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
      };
      const entry: PendingRequest = {
        resolve: (value) => {
          if (!this.pending.delete(id)) return;
          cleanup();
          resolve(value);
        },
        reject: (error) => {
          if (!this.pending.delete(id)) return;
          cleanup();
          reject(error);
        },
        cleanup
      };
      const settleReject = (error: Error): void => entry.reject(error);
      timer = setTimeout(
        () => {
          settleReject(
            new HarnessError(
              "tool_timeout",
              `MCP request "${method}" exceeded ${options.timeoutMs} ms.`
            )
          );
        },
        Math.max(1, options.timeoutMs)
      );
      timer.unref?.();
      options.signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, entry);
      void this.postHttpJson(
        url,
        { jsonrpc: "2.0", id, method, params },
        options.timeoutMs,
        options.signal
      ).catch((error: unknown) => {
        settleReject(
          error instanceof Error
            ? error
            : new HarnessError("tool_failed", "MCP legacy SSE POST failed.")
        );
      });
    });
  }

  async closeAndWait(_reason?: HarnessError): Promise<void> {
    this.close();
  }

  close(reason?: HarnessError): void {
    const sessionToDelete = this.sessionId;
    const wasInitialized = this.initialized;
    this.intentionalClose = true;
    this.closed = true;
    this.disconnected = true;
    this.sessionId = null;
    const error = reason ?? new HarnessError("tool_cancelled", `${this.serverLabel} was closed.`);
    for (const pending of this.pending.values()) {
      pending.cleanup();
      pending.reject(error);
    }
    this.pending.clear();
    for (const req of this.activeRequests) req.destroy();
    this.activeRequests.clear();
    this.legacyStreamRequest = null;
    this.oauthToken = null;
    this.initialized = false;

    if (sessionToDelete && wasInitialized && this.config.url) {
      void this.requestRaw({
        method: "DELETE",
        url: this.config.url,
        headers: {
          "mcp-session-id": sessionToDelete,
          "mcp-protocol-version": this.protocolVersion
        },
        timeoutMs: 1_500,
        maxBytes: 64 * 1024,
        allowClosed: true
      }).catch(() => undefined);
    }
  }

  private disconnect(error: HarnessError): void {
    if (this.disconnected || this.intentionalClose) return;
    this.disconnected = true;
    this.closed = true;
    const message = redactMcpSecrets(error.message, [this.oauthToken?.value]);
    const cleanError = new HarnessError(error.code, message);
    for (const pending of this.pending.values()) {
      pending.cleanup();
      pending.reject(cleanError);
    }
    this.pending.clear();
    for (const req of this.activeRequests) req.destroy();
    this.activeRequests.clear();
    this.onClose?.(cleanError);
  }

  private async postHttpJson(
    url: string,
    payload: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<RawHttpResponse> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(await this.authHeaders())
    };
    if (this.initialized) headers["mcp-protocol-version"] = this.protocolVersion;
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;

    const requestId = typeof payload.id === "number" ? payload.id : null;
    let matchedMessage: Record<string, unknown> | undefined;

    const res = await this.requestRaw({
      method: "POST",
      url,
      headers,
      body: JSON.stringify(payload),
      timeoutMs,
      signal,
      maxBytes: MAX_HTTP_BYTES,
      onSseEvent: (event) => {
        if (event.event !== "message" && event.event !== "") return false;
        if (requestId === null) return false;
        try {
          const parsed = JSON.parse(event.data) as unknown;
          const found = matchRpcResponse(parsed, requestId);
          if (found) {
            matchedMessage = found;
            return true;
          }
        } catch {
          // Ignore non-JSON SSE data lines; JSON parse happens after stream end.
        }
        return false;
      }
    });
    if (matchedMessage) {
      return { ...res, body: JSON.stringify(matchedMessage), streamStoppedEarly: true };
    }
    return res;
  }

  private async postRpcAndWait(
    payload: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
    retriedAuth = false
  ): Promise<unknown> {
    const id = payload.id as number;
    let res: RawHttpResponse;
    try {
      res = await this.postHttpJson(this.config.url as string, payload, timeoutMs, signal);
    } catch (error) {
      if (error instanceof HarnessError) throw error;
      throw new HarnessError("tool_failed", await this.safeMessage(error));
    }

    if (res.status === 401 || res.status === 403) {
      if (!retriedAuth && (this.config.auth?.type ?? "none") === "oauth-client-credentials") {
        this.oauthToken = null;
        return this.postRpcAndWait(payload, timeoutMs, signal, true);
      }
      throw new HarnessError(
        "tool_failed",
        `${this.serverLabel} authentication failed (HTTP ${res.status}); check the configured token/credentials.`
      );
    }
    if (res.status === 404 && this.sessionId) {
      this.sessionId = null;
      this.disconnect(
        new HarnessError("tool_failed", `${this.serverLabel} session expired (HTTP 404).`)
      );
      throw new HarnessError("tool_failed", `${this.serverLabel} session expired (HTTP 404).`);
    }
    if (res.status < 200 || res.status >= 300) {
      const snippet = redactMcpSecrets(res.body.slice(0, MAX_ERROR_SNIPPET), await this.secrets());
      throw new HarnessError(
        "tool_failed",
        `${this.serverLabel} HTTP ${res.status}${snippet ? `: ${snippet}` : ""}`
      );
    }

    const trimmed = res.body.trim();
    if (trimmed === "") {
      throw new HarnessError(
        "tool_failed",
        `${this.serverLabel} returned an empty response for request ${id}.`
      );
    }
    try {
      const direct = matchRpcResponse(JSON.parse(trimmed) as unknown, id);
      if (direct) return this.extractRpcResult(direct);
    } catch (error) {
      if (error instanceof HarnessError) throw error;
      // Fall through to SSE parsing below.
    }
    const parser = new SseParser();
    for (const event of parser.push(`${res.body}\n\n`)) {
      if (event.event !== "message" && event.event !== "") continue;
      try {
        const found = matchRpcResponse(JSON.parse(event.data) as unknown, id);
        if (found) return this.extractRpcResult(found);
      } catch {
        // Ignore non-JSON SSE events.
      }
    }
    throw new HarnessError(
      "tool_failed",
      `${this.serverLabel} response did not contain a matching JSON-RPC result for id ${id}.`
    );
  }

  private extractRpcResult(message: Record<string, unknown>): unknown {
    if (message.error !== undefined) {
      const errorRecord = isPlainObject(message.error) ? message.error : {};
      const code =
        typeof errorRecord.code === "number" || typeof errorRecord.code === "string"
          ? String(errorRecord.code)
          : "unknown";
      const text = boundedText(errorRecord.message, 500, "MCP request failed.");
      throw new HarnessError("tool_failed", `MCP error ${code}: ${redactSecrets(text)}`);
    }
    return message.result;
  }

  private handleRpcText(text: string): void {
    let message: unknown;
    try {
      message = JSON.parse(text) as unknown;
    } catch {
      return;
    }
    if (!isPlainObject(message)) return;
    if (
      typeof message.method === "string" &&
      (typeof message.id === "number" || typeof message.id === "string")
    ) {
      void this.postHttpJson(
        this.postUrl,
        {
          jsonrpc: "2.0",
          id: message.id as number,
          error: { code: -32601, message: "Method not supported by Response Harness." }
        },
        this.config.timeoutMs
      ).catch(() => undefined);
      return;
    }
    if (typeof message.id !== "number") return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    try {
      pending.resolve(this.extractRpcResult(message));
    } catch (error) {
      pending.reject(
        error instanceof Error ? error : new HarnessError("tool_failed", "MCP error.")
      );
    }
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const auth = this.config.auth ?? { type: "none" };
    if (auth.type === "none") return {};
    if (auth.type === "bearer") {
      const token = this.options.resolveSecret
        ? await this.options.resolveSecret(this.config.id)
        : null;
      if (!token) {
        throw new HarnessError(
          "tool_failed",
          `${this.serverLabel} bearer token is not configured in the key store.`
        );
      }
      return { authorization: `Bearer ${token}` };
    }
    return { authorization: `Bearer ${await this.getOAuthAccessToken()}` };
  }

  private async getOAuthAccessToken(): Promise<string> {
    const cached = this.oauthToken;
    if (cached && Date.now() < cached.expiresAt - 5_000) return cached.value;
    if (this.oauthInflight) return this.oauthInflight;
    const run = this.fetchOAuthToken().finally(() => {
      if (this.oauthInflight === run) this.oauthInflight = null;
    });
    this.oauthInflight = run;
    return run;
  }

  private async fetchOAuthToken(): Promise<string> {
    const auth = this.config.auth;
    if (auth?.type !== "oauth-client-credentials") {
      throw new HarnessError("config_invalid", "OAuth client-credentials auth is not configured.");
    }
    const clientSecret = this.options.resolveSecret
      ? await this.options.resolveSecret(this.config.id)
      : null;
    if (!clientSecret) {
      throw new HarnessError(
        "tool_failed",
        `${this.serverLabel} OAuth client secret is not configured.`
      );
    }
    assertMcpUrlPolicy(auth.tokenUrl, this.config.network);
    const params = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: auth.clientId,
      client_secret: clientSecret
    });
    if (auth.scope) params.set("scope", auth.scope);
    const res = await this.requestRaw({
      method: "POST",
      url: auth.tokenUrl,
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json"
      },
      body: params.toString(),
      timeoutMs: Math.min(this.config.timeoutMs, 15_000),
      maxBytes: 256 * 1024
    });
    if (res.status < 200 || res.status >= 300) {
      throw new HarnessError(
        "tool_failed",
        `${this.serverLabel} OAuth token request failed (HTTP ${res.status}).`
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.body) as unknown;
    } catch {
      throw new HarnessError(
        "tool_failed",
        `${this.serverLabel} OAuth token response was not JSON.`
      );
    }
    if (
      !isPlainObject(parsed) ||
      typeof parsed.access_token !== "string" ||
      parsed.access_token === "" ||
      /[\0-\x1f\x7f]/.test(parsed.access_token)
    ) {
      throw new HarnessError(
        "tool_failed",
        `${this.serverLabel} OAuth token response lacked a valid access_token.`
      );
    }
    const expiresInRaw = typeof parsed.expires_in === "number" ? parsed.expires_in : 3600;
    const expiresIn = Math.min(86_400, Math.max(1, Math.floor(expiresInRaw)));
    this.oauthToken = { value: parsed.access_token, expiresAt: Date.now() + expiresIn * 1000 };
    return parsed.access_token;
  }

  private requestRaw(
    opts: RawRequestOptions & { allowClosed?: boolean }
  ): Promise<RawHttpResponse> {
    return this.performHttp(opts, 0);
  }

  private async performHttp(
    opts: RawRequestOptions & { allowClosed?: boolean },
    redirectCount: number
  ): Promise<RawHttpResponse> {
    if (this.closed && !opts.allowClosed) {
      throw new HarnessError("tool_cancelled", `${this.serverLabel} connection is closed.`);
    }
    if (opts.signal?.aborted) {
      throw new HarnessError("tool_cancelled", `${this.serverLabel} request was cancelled.`);
    }
    const parsedUrl = assertMcpUrlPolicy(opts.url, this.config.network);
    const maxBytes = opts.maxBytes ?? MAX_HTTP_BYTES;
    const addresses = await resolveMcpTargetAddresses(
      opts.url,
      this.config.network,
      this.options.lookupFn
    );
    const pinnedLookup = createPinnedLookup(addresses);

    const outcome = await new Promise<RawHttpResponse & { redirectedTo?: string }>(
      (resolve, reject) => {
        let settled = false;
        let totalBytes = 0;
        const chunks: Buffer[] = [];
        const parser = new SseParser();
        const transport = parsedUrl.protocol === "https:" ? https : http;
        const timer = setTimeout(
          () => {
            req.destroy();
            fail(
              new HarnessError(
                "tool_timeout",
                `MCP HTTP request exceeded ${opts.timeoutMs} ms timeout.`
              )
            );
          },
          Math.max(1, opts.timeoutMs)
        );
        timer.unref?.();

        const cleanup = (): void => {
          clearTimeout(timer);
          opts.signal?.removeEventListener("abort", onAbort);
          this.activeRequests.delete(req);
        };
        const ok = (value: RawHttpResponse & { redirectedTo?: string }): void => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(value);
        };
        const fail = (error: Error): void => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        };
        const onAbort = (): void => {
          req.destroy();
          fail(new HarnessError("tool_cancelled", `${this.serverLabel} request was cancelled.`));
        };
        opts.signal?.addEventListener("abort", onAbort, { once: true });

        const bodyBuffer = opts.body === undefined ? undefined : Buffer.from(opts.body, "utf8");
        const headers: Record<string, string | number> = {
          ...(opts.headers ?? {}),
          connection: "close"
        };
        if (bodyBuffer) headers["content-length"] = bodyBuffer.byteLength;

        const req = transport.request(
          {
            protocol: parsedUrl.protocol,
            hostname: bareHostname(parsedUrl.hostname),
            port: parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80),
            path: `${parsedUrl.pathname}${parsedUrl.search}`,
            method: opts.method,
            headers,
            lookup: pinnedLookup,
            agent: false,
            ...(net.isIP(bareHostname(parsedUrl.hostname)) === 0
              ? { servername: bareHostname(parsedUrl.hostname) }
              : {})
          },
          (res) => {
            const status = res.statusCode ?? 0;
            const location = res.headers.location;
            if (location !== undefined && [301, 302, 303, 307, 308].includes(status)) {
              res.resume();
              req.destroy();
              try {
                const nextUrl = resolveSameOriginUrl(opts.url, location);
                assertMcpUrlPolicy(nextUrl, this.config.network);
                ok({
                  status,
                  headers: {},
                  body: "",
                  redirectedTo: nextUrl
                });
              } catch (error) {
                fail(
                  error instanceof HarnessError
                    ? new HarnessError(
                        error.code,
                        `${this.serverLabel} redirect rejected: ${error.message}`
                      )
                    : new HarnessError("tool_failed", `${this.serverLabel} redirect rejected.`)
                );
              }
              return;
            }

            const contentType = headerText(res.headers["content-type"]).toLowerCase();
            const isSse =
              opts.onSseEvent !== undefined && contentType.includes("text/event-stream");
            this.sessionIdFromHeaders(res.headers);
            res.setEncoding("utf8");
            res.on("data", (text: string) => {
              if (settled) return;
              totalBytes += Buffer.byteLength(text, "utf8");
              if (!isSse && totalBytes > maxBytes) {
                req.destroy();
                res.destroy();
                fail(
                  new HarnessError(
                    "tool_failed",
                    `${this.serverLabel} HTTP response exceeded size limit.`
                  )
                );
                return;
              }
              if (isSse && opts.onSseEvent) {
                let events: SseEvent[];
                try {
                  events = parser.push(text);
                } catch (error) {
                  req.destroy();
                  res.destroy();
                  fail(
                    error instanceof Error
                      ? error
                      : new HarnessError("tool_failed", "SSE parse error.")
                  );
                  return;
                }
                for (const event of events) {
                  let stop = false;
                  try {
                    stop = opts.onSseEvent(event);
                  } catch (error) {
                    req.destroy();
                    res.destroy();
                    fail(
                      error instanceof Error
                        ? error
                        : new HarnessError("tool_failed", "SSE handler error.")
                    );
                    return;
                  }
                  if (stop) {
                    ok({ status, headers: res.headers, body: "", streamStoppedEarly: true });
                    req.destroy();
                    res.destroy();
                    return;
                  }
                }
                return;
              }
              chunks.push(Buffer.from(text, "utf8"));
            });
            res.on("end", () => {
              if (settled) return;
              ok({ status, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") });
            });
            res.on("error", (error: Error) => {
              if (this.closed && opts.method === "GET") return;
              fail(
                new HarnessError(
                  "tool_failed",
                  `${this.serverLabel} HTTP read failed: ${error.message}`
                )
              );
            });
          }
        );
        this.activeRequests.add(req);
        if (opts.method === "GET" && opts.onSseEvent) this.legacyStreamRequest = req;
        req.on("error", (error: Error) => {
          if (settled) return;
          const code = (error as NodeJS.ErrnoException).code;
          fail(
            new HarnessError(
              "tool_failed",
              `${this.serverLabel} HTTP request error (${code ?? "error"}): ${error.message}`
            )
          );
        });
        if (bodyBuffer) req.write(bodyBuffer);
        req.end();
      }
    );

    if (outcome.redirectedTo) {
      if (redirectCount >= MAX_REDIRECTS) {
        throw new HarnessError("tool_failed", `${this.serverLabel} too many HTTP redirects.`);
      }
      const switchToGet = outcome.status === 303 && opts.method !== "GET" && opts.method !== "HEAD";
      const nextOpts: RawRequestOptions & { allowClosed?: boolean } = {
        ...opts,
        url: outcome.redirectedTo
      };
      if (switchToGet) {
        nextOpts.method = "GET";
        delete nextOpts.body;
        if (nextOpts.headers) {
          const rest = { ...nextOpts.headers };
          delete rest["content-type"];
          nextOpts.headers = rest;
        }
      }
      return this.performHttp(nextOpts, redirectCount + 1);
    }
    return outcome;
  }

  private sessionIdFromHeaders(headers: http.IncomingHttpHeaders): void {
    const sid = headers["mcp-session-id"];
    const value = headerText(sid);
    if (value && value.length <= 256) this.sessionId = value;
  }
}

export type { McpRequestOptions };

export function mcpHttpTransportSummary(config: McpServerConfig): string {
  if (!config.url) return "";
  try {
    const url = new URL(config.url);
    return isLoopbackHostname(url.hostname) ? "loopback-http" : "remote-https";
  } catch {
    return "unknown";
  }
}
