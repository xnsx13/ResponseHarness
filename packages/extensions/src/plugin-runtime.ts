import type { PluginConfigField, PluginConfigValue } from "@response-harness/core";

export type PluginConfigValidationResult =
  { ok: true; values: Record<string, PluginConfigValue> } | { ok: false; message: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneConfigValue(value: PluginConfigValue): PluginConfigValue {
  return Array.isArray(value) ? [...value] : value;
}

function formatOptions(options: readonly string[]): string {
  return options.map((option) => JSON.stringify(option)).join(", ");
}

const MAX_PATTERN_QUANTIFIERS = 32;
const PATTERN_CACHE_LIMIT = 256;
const patternCache = new Map<string, RegExp>();

interface AtomInfo {
  kind: "atom" | "group";
  quantified: boolean;
  hasQuantifier?: boolean;
  hasAlternation?: boolean;
}

/**
 * Static ReDoS guard for declarative config patterns. Allows linear-time
 * constructs (literals, classes, groups with a fixed body, bounded or unbounded
 * single quantifiers separated by required non-quantified atoms) and rejects
 * nested quantifiers, quantified alternation groups, adjacent quantifiers,
 * backreferences and lookarounds.
 */
export function pluginPatternSafetyError(pattern: string): string | null {
  if (pattern.length === 0) return "pattern cannot be empty";
  if (pattern.length > 200) return "pattern exceeds 200 characters";
  let quantifierCount = 0;

  const parseSequence = (
    start: number,
    inGroup: boolean
  ):
    | { ok: true; index: number; hasQuantifier: boolean; hasAlternation: boolean }
    | { ok: false; message: string } => {
    let index = start;
    let hasQuantifier = false;
    let hasAlternation = false;
    let lastAtom: AtomInfo | null = null;
    let unseparatedQuantifier = false;
    let plainAtomPending = false;

    const beforePlainAtom = () => {
      if (plainAtomPending) unseparatedQuantifier = false;
      plainAtomPending = true;
    };

    while (index < pattern.length) {
      const ch = pattern[index];
      if (ch === "\\") {
        const next = pattern[index + 1];
        if (next === undefined) return { ok: false, message: "dangling escape" };
        if ((next >= "1" && next <= "9") || (next === "k" && pattern[index + 2] === "<")) {
          return { ok: false, message: "backreferences are not allowed" };
        }
        beforePlainAtom();
        index += 2;
        lastAtom = { kind: "atom", quantified: false };
        continue;
      }
      if (ch === "[") {
        beforePlainAtom();
        index += 1;
        if (pattern[index] === "^") index += 1;
        if (pattern[index] === "]") index += 1;
        let closed = false;
        while (index < pattern.length) {
          if (pattern[index] === "\\") {
            index += 2;
            continue;
          }
          if (pattern[index] === "]") {
            index += 1;
            closed = true;
            break;
          }
          index += 1;
        }
        if (!closed) return { ok: false, message: "unclosed character class" };
        lastAtom = { kind: "atom", quantified: false };
        continue;
      }
      if (ch === "(") {
        if (pattern[index + 1] === "?" && pattern[index + 2] !== ":") {
          return {
            ok: false,
            message: "lookaround, named capture or inline-flag groups are not allowed"
          };
        }
        beforePlainAtom();
        const inner = parseSequence(pattern[index + 1] === "?" ? index + 3 : index + 1, true);
        if (!inner.ok) return inner;
        hasQuantifier ||= inner.hasQuantifier;
        index = inner.index + 1;
        lastAtom = {
          kind: "group",
          quantified: false,
          hasQuantifier: inner.hasQuantifier,
          hasAlternation: inner.hasAlternation
        };
        continue;
      }
      if (ch === ")") {
        if (!inGroup) return { ok: false, message: "unbalanced parentheses" };
        return { ok: true, index, hasQuantifier, hasAlternation };
      }
      if (ch === "|") {
        hasAlternation = true;
        lastAtom = null;
        unseparatedQuantifier = false;
        plainAtomPending = false;
        index += 1;
        continue;
      }
      if (ch === "^" || ch === "$") {
        lastAtom = null;
        unseparatedQuantifier = false;
        plainAtomPending = false;
        index += 1;
        continue;
      }

      let quantifierEnd = -1;
      let exactFixedCount = false;
      if (ch === "*" || ch === "+" || ch === "?") {
        quantifierEnd = index + 1;
      } else if (ch === "{") {
        const brace = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(index));
        if (brace) {
          quantifierEnd = index + brace[0].length;
          const min = Number(brace[1]);
          const max = brace[2] ? Number(brace[2]) : undefined;
          if (!Number.isSafeInteger(min) || (max !== undefined && max < min)) {
            return { ok: false, message: "invalid quantifier bounds" };
          }
          exactFixedCount = brace[2] === undefined;
        }
      }

      if (quantifierEnd === -1) {
        beforePlainAtom();
        lastAtom = { kind: "atom", quantified: false };
        index += 1;
        continue;
      }

      if (lastAtom === null || lastAtom.quantified || unseparatedQuantifier) {
        return {
          ok: false,
          message: "adjacent quantified atoms without a separating required literal are not allowed"
        };
      }
      if (lastAtom.kind === "group" && (lastAtom.hasQuantifier || lastAtom.hasAlternation)) {
        return {
          ok: false,
          message:
            "quantified groups may not contain inner quantifiers or alternation (use character classes)"
        };
      }
      quantifierCount += 1;
      if (quantifierCount > MAX_PATTERN_QUANTIFIERS) {
        return { ok: false, message: `at most ${MAX_PATTERN_QUANTIFIERS} quantifiers allowed` };
      }
      index = quantifierEnd;
      if (pattern[index] === "?") index += 1; // lazy modifier belongs to this quantifier
      hasQuantifier = true;
      lastAtom.quantified = true;
      plainAtomPending = false;
      unseparatedQuantifier = !exactFixedCount;
    }
    if (inGroup) return { ok: false, message: "unbalanced parentheses" };
    return { ok: true, index, hasQuantifier, hasAlternation };
  };

  const parsed = parseSequence(0, false);
  return parsed.ok ? null : parsed.message;
}

