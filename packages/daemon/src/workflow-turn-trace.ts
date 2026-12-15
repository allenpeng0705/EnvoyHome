// Per-turn tool trace buffer for §7.2.2 auto materialize (instance-local, not global active map).

import type { TurnOrigin } from "@envoyhome/harness-host";
import type { TracedToolStep } from "./workflow-trace-materialize.js";

export interface TurnTraceState {
  accountId: string;
  userText: string;
  origin: TurnOrigin;
  steps: TracedToolStep[];
  /** Pending tool_call without result yet. */
  pending?: { name: string; args: Record<string, unknown> };
}

const ARCHIVE_MAX = 64;

export class WorkflowTurnTraceStore {
  private readonly byTurn = new Map<string, TurnTraceState>();
  private readonly archived = new Map<string, TurnTraceState>();
  private archiveOrder: string[] = [];

  start(
    turnId: string,
    input: { accountId: string; userText: string; origin: TurnOrigin },
  ): void {
    this.byTurn.set(turnId, {
      accountId: input.accountId,
      userText: input.userText,
      origin: input.origin,
      steps: [],
    });
  }

  recordToolCall(turnId: string, name: string, argsJson: string | undefined): void {
    const row = this.byTurn.get(turnId);
    if (!row) return;
    let args: Record<string, unknown> = {};
    if (argsJson?.trim()) {
      try {
        const parsed = JSON.parse(argsJson) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        /* keep {} */
      }
    }
    row.pending = { name, args };
  }

  recordToolResult(
    turnId: string,
    name: string,
    resultText: string | undefined,
    durationMs?: number,
  ): void {
    const row = this.byTurn.get(turnId);
    if (!row) return;
    const dur =
      typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
        ? Math.floor(durationMs)
        : undefined;
    const pending = row.pending;
    if (pending && pending.name === name) {
      row.steps.push({
        name,
        args: pending.args,
        ok: true,
        ...(resultText !== undefined ? { resultText } : {}),
        ...(dur !== undefined ? { durationMs: dur } : {}),
      });
      delete row.pending;
      return;
    }
    row.steps.push({
      name,
      args: {},
      ok: true,
      ...(resultText !== undefined ? { resultText } : {}),
      ...(dur !== undefined ? { durationMs: dur } : {}),
    });
  }

  get(turnId: string): TurnTraceState | undefined {
    return this.byTurn.get(turnId);
  }

  /** Snapshot for §7.2.3 explicit `putWorkflowFromTurn` (before take/clear). */
  archive(turnId: string): void {
    const row = this.byTurn.get(turnId);
    if (!row) return;
    const copy: TurnTraceState = {
      accountId: row.accountId,
      userText: row.userText,
      origin: row.origin,
      steps: row.steps.map((s) => ({
        name: s.name,
        args: { ...s.args },
        ok: s.ok,
        ...(s.resultText !== undefined ? { resultText: s.resultText } : {}),
      })),
    };
    this.archived.set(turnId, copy);
    this.archiveOrder.push(turnId);
    while (this.archiveOrder.length > ARCHIVE_MAX) {
      const old = this.archiveOrder.shift();
      if (old) this.archived.delete(old);
    }
  }

  getArchived(turnId: string): TurnTraceState | undefined {
    return this.archived.get(turnId);
  }

  take(turnId: string): TurnTraceState | undefined {
    const row = this.byTurn.get(turnId);
    this.byTurn.delete(turnId);
    return row;
  }

  clear(turnId: string): void {
    this.byTurn.delete(turnId);
  }

  clearAll(): void {
    this.byTurn.clear();
    this.archived.clear();
    this.archiveOrder = [];
  }

  /** Tests: simulate archive eviction for §7.2.3 session-meta fallback. */
  dropArchivedForTests(turnId: string): void {
    this.archived.delete(turnId);
    this.archiveOrder = this.archiveOrder.filter((id) => id !== turnId);
  }
}