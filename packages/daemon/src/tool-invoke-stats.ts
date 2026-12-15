/**
 * Process-local observability for native vs fence tool proposals (P2-E3 doctor).
 */

type Row = { native: number; fence: number };

const byProvider = new Map<string, Row>();

export function recordToolInvokeStyle(
  providerId: string,
  style: "native" | "fence",
): void {
  const key = providerId.trim() || "unknown";
  const row = byProvider.get(key) ?? { native: 0, fence: 0 };
  row[style] += 1;
  byProvider.set(key, row);
}

export function toolInvokeStyleStatsSummary(): string | null {
  if (byProvider.size === 0) return null;
  return [...byProvider.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, c]) => {
      const total = c.native + c.fence;
      const pctNative = total > 0 ? Math.round((100 * c.native) / total) : 0;
      return `${id}: ${pctNative}% native (${c.native}/${total} proposals)`;
    })
    .join("; ");
}

export function __resetToolInvokeStatsForTests(): void {
  byProvider.clear();
}