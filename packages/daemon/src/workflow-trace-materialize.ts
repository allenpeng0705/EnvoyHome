// Design §7.2.2–§7.2.3 — attended Agent tool trace → validated account workflow YAML.

import { createHash } from "node:crypto";
import {
  compileWorkflowGraph,
  validateWorkflowYaml,
  workflowToYaml,
  type WorkflowDef,
  type WorkflowNode,
} from "@envoyhome/workflows";

export interface TracedToolStep {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  resultText?: string;
  /** Wall ms for tool execute (harness tool_result.durationMs). */
  durationMs?: number;
}

const AUTO_SAVE_SKIP = new Set([
  "ask_user",
  "session_plan",
  "schedule",
  "browser",
  "message",
  "task",
  "spawn_helper",
  "skill_propose",
  "skills_list",
  "skill_view",
]);

export const WORKFLOW_AUTO_SAVE_PHRASE =
  /\b(save (this )?as (a )?workflow|materialize (this )?workflow)\b/i;

function slugStepId(name: string, index: number): string {
  const base = name.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "").toLowerCase();
  return `${base || "tool"}_${index}`;
}

function pruneArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.length > 8000) {
      out[k] = v.slice(0, 8000) + "…[truncated]";
      continue;
    }
    out[k] = v;
  }
  return out;
}

function parseToolJson(text: string | undefined): Record<string, string> {
  if (!text?.trim()) return {};
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(j)) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        out[k] = String(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Optional single keyword when Owner explicitly materializes (§7.2.3). */
export function suggestWorkflowKeyword(userText: string, idHash8: string): string | undefined {
  const trimmed = userText.replace(/\s+/g, " ").trim();
  if (!trimmed) return undefined;
  if (WORKFLOW_AUTO_SAVE_PHRASE.test(trimmed)) {
    return `saved workflow ${idHash8}`;
  }
  const words = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 5);
  if (words.length === 0) return undefined;
  const phrase = words.join(" ").slice(0, 48);
  return `${phrase} ${idHash8}`;
}

/** Wire `args_from` when the next tool obviously consumes the prior JSON preview/uri. */
function argsFromForPair(
  prevId: string,
  prev: TracedToolStep,
  step: TracedToolStep,
): Record<string, string> | undefined {
  const fields = parseToolJson(prev.resultText);
  const from: Record<string, string> = {};
  const ref = (field: string) => `step.${prevId}.${field}`;

  if (step.name === "export_document") {
    if (fields.preview) from.markdown = ref("preview");
    else if (fields.uri) from.sourcePath = ref("uri");
  }
  if (step.name === "chart_table" || step.name === "render_table") {
    if (fields.preview) from.markdown = ref("preview");
    else if (fields.uri) from.sourcePath = ref("uri");
  }
  if (step.name === "sql_load" && fields.uri) {
    from.sourcePath = ref("uri");
  }
  if (step.name === "promote_knowledge" && fields.uri) {
    from.sourcePath = ref("uri");
  }
  if (step.name === "write_file" && fields.preview) {
    from.content = ref("preview");
  }

  return Object.keys(from).length > 0 ? from : undefined;
}

function dropArgsCoveredByArgsFrom(
  args: Record<string, unknown>,
  argsFrom: Record<string, string>,
): Record<string, unknown> {
  const next = { ...args };
  for (const key of Object.keys(argsFrom)) {
    delete next[key];
  }
  return next;
}

export function workflowYamlFromToolTrace(input: {
  steps: TracedToolStep[];
  userText: string;
  knownTools: Set<string>;
  /** Auto-save default 2; explicit putWorkflowFromTurn may use 1 (§7.2.3). */
  minEligible?: number;
  /** Owner-confirmed materialize only — never set on silent auto-save. */
  suggestKeyword?: boolean;
  yamlComment?: string;
}): { yaml: string; id: string } | null {
  const minEligible = input.minEligible ?? 2;
  const eligible = input.steps.filter(
    (s) =>
      s.ok &&
      !AUTO_SAVE_SKIP.has(s.name) &&
      input.knownTools.has(s.name) &&
      s.name.length > 0,
  );
  if (eligible.length < minEligible) return null;

  const hash = createHash("sha256")
    .update(eligible.map((s) => `${s.name}:${JSON.stringify(s.args)}`).join("|"))
    .digest("hex")
    .slice(0, 8);
  const id = `agent_trace_${hash}`;

  const nodes: WorkflowNode[] = [];
  for (let i = 0; i < eligible.length; i++) {
    const s = eligible[i]!;
    const nodeId = slugStepId(s.name, i);
    let args = pruneArgs(s.args);
    const node: WorkflowNode = {
      id: nodeId,
      type: "tool",
      name: s.name,
      args,
    };
    if (i > 0) {
      const prev = eligible[i - 1]!;
      const prevId = slugStepId(prev.name, i - 1);
      const argsFrom = argsFromForPair(prevId, prev, s);
      if (argsFrom) {
        node.args_from = argsFrom;
        args = dropArgsCoveredByArgsFrom(args, argsFrom);
        node.args = args;
      }
    }
    nodes.push(node);
  }

  const match: WorkflowDef["match"] = {};
  if (input.suggestKeyword === true) {
    const kw = suggestWorkflowKeyword(input.userText, hash);
    if (kw) match.keywords = [kw];
  }

  const def: WorkflowDef = compileWorkflowGraph({
    id,
    enabled: false,
    match,
    nodes,
    edges:
      nodes.length > 1
        ? nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id }))
        : [],
  });

  const header =
    input.yamlComment ??
    `# Saved from attended chat (Design §7.2.2). Review in Settings → Workflows before enabling.`;
  const yaml = [
    header,
    `# User request (truncated): ${input.userText.replace(/\s+/g, " ").slice(0, 120)}`,
    workflowToYaml(def).trimEnd(),
  ].join("\n");

  const checked = validateWorkflowYaml(yaml);
  if (!checked.ok || !checked.def) return null;
  return { yaml, id: checked.def.id };
}