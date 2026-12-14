/**
 * strata-control CLI adapter (Design §8.5.2 / V-STRATA-2).
 * Peer: ../EnvoyMesh/apps/node/src/envoy-local-strata-cli.ts
 * Absolute-path argv spawn (Windows `.cmd` via `cmd.exe /d /s /c`). Never trust exit codes alone.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Windows control zips ship `bin/strata.cmd` + bundled Python — no `strata.exe` (v0.2.29 CDN). */
const CLI_BASENAMES = new Set(["strata", "strata.exe", "strata.cmd"]);

let activeStreamingChild: ChildProcess | undefined;

/** Kill the in-flight streaming CLI child (Windows: `taskkill /T` for cmd→python trees). */
export function abortActiveStrataCliStreaming(): void {
  const child = activeStreamingChild;
  activeStreamingChild = undefined;
  killStrataProcessTree(child);
}

function killStrataProcessTree(child: ChildProcess | undefined): void {
  if (!child) return;
  const pid = child.pid;
  if (pid != null && process.platform === "win32") {
    try {
      spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } catch {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
    }
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    /* ignore */
  }
  const ref = child;
  const t = setTimeout(() => {
    try {
      if (!ref.killed) ref.kill("SIGKILL");
    } catch {
      /* ignore */
    }
  }, 2_000);
  t.unref?.();
}

const CLI_CANDIDATES = [
  join("bin", "strata.cmd"),
  "strata.cmd",
  "strata",
  "strata.exe",
  join("bin", "strata"),
  join("bin", "strata.exe"),
] as const;

/** Walk install dir when shallow candidates miss (nested folder layouts). */
async function findStrataCliPathDeep(installDir: string): Promise<string | undefined> {
  const stack = [installDir];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const dir = stack.pop()!;
    if (seen.has(dir)) continue;
    seen.add(dir);
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === "node_modules" || ent.name === ".git") continue;
        stack.push(full);
      } else if (ent.isFile() && CLI_BASENAMES.has(ent.name)) {
        return full;
      }
    }
  }
  return undefined;
}

export function resolveStrataCliPath(installDir: string): string | undefined {
  for (const rel of CLI_CANDIDATES) {
    const candidate = join(installDir, rel);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** Async resolve when shallow paths miss (nested zip / tarball root). */
export async function resolveStrataCliPathAsync(
  installDir: string,
): Promise<string | undefined> {
  return resolveStrataCliPath(installDir) ?? (await findStrataCliPathDeep(installDir));
}

const ENV_ALLOWLIST = [
  "HF_ENDPOINT",
  "STRATA_SOURCE",
  "MODELSCOPE_ENDPOINT",
  "STRATA_UPDATE_FEED",
  /** Engine components live under `$XDG_DATA_HOME/strata/` (not `--data-dir` packs). */
  "XDG_DATA_HOME",
  "XDG_CONFIG_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  /** Desktop/host state (`~/.strata` by default). */
  "STRATA_HOME",
  /** Keep temp extracts off a broken user TMP if needed. */
  "TMPDIR",
] as const;

export function strataCliEnv(
  base: NodeJS.ProcessEnv = process.env,
  extra?: Record<string, string>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined) env[key] = value;
  }
  for (const key of ENV_ALLOWLIST) {
    const fromExtra = extra?.[key];
    if (fromExtra !== undefined) env[key] = fromExtra;
  }
  return env;
}

export type StrataCliResult =
  | { ok: true; data?: unknown; raw: string }
  | { ok: false; kind: "cli-error"; code: string; message: string; raw: string }
  | { ok: false; kind: "bad-output"; raw: string }
  | { ok: false; kind: "aborted"; message: string }
  | { ok: false; kind: "spawn-failed" | "timeout"; message: string };

interface StrataEnvelope {
  schema_version?: number;
  ok?: boolean;
  data?: unknown;
  error?: { code?: unknown; message?: unknown };
  [key: string]: unknown;
}

