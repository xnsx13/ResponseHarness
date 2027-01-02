import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  assertAgentWritableScope,
  assertNoMemorySecrets,
  HarnessError,
  isMemoryExpired,
  isSafeMemoryKey,
  matchesScopeContext,
  MemoryScopeSchema,
  normalizeMemorySettings,
  normalizeScopeBinding,
  scopeRetentionMs,
  type MemoryEntry,
  type MemoryScope,
  type MemorySettings,
  type MemorySource,
  type MemoryTrust
} from "@response-harness/core";

const memoryEntrySchema = z
  .object({
    id: z.string().min(1).max(80),
    scope: MemoryScopeSchema,
    key: z.string().min(1).max(80),
    content: z.string().min(1).max(4_000),
    workspaceId: z.string().min(1).nullable(),
    sessionId: z.string().min(1).nullable(),
    source: z.enum(["user", "agent", "import"]),
    trust: z.enum(["user", "agent", "untrusted"]),
    sourceTaskId: z.string().min(1).nullable(),
    tags: z.array(z.string().min(1).max(32)).max(8),
    importance: z.number().int().min(1).max(5),
    pinned: z.boolean(),
    createdAt: z.number(),
    updatedAt: z.number(),
    expiresAt: z.number().nullable(),
    revision: z.number().int().min(1)
  })
  .strict();

const memoryFileSchema = z.object({ version: z.literal(1), entries: z.array(z.unknown()) });

export type MemoryAuditAction =
  | "create"
  | "update"
  | "delete"
  | "clear"
  | "prune"
  | "expire"
  | "conflict"
  | "secret_rejected"
  | "scope_denied";

export interface MemoryAuditEntry {
  id: string;
  ts: number;
  action: MemoryAuditAction;
  actor: "user" | "agent";
  entryId?: string;
  scope?: MemoryScope;
  key?: string;
  workspaceId?: string | null;
  sessionId?: string | null;
  taskId?: string | null;
  revision?: number;
  count?: number;
  detail?: string;
}

export interface MemoryCreateInput {
  scope: MemoryScope;
  key: string;
  content: string;
  workspaceId?: string | null;
  sessionId?: string | null;
  tags?: string[];
  importance?: number;
  pinned?: boolean;
  /** Override retention in days for this entry (0 = never expires). */
  retentionDays?: number;
  actor: "user" | "agent";
  source: MemorySource;
  trust: MemoryTrust;
  taskId?: string | null;
}

export interface MemoryListFilter {
  scope?: MemoryScope;
  workspaceId?: string;
  sessionId?: string;
  query?: string;
}

const MAX_CONTENT_CHARS = 4_000;
const AUDIT_RING_SIZE = 500;

function tagIssues(tags: readonly string[]): string | null {
  if (tags.length > 8) return "At most 8 tags are allowed.";
  for (const tag of tags) {
    if (!/^[A-Za-z0-9_一-龥\-]{1,32}$/.test(tag) || tag === "__proto__") {
      return `Invalid memory tag "${tag}".`;
    }
  }
  return null;
}

/**
 * Stage 8 Memory service: three scopes (user / project / session), atomic JSON
 * persistence, JSONL audit trail (never records memory bodies), TTL retention
 * and per-scope capacity pruning, secret rejection and conflict revisions.
 */
export class MemoryService {
  private readonly dir: string;
  private readonly file: string;
  private readonly auditFile: string;
  private entries: MemoryEntry[] = [];
  private auditEntries: MemoryAuditEntry[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private settingsProvider: () => MemorySettings;
  private readonly now: () => number;

  constructor(
    dataDir: string,
    settingsProvider: () => MemorySettings = () => normalizeMemorySettings(),
    options: { now?: () => number } = {}
  ) {
    this.dir = path.join(dataDir, "memory");
    this.file = path.join(this.dir, "memory.json");
    this.auditFile = path.join(dataDir, "memory-audit.jsonl");
    this.settingsProvider = settingsProvider;
    this.now = options.now ?? (() => Date.now());
  }

  private get settings(): MemorySettings {
    return normalizeMemorySettings(this.settingsProvider());
  }

  async init(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await this.load();
    await this.loadAudit();
    await this.enqueue(async () => {
      await this.pruneInternal(this.now(), "expire");
    });
  }

  private async load(): Promise<void> {
    try {
      const raw = await fs.readFile(this.file, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      const top = memoryFileSchema.safeParse(parsed);
      if (!top.success) throw new Error("Invalid memory file schema");
      const valid: MemoryEntry[] = [];
      for (const item of top.data.entries) {
        const entry = memoryEntrySchema.safeParse(item);
        if (entry.success && isSafeMemoryKey(entry.data.key)) {
          valid.push(entry.data);
        }
      }
      this.entries = valid;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.entries = [];
        return;
      }
      // Quarantine unreadable/corrupt file so data is never silently overwritten.
      const quarantine = `${this.file}.corrupt-${Date.now()}`;
      await fs.rename(this.file, quarantine).catch(() => undefined);
      this.entries = [];
      await this.audit("clear", "user", {
        detail: "Memory store quarantined corrupt file on load"
      });
    }
  }

  private async loadAudit(): Promise<void> {
    try {
      const raw = await fs.readFile(this.auditFile, "utf8");
      const lines = raw.split(/\r?\n/).filter(Boolean);
      const parsed: MemoryAuditEntry[] = [];
      for (const line of lines.slice(-AUDIT_RING_SIZE)) {
        try {
          parsed.push(JSON.parse(line) as MemoryAuditEntry);
        } catch {
          // Skip partial trailing line.
        }
      }
      this.auditEntries = parsed;
    } catch {
      this.auditEntries = [];
    }
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work);
    this.chain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private async save(): Promise<void> {
    const tmp = `${this.file}.tmp`;
    const payload = JSON.stringify({ version: 1, entries: this.entries }, null, 2);
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, this.file);
  }

