/**
 * MCP tool args and results.
 *
 * The server's JSON Schema is checked with the protocol subset validator.
 * Keywords that validator does not implement are ignored, so a schema that
 * uses `$ref` is not treated as a closed check — those calls only have to
 * be a plain object. `assertSupportedSchema` is not used: it throws on
 * keywords real servers send.
 */

import { validate, type JsonSchema } from "@envoyhome/protocol";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function containsRef(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(containsRef);
  if ("$ref" in (value as Record<string, unknown>)) return true;
  return Object.values(value as Record<string, unknown>).some(containsRef);
}

function schemaAcceptsNull(schema: JsonSchema): boolean {
  if (schema.const === null) return true;
  if (schema.enum?.some((item) => item === null)) return true;
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes("null")) return true;
  if (schema.anyOf?.some(schemaAcceptsNull)) return true;
  if (schema.oneOf?.some(schemaAcceptsNull)) return true;
  return false;
}

/**
 * Optional properties are often sent as null. Drop those before the
 * schema check. A required null stays, and a schema that allows null stays.
 */
function omitOptionalNulls(schema: JsonSchema, value: unknown): unknown {
  const options = schema.anyOf ?? schema.oneOf;
  if (options && options.length > 0) {
    for (const option of options) {
      const relaxed = omitOptionalNulls(option, value);
      if (validate(option, relaxed).length === 0) return relaxed;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return schema.items ? value.map((item) => omitOptionalNulls(schema.items!, item)) : value;
  }
  if (!isRecord(value) || !schema.properties) return value;
  const required = new Set(schema.required ?? []);
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    const childSchema = schema.properties[key];
    if (
      child === null &&
      childSchema &&
      !required.has(key) &&
      !schemaAcceptsNull(childSchema)
    ) {
      continue;
    }
    out[key] = childSchema && child !== null ? omitOptionalNulls(childSchema, child) : child;
  }
  return out;
}

function issueText(schema: JsonSchema, value: unknown): string | undefined {
  const issues = validate(schema, omitOptionalNulls(schema, value));
  if (issues.length === 0) return undefined;
  return issues.map((issue) => `${issue.path} ${issue.message}`).join("; ");
}

export function mcpInputIssues(inputSchema: unknown, args: unknown): string | undefined {
  if (!isRecord(args)) return "args must be an object";
  if (!isRecord(inputSchema) || containsRef(inputSchema)) return undefined;
  return issueText(inputSchema as JsonSchema, args);
}

function contentIssue(content: unknown): string | undefined {
  if (!Array.isArray(content)) return "content must be an array";
  for (const [index, block] of content.entries()) {
    if (!isRecord(block) || typeof block.type !== "string") {
      return `content/${index} must be a typed block`;
    }
    if (block.type === "text" && typeof block.text !== "string") {
      return `content/${index} text block requires text`;
    }
    if (
      block.type === "image" &&
      (typeof block.data !== "string" || typeof block.mimeType !== "string")
    ) {
      return `content/${index} image block requires data and mimeType`;
    }
    if (block.type === "resource" && typeof block.uri !== "string") {
      return `content/${index} resource block requires uri`;
    }
  }
  return undefined;
}

/**
 * `raw` is the JSON string the session already returned from tools/call.
 * A bad result is reported after the call; the remote tool has already run.
 */
export function mcpOutputIssues(outputSchema: unknown, raw: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "output is not JSON";
  }
  if (!isRecord(parsed)) return "output is not a JSON object";
  if (parsed.content !== undefined) {
    const content = contentIssue(parsed.content);
    if (content) return content;
  }
  if (parsed.isError !== undefined && typeof parsed.isError !== "boolean") {
    return "isError must be a boolean";
  }
  if (parsed.isError === true) return undefined;
  if (
    parsed.structuredContent !== undefined &&
    isRecord(outputSchema) &&
    !containsRef(outputSchema)
  ) {
    return issueText(outputSchema as JsonSchema, parsed.structuredContent);
  }
  return undefined;
}
