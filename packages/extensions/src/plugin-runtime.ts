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
    try {
      new RegExp(field.pattern);
    } catch {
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
      try {
        if (!new RegExp(field.pattern).test(value)) {
          return `must match pattern ${field.pattern}`;
        }
      } catch {
        return "field pattern is invalid";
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
        try {
          if (!new RegExp(field.pattern).test(item)) {
            return `items must match pattern ${field.pattern}`;
          }
        } catch {
          return "field pattern is invalid";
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