function compileSafePluginPattern(pattern: string): RegExp | null {
  if (pluginPatternSafetyError(pattern) !== null) return null;
  const cached = patternCache.get(pattern);
  if (cached) return cached;
  try {
    const compiled = new RegExp(pattern);
    if (patternCache.size >= PATTERN_CACHE_LIMIT) {
      const oldest = patternCache.keys().next().value;
      if (oldest !== undefined) patternCache.delete(oldest);
    }
    patternCache.set(pattern, compiled);
    return compiled;
  } catch {
    return null;
  }
}

/** Validates a single configuration field's metadata and optional default. */
export function validatePluginConfigField(field: PluginConfigField): string | null {
  if (field.options !== undefined && field.type !== "string" && field.type !== "string-list") {
    return `Config field "${field.key}" options are only supported for string types.`;
  }
  if (field.options !== undefined) {
    if (new Set(field.options).size !== field.options.length) {
      return `Config field "${field.key}" has duplicate options.`;
    }
  }
  if ((field.min !== undefined || field.max !== undefined) && field.type !== "number") {
    return `Config field "${field.key}" min/max are only supported for number fields.`;
  }
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) {
    return `Config field "${field.key}" has min greater than max.`;
  }
  if (
    (field.maxLength !== undefined || field.pattern !== undefined) &&
    field.type !== "string" &&
    field.type !== "string-list"
  ) {
    return `Config field "${field.key}" maxLength/pattern are only supported for string types.`;
  }
  if (field.pattern !== undefined) {
    const safetyError = pluginPatternSafetyError(field.pattern);
    if (safetyError !== null) {
      return `Config field "${field.key}" pattern is not allowed: ${safetyError}.`;
    }
    if (compileSafePluginPattern(field.pattern) === null) {
      return `Config field "${field.key}" has an invalid pattern.`;
    }
  }
  if (field.default !== undefined) {
    const error = validatePluginConfigValue(field, field.default);
    if (error) return `Config field "${field.key}" default is invalid: ${error}`;
  }
  return null;
}

/** Validates the full config declaration, including duplicate keys and defaults. */
export function validatePluginConfigSchema(fields: readonly PluginConfigField[]): string | null {
  const keys = new Set<string>();
  for (const field of fields) {
    if (keys.has(field.key)) {
      return `Duplicate config field key "${field.key}".`;
    }
    keys.add(field.key);
    const error = validatePluginConfigField(field);
    if (error) return error;
  }
  return null;
}