function envelopeResultData(envelope: StrataEnvelope): unknown {
  if (envelope.data !== undefined) return envelope.data;
  const rest: Record<string, unknown> = { ...envelope };
  delete rest.schema_version;
  delete rest.ok;
  delete rest.error;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

export function parseStrataEnvelope(stdout: string): StrataEnvelope | undefined {
  const trimmed = stdout.trim();
  if (!trimmed) return undefined;
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().startsWith("{"));
  const candidate = lines.length > 0 ? lines[lines.length - 1]! : trimmed;
  try {
    const parsed = JSON.parse(candidate) as StrataEnvelope;
    if (!parsed || typeof parsed !== "object" || !("ok" in parsed)) return undefined;
    if (parsed.schema_version !== undefined && parsed.schema_version !== 1) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function sanitizeExecError(error: Error & { code?: unknown; signal?: unknown }): string {
  if (typeof error.code === "number") return `exit code ${error.code}`;
  if (typeof error.code === "string" && error.code) return error.code;
  if (typeof error.signal === "string" && error.signal) return `signal ${error.signal}`;
  return "process failed";
}

/**
 * Windows control entry is `bin/strata.cmd` — Node must invoke via `cmd.exe /c`,
 * not `execFile` directly on the `.cmd` (spawn-failed / no JSON envelope).
 */
export function resolveStrataCliInvocation(
  cliPath: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
): { file: string; argv: string[] } {
  if (platform === "win32" && /\.(cmd|bat)$/i.test(cliPath)) {
    const comspec = process.env.ComSpec ?? "cmd.exe";
    return { file: comspec, argv: ["/d", "/s", "/c", cliPath, ...args] };
  }
  return { file: cliPath, argv: [...args] };
}

/** Bundled `strata.py` + `python/` live next to `bin/` on Windows zips (optional; `strata.cmd` resolves ROOT via `%~dp0`). */
export function strataCliWorkdir(cliPath: string): string | undefined {
  if (!/\.(cmd|bat)$/i.test(cliPath)) return undefined;
  const root = join(dirname(cliPath), "..");
  if (existsSync(join(root, "strata.py"))) return root;
  return undefined;
}

export interface RunStrataCliOptions {
  timeoutMs?: number;
  env?: Record<string, string>;
  /** Skip --no-tui/--output json (e.g. --version). */
  raw?: boolean;
}

export async function runStrataCli(
  cliPath: string,
  args: readonly string[],
  opts: RunStrataCliOptions = {},
): Promise<StrataCliResult> {
  const finalArgs = opts.raw ? [...args] : [...args, "--no-tui", "--output", "json"];
  const { file, argv } = resolveStrataCliInvocation(cliPath, finalArgs);
  const cwd = strataCliWorkdir(cliPath);
  return new Promise((resolvePromise) => {
    try {
      execFile(
        file,
        argv,
        {
          timeout: opts.timeoutMs ?? 60_000,
          env: strataCliEnv(process.env, opts.env),
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024,
          ...(cwd ? { cwd } : {}),
        },
        (error, stdout, stderr) => {
          const out = String(stdout ?? "");
          const errText = String(stderr ?? "");
          if (error && (error as { killed?: boolean }).killed) {
            resolvePromise({
              ok: false,
              kind: "timeout",
              message: `strata timed out after ${opts.timeoutMs ?? 60_000}ms`,
            });
            return;
          }
          if (opts.raw) {
            if (error) {
              resolvePromise({
                ok: false,
                kind: "bad-output",
                raw: errText.trim() || out.trim() || sanitizeExecError(error),
              });
            } else {
              resolvePromise({ ok: true, raw: out.trim() });
            }
            return;
          }
          const envelope = parseStrataEnvelope(out);
          // Envelope wins over exit code (V-STRATA-2).
          if (!envelope && error) {
            resolvePromise({
              ok: false,
              kind: "spawn-failed",
              message: sanitizeExecError(error),
            });
            return;
          }
          if (!envelope) {
            resolvePromise({
              ok: false,
              kind: "bad-output",
              raw: (out.trim() || errText.trim()).slice(0, 2000),
            });
            return;
          }
          if (envelope.ok === true) {
            const data = envelopeResultData(envelope);
            resolvePromise({
              ok: true,
              ...(data !== undefined ? { data } : {}),
              raw: out.trim(),
            });
            return;
          }
          resolvePromise({
            ok: false,
            kind: "cli-error",
            code:
              typeof envelope.error?.code === "string" && envelope.error.code
                ? envelope.error.code
                : "unknown",
            message:
              typeof envelope.error?.message === "string" && envelope.error.message
                ? envelope.error.message
                : "strata reported an error",
            raw: out.trim(),
          });
        },
      );
    } catch (err) {
      resolvePromise({
        ok: false,
        kind: "spawn-failed",
        message: sanitizeExecError(err as Error),
      });
    }
  });
}

export interface RunStrataCliStreamingOptions {
  timeoutMs?: number;
  env?: Record<string, string>;
  signal?: AbortSignal;
}

export async function runStrataCliStreaming(
  cliPath: string,
  args: readonly string[],
  opts: RunStrataCliStreamingOptions = {},
): Promise<StrataCliResult> {
  const timeoutMs = opts.timeoutMs ?? 6 * 60 * 60 * 1000;
  const finalArgs = [...args, "--no-tui", "--output", "json"];
  const { file, argv } = resolveStrataCliInvocation(cliPath, finalArgs);
  const cwd = strataCliWorkdir(cliPath);
  return new Promise((resolvePromise) => {
    let child: ReturnType<typeof spawn> | undefined;
    let aborted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const settle = (result: StrataCliResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolvePromise(result);
    };
    const onAbort = (): void => {
      aborted = true;
      killStrataProcessTree(child);
    };

    try {
      child = spawn(file, argv, {
        env: strataCliEnv(process.env, opts.env),
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        ...(cwd ? { cwd } : {}),
      });
      activeStreamingChild = child;
    } catch (err) {
      settle({ ok: false, kind: "spawn-failed", message: sanitizeExecError(err as Error) });
      return;
    }

    if (opts.signal?.aborted) onAbort();
    else opts.signal?.addEventListener("abort", onAbort, { once: true });

    let timedOut = false;
    timer = setTimeout(() => {
      timedOut = true;
      killStrataProcessTree(child);
    }, timeoutMs);
    timer.unref?.();

    let stdoutBuf = "";
    let stderrBuf = "";
    let terminal: StrataEnvelope | undefined;

    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdoutBuf += String(chunk);
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? "";
      for (const line of lines) {
        const env = parseStrataEnvelope(line);
        if (env) terminal = env;
      }
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderrBuf += String(chunk);
    });

    child.on("error", (err) => {
      settle({ ok: false, kind: "spawn-failed", message: sanitizeExecError(err) });
    });
    child.on("close", () => {
      if (activeStreamingChild === child) activeStreamingChild = undefined;
      if (aborted) {
        settle({ ok: false, kind: "aborted", message: "cancelled" });
        return;
      }
      if (timedOut) {
        settle({
          ok: false,
          kind: "timeout",
          message: `strata timed out after ${timeoutMs}ms`,
        });
        return;
      }
      const leftover = parseStrataEnvelope(stdoutBuf);
      if (leftover) terminal = leftover;
      if (!terminal) {
        settle({
          ok: false,
          kind: "bad-output",
          raw: (stdoutBuf.trim() || stderrBuf.trim()).slice(0, 2000),
        });
        return;
      }
      if (terminal.ok === true) {
        const data = envelopeResultData(terminal);
        settle({
          ok: true,
          ...(data !== undefined ? { data } : {}),
          raw: stdoutBuf.trim(),
        });
        return;
      }
      settle({
        ok: false,
        kind: "cli-error",
        code:
          typeof terminal.error?.code === "string" && terminal.error.code
            ? terminal.error.code
            : "unknown",
        message:
          typeof terminal.error?.message === "string" && terminal.error.message
            ? terminal.error.message
            : "strata reported an error",
        raw: stdoutBuf.trim(),
      });
    });
  });
}

