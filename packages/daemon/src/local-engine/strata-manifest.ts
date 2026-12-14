/**
 * Pinned strata-control channel (Design §8.5.2 / P2-T).
 * Peer: ../EnvoyMesh/apps/node/src/envoy-local-strata-manifest.ts (Phase 71).
 * Never execute upstream install.sh / install.ps1 — download + verify only.
 *
 * Integrity (Adapt Mesh):
 * - GitHub / proxy bytes → sha256 fail-closed against the pin (V-STRATA-1).
 * - Operator CDN (`download.envoymesh.cn`) → HTTPS + size + binary check
 *   (Windows ships `bin/strata.cmd`, not `strata.exe` — see strata-cli resolve);
 *   may skip pin sha256 so ops can bump versionless site objects without an
 *   app pin bump (`cdn-trusted`). CDN fetches must use `redirect: "error"`.
 */
import { detectLocalPlatform, type LocalPlatform } from "./platform.js";

/** Pinned Niko1221/Strata release tag. Bump intentionally with smoke tests. */
export const HOME_STRATA_RELEASE_TAG = "v0.2.29";

const RELEASE_BASE = `https://github.com/Niko1221/Strata/releases/download/${HOME_STRATA_RELEASE_TAG}`;

/** Operator CDN for versionless control archives (China path; Adapt Mesh). */
export const HOME_STRATA_CDN_BASE = "https://download.envoymesh.cn/EnvoyMesh";

/** Minimum free disk before installing CLI (~2 GiB headroom). */
export const HOME_STRATA_MIN_FREE_BYTES = 2 * 1024 * 1024 * 1024;

/** Sanity floor for a control archive (Mesh ENVOY_LOCAL_STRATA_MIN_ARCHIVE_BYTES). */
export const HOME_STRATA_MIN_ARCHIVE_BYTES = 10_000_000;

export interface HomeStrataControlPin {
  platformKey: string;
  controlVersion: string;
  archiveName: string;
  sha256: string;
  sizeBytes: number;
}

/** Pins from upstream install-manifest.txt @ v0.2.29 (same as Mesh Phase 71). */
const CONTROL_PINS: readonly HomeStrataControlPin[] = [
  {
    platformKey: "macos-arm64",
    controlVersion: "0.1.77",
    archiveName: "strata-control-0.1.77-macos-arm64.tar.gz",
    sha256: "0bc5d71cad5a5a1ec324878bb16538413d9d5725e549c46a070baafdb90f7566",
    sizeBytes: 43_839_840,
  },
  {
    platformKey: "linux-x86_64",
    controlVersion: "0.1.78",
    archiveName: "strata-control-0.1.78-linux-x86_64.tar.gz",
    sha256: "5b240a63b304ef15f5d02eb7997ff4a3a58aaa01675b412de74243d9f169eaa8",
    sizeBytes: 96_682_154,
  },
  {
    platformKey: "linux-aarch64",
    controlVersion: "0.1.77",
    archiveName: "strata-control-0.1.77-linux-aarch64.tar.gz",
    sha256: "fb5e57d9274defe7e565dd8b5f84c2614844e1bee30a9429e7761795526859bb",
    sizeBytes: 80_234_932,
  },
  {
    platformKey: "windows-x86_64",
    controlVersion: "0.1.78",
    archiveName: "strata-control-0.1.78-windows-x86_64.zip",
    sha256: "012ab7bbba0b38a5f1fec7d7a5bf902e6d3828bca35d6c20148a8f5cfc59ec0d",
    sizeBytes: 63_667_055,
  },
];

export function homeStrataPlatformKey(
  platform: LocalPlatform = detectLocalPlatform(),
): string | undefined {
  if (platform.os === "darwin" && platform.arch === "arm64") return "macos-arm64";
  if (platform.os === "linux" && platform.arch === "x64") return "linux-x86_64";
  if (platform.os === "linux" && platform.arch === "arm64") return "linux-aarch64";
  if (platform.os === "win32" && platform.arch === "x64") return "windows-x86_64";
  return undefined;
}

export function homeStrataControlCdnArchiveName(platformKey: string): string | undefined {
  switch (platformKey) {
    case "macos-arm64":
      return "strata-control-macos-arm64.tar.gz";
    case "linux-x86_64":
      return "strata-control-linux-x86_64.tar.gz";
    case "linux-aarch64":
      return "strata-control-linux-aarch64.tar.gz";
    case "windows-x86_64":
      return "strata-control-windows-x86_64.zip";
    default:
      return undefined;
  }
}

