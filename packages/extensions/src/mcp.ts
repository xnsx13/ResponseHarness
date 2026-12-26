import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import {
  HarnessError,
  redactSecrets,
  type McpPromptArgument,
  type McpPromptDescriptor,
  type McpResourceDescriptor,
  type McpServerConfig,
  type McpServerStatus,
  type McpToolDescriptor,
  type ToolExample,
  type ToolExecutionResult
} from "@response-harness/core";
import { sanitizedEnv } from "@response-harness/tools";
import { McpHttpConnection, redactMcpSecrets } from "./mcp-http.js";
import type { LookupAllFn } from "./mcp-network.js";

const MCP_PROTOCOL_VERSION = "2024-11-05";
const CONNECT_TIMEOUT_MS = 3_000;
const DISCOVERY_TIMEOUT_MS = 5_000;
const MAX_LINE_CHARS = 4 * 1024 * 1024;
const MAX_STDERR_CHARS = 2_048;
const MAX_SCHEMA_CHARS = 50 * 1024;
const MAX_RESULT_CHARS = 512 * 1024;
const MAX_TOOLS = 200;
const MAX_RESOURCES = 200;
const MAX_PROMPTS = 200;
const MAX_LIST_PAGES = 5;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  cleanup: () => void;
}

export interface McpRequestOptions {
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface McpConnectionLike {
  isAlive(): boolean;
  start(): Promise<McpInitializeResult>;
  request(
    method: string,
    params: Record<string, unknown>,
    options: McpRequestOptions
  ): Promise<unknown>;
  notify(method: string, params: Record<string, unknown>): void;
  closeAndWait(reason?: HarnessError): Promise<void>;
  close(reason?: HarnessError): void;
  onClose?: (error: HarnessError) => void;
}

export interface McpConnectOptions {
  cwd: string;
  version: string;
  resolveSecret?: (serverId: string) => Promise<string | null>;
  authRevisions?: Record<string, number>;
  lookupFn?: LookupAllFn;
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
  prompts: McpPromptDescriptor[];
  lastConnectedAt: number | null;
  lastHealthCheckAt: number | null;
  reconnectCount: number;
  toolCallCount: number;
  toolErrorCount: number;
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
    const marker = `\n...[MCP result truncated: omitted middle content]...\n`;
    const available = Math.max(0, maxChars - marker.length);
    const headLen = Math.floor(available * 0.75);
    const tailLen = Math.max(0, available - headLen);
    return {
      text: `${text.slice(0, headLen)}${marker}${tailLen > 0 ? text.slice(text.length - tailLen) : ""}`,
      truncated: true
    };
  }
  return { text, truncated: false };
}

/** One JSON-RPC over stdio connection to an MCP server. */
export class McpConnection implements McpConnectionLike {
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
  connection: McpConnectionLike | null;
  status: McpServerStatus;
  error: string | null;
  serverInfo: { name: string; version: string } | null;
  tools: McpToolDescriptor[];
  resources: McpResourceDescriptor[];
  prompts: McpPromptDescriptor[];
  lastConnectedAt: number | null;
  lastHealthCheckAt: number | null;
  reconnectCount: number;
  toolCallCount: number;
  toolErrorCount: number;
}

function cloneConfig(config: McpServerConfig): McpServerConfig {
  return {
    ...config,
    args: [...config.args],
    ...(config.auth ? { auth: { ...config.auth } } : {}),
    ...(config.network
      ? {
          network: {
            ...config.network,
            ...(config.network.allowedHosts
              ? { allowedHosts: [...config.network.allowedHosts] }
              : {})
          }
        }
      : {})
  };
}

function configFingerprint(config: McpServerConfig, options: McpConnectOptions): string {
  return JSON.stringify([
    config.transport ?? "stdio",
    config.command,
    config.args,
    config.url ?? "",
    config.auth ?? { type: "none" },
    config.network ?? null,
    config.maxResultChars ?? MAX_RESULT_CHARS,
    config.timeoutMs,
    options.authRevisions?.[config.id] ?? 0
  ]);
}

function isScalarExampleValue(value: unknown): value is string | number | boolean | string[] {
  if (typeof value === "string") return value.length <= 100 && !/[\0-\x1f\x7f]/.test(value);
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean") return true;
  if (Array.isArray(value) && value.length <= 5) {
    return value.every((item) => typeof item === "string" && item.length <= 100);
  }
  return false;
}

