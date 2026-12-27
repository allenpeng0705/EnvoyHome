/**
 * Oasis runtime checks for packaging (EnvoyCoder scripts/lib/oasis-runtime.mjs pattern).
 */

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export function oasisNativePackageName(platform = process.platform, arch = process.arch) {
  return (
    {
      "darwin-arm64": "@oasiswww/browser-darwin-arm64",
      "win32-x64": "@oasiswww/browser-win32-x64",
      "win32-arm64": "@oasiswww/browser-win32-arm64",
    }[`${platform}-${arch}`] ?? undefined
  );
}

/** Resolve Oasis from a harness (or browser) package.json path. */
export function resolveOasisRuntime(packageJsonPath) {
  const require = createRequire(packageJsonPath);
  const browserManifest = require.resolve("@oasiswww/browser/package.json");
  const nativeName = oasisNativePackageName();
  let nativeManifest;
  if (nativeName !== undefined) {
    nativeManifest = createRequire(browserManifest).resolve(`${nativeName}/package.json`);
  }
  return { browserManifest, nativeName, nativeManifest };
}

export function oasisRuntimeProblem(packageJsonPath) {
  try {
    resolveOasisRuntime(packageJsonPath);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** After daemon:package — verify staged node_modules beside dist-daemon. */
export function oasisRuntimeProblemInDaemonBundle(daemonOutDir) {
  const browserPkg = path.join(daemonOutDir, "node_modules", "@oasiswww", "browser", "package.json");
  if (!existsSync(browserPkg)) {
    return "staged daemon node_modules is missing @oasiswww/browser";
  }
  try {
    resolveOasisRuntime(browserPkg);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function readOasisVersionsFromHarness(harnessPackageJsonPath) {
  const harness = JSON.parse(readFileSync(harnessPackageJsonPath, "utf8"));
  const require = createRequire(harnessPackageJsonPath);
  const browser =
    harness.dependencies?.["@oasiswww/browser"] ??
    harness.optionalDependencies?.["@oasiswww/browser"] ??
    null;
  const playwright = harness.dependencies?.["@oasiswww/playwright"] ?? null;
  const nativeName = oasisNativePackageName();
  let nativeVersion = null;
  if (nativeName) {
    try {
      const browserManifest = require.resolve("@oasiswww/browser/package.json");
      const nativeManifest = createRequire(browserManifest).resolve(`${nativeName}/package.json`);
      nativeVersion = require(nativeManifest).version ?? null;
    } catch {
      nativeVersion = null;
    }
  }
  return {
    "@oasiswww/browser": browser,
    "@oasiswww/playwright": playwright,
    ...(nativeName ? { [nativeName]: nativeVersion } : {}),
  };
}