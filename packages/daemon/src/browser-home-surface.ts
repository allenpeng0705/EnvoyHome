/**
 * Phase C — Household-owned browser surface vs envoy-harness Oasis execution.
 * Design §9.5g / §9.5g.3; see design_doc/agreed/Oasis-via-Envoy-Harness.md.
 */

/** Actions that MUST stay on Home `browser` (form cards, handoff, profiles). */
export const HOME_BROWSER_ONLY_ACTIONS = new Set([
  "propose_form",
  "apply_form",
  "propose_handoff",
]);

export function isHomeOnlyBrowserAction(action: unknown): boolean {
  return typeof action === "string" && HOME_BROWSER_ONLY_ACTIONS.has(action);
}

/** Harness tool names safe for read-only task children (no form cards, no Home `browser`). */
export const CHILD_HARNESS_BROWSER_READONLY = [
  "web_search",
  "web_extract",
  "oasis_native",
  "browser_snapshot",
  "browser_navigate",
  "browser_close",
] as const;

const CHILD_HARNESS_BROWSER_READONLY_SET = new Set<string>(CHILD_HARNESS_BROWSER_READONLY);

export function isChildHarnessBrowserReadonlyTool(name: string): boolean {
  return CHILD_HARNESS_BROWSER_READONLY_SET.has(name);
}

export function childOasisResearchEnabled(): boolean {
  const v = (process.env.ENVOYHOME_CHILD_OASIS_RESEARCH ?? "1").trim().toLowerCase();
  return v !== "0" && v !== "false" && v !== "off";
}

/** oasis_native actions permitted for helper_depth ≥ 1 (V-OASIS-H-5). */
export const CHILD_OASIS_NATIVE_READONLY_ACTIONS = new Set([
  "observe",
  "find",
  "open",
  "status",
  "launch",
]);

/**
 * Fail closed when a task child invokes harness browser tooling beyond read-only.
 * Home `browser` must never reach children (filtered earlier in harness-subagents).
 */
export function assertChildHarnessBrowserCall(input: {
  tool: string;
  args: Record<string, unknown>;
  helperDepth: number;
}): void {
  if (input.helperDepth < 1) return;
  if (input.tool !== "oasis_native") return;
  const action =
    typeof input.args.action === "string" ? input.args.action.trim().toLowerCase() : "";
  if (!action) return;
  if (CHILD_OASIS_NATIVE_READONLY_ACTIONS.has(action)) return;
  throw new Error(
    "envoyhome.tool_unavailable: child task oasis_native is read-only (observe/find/open only)",
  );
}

export function toolPolicyForHelperDepth(
  helperDepth: number,
  accountPolicy: "standard" | "restricted",
): "standard" | "restricted" {
  return helperDepth >= 1 ? "restricted" : accountPolicy;
}