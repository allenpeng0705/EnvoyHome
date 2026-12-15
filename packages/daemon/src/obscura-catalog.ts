/**
 * Pinned Obscura release artifacts (Design §9.5f Stage D).
 * Non-stealth **render** builds — used for dig/SERP fetch and managed CDP serve.
 * sha256 from GitHub release asset digests; verified before extract.
 */

export type ObscuraPlatformId =
  | "darwin-arm64"
  | "darwin-x64"
  | "linux-x64"
  | "linux-arm64"
  | "win32-x64";

export interface ObscuraCatalogEntry {
  id: ObscuraPlatformId;
  version: string;
  approxBytes: number;
  fileName: string;
  url: string;
  /** Hex sha-256 of the archive. */
  sha256: string;
  /** Relative path under runtime/ to the CLI after extract. */
  binaryRelPath: string;
  kind: "tar.gz" | "zip";
}

/** Stable pin — bump when refreshing managed/bundled Obscura. */
export const OBSCURA_CATALOG_VERSION = "0.2.9";

const TAG = `v${OBSCURA_CATALOG_VERSION}`;
const BASE = `https://github.com/h4ckf0r0day/obscura/releases/download/${TAG}`;

export const OBSCURA_WHY_TEXT =
  "EnvoyHome can install Obscura (~70 MB), a small local headless browser for dig / search fallback / managed browser. It stays on this home computer; we never use stealth builds as the product default.";

/** Hard ceiling above catalog size (1.25×). */
export function obscuraDownloadMaxBytes(approxBytes: number): number {
  return Math.max(Math.ceil(approxBytes * 1.25), approxBytes + 16 * 1024 * 1024);
}

export const OBSCURA_CATALOG: readonly ObscuraCatalogEntry[] = [
  {
    id: "darwin-arm64",
    version: OBSCURA_CATALOG_VERSION,
    approxBytes: 68_043_151,
    fileName: "obscura-aarch64-macos.tar.gz",
    url: `${BASE}/obscura-aarch64-macos.tar.gz`,
    sha256: "4b3dbc9326c935954c6e7f7f119d5e0919b7e9c8647e713f415b87bd036813ca",
    binaryRelPath: "obscura",
    kind: "tar.gz",
  },
  {
    id: "darwin-x64",
    version: OBSCURA_CATALOG_VERSION,
    approxBytes: 70_265_972,
    fileName: "obscura-x86_64-macos.tar.gz",
    url: `${BASE}/obscura-x86_64-macos.tar.gz`,
    sha256: "0d5a69b6a6cdecb3632df354962fe539f51640b8e0b8f79476a9134ceab817ef",
    binaryRelPath: "obscura",
    kind: "tar.gz",
  },
  {
    id: "linux-x64",
    version: OBSCURA_CATALOG_VERSION,
    approxBytes: 72_493_499,
    fileName: "obscura-x86_64-linux.tar.gz",
    url: `${BASE}/obscura-x86_64-linux.tar.gz`,
    sha256: "c96b3997f6a9993b113d3f680d4c0799583dace51bc6329803b34d9ec9c71b25",
    binaryRelPath: "obscura",
    kind: "tar.gz",
  },
  {
    id: "linux-arm64",
    version: OBSCURA_CATALOG_VERSION,
    approxBytes: 70_372_192,
    fileName: "obscura-aarch64-linux.tar.gz",
    url: `${BASE}/obscura-aarch64-linux.tar.gz`,
    sha256: "ef709abd0ebe8f1c777c8bf6b143420a9469a4982e3426f3eb626adcf029a527",
    binaryRelPath: "obscura",
    kind: "tar.gz",
  },
  {
    id: "win32-x64",
    version: OBSCURA_CATALOG_VERSION,
    approxBytes: 72_908_826,
    fileName: "obscura-x86_64-windows.zip",
    url: `${BASE}/obscura-x86_64-windows.zip`,
    sha256: "3f0b770e5eee4aa2f3de8c0fff871cab47f5ec3c315312f7659b420acc9554e9",
    binaryRelPath: "obscura.exe",
    kind: "zip",
  },
];

export function resolveObscuraPlatformId(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ObscuraPlatformId | null {
  if (platform === "darwin") {
    return arch === "arm64" ? "darwin-arm64" : "darwin-x64";
  }
  if (platform === "linux") {
    if (arch === "arm64") return "linux-arm64";
    if (arch === "x64" || arch === "x86_64") return "linux-x64";
  }
  if (platform === "win32" && (arch === "x64" || arch === "x86_64")) {
    return "win32-x64";
  }
  return null;
}

export function obscuraCatalogEntryForHost(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ObscuraCatalogEntry | null {
  const id = resolveObscuraPlatformId(platform, arch);
  if (!id) return null;
  return OBSCURA_CATALOG.find((e) => e.id === id) ?? null;
}

export function obscuraCatalogEntryById(id: ObscuraPlatformId): ObscuraCatalogEntry | null {
  return OBSCURA_CATALOG.find((e) => e.id === id) ?? null;
}

/** GitHub releases host only (no mirror redirect chain for Obscura). */
export function isAllowedObscuraOriginHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === "github.com" || h === "objects.githubusercontent.com" || h.endsWith(".githubusercontent.com");
}