export function isHomeStrataCdnUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    if (u.hostname !== "download.envoymesh.cn") return false;
    return /^\/EnvoyMesh\/strata-control-[^/]+$/.test(u.pathname);
  } catch {
    return false;
  }
}

export interface ResolvedHomeStrataControlAsset {
  tag: string;
  controlVersion: string;
  url: string;
  archiveName: string;
  sha256: string;
  sizeBytes: number;
  archiveKind: "tar.gz" | "zip";
  platformKey: string;
}

export function resolveHomeStrataControlAsset(
  platform: LocalPlatform = detectLocalPlatform(),
  tag: string = HOME_STRATA_RELEASE_TAG,
): ResolvedHomeStrataControlAsset | undefined {
  const key = homeStrataPlatformKey(platform);
  if (!key) return undefined;
  const pin = CONTROL_PINS.find((p) => p.platformKey === key);
  if (!pin) return undefined;
  const base =
    tag === HOME_STRATA_RELEASE_TAG
      ? RELEASE_BASE
      : `https://github.com/Niko1221/Strata/releases/download/${tag}`;
  return {
    tag,
    controlVersion: pin.controlVersion,
    url: `${base}/${pin.archiveName}`,
    archiveName: pin.archiveName,
    sha256: pin.sha256,
    sizeBytes: pin.sizeBytes,
    archiveKind: pin.archiveName.endsWith(".zip") ? "zip" : "tar.gz",
    platformKey: key,
  };
}

export type HomeStrataDownloadRegionPreference = "auto" | "cn" | "global";
export type HomeStrataEffectiveRegion = "cn" | "global";

const CN_TIMEZONES = new Set([
  "Asia/Shanghai",
  "Asia/Chongqing",
  "Asia/Harbin",
  "Asia/Urumqi",
  "Asia/Kashgar",
  "Asia/Beijing",
]);

/**
 * Effective CLI/model mirror region (Adapt Mesh `resolveEnvoyLocalDownloadRegion`).
 * Order: env force → Settings preference (`cn`/`global`) → locale/TZ auto-detect.
 */
export function resolveHomeStrataDownloadRegion(opts?: {
  preference?: HomeStrataDownloadRegionPreference | string | null;
  env?: NodeJS.ProcessEnv;
}): HomeStrataEffectiveRegion {
  const env = opts?.env ?? process.env;
  const forced = (env.ENVOYHOME_STRATA_REGION ?? "").trim().toLowerCase();
  if (forced === "cn" || forced === "china") return "cn";
  if (forced === "global" || forced === "intl") return "global";

  const pref = (opts?.preference ?? "auto").toString().trim().toLowerCase();
  if (pref === "cn" || pref === "china") return "cn";
  if (pref === "global" || pref === "intl") return "global";

  const localeHints = [env.LC_ALL, env.LC_MESSAGES, env.LANG, env.LANGUAGE]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase().replace(/-/g, "_"));
  if (localeHints.some((v) => v.startsWith("zh_cn") || v === "zh" || v.startsWith("zh_hans"))) {
    return "cn";
  }

  const tzEnv = (env.TZ ?? "").trim();
  if (tzEnv) {
    return CN_TIMEZONES.has(tzEnv) ? "cn" : "global";
  }
  try {
    const intlTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (intlTz && CN_TIMEZONES.has(intlTz)) return "cn";
  } catch {
    // ignore
  }
  return "global";
}

/**
 * Pack download source attempts for `strata launch` (env allowlist).
 * - cn: ModelScope → hf-mirror → Hugging Face
 * - global: Hugging Face → hf-mirror → ModelScope (CN mirrors as soft failover)
 * Upstream Strata does **not** auto-switch sources — Home retries the next
 * attempt on network/host failure (Design §8.5.2).
 */
export type HomeStrataPackSourceId = "modelscope" | "hf-mirror" | "huggingface";

export interface HomeStrataPackSourceAttempt {
  id: HomeStrataPackSourceId;
  /** Short UI label (ModelScope / hf-mirror / Hugging Face). */
  label: string;
  /** Merged into strata CLI env (overrides region default). */
  env: Record<string, string>;
}