function deriveToolExamples(inputSchema: Record<string, unknown>): ToolExample[] {
  const props = isPlainObject(inputSchema.properties) ? inputSchema.properties : null;
  if (!props) return [];
  const required = new Set(
    Array.isArray(inputSchema.required)
      ? inputSchema.required.filter((key): key is string => typeof key === "string")
      : []
  );
  const keys = Object.keys(props)
    .sort((a, b) => Number(required.has(b)) - Number(required.has(a)))
    .slice(0, 8);
  const args: Record<string, string | number | boolean | string[]> = {};
  for (const key of keys) {
    const prop = props[key];
    if (!isPlainObject(prop)) continue;
    const candidates: unknown[] = [];
    if (prop.default !== undefined) candidates.push(prop.default);
    if (Array.isArray(prop.examples) && prop.examples.length > 0) candidates.push(prop.examples[0]);
    if (Array.isArray(prop.enum) && prop.enum.length > 0) candidates.push(prop.enum[0]);
    for (const candidate of candidates) {
      if (isScalarExampleValue(candidate)) {
        args[key.slice(0, 64)] = candidate;
        break;
      }
    }
    if (Object.keys(args).length >= 4) break;
  }
  if (Object.keys(args).length === 0) return [];
  if (JSON.stringify(args).length > 2000) return [];
  return [{ description: "Example arguments derived from schema", arguments: args }];
}

export function parseTools(serverId: string, raw: unknown): McpToolDescriptor[] {
  if (!isPlainObject(raw) || !Array.isArray(raw.tools)) return [];
  const usedNames = new Set<string>();
  const descriptors: McpToolDescriptor[] = [];
  for (const item of raw.tools) {
    if (descriptors.length >= MAX_TOOLS) break;
    if (!isPlainObject(item)) continue;
    const remoteName = typeof item.name === "string" ? item.name.trim() : "";
    if (remoteName === "" || remoteName.length > 200) continue;
    let inputSchema: Record<string, unknown> = { type: "object" };
    if (item.inputSchema !== undefined) {
      if (!isPlainObject(item.inputSchema)) continue;
      let serialized: string;
      try {
        serialized = JSON.stringify(item.inputSchema);
      } catch {
        continue;
      }
      // Never degrade oversized/invalid schemas into a permissive {} schema.
      if (serialized.length > MAX_SCHEMA_CHARS) continue;
      inputSchema =
        item.inputSchema.type === "object"
          ? item.inputSchema
          : { ...item.inputSchema, type: "object" };
    }
    const examples = deriveToolExamples(inputSchema);
    descriptors.push({
      name: exposedToolName(serverId, remoteName, usedNames),
      remoteName,
      description: boundedText(item.description, 1000, `MCP tool "${remoteName}"`),
      riskLevel: "L2",
      inputSchema,
      category: "mcp",
      ...(examples.length > 0 ? { examples } : {})
    });
  }
  return descriptors;
}

export function parseResources(raw: unknown): McpResourceDescriptor[] {
  if (!isPlainObject(raw) || !Array.isArray(raw.resources)) return [];
  const resources: McpResourceDescriptor[] = [];
  for (const item of raw.resources) {
    if (resources.length >= MAX_RESOURCES) break;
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

export function parsePrompts(raw: unknown): McpPromptDescriptor[] {
  if (!isPlainObject(raw) || !Array.isArray(raw.prompts)) return [];
  const prompts: McpPromptDescriptor[] = [];
  const seen = new Set<string>();
  for (const item of raw.prompts) {
    if (prompts.length >= MAX_PROMPTS) break;
    if (!isPlainObject(item)) continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (name === "" || name.length > 200 || seen.has(name)) continue;
    seen.add(name);
    const args: McpPromptArgument[] = [];
    if (Array.isArray(item.arguments)) {
      const seenArgs = new Set<string>();
      for (const arg of item.arguments.slice(0, 32)) {
        if (!isPlainObject(arg)) continue;
        const argName = typeof arg.name === "string" ? arg.name.trim().slice(0, 100) : "";
        if (argName === "" || seenArgs.has(argName)) continue;
        seenArgs.add(argName);
        args.push({
          name: argName,
          description: typeof arg.description === "string" ? arg.description.slice(0, 300) : null,
          required: arg.required === true
        });
      }
    }
    prompts.push({
      name,
      description: typeof item.description === "string" ? item.description.slice(0, 500) : null,
      arguments: args
    });
  }
  return prompts;
}

function matchesJsonType(value: unknown, type: string): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return isPlainObject(value);
    case "null":
      return value === null;
    default:
      return true;
  }
}

