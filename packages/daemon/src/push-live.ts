// Per-device recent activity for interactive push suppress (Design `2026-10-22f`).
// Peer: EnvoyMesh WsServer.hasRecentlyActiveClientForOwner — recent RPC window,
// not global hasListeners (desktop loopback would starve the phone).

/** Default idle window — matches EnvoyMesh thin-client push skip (20s). */
export const PUSH_LIVE_IDLE_MS = 20_000;

/**
 * Loopback (desktop owner window) attention — Design §11.3.1.
 * Last user-visible `home.*` per account; not held by subscribe/hello polling.
 */
export const LOOPBACK_ATTENTION_MS = 90_000;

/**
 * Desktop-originated turns at or above this wall time still wake mobile
 * (`home:turn-finished`), even when loopback attention is warm.
 */
export const TURN_PUSH_LONG_MS = 60_000;

/** RPCs that mean the owner is actively using the desktop shell for an account. */
export const LOOPBACK_ATTENTION_RPC = new Set([
  "home.sendMessage",
  "home.proposeSchedule",
]);

export function accountIdForLoopbackAttention(
  method: string,
  params: Record<string, unknown>,
): string | undefined {
  if (!LOOPBACK_ATTENTION_RPC.has(method)) return undefined;
  const id = params.accountId;
  return typeof id === "string" && id.trim() ? id.trim() : undefined;
}

export class LoopbackAttention {
  private readonly lastAt = new Map<string, number>();

  touch(accountId: string, now = Date.now()): void {
    const id = accountId.trim();
    if (!id) return;
    this.lastAt.set(id, now);
  }

  isAttended(accountId: string, maxIdleMs = LOOPBACK_ATTENTION_MS, now = Date.now()): boolean {
    const last = this.lastAt.get(accountId.trim());
    if (last == null) return false;
    return now - last <= maxIdleMs;
  }

  /** Tests / reset hooks. */
  clear(accountId?: string): void {
    if (accountId?.trim()) this.lastAt.delete(accountId.trim());
    else this.lastAt.clear();
  }
}

/** True when mobile turn push must be skipped (desktop mirror spam). */
export function shouldSkipDesktopMirroredTurnPush(
  input: {
    deviceId?: string;
    callerKind?: string;
    durationMs?: number;
    accountId?: string;
  },
  loopback: LoopbackAttention | undefined,
  now = Date.now(),
): boolean {
  if (input.deviceId?.trim()) return false;
  if (input.callerKind !== "loopback-owner") return false;
  if (!input.accountId?.trim() || !loopback) return false;
  const duration = input.durationMs ?? 0;
  if (duration >= TURN_PUSH_LONG_MS) return false;
  if (!loopback.isAttended(input.accountId, LOOPBACK_ATTENTION_MS, now)) return false;
  return true;
}

/**
 * Touched on authenticated device RPCs (router skips subscribe/hello/health).
 * Interactive wakes skip APNs/FCM for a device that has been recently active;
 * schedule notify never consults this.
 */
export class LiveDevicePresence {
  private readonly lastRpcAt = new Map<string, number>();

  touch(deviceId: string, now = Date.now()): void {
    const id = deviceId.trim();
    if (!id) return;
    this.lastRpcAt.set(id, now);
  }

  clear(deviceId: string): void {
    this.lastRpcAt.delete(deviceId.trim());
  }

  /** True when this paired device sent an RPC within [maxIdleMs]. */
  isRecentlyActive(deviceId: string, maxIdleMs = PUSH_LIVE_IDLE_MS, now = Date.now()): boolean {
    const last = this.lastRpcAt.get(deviceId.trim());
    if (last == null) return false;
    return now - last <= maxIdleMs;
  }
}
