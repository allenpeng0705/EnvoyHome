/**
 * Oasis SDK and harness runtime — resolved through `@envoymesh/envoy-harness`
 * (see `design_doc/agreed/Oasis-via-Envoy-Harness.md`).
 */

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { configureOasisTools } from "@envoymesh/envoy-harness";
import type { OasisLaunchModule } from "./oasis-sdk-types.js";

export type OasisRuntimeStatus = {
  status: "ready" | "missing";
  installHint: string;
};

function oasisInstallHint(): string {
  const platformSupported =
    (process.platform === "darwin" && process.arch === "arm64") ||
    (process.platform === "win32" && process.arch === "x64");
  if (!platformSupported) {
    return "Oasis pre-alpha supports macOS (Apple Silicon) and Windows (x64) only";
  }
  return "Install Oasis via envoy-harness (pnpm harness:update) and start the daemon with Node --experimental-vm-modules";
}

export { configureOasisTools };

let sdkImportHref: string | undefined;

/** Candidate harness package roots (pnpm link, sibling checkout, packaged tree). */
function harnessPackageRoots(): string[] {
  const roots: string[] = [];
  const runtimeDir = (process.env.ENVOYHOME_BROWSER_RUNTIME_DIR ?? "").trim();
  if (runtimeDir) {
    roots.push(runtimeDir);
    roots.push(join(runtimeDir, "node_modules"));
  }
  const here = dirname(fileURLToPath(import.meta.url));
  // Packaged desktop copies @oasiswww/* beside the daemon bundle (V-OASIS-H-2).
  roots.push(join(here, ".."));
  // dist/ → packages/daemon/ → packages/ → EnvoyHome/ → ../envoy-harness
  const sibling = join(here, "..", "..", "..", "..", "envoy-harness", "packages", "envoy-harness");
  roots.push(sibling);
  try {
    const entry = fileURLToPath(import.meta.resolve("@envoymesh/envoy-harness"));
    roots.push(dirname(entry));
  } catch {
    // link missing or broken
  }
  try {
    const req = createRequire(import.meta.url);
    const fromNodeModules = req.resolve("@envoymesh/envoy-harness/package.json");
    roots.push(dirname(fromNodeModules));
  } catch {
    // package.json subpath may be blocked by exports
  }
  return [...new Set(roots)];
}

/** Absolute file URL for dynamic `import()` of the SDK (packaging + pnpm layouts). */
export function oasisBrowserSdkImportHref(): string {
  if (sdkImportHref) return sdkImportHref;
  const errors: string[] = [];
  for (const root of harnessPackageRoots()) {
    const pkgJson = join(root, "package.json");
    if (!existsSync(pkgJson)) {
      errors.push(`${root}: no package.json`);
      continue;
    }
    try {
      const require = createRequire(pkgJson);
      // ESM-only export map — resolve via package.json (EnvoyCoder `oasis-runtime.mjs` pattern).
      const manifest = require.resolve("@oasiswww/browser/package.json");
      const browserRequire = createRequire(manifest);
      const entry = browserRequire.resolve("@oasiswww/browser");
      sdkImportHref = pathToFileURL(entry).href;
      return sdkImportHref;
    } catch (err) {
      const nested = join(root, "node_modules", "@oasiswww", "browser", "dist", "index.js");
      if (existsSync(nested)) {
        sdkImportHref = pathToFileURL(nested).href;
        return sdkImportHref;
      }
      errors.push(`${root}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(
    "@oasiswww/browser is not installed beside envoy-harness. " +
      "Bump scripts/envoy-harness.pin and run pnpm install.\n" +
      errors.map((e) => `  ${e}`).join("\n"),
  );
}

export async function loadOasisBrowserSdk(): Promise<OasisLaunchModule> {
  return import(oasisBrowserSdkImportHref()) as Promise<OasisLaunchModule>;
}

export function initHarnessOasisEnv(opts: {
  stateDir: string;
  /** When false, only auth dir is prepared (daemon boot). */
  configureTools?: boolean;
}): void {
  const authDir = join(opts.stateDir, "oasis-auth");
  if (!process.env.ENVOY_OASIS_AUTH_DIR?.trim()) {
    process.env.ENVOY_OASIS_AUTH_DIR = authDir;
  }
  if (opts.configureTools === true) {
    configureOasisTools({});
  }
}

/** Apply EnvoyCoder-style MCP defaults when household browser is enabled. */
export function applyHarnessOasisEnvForBrowserEnabled(): void {
  if (process.env.ENVOY_OASIS_MCP === undefined) {
    process.env.ENVOY_OASIS_MCP = "1";
  }
  if (process.env.ENVOY_OASIS_MCP_DEFERRED === undefined) {
    process.env.ENVOY_OASIS_MCP_DEFERRED = "1";
  }
  configureOasisTools({});
}

/**
 * Runtime probe for doctor / web_search — SDK must resolve via harness and Node
 * VM modules must be available.
 */
export async function probeOasisRuntimeViaHarness(): Promise<OasisRuntimeStatus> {
  const platformSupported =
    (process.platform === "darwin" && process.arch === "arm64") ||
    (process.platform === "win32" && process.arch === "x64");
  if (!platformSupported) {
    return { status: "missing", installHint: oasisInstallHint() };
  }
  try {
    const vm = await import("node:vm");
    const sourceTextModule = (vm as unknown as { SourceTextModule?: unknown }).SourceTextModule;
    if (typeof sourceTextModule !== "function") {
      return {
        status: "missing",
        installHint:
          "Oasis needs Node --experimental-vm-modules (start the daemon with that flag)",
      };
    }
    oasisBrowserSdkImportHref();
    await loadOasisBrowserSdk();
    return { status: "ready", installHint: "" };
  } catch (err) {
    return {
      status: "missing",
      installHint: `Oasis runtime unavailable: ${
        err instanceof Error ? err.message : String(err)
      }. ${oasisInstallHint()}`,
    };
  }
}