  private async audit(
    action: MemoryAuditAction,
    actor: "user" | "agent",
    fields: Omit<MemoryAuditEntry, "id" | "ts" | "action" | "actor"> = {}
  ): Promise<void> {
    const entry: MemoryAuditEntry = {
      id: randomUUID(),
      ts: this.now(),
      action,
      actor,
      // Never include memory content or secret candidates in audit metadata.
      ...fields
    };
    this.auditEntries.push(entry);
    if (this.auditEntries.length > AUDIT_RING_SIZE) {
      this.auditEntries = this.auditEntries.slice(-AUDIT_RING_SIZE);
    }
    try {
      await fs.appendFile(this.auditFile, `${JSON.stringify(entry)}\n`, {
        encoding: "utf8",
        mode: 0o600
      });
    } catch (error) {
      console.warn("[harness] failed to append memory audit entry", error);
    }
  }

  private sameBinding(
    a: MemoryEntry,
    scope: MemoryScope,
    ws: string | null,
    ss: string | null
  ): boolean {
    return a.scope === scope && a.workspaceId === ws && a.sessionId === ss;
  }

  /** User-facing listing (local loopback user); filters out expired entries by default. */
  list(filter: MemoryListFilter = {}, now = this.now()): MemoryEntry[] {
    const query = filter.query?.trim().toLowerCase();
    return this.entries
      .filter((entry) => !isMemoryExpired(entry, now))
      .filter((entry) => (filter.scope ? entry.scope === filter.scope : true))
      .filter((entry) =>
        filter.workspaceId !== undefined ? entry.workspaceId === filter.workspaceId : true
      )
      .filter((entry) =>
        filter.sessionId !== undefined ? entry.sessionId === filter.sessionId : true
      )
      .filter((entry) =>
        query
          ? `${entry.key}\n${entry.content}\n${entry.tags.join(" ")}`.toLowerCase().includes(query)
          : true
      )
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
      .map((entry) => structuredClone(entry));
  }

  /** Strict scope-bounded listing for agent context injection and memory_search. */
  listForScopeContext(ctx: { workspaceId: string; sessionId: string | null }): MemoryEntry[] {
    const now = this.now();
    return this.entries
      .filter((entry) => !isMemoryExpired(entry, now) && matchesScopeContext(entry, ctx))
      .map((entry) => structuredClone(entry));
  }

  get(id: string): MemoryEntry | undefined {
    const found = this.entries.find((entry) => entry.id === id);
    return found ? structuredClone(found) : undefined;
  }

  auditLog(limit = 100): MemoryAuditEntry[] {
    const capped = Math.min(Math.max(1, Math.floor(limit)), AUDIT_RING_SIZE);
    return this.auditEntries
      .slice(-capped)
      .reverse()
      .map((entry) => ({ ...entry }));
  }

  exportData(filter: MemoryListFilter = {}): {
    version: 1;
    exportedAt: number;
    settings: { retentionDays: number; sessionRetentionDays: number };
    entries: MemoryEntry[];
  } {
    return {
      version: 1,
      exportedAt: this.now(),
      settings: {
        retentionDays: this.settings.retentionDays,
        sessionRetentionDays: this.settings.sessionRetentionDays
      },
      entries: this.list(filter)
    };
  }