/** Ordered pack-source attempts for the effective download region. */
export function resolveHomeStrataPackSourceAttempts(
  region: HomeStrataEffectiveRegion,
): HomeStrataPackSourceAttempt[] {
  const modelscope: HomeStrataPackSourceAttempt = {
    id: "modelscope",
    label: "ModelScope",
    env: { STRATA_SOURCE: "modelscope" },
  };
  const hfMirror: HomeStrataPackSourceAttempt = {
    id: "hf-mirror",
    label: "hf-mirror",
    env: {
      STRATA_SOURCE: "huggingface",
      HF_ENDPOINT: "https://hf-mirror.com",
    },
  };
  const huggingface: HomeStrataPackSourceAttempt = {
    id: "huggingface",
    label: "Hugging Face",
    env: {
      STRATA_SOURCE: "huggingface",
      HF_ENDPOINT: "https://huggingface.co",
    },
  };
  if (region === "cn") {
    return [modelscope, hfMirror, huggingface];
  }
  return [huggingface, hfMirror, modelscope];
}

/**
 * Whether a pack plan/launch failure should try the next mirror.
 * Fail closed on cancel, disk, permissions, borrowed, and engine-fit errors.
 */
export function isHomeStrataPackSourceFailoverable(
  message: string,
  kind?: string,
): boolean {
  if (kind === "aborted") return false;
  const m = message.toLowerCase();
  if (
    /cancelled|disk_insufficient|borrowed|bad_params|not_writable|unknown strata|no-engine|no engine for this computer|sha256/.test(
      m,
    )
  ) {
    return false;
  }
  if (kind === "timeout") return true;
  return /timeout|timed out|econn|enotfound|eai_again|network|unreachable|modelscope|huggingface|hf-mirror|connection|ssl|tls|\b429\b|\b502\b|\b503\b|\b504\b|download|fetch|dns|refused|reset|http\s*[45]\d\d|unable to connect|failed to connect|could not connect|name or service not known|temporary failure|i\/o timeout|broken pipe|eof|host/.test(
    m,
  );
}

/** Public GitHub-release proxies commonly reachable from China (Adapt Mesh). */
export const HOME_STRATA_GITHUB_RELEASE_PROXIES = [
  "https://ghfast.top",
  "https://ghproxy.net",
  "https://mirror.ghproxy.com",
] as const;

function wrapGithubUrlWithProxy(proxyBase: string, githubUrl: string): string {
  return `${proxyBase.replace(/\/+$/, "")}/${githubUrl}`;
}

/**
 * Ordered download URLs (Adapt Mesh):
 * - China: operator CDN → GitHub proxies → direct GitHub
 * - Global: direct GitHub → proxies → CDN last
 * CDN candidates may be `cdn-trusted` (skip pin sha); GitHub/proxy stay
 * sha256 fail-closed (V-STRATA-1).
 */
export function resolveHomeStrataControlDownloadUrls(
  asset: ResolvedHomeStrataControlAsset,
  opts?: {
    region?: HomeStrataDownloadRegionPreference | HomeStrataEffectiveRegion;
    env?: NodeJS.ProcessEnv;
  },
): string[] {
  const env = opts?.env ?? process.env;
  const override = (env.ENVOYHOME_STRATA_CONTROL_URL ?? "").trim();
  if (override) return [override];

  const region = resolveHomeStrataDownloadRegion({
    preference: opts?.region ?? "auto",
    env,
  });

  const cdnName = homeStrataControlCdnArchiveName(asset.platformKey);
  const cdnUrl = cdnName
    ? `${(env.ENVOYHOME_STRATA_CDN_BASE ?? HOME_STRATA_CDN_BASE).replace(/\/+$/, "")}/${cdnName}`
    : undefined;

  const proxies = HOME_STRATA_GITHUB_RELEASE_PROXIES.map((p) =>
    wrapGithubUrlWithProxy(p, asset.url),
  );
  const out: string[] = [];
  if (region === "cn") {
    if (cdnUrl) out.push(cdnUrl);
    out.push(...proxies);
    out.push(asset.url);
  } else {
    out.push(asset.url);
    out.push(...proxies);
    if (cdnUrl) out.push(cdnUrl);
  }
  return [...new Set(out)];
}

export function assertHomeStrataSha256(actual: string, expected: string, name: string): void {
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(
      `envoyhome.strata_download_failed: sha256 mismatch for ${name} (got ${actual.slice(0, 12)}…)`,
    );
  }
}
