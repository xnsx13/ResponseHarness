import dns from "node:dns/promises";
import net from "node:net";
import { HarnessError, type McpNetworkPolicyConfig } from "@response-harness/core";

export type LookupAllFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export function bareHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

export function isLoopbackHostname(hostname: string): boolean {
  const host = bareHostname(hostname);
  if (host === "localhost" || host === "::1") return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const parts = host.split(".").map((part) => Number(part));
    return (
      parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) && parts[0] === 127
    );
  }
  return false;
}

function parseIpv4Bytes(address: string): number[] | null {
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(address)) return null;
  const parts = address.split(".").map((part) => Number(part));
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return null;
  }
  return parts;
}

function parseIpv6Groups(address: string): number[] | null {
  const clean = bareHostname(address).split("%")[0] ?? "";
  if (clean === "" || !clean.includes(":")) return null;
  const doubleIndex = clean.indexOf("::");
  if (doubleIndex !== -1 && clean.indexOf("::", doubleIndex + 2) !== -1) return null;

  const toGroups = (part: string): number[] | null => {
    if (part === "") return [];
    const tokens = part.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i] ?? "";
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Bytes(token);
        if (!v4) return null;
        groups.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
        groups.push(Number.parseInt(token, 16));
      }
    }
    return groups;
  };

  if (doubleIndex === -1) {
    const groups = toGroups(clean);
    return groups && groups.length === 8 ? groups : null;
  }
  const left = toGroups(clean.slice(0, doubleIndex));
  const right = toGroups(clean.slice(doubleIndex + 2));
  if (!left || !right || left.length + right.length >= 8) return null;
  const zeros = new Array<number>(8 - left.length - right.length).fill(0);
  return [...left, ...zeros, ...right];
}

export type IpCategory = "loopback" | "public" | "private" | "forbidden";

export function classifyIpAddress(address: string): { category: IpCategory; reason?: string } {
  const bare = bareHostname(address);
  const v4 = parseIpv4Bytes(bare);
  if (v4) {
    const a = v4[0] ?? 0;
    const b = v4[1] ?? 0;
    if (a === 127) return { category: "loopback" };
    if (a === 0)
      return { category: "forbidden", reason: "unspecified/local source block 0.0.0.0/8" };
    if (a === 169 && b === 254) {
      return {
        category: "forbidden",
        reason: "link-local and cloud metadata range 169.254.0.0/16"
      };
    }
    if (a !== undefined && a >= 224 && a <= 239) {
      return { category: "forbidden", reason: "multicast range 224.0.0.0/4" };
    }
    if (a === 255 && b === 255 && v4[2] === 255 && v4[3] === 255) {
      return { category: "forbidden", reason: "broadcast address 255.255.255.255" };
    }
    if (
      a === 10 ||
      (a === 172 && b !== undefined && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b !== undefined && b >= 64 && b <= 127)
    ) {
      return {
        category: "private",
        reason: "private/CGNAT IPv4 range (network.allowPrivate required)"
      };
    }
    return { category: "public" };
  }

  const groups = parseIpv6Groups(bare);
  if (!groups) return { category: "forbidden", reason: `unrecognized IP address "${bare}"` };
  // IPv4-mapped IPv6 (::ffff:a.b.c.d) inherits IPv4 policy so mapped metadata cannot bypass checks.
  const mappedPrefix =
    groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;
  if (mappedPrefix && groups[5] === 0xffff) {
    const g6 = groups[6] ?? 0;
    const g7 = groups[7] ?? 0;
    return classifyIpAddress(`${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`);
  }
  if (groups.every((group, index) => (index === 7 ? group === 1 : group === 0))) {
    return { category: "loopback" };
  }
  if (groups.every((group) => group === 0)) {
    return { category: "forbidden", reason: "unspecified IPv6 address ::" };
  }
  if (
    groups[0] === 0xfd00 &&
    groups[1] === 0x0ec2 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0 &&
    groups[7] === 0x0254
  ) {
    return { category: "forbidden", reason: "cloud metadata address fd00:ec2::254" };
  }
  const first = groups[0] ?? 0;
  if (first >= 0xfe80 && first <= 0xfebf) {
    return { category: "forbidden", reason: "link-local IPv6 range fe80::/10" };
  }
  if (first >= 0xff00 && first <= 0xffff) {
    return { category: "forbidden", reason: "multicast IPv6 range ff00::/8" };
  }
  if (first >= 0xfc00 && first <= 0xfdff) {
    return {
      category: "private",
      reason: "private ULA IPv6 range fc00::/7 (network.allowPrivate required)"
    };
  }
  return { category: "public" };
}

export function assertIpAllowed(address: string, policy: McpNetworkPolicyConfig | undefined): void {
  const result = classifyIpAddress(address);
  if (result.category === "forbidden") {
    throw new HarnessError(
      "config_invalid",
      `MCP network policy blocks address "${bareHostname(address)}": ${result.reason}.`
    );
  }
  if (result.category === "private" && policy?.allowPrivate !== true) {
    throw new HarnessError(
      "config_invalid",
      `MCP network policy blocks private address "${bareHostname(address)}" unless network.allowPrivate=true.`
    );
  }
}

