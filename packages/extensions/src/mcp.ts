import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import {
  HarnessError,
  redactSecrets,
  type McpResourceDescriptor,
  type McpServerConfig,
  type McpServerStatus,
  type McpToolDescriptor,
  type ToolExecutionResult
} from "@response-harness/core";
import { sanitizedEnv } from "@response-harness/tools";

const MCP_PROTOCOL_VERSION = "2024-11-05";
const CONNECT_TIMEOUT_MS = 3_000;
const DISCOVERY_TIMEOUT_MS = 5_000;
const MAX_LINE_CHARS = 4 * 1024 * 1024;
const MAX_STDERR_CHARS = 2_048;
const MAX_SCHEMA_CHARS = 50 * 1024;
const MAX_RESULT_CHARS = 512 * 1024;
const MAX_TOOLS = 200;
const MAX_RESOURCES = 200;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  cleanup: () => void;
}

export interface McpConnectOptions {
  cwd: string;
  version: string;
}

export interface McpInitializeResult {
  serverInfo: { name: string; version: string } | null;
  capabilities: Record<string, unknown>;
}

export interface McpServerState {
  config: McpServerConfig;
  status: McpServerStatus;
  error: string | null;
  serverInfo: { name: string; version: string } | null;
  tools: McpToolDescriptor[];
  resources: McpResourceDescriptor[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error.";
}

function boundedText(value: unknown, max: number, fallback = ""): string {
  return typeof value === "string" ? value.slice(0, max) : fallback;
}

function slugToolName(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/^_+/, "")
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : "tool";
}

function hashSuffix(value: string, length = 8): string {
  return createHash("sha256").update(value).digest("hex").slice(0, length);
}

function exposedToolName(serverId: string, remoteName: string, used: Set<string>): string {
  const prefix = `mcp__${serverId}__`;
  const slug = slugToolName(remoteName);
  let base = `${prefix}${slug}`;
  if (base.length > 64) {
    base = `${base.slice(0, 64 - 9)}_${hashSuffix(remoteName)}`;
  }
  let candidate = base;
  let counter = 1;
  while (used.has(candidate)) {
    const suffix = `_${hashSuffix(`${remoteName}:${counter}`, 6)}`;
    candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    counter += 1;
  }
  used.add(candidate);
  return candidate;
}

function normalizeContent(
  value: unknown,
  maxChars = MAX_RESULT_CHARS
): {
  text: string;
  truncated: boolean;
} {
  let text = "";
  if (typeof value === "string") {
    text = value;
  } else if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const item of value.slice(0, 100)) {
      if (!isPlainObject(item)) {
        parts.push("[content]");
        continue;
      }
      const type = boundedText(item.type, 40, "content");
      if (type === "text" && typeof item.text === "string") {
        parts.push(item.text);
      } else if (type === "resource" && isPlainObject(item.resource)) {
        const resourceText = item.resource.text;
        if (typeof resourceText === "string") parts.push(resourceText);
        else parts.push(`[resource] ${boundedText(item.resource.uri ?? item.uri, 500)}`);
      } else if (type === "resource_link" || type === "image" || type === "audio") {
        const detail = boundedText(item.uri ?? item.mimeType, 200);
        parts.push(detail ? `[${type} ${detail}]` : `[${type}]`);
      } else {
        parts.push(`[${type}]`);
      }
    }
    text = parts.join("\n");
  } else if (value !== undefined && value !== null) {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  if (text.length > maxChars) {
    return { text: text.slice(0, maxChars), truncated: true };
  }
  return { text, truncated: false };
}

/** One JSON-RPC over stdio connection to an MCP server. */
export class McpConnection {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private stderrTail = "";
  private readonly pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private closed = false;
  private disconnected = false;
  private intentionalClose = false;
  private killTimer: NodeJS.Timeout | null = null;
  private exitPromise: Promise<void> = Promise.resolve();
  onClose?: (error: HarnessError) => void;

  constructor(
    private readonly config: McpServerConfig,
    private readonly options: McpConnectOptions
  ) {}

  isAlive(): boolean {
    return (
      !this.closed &&
      !this.disconnected &&
      this.child !== null &&
      this.child.exitCode === null &&
      !this.child.killed
    );
  }

