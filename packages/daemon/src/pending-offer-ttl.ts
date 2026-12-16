/** NL schedule + home confirm offers share the same sticky TTL as schedule proposals (V-UX-12). */
export const PENDING_OFFER_TTL_MS = 15 * 60_000;

export function offerExpiresAt(nowMs: number = Date.now()): string {
  return new Date(nowMs + PENDING_OFFER_TTL_MS).toISOString();
}

export function isOfferExpired(
  expiresAt: string | undefined,
  nowMs: number = Date.now(),
  createdAt?: string,
): boolean {
  if (expiresAt) {
    const t = Date.parse(expiresAt);
    if (Number.isFinite(t)) return t < nowMs;
  }
  if (createdAt) {
    const t = Date.parse(createdAt);
    if (Number.isFinite(t)) return t + PENDING_OFFER_TTL_MS < nowMs;
  }
  return false;
}