/** Local JSON Schema subset validation (required, primitive types, enum, additionalProperties). */
export function validateMcpToolArguments(schema: Record<string, unknown>, input: unknown): void {
  if (!isPlainObject(input)) {
    throw new HarnessError("tool_invalid_input", "MCP tool arguments must be a JSON object.");
  }
  if (Array.isArray(schema.required)) {
    for (const key of schema.required) {
      if (typeof key !== "string") continue;
      if (!Object.prototype.hasOwnProperty.call(input, key) || input[key] === undefined) {
        throw new HarnessError(
          "tool_invalid_input",
          `MCP tool missing required argument "${key}".`
        );
      }
    }
  }
  const properties = isPlainObject(schema.properties) ? schema.properties : {};
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(input)) {
      if (!Object.prototype.hasOwnProperty.call(properties, key)) {
        throw new HarnessError(
          "tool_invalid_input",
          `MCP tool argument "${key}" is not allowed by additionalProperties=false.`
        );
      }
    }
  }
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    const propSchema = properties[key];
    if (!isPlainObject(propSchema)) continue;
    const types: string[] = [];
    if (typeof propSchema.type === "string") types.push(propSchema.type);
    else if (Array.isArray(propSchema.type)) {
      for (const t of propSchema.type) if (typeof t === "string") types.push(t);
    }
    if (types.length > 0 && !types.some((t) => matchesJsonType(value, t))) {
      throw new HarnessError(
        "tool_invalid_input",
        `MCP tool argument "${key}" must be of type ${types.join(" | ")}.`
      );
    }
    if (Array.isArray(propSchema.enum) && propSchema.enum.length <= 200) {
      const serialized = JSON.stringify(value);
      const matched = propSchema.enum.some((candidate) => JSON.stringify(candidate) === serialized);
      if (!matched) {
        throw new HarnessError(
          "tool_invalid_input",
          `MCP tool argument "${key}" is not one of the allowed enum values.`
        );
      }
    }
  }
}

function assertMcpServerUsable(
  state: ManagedServer | undefined,
  serverId: string
): ManagedServer & { connection: McpConnectionLike } {
  if (!state || !state.config.enabled) {
    throw new HarnessError("tool_denied", `MCP server "${serverId}" is disabled.`);
  }
  if (state.status !== "connected" || !state.connection || !state.connection.isAlive()) {
    throw new HarnessError(
      "tool_failed",
      `MCP server "${serverId}" is not connected${state.error ? `: ${state.error}` : "."}`
    );
  }
  return state as ManagedServer & { connection: McpConnectionLike };
}

function assertMcpServerEntry(state: ManagedServer | undefined, serverId: string): ManagedServer {
  if (!state) {
    throw new HarnessError("tool_unknown", `MCP server "${serverId}" was not found.`);
  }
  if (!state.config.enabled) {
    throw new HarnessError("tool_denied", `MCP server "${serverId}" is disabled.`);
  }
  return state;
}

async function listAllPages(
  connection: McpConnectionLike,
  method: string,
  key: string
): Promise<Record<string, unknown>> {
  const items: unknown[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    const raw = await connection.request(method, cursor ? { cursor } : {}, {
      timeoutMs: DISCOVERY_TIMEOUT_MS
    });
    if (!isPlainObject(raw)) return { [key]: items };
    if (Array.isArray(raw[key])) items.push(...(raw[key] as unknown[]).slice(0, 500));
    const next = typeof raw.nextCursor === "string" ? raw.nextCursor : "";
    if (next === "" || next === cursor || next.length > 500) break;
    cursor = next;
  }
  return { [key]: items };
}

