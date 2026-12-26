/**
 * Shared schema pieces for EnvoyHome tool contracts.
 *
 * Action lists are copied from the daemon catalogue (workflow-tools.ts).
 * harness-host cannot import the daemon.
 */

import { z } from "zod";

/** Keep in sync with BROWSER_ACTION_CHOICES. `apply_form` stays off this list. */
export const BROWSER_ACTIONS = [
  "navigate",
  "open",
  "back",
  "forward",
  "reload",
  "snapshot",
  "find",
  "diff",
  "resolve",
  "scroll",
  "act",
  "fill",
  "wait",
  "press",
  "screenshot",
  "screenshot_diff",
  "eval",
  "html",
  "print",
  "downloads",
  "text",
  "stroke",
  "stroke_batch",
  "tabs",
  "focus",
  "close",
  "start",
  "stop",
  "doctor",
  "status",
  "propose_form",
  "propose_handoff",
] as const;

/** Keep in sync with SCHEDULE_ACTION_CHOICES. */
export const SCHEDULE_ACTIONS = [
  "propose",
  "confirm",
  "list",
  "reschedule",
  "enable",
  "remove",
  "rename",
] as const;

/** Keep in sync with MESSAGE_ACTION_CHOICES. */
export const MESSAGE_ACTIONS = [
  "send",
  "notify",
  "reply",
  "react",
  "edit",
  "delete",
  "pin",
  "unpin",
] as const;

/** Keep in sync with EXPORT_FORMATS. */
export const EXPORT_FORMATS = [
  "docx",
  "xlsx",
  "csv",
  "pdf",
  "pptx",
  "md",
  "html",
  "rtf",
  "odt",
  "ods",
  "epub",
] as const;

/** Keep in sync with TABLE_TRANSFORM_OPS. */
export const TABLE_OPS = [
  "summarize",
  "normalize",
  "filter",
  "sort",
  "aggregate",
  "select_columns",
  "dedupe",
  "rename_columns",
  "top_n",
  "head",
  "tail",
  "pipeline",
] as const;

export const CHART_TYPES = ["bar", "line", "pie"] as const;

export interface HomeToolContract {
  parameters: z.ZodTypeAny;
  /** Schema for the string `dispatchTool` returns on success. */
  output: z.ZodTypeAny;
}

export const textOut = z.string();

function coreSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
  let current = schema;
  for (;;) {
    if (
      current instanceof z.ZodOptional ||
      current instanceof z.ZodDefault ||
      current instanceof z.ZodNullable
    ) {
      current = current._def.innerType;
      continue;
    }
    if (current instanceof z.ZodEffects) {
      current = current._def.schema;
      continue;
    }
    return current;
  }
}

function acceptsNull(schema: z.ZodTypeAny): boolean {
  let current = schema;
  for (;;) {
    if (current instanceof z.ZodNullable || current instanceof z.ZodNull) return true;
    if (current instanceof z.ZodAny || current instanceof z.ZodUnknown) return true;
    if (current instanceof z.ZodLiteral) return current.value === null;
    if (current instanceof z.ZodOptional || current instanceof z.ZodDefault) {
      current = current._def.innerType;
      continue;
    }
    if (current instanceof z.ZodEffects) {
      current = current._def.schema;
      continue;
    }
    if (current instanceof z.ZodUnion || current instanceof z.ZodDiscriminatedUnion) {
      return current.options.some((option: z.ZodTypeAny) => acceptsNull(option));
    }
    return false;
  }
}

/** Optional null means "unset". Nullable null is a value and stays. */
function nullIsOmission(schema: z.ZodTypeAny): boolean {
  let optional = false;
  let current = schema;
  for (;;) {
    if (current instanceof z.ZodOptional || current instanceof z.ZodDefault) {
      optional = true;
      current = current._def.innerType;
      continue;
    }
    if (current instanceof z.ZodEffects) {
      current = current._def.schema;
      continue;
    }
    return optional && !acceptsNull(current);
  }
}

/**
 * Same rule as the harness: a model often sends null for an optional
 * argument. Drop those keys before parse so the tool sees them as missing.
 * The original output string is kept when an output check passes.
 */
export function relaxOptionalNulls(value: unknown, schema: z.ZodTypeAny): unknown {
  if (value === null || value === undefined) return value;
  const core = coreSchema(schema);
  if (core instanceof z.ZodUnion || core instanceof z.ZodDiscriminatedUnion) {
    if (typeof value === "object") {
      for (const option of core.options as z.ZodTypeAny[]) {
        const relaxed = relaxOptionalNulls(value, option);
        if (option.safeParse(relaxed).success) return relaxed;
      }
    }
    return value;
  }
  if (Array.isArray(value) && core instanceof z.ZodArray) {
    return value.map((item) => relaxOptionalNulls(item, core.element));
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value) && core instanceof z.ZodObject) {
    const shape = core.shape as Record<string, z.ZodTypeAny>;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const field = shape[key];
      if (!field) {
        out[key] = child;
        continue;
      }
      if (child === null && nullIsOmission(field)) continue;
      out[key] = relaxOptionalNulls(child, field);
    }
    return out;
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value) && core instanceof z.ZodRecord) {
    const valueType = core._def.valueType as z.ZodTypeAny;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (child === null && nullIsOmission(valueType)) continue;
      out[key] = relaxOptionalNulls(child, valueType);
    }
    return out;
  }
  return value;
}

export const jsonValueOut = z.string().superRefine((value, ctx) => {
  try {
    JSON.parse(value);
  } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "output is not JSON" });
  }
});

export function jsonShape(shape: z.ZodTypeAny): z.ZodType<string> {
  return z.string().superRefine((value, ctx) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "output is not JSON" });
      return;
    }
    const result = shape.safeParse(relaxOptionalNulls(parsed, shape));
    if (!result.success) {
      for (const issue of result.error.issues) {
        const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${path}${issue.message}`,
        });
      }
    }
  });
}

export const jsonObjectOut = jsonShape(z.record(z.string(), z.unknown()));

export function obj(shape: z.ZodRawShape): z.ZodObject<z.ZodRawShape> {
  return z.object(shape).passthrough();
}

export const objectId = z.string().refine((value) => {
  const idx = value.indexOf(":");
  return idx > 0 && idx < value.length - 1;
}, "objectId must be channel:sourceId");

export const hasText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export const sourceOrMarkdown = (args: { markdown?: string; sourcePath?: string }): boolean =>
  hasText(args.markdown) || hasText(args.sourcePath);

export const empty = obj({});

/**
 * Enum that accepts the same spelling the daemon accepts: trim + lowercase.
 * `fallback` is used for an empty string. A missing key still needs `.default`
 * or `.optional` on the caller.
 */
export function lowerEnum<T extends readonly [string, ...string[]]>(
  values: T,
  fallback?: T[number],
) {
  return z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim().toLowerCase();
    if (trimmed.length === 0) return fallback ?? trimmed;
    return trimmed;
  }, z.enum(values));
}