  async create(
    input: MemoryCreateInput
  ): Promise<{ entry: MemoryEntry; superseded: MemoryEntry | null }> {
    return this.enqueue(async () => {
      const key = input.key.trim();
      const content = input.content.trim();
      if (!isSafeMemoryKey(key)) {
        throw new HarnessError(
          "invalid_request",
          "Invalid memory key format (1-80 safe characters)."
        );
      }
      if (!content || content.length > MAX_CONTENT_CHARS) {
        throw new HarnessError(
          "invalid_request",
          `Memory content must be 1-${MAX_CONTENT_CHARS} characters.`
        );
      }
      const tags = (input.tags ?? []).map((tag) => tag.trim()).filter(Boolean);
      const tagError = tagIssues(tags);
      if (tagError) throw new HarnessError("invalid_request", tagError);

      try {
        if (input.actor === "agent") assertAgentWritableScope(input.scope);
        const binding = normalizeScopeBinding(input.scope, input.workspaceId, input.sessionId);
        // Secret check before any disk write or state mutation.
        assertNoMemorySecrets(key, "key");
        assertNoMemorySecrets(content, "content");
        for (const tag of tags) assertNoMemorySecrets(tag, "tag");

        const now = this.now();
        const settings = this.settings;
        const ttlMs =
          input.retentionDays !== undefined
            ? Math.max(0, input.retentionDays) * 24 * 60 * 60 * 1000
            : scopeRetentionMs(input.scope, settings);
        const expiresAt = ttlMs > 0 ? now + ttlMs : null;

        const existingIndex = this.entries.findIndex(
          (item) =>
            this.sameBinding(item, input.scope, binding.workspaceId, binding.sessionId) &&
            item.key === key &&
            !isMemoryExpired(item, now)
        );
        const existing = existingIndex >= 0 ? this.entries[existingIndex] : undefined;

        if (existing && input.actor === "agent" && existing.source === "user") {
          throw new HarnessError(
            "memory_scope_forbidden",
            "Agent cannot overwrite a user-created memory; choose a different key."
          );
        }

        const entry: MemoryEntry = {
          id: existing?.id ?? randomUUID(),
          scope: input.scope,
          key,
          content,
          workspaceId: binding.workspaceId,
          sessionId: binding.sessionId,
          source: existing?.source === "user" && input.actor === "user" ? "user" : input.source,
          trust: existing?.trust === "user" && input.actor === "user" ? "user" : input.trust,
          sourceTaskId: input.taskId ?? existing?.sourceTaskId ?? null,
          tags,
          importance: input.importance ?? existing?.importance ?? 3,
          pinned: input.pinned ?? existing?.pinned ?? false,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          expiresAt,
          revision: (existing?.revision ?? 0) + 1
        };

        if (existing) this.entries[existingIndex] = entry;
        else this.entries.push(entry);

        await this.pruneInternal(now, "prune");
        // Entry could only be removed by prune if pinned limits were exceeded (pinned are kept first).
        const survived = this.entries.some((item) => item.id === entry.id);
        if (!survived) this.entries.push(entry);
        await this.save();
        await this.audit(existing ? "conflict" : "create", input.actor, {
          entryId: entry.id,
          scope: entry.scope,
          key: entry.key,
          workspaceId: entry.workspaceId,
          sessionId: entry.sessionId,
          taskId: input.taskId ?? null,
          revision: entry.revision,
          ...(existing
            ? { detail: `Superseded previous revision ${existing.revision} with same scope+key` }
            : {})
        });
        return {
          entry: structuredClone(entry),
          superseded: existing ? structuredClone(existing) : null
        };
      } catch (error) {
        if (error instanceof HarnessError && error.code === "memory_secret_rejected") {
          await this.audit("secret_rejected", input.actor, {
            scope: input.scope,
            key,
            taskId: input.taskId ?? null,
            detail: "Rejected memory write containing secret-like content"
          });
        } else if (
          input.actor === "agent" &&
          error instanceof HarnessError &&
          error.code === "memory_scope_forbidden"
        ) {
          await this.audit("scope_denied", input.actor, {
            scope: input.scope,
            key,
            workspaceId: input.workspaceId ?? null,
            sessionId: input.sessionId ?? null,
            taskId: input.taskId ?? null,
            detail: "Rejected agent memory write by scope policy"
          });
        }
        throw error;
      }
    });
  }