/** Owns MCP server lifecycles, discovery caches, timeouts and reconnects. */
export class McpClientManager {
  private readonly servers = new Map<string, ManagedServer>();
  private syncChain: Promise<void> = Promise.resolve();
  private lastOptions: McpConnectOptions | null = null;
  private readonly reconnectInFlight = new Map<string, Promise<void>>();
  private readonly healthInFlight = new Map<string, Promise<void>>();

  sync(configs: McpServerConfig[], options: McpConnectOptions): Promise<void> {
    this.lastOptions = options;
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
      config: cloneConfig(state.config),
      status: state.status,
      error: state.error,
      serverInfo: state.serverInfo ? { ...state.serverInfo } : null,
      tools: state.tools.map((tool) => ({
        ...tool,
        inputSchema: { ...tool.inputSchema },
        ...(tool.examples
          ? {
              examples: tool.examples.map((ex) => ({
                ...(ex.description ? { description: ex.description } : {}),
                arguments: { ...ex.arguments }
              }))
            }
          : {})
      })),
      resources: state.resources.map((resource) => ({ ...resource })),
      prompts: state.prompts.map((prompt) => ({
        ...prompt,
        arguments: prompt.arguments.map((arg) => ({ ...arg }))
      })),
      lastConnectedAt: state.lastConnectedAt,
      lastHealthCheckAt: state.lastHealthCheckAt,
      reconnectCount: state.reconnectCount,
      toolCallCount: state.toolCallCount,
      toolErrorCount: state.toolErrorCount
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
    const state = assertMcpServerUsable(this.servers.get(serverId), serverId);
    const descriptor = state.tools.find((tool) => tool.name === toolName);
    if (!descriptor) {
      throw new HarnessError("tool_unknown", `MCP tool "${toolName}" is not available.`);
    }
    if (!isPlainObject(args)) {
      throw new HarnessError("tool_invalid_input", "MCP tool arguments must be a JSON object.");
    }
    validateMcpToolArguments(descriptor.inputSchema, args);
    const maxChars = state.config.maxResultChars ?? MAX_RESULT_CHARS;
    state.toolCallCount += 1;
    let countedError = false;
    try {
      const raw = await state.connection.request(
        "tools/call",
        { name: descriptor.remoteName, arguments: args },
        {
          timeoutMs: options.timeoutMs ?? state.config.timeoutMs,
          ...(options.signal === undefined ? {} : { signal: options.signal })
        }
      );
      if (!isPlainObject(raw)) {
        countedError = true;
        state.toolErrorCount += 1;
        throw new HarnessError(
          "tool_failed",
          `MCP server "${serverId}" returned an invalid tool result.`
        );
      }
      const normalized = normalizeContent(raw.content, maxChars);
      let output = normalized.text;
      let truncated = normalized.truncated;
      if (output === "" && raw.structuredContent !== undefined) {
        const structured = normalizeContent(raw.structuredContent, maxChars);
        output = structured.text;
        truncated = truncated || structured.truncated;
      }
      const serverSecret = await this.serverSecret(serverId);
      output = redactMcpSecrets(output, [serverSecret]);
      if (output === "") output = "(empty MCP tool result)";
      if (raw.isError === true) {
        countedError = true;
        state.toolErrorCount += 1;
        return {
          ok: false,
          output,
          ...(truncated ? { truncated: true } : {}),
          error: {
            code: "tool_failed",
            message: redactMcpSecrets(output.slice(0, 500), [serverSecret])
          }
        };
      }
      return { ok: true, output, ...(truncated ? { truncated: true } : {}) };
    } catch (error) {
      if (!countedError) state.toolErrorCount += 1;
      throw await this.redactThrown(serverId, error);
    }
  }

  private async serverSecret(serverId: string): Promise<string | null> {
    if (!this.lastOptions?.resolveSecret) return null;
    return this.lastOptions.resolveSecret(serverId).catch(() => null);
  }

  private async redactThrown(serverId: string, error: unknown): Promise<unknown> {
    if (!(error instanceof Error)) return error;
    const secret = await this.serverSecret(serverId);
    error.message = redactMcpSecrets(error.message, [secret]);
    return error;
  }

