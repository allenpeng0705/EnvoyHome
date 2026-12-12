/**
 * Home local-engine spawn lock (Adapt Mesh S4 `engine-lock.ts`).
 *
 * Guards `:18792` chat spawn when two Home (or Home-adjacent) processes share
 * the same `local-engine/` asset root. Released when the child exits.
 *
 * Deliberately simpler than Mesh (no pid-reuse etime): stale = pid dead or
 * foreign host. Role is always `chat` here (embed uses its own service).
 */
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
  closeSync,
} from "node:fs";
import { hostname as osHostname } from "node:os";
import { join } from "node:path";

export interface HomeEngineLockInfo {
  role: "chat";
  pid: number;
  host?: string;
  app: string;
  port: number;
  modelId?: string;
  startedAt: string;
}

export type AcquireHomeEngineLockResult =
  | { acquired: true; lock: HomeEngineLockInfo; tookOverStale: boolean }
  | { acquired: false; holder: HomeEngineLockInfo | null };

export function homeEngineLockPath(engineAssetsRoot: string): string {
  return join(engineAssetsRoot, "engine-chat.lock");
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function readHomeEngineLock(engineAssetsRoot: string): HomeEngineLockInfo | null {
  try {
    const parsed = JSON.parse(
      readFileSync(homeEngineLockPath(engineAssetsRoot), "utf8"),
    ) as HomeEngineLockInfo;
    if (typeof parsed?.pid !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function releaseHomeEngineLockSync(
  engineAssetsRoot: string,
  pid: number = process.pid,
): boolean {
  const existing = readHomeEngineLock(engineAssetsRoot);
  if (!existing || existing.pid !== pid) return false;
  try {
    unlinkSync(homeEngineLockPath(engineAssetsRoot));
    return true;
  } catch {
    return false;
  }
}

export async function acquireHomeEngineLock(
  engineAssetsRoot: string,
  info: {
    pid: number;
    app: string;
    port: number;
    modelId?: string;
  },
): Promise<AcquireHomeEngineLockResult> {
  const hostname = osHostname();
  const record: HomeEngineLockInfo = {
    role: "chat",
    pid: info.pid,
    host: hostname,
    app: info.app,
    port: info.port,
    ...(info.modelId ? { modelId: info.modelId } : {}),
    startedAt: new Date().toISOString(),
  };
  const file = homeEngineLockPath(engineAssetsRoot);
  mkdirSync(engineAssetsRoot, { recursive: true, mode: 0o700 });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(file, "wx", 0o600);
      try {
        writeFileSync(fd, `${JSON.stringify(record, null, 2)}\n`, "utf8");
      } finally {
        closeSync(fd);
      }
      return { acquired: true, lock: record, tookOverStale: attempt > 0 };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }

    const existing = readHomeEngineLock(engineAssetsRoot);
    if (existing && existing.pid === record.pid) {
      return { acquired: true, lock: record, tookOverStale: false };
    }
    if (existing?.host && existing.host !== hostname) {
      // Network-mount / copied dir — pid meaningless here.
    } else if (existing && existing.pid !== record.pid && isProcessAlive(existing.pid)) {
      return { acquired: false, holder: existing };
    }
    try {
      unlinkSync(file);
    } catch {
      // race
    }
  }
  return { acquired: false, holder: readHomeEngineLock(engineAssetsRoot) };
}

export async function releaseHomeEngineLock(
  engineAssetsRoot: string,
  pid: number = process.pid,
): Promise<boolean> {
  return releaseHomeEngineLockSync(engineAssetsRoot, pid);
}

export function hasHomeEngineLock(engineAssetsRoot: string): boolean {
  return existsSync(homeEngineLockPath(engineAssetsRoot));
}
