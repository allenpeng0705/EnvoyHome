/**
 * Region-aware download mirrors for EnvoyHome Local (Adapt Mesh Phase 54
 * `envoy-local-mirrors.ts`).
 *
 * Models (GGUF):
 * - China: ModelScope (when listed) → hf-mirror.com → huggingface.co
 * - Elsewhere: huggingface.co → hf-mirror soft failover
 *
 * Runtime (llama.cpp GitHub Releases):
 * - China: ghproxy-style wrappers → direct GitHub last
 * - Elsewhere: direct GitHub first
 *
 * Env:
 *   ENVOYHOME_LOCAL_DOWNLOAD_REGION=cn|global
 *   ENVOYHOME_LLAMA_RUNTIME_URL — full override for primary runtime archive
 *   ENVOYHOME_LLAMA_RUNTIME_MIRROR_BASE — CDN/proxy base
 */
export type HomeLocalModelRegion = "cn" | "global";
export type HomeLocalDownloadRegionPreference = "auto" | "cn" | "global";

const HF_HOST = "https://huggingface.co";
const HF_MIRROR_HOST = "https://hf-mirror.com";

const CN_TIMEZONES = new Set([
  "Asia/Shanghai",
  "Asia/Chongqing",
  "Asia/Harbin",
  "Asia/Urumqi",
  "Asia/Kashgar",
  "Asia/Beijing",
]);

/** Public GitHub-release proxies commonly reachable from China (same list as Mesh/Strata). */
export const HOME_LOCAL_GITHUB_RELEASE_PROXIES = [
  "https://ghfast.top",
  "https://ghproxy.net",
  "https://mirror.ghproxy.com",
] as const;

function forcedRegionFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): HomeLocalModelRegion | undefined {
  const forced = (env.ENVOYHOME_LOCAL_DOWNLOAD_REGION ?? "").trim().toLowerCase();
  if (forced === "cn" || forced === "china") return "cn";
  if (forced === "global" || forced === "intl" || forced === "hf") return "global";
  return undefined;
}

function autoDetectRegion(env: NodeJS.ProcessEnv = process.env): HomeLocalModelRegion {
  const localeHints = [env.LC_ALL, env.LC_MESSAGES, env.LANG, env.LANGUAGE]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase().replace(/-/g, "_"));
  if (localeHints.some((v) => v.startsWith("zh_cn") || v === "zh" || v.startsWith("zh_hans"))) {
    return "cn";
  }
  const tzEnv = (env.TZ ?? "").trim();
  if (tzEnv) return CN_TIMEZONES.has(tzEnv) ? "cn" : "global";
  try {
    const intlTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (intlTz && CN_TIMEZONES.has(intlTz)) return "cn";
  } catch {
    // ignore
  }
  return "global";
}

/** Effective download region: env force → preference → locale/TZ auto. */
export function resolveHomeLocalDownloadRegion(opts?: {
  preference?: HomeLocalDownloadRegionPreference | string | null;
  env?: NodeJS.ProcessEnv;
}): HomeLocalModelRegion {
  const env = opts?.env ?? process.env;
  const forced = forcedRegionFromEnv(env);
  if (forced) return forced;
  const pref = (opts?.preference ?? "auto").toString().trim().toLowerCase();
  if (pref === "cn" || pref === "china") return "cn";
  if (pref === "global" || pref === "intl" || pref === "hf") return "global";
  return autoDetectRegion(env);
}

export function toHfMirrorUrl(huggingfaceUrl: string): string {
  if (huggingfaceUrl.startsWith(`${HF_HOST}/`)) {
    return `${HF_MIRROR_HOST}/${huggingfaceUrl.slice(HF_HOST.length + 1)}`;
  }
  if (huggingfaceUrl.startsWith("https://huggingface.co")) {
    return huggingfaceUrl.replace("https://huggingface.co", HF_MIRROR_HOST);
  }
  return huggingfaceUrl;
}

/**
 * Ordered GGUF download candidates (Adapt Mesh).
 * - cn: ModelScope (optional) → hf-mirror → HF last
 * - global: HF → hf-mirror soft failover
 */
export function resolveHomeLocalModelDownloadUrls(
  model: { url: string; modelScopeUrl?: string },
  region: HomeLocalModelRegion = resolveHomeLocalDownloadRegion(),
): string[] {
  const hf = model.url.trim();
  const mirror = toHfMirrorUrl(hf);
  const scope = model.modelScopeUrl?.trim();
  if (region === "cn") {
    const out: string[] = [];
    if (scope) out.push(scope);
    out.push(mirror);
    out.push(hf);
    return [...new Set(out)];
  }
  return [...new Set([hf, mirror])];
}

function wrapGithubUrlWithProxy(proxyBase: string, githubUrl: string): string {
  return `${proxyBase.replace(/\/+$/, "")}/${githubUrl}`;
}

/**
 * Ordered llama.cpp GitHub Releases candidates (Adapt Mesh).
 * Proxies are best-effort; pin sha256 still fail-closes after download.
 */
export function resolveHomeLocalRuntimeDownloadUrls(
  githubUrl: string,
  opts?: {
    region?: HomeLocalModelRegion;
    env?: NodeJS.ProcessEnv;
    assetKind?: "runtime" | "cudart";
  },
): string[] {
  const env = opts?.env ?? process.env;
  const region = opts?.region ?? resolveHomeLocalDownloadRegion({ env });
  const assetKind = opts?.assetKind ?? "runtime";

  if (assetKind === "runtime") {
    const fullOverride = (env.ENVOYHOME_LLAMA_RUNTIME_URL ?? "").trim();
    if (fullOverride) return [fullOverride];
  }

  const assetName = githubUrl.split("/").pop() ?? "";
  const out: string[] = [];

  const mirrorBase = (env.ENVOYHOME_LLAMA_RUNTIME_MIRROR_BASE ?? "").trim();
  if (mirrorBase) {
    if (mirrorBase.includes("{url}")) {
      out.push(mirrorBase.replaceAll("{url}", githubUrl));
    } else if (mirrorBase.includes("{name}")) {
      out.push(mirrorBase.replaceAll("{name}", assetName));
    } else if (/^https?:\/\/[^/]+$/i.test(mirrorBase.replace(/\/+$/, ""))) {
      out.push(wrapGithubUrlWithProxy(mirrorBase, githubUrl));
    } else {
      out.push(`${mirrorBase.replace(/\/+$/, "")}/${assetName}`);
    }
  }

  if (region === "cn") {
    for (const proxy of HOME_LOCAL_GITHUB_RELEASE_PROXIES) {
      out.push(wrapGithubUrlWithProxy(proxy, githubUrl));
    }
    out.push(githubUrl);
  } else {
    out.push(githubUrl);
  }

  return [...new Set(out.filter((u) => u.length > 0))];
}