export function matchesAllowedHosts(
  hostname: string,
  policy: McpNetworkPolicyConfig | undefined
): boolean {
  const hosts = policy?.allowedHosts;
  if (!hosts || hosts.length === 0) return true;
  const host = bareHostname(hostname);
  return hosts.some((entry) => {
    const rule = entry.trim().toLowerCase();
    if (rule.startsWith("*.")) {
      const suffix = rule.slice(1);
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return host === rule;
  });
}

/** Static URL policy check (no DNS); safe to run during Zod/store config validation. */
export function assertMcpUrlPolicy(rawUrl: string, policy?: McpNetworkPolicyConfig): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new HarnessError("config_invalid", "MCP server url must be a valid absolute URL.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new HarnessError("config_invalid", "MCP server url must not embed username or password.");
  }
  const host = bareHostname(url.hostname);
  if (host === "") throw new HarnessError("config_invalid", "MCP server url must include a host.");

  if (url.protocol === "http:") {
    if (!isLoopbackHostname(host)) {
      throw new HarnessError(
        "config_invalid",
        `MCP url must use https: for non-loopback hosts (got http: host "${host}").`
      );
    }
  } else if (url.protocol !== "https:") {
    throw new HarnessError(
      "config_invalid",
      "MCP url must use the http: (loopback) or https: scheme."
    );
  }

  if (!matchesAllowedHosts(host, policy)) {
    throw new HarnessError(
      "config_invalid",
      `MCP host "${host}" is not in this server's network.allowedHosts.`
    );
  }
  if (net.isIP(host) !== 0) assertIpAllowed(host, policy);
  return url;
}

/** Resolves a hostname once and validates every returned IP; returns the vetted addresses. */
export async function resolveMcpTargetAddresses(
  rawUrl: string,
  policy: McpNetworkPolicyConfig | undefined,
  lookupFn?: LookupAllFn
): Promise<string[]> {
  const url = assertMcpUrlPolicy(rawUrl, policy);
  const host = bareHostname(url.hostname);
  if (net.isIP(host) !== 0) {
    assertIpAllowed(host, policy);
    return [host];
  }
  let records: Array<{ address: string }>;
  try {
    records = lookupFn
      ? await lookupFn(host)
      : await dns.lookup(host, { all: true, verbatim: true });
  } catch (error) {
    throw new HarnessError(
      "config_invalid",
      `DNS resolution failed for MCP host "${host}": ${error instanceof Error ? error.message : "unknown error"}.`
    );
  }
  if (records.length === 0) {
    throw new HarnessError("config_invalid", `DNS resolution returned no addresses for "${host}".`);
  }
  const addresses: string[] = [];
  for (const record of records) {
    assertIpAllowed(record.address, policy);
    if (!addresses.includes(record.address)) addresses.push(record.address);
  }
  return addresses;
}

/** Builds a net.LookupFunction pinned to pre-vetted addresses (prevents DNS rebinding TOCTOU). */
export function createPinnedLookup(addresses: readonly string[]): net.LookupFunction {
  if (addresses.length === 0) {
    throw new HarnessError("internal", "Pinned lookup requires at least one vetted address.");
  }
  const pool = [...addresses];
  return ((hostname: string, options: unknown, callback: unknown) => {
    void hostname;
    const cb = callback as (...args: unknown[]) => void;
    const opts =
      typeof options === "object" && options !== null
        ? (options as { family?: number; all?: boolean })
        : { family: typeof options === "number" ? options : 0 };
    let candidates = pool.filter((ip) => net.isIP(ip) === (opts.family === 6 ? 6 : 4));
    if (opts.family !== 4 && opts.family !== 6) candidates = pool;
    if (candidates.length === 0) candidates = pool;
    if (opts.all) {
      cb(
        null,
        candidates.map((address) => ({ address, family: net.isIP(address) }))
      );
      return;
    }
    const first = candidates[0] as string;
    cb(null, first, net.isIP(first));
  }) as net.LookupFunction;
}

/** Ensures an SSE endpoint or redirect target stays on the exact same origin. */
export function resolveSameOriginUrl(baseUrl: string, candidate: string): string {
  const base = new URL(baseUrl);
  let next: URL;
  try {
    next = new URL(candidate, base);
  } catch {
    throw new HarnessError("tool_failed", "MCP server provided an invalid endpoint/redirect URL.");
  }
  if (next.origin !== base.origin) {
    throw new HarnessError(
      "tool_denied",
      `MCP cross-origin redirect or endpoint "${next.origin}" is not allowed (expected "${base.origin}").`
    );
  }
  if (next.username !== "" || next.password !== "") {
    throw new HarnessError("tool_denied", "MCP endpoint/redirect must not embed credentials.");
  }
  return next.toString();
}

export function sanitizeUrlForAudit(rawUrl: string | undefined): string {
  if (!rawUrl) return "";
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "<invalid-url>";
  }
}
