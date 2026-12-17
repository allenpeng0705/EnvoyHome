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
  "snapshot",
  "act",
  "wait",
  "press",
  "screenshot",
  "text",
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
    const result = shape.safeParse(parsed);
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