  async readResource(
    serverId: string,
    uri: string,
    options: { offset?: number; maxChars?: number; signal?: AbortSignal; timeoutMs?: number } = {}
  ): Promise<ToolExecutionResult> {
    const state = assertMcpServerUsable(this.servers.get(serverId), serverId);
    if (typeof uri !== "string" || uri.trim() === "" || uri.length > 2000) {
      throw new HarnessError("tool_invalid_input", "MCP resource uri must be a non-empty string.");
    }
    if (!state.resources.some((resource) => resource.uri === uri)) {
      throw new HarnessError(
        "tool_denied",
        `MCP resource "${uri.slice(0, 120)}" is not in the server's advertised resource allowlist.`
      );
    }
    const offsetRaw = options.offset ?? 0;
    const offset = Number.isFinite(offsetRaw)
      ? Math.max(0, Math.min(10_000_000, Math.floor(offsetRaw)))
      : 0;
    const defaultWindow = Math.min(state.config.maxResultChars ?? MAX_RESULT_CHARS, 65_536);
    const windowRaw = options.maxChars ?? defaultWindow;
    const windowChars = Number.isFinite(windowRaw)
      ? Math.max(256, Math.min(262_144, Math.floor(windowRaw)))
      : defaultWindow;
    state.toolCallCount += 1;
    try {
      const raw = await state.connection.request(
        "resources/read",
        { uri },
        {
          timeoutMs: options.timeoutMs ?? state.config.timeoutMs,
          ...(options.signal === undefined ? {} : { signal: options.signal })
        }
      );
      const parts: string[] = [];
      if (isPlainObject(raw) && Array.isArray(raw.contents)) {
        for (const item of raw.contents.slice(0, 50)) {
          if (!isPlainObject(item)) continue;
          if (typeof item.text === "string") parts.push(item.text);
          else if (typeof item.blob === "string") {
            parts.push(
              `[binary resource omitted: ${boundedText(item.mimeType, 100, "application/octet-stream")}]`
            );
          }
        }
      }
      const serverSecret = await this.serverSecret(serverId);
      const full = redactMcpSecrets(parts.join("\n"), [serverSecret]);
      const slice = full.slice(offset, offset + windowChars);
      const nextOffset = offset + slice.length < full.length ? offset + slice.length : null;
      const payload = {
        uri,
        offset,
        totalChars: full.length,
        nextOffset,
        content: slice
      };
      return {
        ok: true,
        output: JSON.stringify(payload),
        ...(nextOffset !== null ? { truncated: true } : {})
      };
    } catch (error) {
      state.toolErrorCount += 1;
      throw await this.redactThrown(serverId, error);
    }
  }

  async getPrompt(
    serverId: string,
    name: string,
    args: Record<string, string> = {},
    options: { signal?: AbortSignal; timeoutMs?: number } = {}
  ): Promise<ToolExecutionResult> {
    const state = assertMcpServerUsable(this.servers.get(serverId), serverId);
    const prompt = state.prompts.find((item) => item.name === name);
    if (!prompt) {
      throw new HarnessError(
        "tool_unknown",
        `MCP prompt "${name}" is not advertised by server "${serverId}".`
      );
    }
    if (!isPlainObject(args)) {
      throw new HarnessError("tool_invalid_input", "MCP prompt arguments must be a string map.");
    }
    const allowedNames = new Set(prompt.arguments.map((arg) => arg.name));
    const stringMap: Record<string, string> = {};
    for (const [key, value] of Object.entries(args)) {
      if (!allowedNames.has(key)) {
        throw new HarnessError(
          "tool_invalid_input",
          `MCP prompt "${name}" does not declare argument "${key}".`
        );
      }
      if (typeof value !== "string" || value.length > 16_384) {
        throw new HarnessError(
          "tool_invalid_input",
          `MCP prompt argument "${key}" must be a string of at most 16384 characters.`
        );
      }
      stringMap[key] = value;
    }
    for (const arg of prompt.arguments) {
      const value = stringMap[arg.name];
      if (arg.required && (value === undefined || value.trim() === "")) {
        throw new HarnessError(
          "tool_invalid_input",
          `MCP prompt "${name}" requires argument "${arg.name}".`
        );
      }
    }
    const maxChars = state.config.maxResultChars ?? MAX_RESULT_CHARS;
    state.toolCallCount += 1;
    try {
      const raw = await state.connection.request(
        "prompts/get",
        { name, arguments: stringMap },
        {
          timeoutMs: options.timeoutMs ?? state.config.timeoutMs,
          ...(options.signal === undefined ? {} : { signal: options.signal })
        }
      );
      const blocks: string[] = [];
      if (isPlainObject(raw) && Array.isArray(raw.messages)) {
        for (const msg of raw.messages.slice(0, 100)) {
          if (!isPlainObject(msg)) continue;
          const role = boundedText(msg.role, 20, "user");
          const body = normalizeContent(msg.content, maxChars).text;
          if (body !== "") blocks.push(`[${role}] ${body}`);
        }
      }
      const serverSecret = await this.serverSecret(serverId);
      const joined = redactMcpSecrets(blocks.join("\n\n") || "(empty MCP prompt)", [serverSecret]);
      const final = normalizeContent(joined, maxChars);
      // Prompt output is data only: never emit activateTools or privilege changes.
      return {
        ok: true,
        output: final.text,
        ...(final.truncated ? { truncated: true } : {})
      };
    } catch (error) {
      state.toolErrorCount += 1;
      throw await this.redactThrown(serverId, error);
    }
  }

