/**
 * List PIDs listening on a TCP port (Adapt Mesh openclaw-gateway-port.ts).
 * Used by the Home llama watchdog to clear orphans we previously spawned.
 */
import { execFileSync } from "node:child_process";

export function listListeningPidsOnPort(port: number): number[] {
  try {
    const out = execFileSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], {
      encoding: "utf-8",
      timeout: 3_000,
    });
    return out
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((value) => Number(value))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}
