const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  {
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replacement: "[redacted private key]"
  },
  { pattern: /\bsk-[A-Za-z0-9_-]{8,}/g, replacement: "[redacted]" },
  { pattern: /\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}/g, replacement: "[redacted]" },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: "[redacted]" },
  { pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g, replacement: "[redacted]" },
  { pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g, replacement: "[redacted]" },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    replacement: "[redacted jwt]"
  },
  { pattern: /\bBearer\s+[A-Za-z0-9._-]{8,}/gi, replacement: "Bearer [redacted]" },
  {
    pattern:
      /\b[A-Za-z0-9_-]*(?:api[_-]?key|access[_-]?key|account[_-]?key|token|secret|password|passwd)[A-Za-z0-9_-]*\s*[:=]\s*["']?[^\s"',]{8,}/gi,
    replacement: "[redacted]"
  },
  {
    pattern:
      /\b(?:https?|ftp|postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/[^\s:@/]+:[^\s@/]+@/gi,
    replacement: "[redacted connection string]@"
  }
];

/** Removes credential-looking substrings before audit records or errors are stored. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (current, { pattern, replacement }) => current.replace(pattern, replacement),
    text
  );
}
