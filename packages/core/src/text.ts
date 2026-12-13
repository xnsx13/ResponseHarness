/** Truncates UTF-8 text to a byte budget without splitting multi-byte characters. */
export function truncateBytes(
  text: string,
  maxBytes: number
): { text: string; truncated: boolean } {
  const buffer = Buffer.from(text, "utf8");
  if (buffer.byteLength <= maxBytes) return { text, truncated: false };
  const kept = buffer.subarray(0, Math.max(0, maxBytes)).toString("utf8");
  const dropped = buffer.byteLength - Buffer.byteLength(kept, "utf8");
  return { text: `${kept}\n…[truncated ${dropped} bytes]`, truncated: true };
}

export function truncateChars(
  text: string,
  maxChars: number
): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: `${text.slice(0, maxChars)}…[truncated]`, truncated: true };
}

/** Single-line preview used for audit records and UI summaries. */
export function summarize(text: string, maxChars = 300): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return truncateChars(collapsed, maxChars).text;
}