  reconnect(id: string, options?: McpConnectOptions): Promise<void> {
    const existing = this.reconnectInFlight.get(id);
    if (existing) return existing;
    const run = this.syncChain
      .catch(() => undefined)
      .then(async () => {
        const opts = options ?? this.lastOptions ?? { cwd: process.cwd(), version: "unknown" };
        this.lastOptions = opts;
        const state = this.servers.get(id);
        if (!state) {
          throw new HarnessError("tool_unknown", `MCP server "${id}" was not found.`);
        }
        if (!state.config.enabled) {
          throw new HarnessError("tool_denied", `MCP server "${id}" is disabled.`);
        }
        await state.connection?.closeAndWait();
        state.connection = null;
        state.status = "stopped";
        state.tools = [];
        state.resources = [];
        state.prompts = [];
        state.reconnectCount += 1;
        await this.connect(state, opts);
      })
      .finally(() => {
        if (this.reconnectInFlight.get(id) === run) this.reconnectInFlight.delete(id);
      });
    this.reconnectInFlight.set(id, run);
    return run;
  }

  checkHealth(id: string, options?: McpConnectOptions): Promise<void> {
    const existing = this.healthInFlight.get(id);
    if (existing) return existing;
    const run = this.syncChain
      .catch(() => undefined)
      .then(async () => {
        const opts = options ?? this.lastOptions ?? { cwd: process.cwd(), version: "unknown" };
        this.lastOptions = opts;
        const state = this.servers.get(id);
        if (!state) {
          throw new HarnessError("tool_unknown", `MCP server "${id}" was not found.`);
        }
        state.lastHealthCheckAt = Date.now();
        if (!state.config.enabled) return;
        let healthy = state.status === "connected" && state.connection?.isAlive() === true;
        if (healthy && state.connection) {
          try {
            await state.connection.request("ping", {}, { timeoutMs: 3_000 });
          } catch {
            try {
              await state.connection.request("tools/list", {}, { timeoutMs: 3_000 });
            } catch {
              healthy = false;
            }
          }
        }
        if (!healthy) {
          await state.connection?.closeAndWait();
          state.connection = null;
          state.status = "stopped";
          state.tools = [];
          state.resources = [];
          state.prompts = [];
          state.reconnectCount += 1;
          await this.connect(state, opts);
        }
      })
      .finally(() => {
        if (this.healthInFlight.get(id) === run) this.healthInFlight.delete(id);
      });
    this.healthInFlight.set(id, run);
    return run;
  }