export async function strataCliVersion(
  cliPath: string,
  opts?: { env?: Record<string, string> },
): Promise<string | undefined> {
  const result = await runStrataCli(cliPath, ["--version"], {
    raw: true,
    timeoutMs: 15_000,
    ...(opts?.env ? { env: opts.env } : {}),
  });
  if (!result.ok) return undefined;
  const line = result.raw.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0);
  return line;
}

/** True when Strata cannot write engine files under XDG / default share. */
export function isStrataAccessError(message: string): boolean {
  return /repair-access|Permission denied|Errno 13|not allowed to open one of its own files/i.test(
    message,
  );
}

/** PIDs listening on `port` (Home Strata :18794) — best-effort for pack remove on Windows. */
async function listListeningPidsOnPort(port: number): Promise<number[]> {
  const pids = new Set<number>();
  if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync("netstat", ["-ano", "-p", "tcp"], {
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
      });
      const needle = `:${port}`;
      for (const line of String(stdout).split(/\r?\n/)) {
        if (!line.includes(needle) || !/LISTENING/i.test(line)) continue;
        const parts = line.trim().split(/\s+/);
        const pid = Number(parts[parts.length - 1]);
        if (Number.isFinite(pid) && pid > 0) pids.add(pid);
      }
    } catch {
      return [];
    }
    return [...pids];
  }
  try {
    const { stdout } = await execFileAsync(
      "lsof",
      ["-ti", `tcp:${port}`, "-sTCP:LISTEN"],
      { windowsHide: true, maxBuffer: 256 * 1024 },
    );
    for (const token of String(stdout).trim().split(/\s+/)) {
      const pid = Number(token);
      if (Number.isFinite(pid) && pid > 0) pids.add(pid);
    }
  } catch {
    /* no lsof / nothing listening */
  }
  return [...pids];
}

/**
 * When `strata launch --stop` fails to spawn on Windows, release pack files by
 * killing only our listener (caller must confirm weStarted / key ownership).
 */
export async function killStrataListenerOnPort(port: number): Promise<void> {
  const pids = await listListeningPidsOnPort(port);
  for (const pid of pids) {
    try {
      if (process.platform === "win32") {
        spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
      } else {
        process.kill(pid, "SIGKILL");
      }
    } catch {
      /* already exited */
    }
  }
  if (pids.length > 0) {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 600);
      t.unref?.();
    });
  }
}