/** Validates one configuration value against its declared field metadata. */
export function validatePluginConfigValue(field: PluginConfigField, value: unknown): string | null {
  if (field.type === "string") {
    if (typeof value !== "string") return "must be a string";
    const maxLength = field.maxLength ?? 4000;
    if (value.length > maxLength) return `must be at most ${maxLength} characters`;
    if (field.pattern !== undefined) {
      const regex = compileSafePluginPattern(field.pattern);
      if (!regex) return "field pattern is invalid or unsafe";
      if (!regex.test(value)) {
        return `must match pattern ${field.pattern}`;
      }
    }
    if (field.options !== undefined && !field.options.includes(value)) {
      return `must be one of ${formatOptions(field.options)}`;
    }
    return null;
  }
  if (field.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return "must be a finite number";
    }
    if (field.min !== undefined && value < field.min) {
      return `must be greater than or equal to ${field.min}`;
    }
    if (field.max !== undefined && value > field.max) {
      return `must be less than or equal to ${field.max}`;
    }
    return null;
  }
  if (field.type === "boolean") {
    return typeof value === "boolean" ? null : "must be a boolean";
  }
  if (field.type === "string-list") {
    if (!Array.isArray(value)) return "must be a list of strings";
    if (value.length > 50) return "must have at most 50 items";
    const maxLength = field.maxLength ?? 200;
    for (const item of value) {
      if (typeof item !== "string") return "must contain only strings";
      if (item.length > maxLength) {
        return `items must be at most ${maxLength} characters`;
      }
      if (field.pattern !== undefined) {
        const regex = compileSafePluginPattern(field.pattern);
        if (!regex) return "field pattern is invalid or unsafe";
        if (!regex.test(item)) {
          return `items must match pattern ${field.pattern}`;
        }
      }
      if (field.options !== undefined && !field.options.includes(item)) {
        return `items must be one of ${formatOptions(field.options)}`;
      }
    }
    return null;
  }
  return "has an unsupported field type";
}

/**
 * Merges stored values with declared defaults and validates the effective
 * configuration. With requireRequired=false, missing required fields are
 * tolerated for discovery/editing but still reported by the caller on enable.
 */
export function validatePluginConfigValues(
  fields: readonly PluginConfigField[],
  raw: unknown,
  options: { requireRequired?: boolean } = {}
): PluginConfigValidationResult {
  if (!isPlainRecord(raw)) {
    return { ok: false, message: "Plugin configuration must be a JSON object." };
  }
  const known = new Map(fields.map((field) => [field.key, field]));
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) {
      return { ok: false, message: `Unknown configuration field "${key}".` };
    }
  }
  const requireRequired = options.requireRequired !== false;
  const values: Record<string, PluginConfigValue> = {};
  for (const field of fields) {
    const hasStored = Object.prototype.hasOwnProperty.call(raw, field.key);
    const stored = hasStored ? raw[field.key] : undefined;
    if (hasStored && stored !== undefined) {
      const error = validatePluginConfigValue(field, stored);
      if (error) {
        return { ok: false, message: `Config field "${field.key}" ${error}.` };
      }
      values[field.key] = cloneConfigValue(stored as PluginConfigValue);
      continue;
    }
    if (field.default !== undefined) {
      values[field.key] = cloneConfigValue(field.default);
      continue;
    }
    if (field.required && requireRequired) {
      return { ok: false, message: `Config field "${field.key}" is required.` };
    }
  }
  return { ok: true, values };
}

/** Returns effective values (defaults + stored overrides), failing if invalid. */
export function resolvePluginConfig(
  fields: readonly PluginConfigField[],
  stored: unknown
): PluginConfigValidationResult {
  return validatePluginConfigValues(fields, stored, { requireRequired: true });
}

function stringifyConfigValue(value: PluginConfigValue): string {
  return Array.isArray(value) ? value.join(", ") : String(value);
}

/** Renders declarative {{config.key}} and optional {{input}} placeholders. */
export function renderPluginTemplate(
  template: string,
  config: Record<string, PluginConfigValue>,
  input?: string
): string {
  let rendered = template.replace(
    /\{\{\s*config\.([a-zA-Z][a-zA-Z0-9._-]*)\s*\}\}/g,
    (_match, key: string) => {
      const value = config[key];
      return value === undefined ? "" : stringifyConfigValue(value);
    }
  );
  if (input !== undefined) {
    rendered = rendered.replace(/\{\{\s*input\s*\}\}/g, input);
  }
  return rendered;
}

/** Extracts config keys referenced by a declarative template. */
export function templateConfigReferences(template: string): string[] {
  const keys: string[] = [];
  for (const match of template.matchAll(/\{\{\s*config\.([a-zA-Z][a-zA-Z0-9._-]*)\s*\}\}/g)) {
    if (match[1] !== undefined) keys.push(match[1]);
  }
  return keys;
}
