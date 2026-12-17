// Daemon-owned approval gate surface exposed to harnesses (Design §4.4, §6.1).

import {
  ApprovalStore,
  approvalSummaryForRequest,
  toolArgsDigest,
  type PendingApproval,
  type RiskTier,
} from "./approvals.js";
import type { TurnOrigin } from "./context.js";
import {
  execPolicyAllows,
  requiresAttendedApproval,
  restrictedDeniesTool,
  toolSpec,
  unattendedRequiresGrant,
  type PolicySnapshot,
  type ToolPolicyPreset,
} from "./policy.js";

export type ApprovalDecision = "allowed" | "denied" | "pending";

export interface ToolDispatchRequest {
  accountId: string;
  agentId: string;
  turnId: string;
  tool: string;
  args: unknown;
  summary?: string;
  objectId?: string;
  desiredState?: string;
}

export interface ApprovalSinkDeps {
  store: ApprovalStore;
  policy: PolicySnapshot;
  toolPolicy: ToolPolicyPreset;
  onApprovalNeeded?: (row: PendingApproval) => void;
  /** Attended: resolve when home.answerApproval completes. */
  waitForAnswer?: (approvalId: string) => Promise<"allow" | "deny">;
  /**
   * Design §7.4 — proposal already armed in this chat session (auto-arm / card / NL yes).
   */
  scheduleConfirmSkipAsk?: (proposalId: string) => boolean | Promise<boolean>;
  /**
   * Design §7.4 — NL mutation just ran; matching `schedule` tool args skip ask briefly.
   */
  scheduleMutationSkipAsk?: (
    args: Record<string, unknown>,
  ) => boolean | Promise<boolean>;
}

export class ApprovalSink {
  constructor(private readonly deps: ApprovalSinkDeps) {}

  private digest(tool: string, args: unknown): string {
    return toolArgsDigest(tool, args);
  }

  async authorize(req: ToolDispatchRequest): Promise<ApprovalDecision> {
    const spec = toolSpec(req.tool);
    if (!spec) {
      throw Object.assign(new Error(`envoyhome.bad_params: unknown tool ${req.tool}`), {
        code: "bad_params",
      });
    }

    const argsDigest = this.digest(req.tool, req.args);
    const origin = this.deps.policy.origin;

    if (restrictedDeniesTool(spec, this.deps.toolPolicy)) {
      return "denied";
    }

    if (origin === "unattended") {
      if (!unattendedRequiresGrant(spec, origin)) {
        return "allowed";
      }
      const grant = await this.deps.store.claimGrant({
        accountId: req.accountId,
        tool: req.tool,
        argsDigest,
        actuationId: req.turnId,
      });
      return grant ? "allowed" : "denied";
    }

    if (spec.risk === "exec" || spec.risk === "network") {
      if (!execPolicyAllows(origin, this.deps.toolPolicy)) {
        return "denied";
      }
    }

    // Ask on confirm and on chat mutations (enable / remove / rename). Propose and list stay auto-allowed.
    let needAsk = requiresAttendedApproval(spec, origin, this.deps.toolPolicy);
    if (req.tool === "schedule") {
      const action =
        req.args &&
        typeof req.args === "object" &&
        !Array.isArray(req.args) &&
        typeof (req.args as Record<string, unknown>).action === "string"
          ? String((req.args as Record<string, unknown>).action).trim().toLowerCase()
          : "";
      const argsObj =
        req.args && typeof req.args === "object" && !Array.isArray(req.args)
          ? (req.args as Record<string, unknown>)
          : {};
      if (action === "confirm") {
        const proposalId =
          typeof argsObj.proposalId === "string" ? argsObj.proposalId.trim() : "";
        if (!proposalId) {
          needAsk = true;
        } else {
          const skip = await this.deps.scheduleConfirmSkipAsk?.(proposalId);
          needAsk = !(skip ?? false);
        }
      } else if (action === "remove" || action === "enable" || action === "rename") {
        const skip = await this.deps.scheduleMutationSkipAsk?.(argsObj);
        needAsk = !(skip ?? false);
      } else {
        needAsk = false;
      }
    }

    if (!needAsk) {
      return "allowed";
    }

    const summary =
      approvalSummaryForRequest(req.tool, req.args, req.summary) ?? req.summary;
    const pending = await this.deps.store.createApproval({
      accountId: req.accountId,
      agentId: req.agentId,
      turnId: req.turnId,
      tool: req.tool,
      argsDigest,
      risk: spec.risk as RiskTier,
      origin,
      ...(summary !== undefined && summary.trim() ? { summary: summary.trim() } : {}),
    });

    if (!this.deps.waitForAnswer) {
      this.deps.onApprovalNeeded?.(pending);
      return "pending";
    }
    const decisionPromise = this.deps.waitForAnswer(pending.id);
    this.deps.onApprovalNeeded?.(pending);
    const decision = await decisionPromise;
    return decision === "allow" ? "allowed" : "denied";
  }

  /**
   * Design §9.5f.1 — browser SERP (fallback or `provider: browser` primary).
   * Attended + standard: same as `web_search` attendedAllow (no second prompt).
   * Unattended: allowed here when caller already verified grant + unattendedBrowser.
   */
  async authorizeBrowserSearchFallback(req: ToolDispatchRequest): Promise<ApprovalDecision> {
    const spec = toolSpec(req.tool);
    if (!spec) {
      return "denied";
    }

    const origin = this.deps.policy.origin;

    if (restrictedDeniesTool(spec, this.deps.toolPolicy)) {
      return "denied";
    }

    if (!execPolicyAllows(origin, this.deps.toolPolicy)) {
      return "denied";
    }

    if (origin === "unattended") {
      if (!unattendedRequiresGrant(spec, origin)) {
        return "allowed";
      }
      const argsDigest = this.digest(req.tool, req.args);
      const grant = await this.deps.store.claimGrant({
        accountId: req.accountId,
        tool: req.tool,
        argsDigest,
        actuationId: req.turnId,
      });
      return grant ? "allowed" : "denied";
    }

    return "allowed";
  }
}
