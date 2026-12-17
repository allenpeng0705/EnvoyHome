/**
 * Input and output contracts for every EnvoyHome tool.
 *
 * `dispatchTool` is the choke point for chat, workflows, and schedules.
 * The harness registry checks the same schemas again when a turn goes
 * through it; direct dispatch does not, so the check has to live here too.
 *
 * Output is inspected after the tool has already run. A mismatch becomes
 * an error result. It does not undo a write.
 */

import { z } from "zod";

import { HOME_CONTRACTS } from "./tool-contract-home.js";
import { SANDBOX_CONTRACTS } from "./tool-contract-sandbox.js";
import {
  type HomeToolContract,
  empty,
  jsonObjectOut,
  textOut,
  relaxOptionalNulls,
} from "./tool-contract-shape.js";

export type { HomeToolContract };

/** Same three classes the harness records on `meta.failure`. */
export type HomeToolFailureCode = "invalid_arguments" | "invalid_output" | "execution";

export type HomeToolRefusal = {
  ok: false;
  reason: string;
  code: HomeToolFailureCode;
  ran: boolean;
};

/**
 * A dispatch failure the agent loop can hand to the model. Workflows
 * stop on `invalid_arguments` and do not repeat `invalid_output`.
 */
export class ToolRefusal extends Error {
  readonly code?: HomeToolFailureCode;
  readonly ran: boolean;

  constructor(reason: string, code?: HomeToolFailureCode, ran = false) {
    super(reason);
    this.name = "ToolRefusal";
    this.ran = ran;
    if (code !== undefined) this.code = code;
  }
}

export function throwToolRefusal(result: {
  reason: string;
  code?: HomeToolFailureCode;
  ran?: boolean;
}): never {
  throw new ToolRefusal(result.reason, result.code, result.ran === true);
}

const skillPack: HomeToolContract = { parameters: empty, output: textOut };
const mcpLoose: HomeToolContract = {
  parameters: z.record(z.string(), z.unknown()),
  output: jsonObjectOut,
};

const CONTRACTS: Record<string, HomeToolContract> = {
  ...SANDBOX_CONTRACTS,
  ...HOME_CONTRACTS,
};

export function homeToolContract(name: string): HomeToolContract | undefined {
  if (name.startsWith("skill:") && name.length > "skill:".length) return skillPack;
  if (name.startsWith("mcp__")) return mcpLoose;
  return CONTRACTS[name];
}

export function checkHomeToolArgs(
  name: string,
  args: unknown,
): { ok: true; args: Record<string, unknown> } | HomeToolRefusal {
  const contract = homeToolContract(name);
  const value =
    args === undefined
      ? {}
      : contract
        ? relaxOptionalNulls(args, contract.parameters)
        : args;
  if (!contract) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return { ok: true, args: value as Record<string, unknown> };
    }
    return refuse(`${name} args must be an object`);
  }
  const parsed = contract.parameters.safeParse(value);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "";
        return path ? `${path}: ${issue.message}` : issue.message;
      })
      .join("; ");
    return refuse(message);
  }
  const data = parsed.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return refuse(`${name} args must be an object`);
  }
  return { ok: true, args: data as Record<string, unknown> };
}

function refuse(message: string): HomeToolRefusal {
  return {
    ok: false,
    reason: `envoyhome.bad_params: ${message}`,
    code: "invalid_arguments",
    ran: false,
  };
}

export function acceptHomeToolOutput(
  name: string,
  output: string,
): { ok: true; output: string } | HomeToolRefusal {
  const contract = homeToolContract(name);
  const schema = contract?.output ?? textOut;
  const parsed = schema.safeParse(output);
  if (parsed.success) return { ok: true, output };
  const message = parsed.error.issues.map((issue) => issue.message).join("; ");
  return {
    ok: false,
    reason: `invalid output from ${name}: ${message}`,
    code: "invalid_output",
    ran: true,
  };
}

function unwrap(schema: z.ZodTypeAny): z.ZodTypeAny {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault) {
    return unwrap(schema._def.innerType);
  }
  if (schema instanceof z.ZodEffects) return unwrap(schema._def.schema);
  return schema;
}

/** JSON Schema for the model catalogue. Unknown keys stay allowed. */
export function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const inner = unwrap(schema);
  if (inner instanceof z.ZodObject) {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [key, value] of Object.entries(inner.shape)) {
      const field = value as z.ZodTypeAny;
      properties[key] = zodToJsonSchema(field);
      if (!(field instanceof z.ZodOptional) && !(field instanceof z.ZodDefault)) {
        required.push(key);
      }
    }
    return {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: true,
    };
  }
  if (inner instanceof z.ZodString) return { type: "string" };
  if (inner instanceof z.ZodNumber) return { type: "number" };
  if (inner instanceof z.ZodBoolean) return { type: "boolean" };
  if (inner instanceof z.ZodEnum) return { type: "string", enum: inner.options };
  if (inner instanceof z.ZodLiteral) return { const: inner.value };
  if (inner instanceof z.ZodArray) return { type: "array", items: zodToJsonSchema(inner.element) };
  if (inner instanceof z.ZodRecord) return { type: "object", additionalProperties: true };
  if (inner instanceof z.ZodUnion) {
    return { anyOf: inner.options.map((option: z.ZodTypeAny) => zodToJsonSchema(option)) };
  }
  return { type: "object", additionalProperties: true };
}

export function homeToolParameters(name: string): Record<string, unknown> | undefined {
  const contract = homeToolContract(name);
  if (!contract) return undefined;
  return zodToJsonSchema(contract.parameters);
}