  async closeAll(): Promise<void> {
    await this.syncChain.catch(() => undefined);
    await Promise.allSettled([...this.reconnectInFlight.values()]);
    await Promise.allSettled([...this.healthInFlight.values()]);
    for (const state of this.servers.values()) {
      await state.connection?.closeAndWait();
      state.connection = null;
      state.status = "stopped";
      state.tools = [];
      state.resources = [];
      state.prompts = [];
    }
    this.servers.clear();
    this.reconnectInFlight.clear();
    this.healthInFlight.clear();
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
        state.config = cloneConfig(next);
        state.fingerprint = configFingerprint(next, options);
        state.status = "disabled";
        state.error = null;
        state.serverInfo = null;
        state.tools = [];
        state.resources = [];
        state.prompts = [];
      }
    }

    const toConnect: ManagedServer[] = [];
    for (const config of configs) {
      const existing = this.servers.get(config.id);
      if (!config.enabled) {
        if (!existing) {
          this.servers.set(config.id, {
            config: cloneConfig(config),
            fingerprint: configFingerprint(config, options),
            connection: null,
            status: "disabled",
            error: null,
            serverInfo: null,
            tools: [],
            resources: [],
            prompts: [],
            lastConnectedAt: null,
            lastHealthCheckAt: null,
            reconnectCount: 0,
            toolCallCount: 0,
            toolErrorCount: 0
          });
        }
        continue;
      }
      const fingerprint = configFingerprint(config, options);
      if (
        existing &&
        existing.fingerprint === fingerprint &&
        existing.status === "connected" &&
        existing.connection?.isAlive()
      ) {
        existing.config = cloneConfig(config);
        continue;
      }
      if (existing) await existing.connection?.closeAndWait();
      const state: ManagedServer = existing ?? {
        config: cloneConfig(config),
        fingerprint,
        connection: null,
        status: "stopped",
        error: null,
        serverInfo: null,
        tools: [],
        resources: [],
        prompts: [],
        lastConnectedAt: null,
        lastHealthCheckAt: null,
        reconnectCount: 0,
        toolCallCount: 0,
        toolErrorCount: 0
      };
      state.config = cloneConfig(config);
      state.fingerprint = fingerprint;
      state.connection = null;
      state.status = "stopped";
      state.error = null;
      state.serverInfo = null;
      state.tools = [];
      state.resources = [];
      state.prompts = [];
      this.servers.set(config.id, state);
      toConnect.push(state);
    }

    await Promise.all(toConnect.map((state) => this.connect(state, options)));
  }

  private async connect(state: ManagedServer, options: McpConnectOptions): Promise<void> {
    const id = state.config.id;
    const transport = state.config.transport ?? "stdio";
    const connection: McpConnectionLike =
      transport === "stdio"
        ? new McpConnection(state.config, options)
        : new McpHttpConnection(state.config, {
            ...options,
            transportKind: transport
          });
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
      current.prompts = [];
    };
    try {
      const init = await connection.start();
      const toolsRaw = await listAllPages(connection, "tools/list", "tools");
      let resourcesRaw: unknown = { resources: [] };
      if (init.capabilities.resources) {
        try {
          resourcesRaw = await listAllPages(connection, "resources/list", "resources");
        } catch {
          resourcesRaw = { resources: [] };
        }
      }
      let promptsRaw: unknown = { prompts: [] };
      if (init.capabilities.prompts) {
        try {
          promptsRaw = await listAllPages(connection, "prompts/list", "prompts");
        } catch {
          promptsRaw = { prompts: [] };
        }
      }
      const current = this.servers.get(id);
      if (!current || current.connection !== connection || !current.config.enabled) {
        await connection.closeAndWait();
        return;
      }
      state.serverInfo = init.serverInfo;
      state.tools = parseTools(id, toolsRaw);
      state.resources = parseResources(resourcesRaw);
      state.prompts = parsePrompts(promptsRaw);
      state.status = "connected";
      state.error = null;
      state.lastConnectedAt = Date.now();
    } catch (error) {
      await connection.closeAndWait();
      const current = this.servers.get(id);
      if (!current || current.connection !== connection) return;
      const secret = options.resolveSecret
        ? await options.resolveSecret(id).catch(() => null)
        : null;
      current.connection = null;
      current.status = "error";
      current.error = redactMcpSecrets(errorMessage(error), [secret]);
      current.serverInfo = null;
      current.tools = [];
      current.resources = [];
      current.prompts = [];
    }
  }
}

export function mcpResourceReadToolName(serverId: string): string {
  const base = `mcp__${serverId}__resource_read`;
  return base.length <= 64 ? base : `${base.slice(0, 55)}_${hashSuffix(serverId, 6)}_r`;
}

export function mcpPromptGetToolName(serverId: string): string {
  const base = `mcp__${serverId}__prompt_get`;
  return base.length <= 64 ? base : `${base.slice(0, 55)}_${hashSuffix(serverId, 6)}_p`;
}