  async update(
    id: string,
    patch: {
      content?: string;
      tags?: string[];
      importance?: number;
      pinned?: boolean;
      retentionDays?: number;
    },
    options: { expectedRevision?: number; actor?: "user" | "agent" } = {}
  ): Promise<MemoryEntry> {
    return this.enqueue(async () => {
      const index = this.entries.findIndex((entry) => entry.id === id);
      if (index < 0) throw new HarnessError("not_found", "Memory entry not found.");
      const current = index >= 0 ? this.entries[index] : undefined;
      if (!current) throw new HarnessError("not_found", "Memory entry not found.");
      if (options.expectedRevision !== undefined && current.revision !== options.expectedRevision) {
        throw new HarnessError(
          "task_invalid_state",
          "Memory entry was modified by another writer.",
          {
            details: { currentRevision: current.revision }
          }
        );
      }
      const content = (patch.content ?? current.content).trim();
      if (!content || content.length > MAX_CONTENT_CHARS) {
        throw new HarnessError(
          "invalid_request",
          `Memory content must be 1-${MAX_CONTENT_CHARS} characters.`
        );
      }
      const tags = (patch.tags ?? current.tags).map((tag) => tag.trim()).filter(Boolean);
      const tagError = tagIssues(tags);
      if (tagError) throw new HarnessError("invalid_request", tagError);
      assertNoMemorySecrets(content, "content");
      for (const tag of tags) assertNoMemorySecrets(tag, "tag");

      const actor = options.actor ?? "user";
      const now = this.now();
      let expiresAt = current.expiresAt;
      if (patch.retentionDays !== undefined) {
        expiresAt = patch.retentionDays > 0 ? now + patch.retentionDays * 86_400_000 : null;
      }
      const updated: MemoryEntry = {
        ...current,
        content,
        tags,
        importance: patch.importance ?? current.importance,
        pinned: patch.pinned ?? current.pinned,
        updatedAt: now,
        expiresAt,
        revision: current.revision + 1,
        trust: actor === "user" ? "user" : current.trust
      };
      this.entries[index] = updated;
      await this.save();
      await this.audit("update", actor, {
        entryId: id,
        scope: updated.scope,
        key: updated.key,
        revision: updated.revision
      });
      return structuredClone(updated);
    });
  }

  async delete(id: string, actor: "user" | "agent" = "user"): Promise<MemoryEntry> {
    return this.enqueue(async () => {
      const index = this.entries.findIndex((entry) => entry.id === id);
      if (index < 0) throw new HarnessError("not_found", "Memory entry not found.");
      const removed = index >= 0 ? this.entries[index] : undefined;
      if (!removed) throw new HarnessError("not_found", "Memory entry not found.");
      this.entries.splice(index, 1);
      await this.save();
      await this.audit("delete", actor, {
        entryId: removed.id,
        scope: removed.scope,
        key: removed.key,
        workspaceId: removed.workspaceId,
        sessionId: removed.sessionId
      });
      return structuredClone(removed);
    });
  }

  /** Deletes all matching entries (or everything when called with {}). Returns count deleted. */
  async clear(
    filter: { scope?: MemoryScope; workspaceId?: string; sessionId?: string } = {}
  ): Promise<number> {
    return this.enqueue(async () => {
      const matches = (entry: MemoryEntry): boolean => {
        if (filter.scope && entry.scope !== filter.scope) return false;
        if (filter.workspaceId !== undefined && entry.workspaceId !== filter.workspaceId)
          return false;
        if (filter.sessionId !== undefined && entry.sessionId !== filter.sessionId) return false;
        return true;
      };
      const removedCount = this.entries.filter(matches).length;
      this.entries = this.entries.filter((entry) => !matches(entry));
      await this.save();
      await this.audit("clear", "user", {
        ...(filter.scope ? { scope: filter.scope } : {}),
        ...(filter.workspaceId !== undefined ? { workspaceId: filter.workspaceId } : {}),
        ...(filter.sessionId !== undefined ? { sessionId: filter.sessionId } : {}),
        count: removedCount
      });
      return removedCount;
    });
  }

  async pruneExpired(): Promise<number> {
    return this.enqueue(() => this.pruneInternal(this.now(), "expire"));
  }

  private async pruneInternal(now: number, action: "prune" | "expire"): Promise<number> {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => !isMemoryExpired(entry, now));
    const expiredRemoved = before - this.entries.length;

    // Enforce per-binding maxEntriesPerScope (unpinned oldest pruned first).
    const groups = new Map<string, MemoryEntry[]>();
    for (const entry of this.entries) {
      const groupKey = `${entry.scope}\u0000${entry.workspaceId ?? ""}\u0000${entry.sessionId ?? ""}`;
      const list = groups.get(groupKey);
      if (list) list.push(entry);
      else groups.set(groupKey, [entry]);
    }
    const toDrop = new Set<string>();
    const cap = this.settings.maxEntriesPerScope;
    for (const group of groups.values()) {
      if (group.length <= cap) continue;
      const sorted = [...group].sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? 1 : -1;
        return a.updatedAt - b.updatedAt || a.createdAt - b.createdAt;
      });
      const dropCount = group.length - cap;
      for (const candidate of sorted.slice(0, dropCount)) toDrop.add(candidate.id);
    }
    if (toDrop.size > 0) {
      this.entries = this.entries.filter((entry) => !toDrop.has(entry.id));
    }
    const totalRemoved = expiredRemoved + toDrop.size;
    if (totalRemoved > 0) {
      await this.save();
      await this.audit(action, "user", { count: totalRemoved });
    }
    return totalRemoved;
  }
}