  async start(): Promise<McpInitializeResult> {
    if (this.child) throw new HarnessError("internal", "MCP connection already started.");
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(this.config.command, this.config.args, {
        cwd: this.options.cwd,
        env: sanitizedEnv(),
        shell: false,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"]
      });
    } catch (error) {
      throw new HarnessError(
        "tool_failed",
        `Cannot start MCP server "${this.config.id}": ${redactSecrets(errorMessage(error))}`
      );
    }
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.handleStdout(chunk));
    child.stderr.on("data", (chunk: string) => {
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-MAX_STDERR_CHARS);
    });
    child.stdin.on("error", (error: Error) => {
      this.disconnect(
        new HarnessError(
          "tool_failed",
          `MCP server "${this.config.id}" stdin failed: ${redactSecrets(error.message)}`
        )
      );
    });
    child.on("error", (error: Error) => {
      this.disconnect(
        new HarnessError(
          "tool_failed",
          `MCP server "${this.config.id}" failed to start: ${redactSecrets(error.message)}`
        )
      );
    });
    this.exitPromise = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
    });
    child.on("exit", (code, signal) => {
      if (this.intentionalClose) return;
      const suffix = this.stderrTail.trim();
      this.disconnect(
        new HarnessError(
          "tool_failed",
          `MCP server "${this.config.id}" disconnected (exit ${code ?? "null"}${
            signal ? `, signal ${signal}` : ""
          }).${suffix ? ` stderr: ${redactSecrets(suffix)}` : ""}`
        )
      );
    });

    try {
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
          `MCP server "${this.config.id}" returned an invalid initialize result.`
        );
      }
      const serverInfoRaw = rawInit.serverInfo;
      const serverInfo = isPlainObject(serverInfoRaw)
        ? {
            name: boundedText(serverInfoRaw.name, 100, "mcp-server"),
            version: boundedText(serverInfoRaw.version, 40, "")
          }
        : null;
      const capabilities = isPlainObject(rawInit.capabilities) ? rawInit.capabilities : {};
      this.notify("notifications/initialized", {});
      return { serverInfo, capabilities };
    } catch (error) {
      this.close(
        new HarnessError(
          "tool_failed",
          `MCP server "${this.config.id}" initialization failed: ${redactSecrets(errorMessage(error))}`
        )
      );
      throw error;
    }
  }

  async request(
    method: string,
    params: Record<string, unknown>,
    options: { timeoutMs: number; signal?: AbortSignal }
  ): Promise<unknown> {
    if (!this.isAlive()) {
      throw new HarnessError("tool_failed", `MCP server "${this.config.id}" is not connected.`);
    }
    if (options.signal?.aborted) {
      throw new HarnessError("tool_cancelled", "MCP request was cancelled.");
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<unknown>((resolve, reject) => {
      const cleanup = (): void => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
      };
      const settleReject = (error: Error, notifyCancel?: string): void => {
        if (!this.pending.delete(id)) return;
        cleanup();
        if (notifyCancel) {
          try {
            this.notify("notifications/cancelled", {
              requestId: id,
              reason: notifyCancel
            });
          } catch {
            // The connection is already closed; nothing else to do.
          }
        }
        reject(error);
      };
      const timer = setTimeout(
        () => {
          settleReject(
            new HarnessError(
              "tool_timeout",
              `MCP request "${method}" exceeded ${options.timeoutMs} ms.`
            ),
            "Request timed out."
          );
        },
        Math.max(1, options.timeoutMs)
      );
      timer.unref?.();
      const onAbort = (): void => {
        settleReject(
          new HarnessError("tool_cancelled", `MCP request "${method}" was cancelled.`),
          "Request cancelled."
        );
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, { resolve, reject, timer, cleanup });
      try {
        this.send({ jsonrpc: "2.0", id, method, params });
      } catch (error) {
        settleReject(
          error instanceof Error
            ? error
            : new HarnessError("tool_failed", "Failed to write to the MCP server.")
        );
      }
    });
  }

  notify(method: string, params: Record<string, unknown>): void {
    if (!this.isAlive()) return;
    this.send({ jsonrpc: "2.0", method, params });
  }

  /** Closes the connection and waits briefly for the child process to exit. */
  async closeAndWait(reason?: HarnessError): Promise<void> {
    const child = this.child;
    const exited = this.exitPromise;
    this.close(reason);
    if (!child) return;
    if (child.exitCode === null) {
      await Promise.race([
        exited,
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1_500);
          timer.unref?.();
        })
      ]);
    } else {
      await exited.catch(() => undefined);
    }
  }

  close(reason?: HarnessError): void {
    if (this.closed && !this.child) return;
    this.intentionalClose = true;
    const error =
      reason ?? new HarnessError("tool_cancelled", `MCP server "${this.config.id}" was closed.`);
    this.closed = true;
    this.disconnected = true;
    this.rejectPending(error);
    this.killChild();
  }

  private send(payload: unknown): void {
    const child = this.child;
    if (!child || !this.isAlive()) {
      throw new HarnessError("tool_failed", `MCP server "${this.config.id}" is not connected.`);
    }
    child.stdin.write(`${JSON.stringify(payload)}\n`, (error) => {
      if (error) {
        this.disconnect(
          new HarnessError(
            "tool_failed",
            `MCP server "${this.config.id}" write failed: ${redactSecrets(error.message)}`
          )
        );
      }
    });
  }

  private handleStdout(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > MAX_LINE_CHARS) {
      this.disconnect(
        new HarnessError("tool_failed", `MCP server "${this.config.id}" sent an oversized frame.`)
      );
      return;
    }
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line !== "") this.handleLine(line);
      newline = this.buffer.indexOf("\n");
    }
  }

  private handleLine(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line) as unknown;
    } catch {
      return;
    }
    if (!isPlainObject(message)) return;
    if (typeof message.id === "number" && typeof message.method === "string") {
      // Server-initiated request: this client does not expose sampling/roots.
      try {
        this.send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: "Method not supported by Response Harness." }
        });
      } catch {
        // Ignore write failures; the connection state handler will clean up.
      }
      return;
    }
    if (typeof message.id !== "number") return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    pending.cleanup();
    if (message.error !== undefined) {
      const errorRecord = isPlainObject(message.error) ? message.error : {};
      const code =
        typeof errorRecord.code === "number" || typeof errorRecord.code === "string"
          ? String(errorRecord.code)
          : "unknown";
      const text = boundedText(errorRecord.message, 500, "MCP request failed.");
      pending.reject(new HarnessError("tool_failed", `MCP error ${code}: ${redactSecrets(text)}`));
      return;
    }
    pending.resolve(message.result);
  }

  private rejectPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      pending.cleanup();
      pending.reject(error);
    }
  }

  private disconnect(error: HarnessError): void {
    if (this.disconnected) return;
    this.disconnected = true;
    this.closed = true;
    this.rejectPending(error);
    this.killChild();
    this.onClose?.(error);
  }

  private killChild(): void {
    const child = this.child;
    if (!child) return;
    if (this.killTimer) {
      clearTimeout(this.killTimer);
      this.killTimer = null;
    }
    try {
      child.stdin.end();
    } catch {
      // Ignore a broken pipe on shutdown.
    }
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill();
      } catch {
        // Best effort.
      }
      this.killTimer = setTimeout(() => {
        if (child.exitCode === null) {
          try {
            child.kill("SIGKILL");
          } catch {
            // Best effort.
          }
        }
      }, 500);
      this.killTimer.unref?.();
    }
  }
}

interface ManagedServer {
  config: McpServerConfig;
  fingerprint: string;
  connection: McpConnection | null;
  status: McpServerStatus;
  error: string | null;
  serverInfo: { name: string; version: string } | null;
  tools: McpToolDescriptor[];
  resources: McpResourceDescriptor[];
}

function configFingerprint(config: McpServerConfig): string {
  return JSON.stringify([config.command, config.args, config.timeoutMs]);
}

function parseTools(serverId: string, raw: unknown): McpToolDescriptor[] {
  if (!isPlainObject(raw) || !Array.isArray(raw.tools)) return [];
  const usedNames = new Set<string>();
  const descriptors: McpToolDescriptor[] = [];
  for (const item of raw.tools.slice(0, MAX_TOOLS)) {
    if (!isPlainObject(item)) continue;
    const remoteName = typeof item.name === "string" ? item.name.trim() : "";
    if (remoteName === "" || remoteName.length > 200) continue;
    let inputSchema: Record<string, unknown> = { type: "object" };
    if (isPlainObject(item.inputSchema)) {
      try {
        if (JSON.stringify(item.inputSchema).length <= MAX_SCHEMA_CHARS) {
          inputSchema = item.inputSchema;
        }
      } catch {
        // Keep the permissive object schema when the schema is not serializable.
      }
    }
    descriptors.push({
      name: exposedToolName(serverId, remoteName, usedNames),
      remoteName,
      description: boundedText(item.description, 1000, `MCP tool "${remoteName}"`),
      riskLevel: "L2",
      inputSchema
    });
  }
  return descriptors;
}

function parseResources(raw: unknown): McpResourceDescriptor[] {
  if (!isPlainObject(raw) || !Array.isArray(raw.resources)) return [];
  const resources: McpResourceDescriptor[] = [];
  for (const item of raw.resources.slice(0, MAX_RESOURCES)) {
    if (!isPlainObject(item)) continue;
    const uri = typeof item.uri === "string" ? item.uri.trim() : "";
    if (uri === "" || uri.length > 2000) continue;
    resources.push({
      uri,
      name: boundedText(item.name, 200, uri.slice(0, 200)),
      description: typeof item.description === "string" ? item.description.slice(0, 500) : null,
      mimeType: typeof item.mimeType === "string" ? item.mimeType.slice(0, 100) : null
    });
  }
  return resources;
}

/** Owns MCP server lifecycles, discovery caches, timeouts and reconnects. */
export class McpClientManager {
  private readonly servers = new Map<string, ManagedServer>();
  private syncChain: Promise<void> = Promise.resolve();

  sync(configs: McpServerConfig[], options: McpConnectOptions): Promise<void> {
    const run = this.syncChain.then(
      () => this.doSync(configs, options),
      () => this.doSync(configs, options)
    );
    this.syncChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  getState(id: string): McpServerState | null {
    const state = this.servers.get(id);
    if (!state) return null;
    return {
      config: { ...state.config, args: [...state.config.args] },
      status: state.status,
      error: state.error,
      serverInfo: state.serverInfo ? { ...state.serverInfo } : null,
      tools: state.tools.map((tool) => ({ ...tool })),
      resources: state.resources.map((resource) => ({ ...resource }))
    };
  }

  getStates(): McpServerState[] {
    return [...this.servers.keys()].map((id) => this.getState(id) as McpServerState);
  }

  isToolAvailable(serverId: string, toolName: string): boolean {
    const state = this.servers.get(serverId);
    return (
      state !== undefined &&
      state.config.enabled &&
      state.status === "connected" &&
      state.connection?.isAlive() === true &&
      state.tools.some((tool) => tool.name === toolName)
    );
  }

  async callTool(
    serverId: string,
    toolName: string,
    args: unknown,
    options: { signal?: AbortSignal; timeoutMs?: number } = {}
  ): Promise<ToolExecutionResult> {
    const state = this.servers.get(serverId);
    if (!state || !state.config.enabled) {
      throw new HarnessError("tool_denied", `MCP server "${serverId}" is disabled.`);
    }
    if (state.status !== "connected" || !state.connection || !state.connection.isAlive()) {
      throw new HarnessError(
        "tool_failed",
        `MCP server "${serverId}" is not connected${state.error ? `: ${state.error}` : "."}`
      );
    }
    const descriptor = state.tools.find((tool) => tool.name === toolName);
    if (!descriptor) {
      throw new HarnessError("tool_unknown", `MCP tool "${toolName}" is not available.`);
    }
    if (!isPlainObject(args)) {
      throw new HarnessError("tool_invalid_input", "MCP tool arguments must be a JSON object.");
    }
    const raw = await state.connection.request(
      "tools/call",
      { name: descriptor.remoteName, arguments: args },
      {
        timeoutMs: options.timeoutMs ?? state.config.timeoutMs,
        ...(options.signal === undefined ? {} : { signal: options.signal })
      }
    );
    if (!isPlainObject(raw)) {
      throw new HarnessError(
        "tool_failed",
        `MCP server "${serverId}" returned an invalid tool result.`
      );
    }
    const normalized = normalizeContent(raw.content);
    let output = normalized.text;
    let truncated = normalized.truncated;
    if (output === "" && raw.structuredContent !== undefined) {
      const structured = normalizeContent(raw.structuredContent);
      output = structured.text;
      truncated = truncated || structured.truncated;
    }
    if (output === "") output = "(empty MCP tool result)";
    if (raw.isError === true) {
      return {
        ok: false,
        output,
        ...(truncated ? { truncated: true } : {}),
        error: {
          code: "tool_failed",
          message: redactSecrets(output.slice(0, 500))
        }
      };
    }
    return { ok: true, output, ...(truncated ? { truncated: true } : {}) };
  }

  async closeAll(): Promise<void> {
    await this.syncChain.catch(() => undefined);
    for (const state of this.servers.values()) {
      await state.connection?.closeAndWait();
      state.connection = null;
    }
    this.servers.clear();
  }

  private async doSync(configs: McpServerConfig[], options: McpConnectOptions): Promise<void> {
    const byId = new Map(configs.map((config) => [config.id, config]));
    for (const [id, state] of [...this.servers.entries()]) {
      const next = byId.get(id);
      if (!next) {
        await state.connection?.closeAndWait();
        this.servers.delete(id);
        continue;
      }
      if (!next.enabled) {
        await state.connection?.closeAndWait();
        state.connection = null;
        state.config = { ...next, args: [...next.args] };
        state.fingerprint = configFingerprint(next);
        state.status = "disabled";
        state.error = null;
        state.serverInfo = null;
        state.tools = [];
        state.resources = [];
      }
    }

    const toConnect: ManagedServer[] = [];
    for (const config of configs) {
      const existing = this.servers.get(config.id);
      if (!config.enabled) {
        if (!existing) {
          this.servers.set(config.id, {
            config: { ...config, args: [...config.args] },
            fingerprint: configFingerprint(config),
            connection: null,
            status: "disabled",
            error: null,
            serverInfo: null,
            tools: [],
            resources: []
          });
        }
        continue;
      }
      const fingerprint = configFingerprint(config);
      if (
        existing &&
        existing.fingerprint === fingerprint &&
        existing.status === "connected" &&
        existing.connection?.isAlive()
      ) {
        existing.config = { ...config, args: [...config.args] };
        continue;
      }
      if (existing) await existing.connection?.closeAndWait();
      const state: ManagedServer = existing ?? {
        config: { ...config, args: [...config.args] },
        fingerprint,
        connection: null,
        status: "stopped",
        error: null,
        serverInfo: null,
        tools: [],
        resources: []
      };
      state.config = { ...config, args: [...config.args] };
      state.fingerprint = fingerprint;
      state.connection = null;
      state.status = "stopped";
      state.error = null;
      state.serverInfo = null;
      state.tools = [];
      state.resources = [];
      this.servers.set(config.id, state);
      toConnect.push(state);
    }

    await Promise.all(toConnect.map((state) => this.connect(state, options)));
  }

  private async connect(state: ManagedServer, options: McpConnectOptions): Promise<void> {
    const id = state.config.id;
    const connection = new McpConnection(state.config, options);
    state.connection = connection;
    connection.onClose = (error) => {
      const current = this.servers.get(id);
      if (!current || current.connection !== connection) return;
      current.connection = null;
      current.status = "error";
      current.error = redactSecrets(error.message);
      current.serverInfo = null;
      current.tools = [];
      current.resources = [];
    };
    try {
      const init = await connection.start();
      const toolsRaw = await connection.request(
        "tools/list",
        {},
        { timeoutMs: DISCOVERY_TIMEOUT_MS }
      );
      let resourcesRaw: unknown = { resources: [] };
      if (init.capabilities.resources) {
        try {
          resourcesRaw = await connection.request(
            "resources/list",
            {},
            { timeoutMs: DISCOVERY_TIMEOUT_MS }
          );
        } catch {
          resourcesRaw = { resources: [] };
        }
      }
      const current = this.servers.get(id);
      if (!current || current.connection !== connection) {
        await connection.closeAndWait();
        return;
      }
      state.serverInfo = init.serverInfo;
      state.tools = parseTools(id, toolsRaw);
      state.resources = parseResources(resourcesRaw);
      state.status = "connected";
      state.error = null;
    } catch (error) {
      await connection.closeAndWait();
      const current = this.servers.get(id);
      if (current && current.connection === connection) {
        current.connection = null;
      }
      state.status = "error";
      state.error = redactSecrets(errorMessage(error));
      state.serverInfo = null;
      state.tools = [];
      state.resources = [];
    }
  }
}
