/**
 * V-STRATA-1…5,7,8 — EnvoyHome Local Strata (Design §8.5.2 / P2-T).
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile, chmod, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { homePaths } from "../dist/home-paths.js";
import { ProviderStore } from "../dist/providers-store.js";
import {
  assertHomeStrataSha256,
  HOME_STRATA_RELEASE_TAG,
  isHomeStrataPackSourceFailoverable,
  resolveHomeStrataControlAsset,
  resolveHomeStrataControlDownloadUrls,
  resolveHomeStrataDownloadRegion,
  resolveHomeStrataPackSourceAttempts,
} from "../dist/local-engine/strata-manifest.js";
import {
  isStrataAccessError,
  parseStrataEnvelope,
  resolveStrataCliPath,
  resolveStrataCliPathAsync,
  resolveStrataCliInvocation,
  runStrataCli,
  strataCliEnv,
  strataCliWorkdir,
} from "../dist/local-engine/strata-cli.js";
import { buildStrataLaunchArgs, parseStrataPlanBytes } from "../dist/local-engine/strata-launch.js";
import { HOME_STRATA_PORT, HOME_STRATA_PROVIDER_ID } from "../dist/local-engine/ports.js";
import {
  StrataService,
  modelMatchesStrataFamily,
  sha256Buffer,
} from "../dist/local-engine/strata-service.js";
import {
  getHomeStrataCatalogFamily,
  HOME_STRATA_CATALOG,
  listHomeStrataCatalogWithFit,
  resolveHomeStrataLaunchSpec,
} from "../dist/local-engine/strata-catalog.js";
import { detectLocalPlatform } from "../dist/local-engine/platform.js";

/** Mirrors CDN Windows zip (`bin/strata.cmd`); Unix uses root `strata`. */
async function plantMockStrataCliExtract(destDir: string): Promise<void> {
  await mkdir(destDir, { recursive: true });
  if (process.platform === "win32") {
    await mkdir(join(destDir, "bin"), { recursive: true });
    await writeFile(join(destDir, "strata.py"), "# mock\r\n");
    await writeFile(
      join(destDir, "bin", "strata.cmd"),
      `@echo off\r
if "%~1"=="--version" (echo strata 0.0.0-test & exit /b 0)\r
echo {"schema_version":1,"ok":true}\r
exit /b 0\r
`,
    );
    return;
  }
  const cli = join(destDir, "strata");
  await writeFile(cli, "#!/bin/sh\necho strata-test\n", { mode: 0o755 });
  await chmod(cli, 0o755);
}

test("resolveStrataCliPathAsync: finds nested windows-style strata.exe", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-strata-nest-"));
  const nested = join(root, "strata-control-0.1.78-windows-x86_64");
  await mkdir(nested, { recursive: true });
  await writeFile(join(nested, "strata.exe"), "fake", { mode: 0o644 });
  assert.equal(resolveStrataCliPath(root), undefined);
  const found = await resolveStrataCliPathAsync(root);
  assert.ok(found?.endsWith("strata.exe"));
});

test("resolveStrataCliInvocation: Windows .cmd runs via cmd.exe /c", () => {
  const cli = "C:\\EnvoyHome\\local-engine\\strata\\bin\\strata.cmd";
  const inv = resolveStrataCliInvocation(
    cli,
    ["launch", "--plan", "--no-tui", "--output", "json"],
    "win32",
  );
  assert.equal(inv.file, process.env.ComSpec ?? "cmd.exe");
  assert.deepEqual(inv.argv.slice(0, 4), ["/d", "/s", "/c", cli]);
  assert.equal(inv.argv[4], "launch");
  const unix = resolveStrataCliInvocation("/usr/bin/strata", ["launch"], "linux");
  assert.equal(unix.file, "/usr/bin/strata");
  assert.deepEqual(unix.argv, ["launch"]);
});

test("resolveStrataCliPath: finds bin/strata.cmd (Windows CDN control zip layout)", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-strata-cmd-"));
  await mkdir(join(root, "bin"), { recursive: true });
  await writeFile(join(root, "strata.py"), "# mock\n");
  await writeFile(join(root, "bin", "strata.cmd"), "@echo off\r\n");
  const found = resolveStrataCliPath(root);
  assert.ok(found?.replace(/\\/g, "/").endsWith("bin/strata.cmd"));
  const deep = await resolveStrataCliPathAsync(root);
  assert.equal(deep, found);
  assert.equal(
    strataCliWorkdir(found!)?.replace(/\\/g, "/"),
    root.replace(/\\/g, "/"),
  );
});

test("strata catalog: CLI family ids + hardware-picked launch argv", () => {
  const coder = getHomeStrataCatalogFamily("qwen3.8-flash-next-coder");
  assert.ok(coder);
  assert.equal(coder!.family, "coder");
  const spec = resolveHomeStrataLaunchSpec(coder!.id, coder!.family, {
    effectiveMemoryBytes: 64 * 1024 ** 3,
  });
  assert.ok(spec);
  assert.equal(spec!.model, "IQ1_M");
  const planArgs = buildStrataLaunchArgs({
    family: spec!.family,
    model: spec!.model,
    dataDir: "/tmp/strata-data",
    apiKey: "k".repeat(32),
    plan: true,
  });
  assert.ok(planArgs.includes("coder"));
  assert.ok(planArgs.includes("IQ1_M"));
  assert.equal(planArgs.includes("Coder"), false);
  for (const entry of HOME_STRATA_CATALOG) {
    assert.ok(entry.family.length > 0, entry.id);
    assert.match(entry.family, /^[a-z0-9][a-z0-9.-]*$/);
  }
});

test("modelMatchesStrataFamily: Inkling/Qwen served ids; rejects cross-family stale probe", () => {
  assert.equal(
    modelMatchesStrataFamily("Inkling-2-Mini-SQ-10", {
      family: "inkling-2-mini",
      id: "inkling-2-mini",
    }),
    true,
  );
  assert.equal(
    modelMatchesStrataFamily("qwen3.8-flash-next-q2_0", {
      family: "qwen",
      id: "qwen3.8-flash-next",
    }),
    true,
  );
  assert.equal(
    modelMatchesStrataFamily("qwen3.8-flash-next-coder-iq1_m", {
      family: "coder",
      id: "qwen3.8-flash-next-coder",
    }),
    true,
  );
  assert.equal(
    modelMatchesStrataFamily("qwen3.8-flash-next-q2_0", {
      family: "inkling-2-mini",
      id: "inkling-2-mini",
    }),
    false,
  );
  // Shared short tokens ("flash", "qwen3") must not cross-match packs.
  assert.equal(
    modelMatchesStrataFamily("qwen3.8-flash-next-q2_0", {
      family: "hy4-flash",
      id: "hy4-flash",
    }),
    false,
  );
  assert.equal(
    modelMatchesStrataFamily("qwen3.8-flash-next-q2_0", {
      family: "Qwen3.6-35B-A3B",
      id: "qwen3.6-35b-a3b",
    }),
    false,
  );
});

test("download/useNow: stale Qwen probe must not stick after switching to Inkling", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-stale-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();
  // Pretend a prior Qwen Use-now left this row on the card.
  await providers.setProvider({
    id: HOME_STRATA_PROVIDER_ID,
    kind: "local_openai_compat",
    label: "Strata · Qwen 3.8 Flash Next",
    baseUrl: `http://127.0.0.1:${HOME_STRATA_PORT}/v1`,
    model: "qwen3.8-flash-next-q2_0",
    enabled: true,
    placement: "local",
  });
  await writeFile(
    join(paths.localEngineStrataDir, process.platform === "win32" ? "strata.cmd" : "strata"),
    process.platform === "win32"
      ? "@echo off\r\nif \"%1\"==\"models\" if \"%2\"==\"list\" (echo {\"schema_version\":1,\"ok\":true,\"scope\":\"local_run_configs\",\"model_count\":1,\"models\":[{\"id\":\"inkling-2-mini-sq-10\",\"component_status\":\"present\",\"missing\":[]}]} & exit /b 0)\r\necho {\"schema_version\":1,\"ok\":true,\"serving\":true}\r\nexit /b 0\r\n"
      : `#!/bin/sh
if [ "$1" = "models" ] && [ "$2" = "list" ]; then
  echo '{"schema_version":1,"ok":true,"scope":"local_run_configs","model_count":1,"models":[{"id":"inkling-2-mini-sq-10","component_status":"present","missing":[]}]}'
  exit 0
fi
echo '{"schema_version":1,"ok":true,"serving":true}'
exit 0
`,
    { mode: 0o755 },
  );
  let probeModel = "qwen3.8-flash-next-q2_0";
  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({
      running: true,
      modelCount: 1,
      keyAccepted: true,
      firstModelId: probeModel,
    }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    waitForReady: async () => {
      probeModel = "Inkling-2-Mini-SQ-10";
    },
  });
  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({
      enabled: true,
      packReady: true,
      activeFamilyId: "qwen3.8-flash-next",
      activeModelId: "qwen3.8-flash-next-q2_0",
      downloadRegion: "auto",
      apiKey: "c".repeat(32),
      cliVersion: "0.0.0-test",
    }),
    { mode: 0o600 },
  );
  await strata.load();

  // Operator picks Inkling while /v1/models still returns the old Qwen id first.
  probeModel = "qwen3.8-flash-next-q2_0";
  await strata.downloadModel("inkling-2-mini");
  for (let i = 0; i < 200; i++) {
    const st = await strata.getStatus();
    if (!st.operationInProgress) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(
    (await strata.getStatus()).operationInProgress,
    false,
    "downloadModel job should finish before assertions",
  );
  const mid = providers.getRecord(HOME_STRATA_PROVIDER_ID);
  assert.ok(mid?.model && !/qwen/i.test(mid.model), `expected Inkling catalog id, got ${mid?.model}`);
  assert.match(String(mid?.model), /Inkling/i);
  assert.match(String(mid?.label), /Inkling/i);
  // Already selected before download — must stay enabled (not silent cloud soft-fallback).
  assert.equal(mid?.enabled, true);

  // After the new pack serves its real id, prefer the probed Inkling id.
  probeModel = "Inkling-2-Mini-SQ-10";
  await strata.useNow();
  for (let i = 0; i < 200; i++) {
    if (!(await strata.getStatus()).operationInProgress) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const after = providers.getRecord(HOME_STRATA_PROVIDER_ID);
  assert.equal(after?.model, "Inkling-2-Mini-SQ-10");
  assert.equal(after?.enabled, true);
});

test("start: must not wire Inkling catalog id while Qwen is still serving", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-noearly-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();
  await writeFile(
    join(paths.localEngineStrataDir, process.platform === "win32" ? "strata.cmd" : "strata"),
    process.platform === "win32"
      ? "@echo off\r\nif \"%1\"==\"models\" if \"%2\"==\"list\" (echo {\"schema_version\":1,\"ok\":true,\"scope\":\"local_run_configs\",\"model_count\":1,\"models\":[{\"id\":\"inkling-2-mini-sq-10\",\"component_status\":\"present\",\"missing\":[]}]} & exit /b 0)\r\necho {\"schema_version\":1,\"ok\":true,\"serving\":true}\r\nexit /b 0\r\n"
      : `#!/bin/sh
if [ "$1" = "models" ] && [ "$2" = "list" ]; then
  echo '{"schema_version":1,"ok":true,"scope":"local_run_configs","model_count":1,"models":[{"id":"inkling-2-mini-sq-10","component_status":"present","missing":[]}]}'
  exit 0
fi
echo '{"schema_version":1,"ok":true,"serving":true}'
exit 0
`,
    { mode: 0o755 },
  );
  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({
      running: true,
      modelCount: 1,
      keyAccepted: true,
      firstModelId: "qwen3.8-flash-next-q2_0",
    }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    waitForReady: async () => {},
  });
  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({
      enabled: true,
      packReady: true,
      activeFamilyId: "inkling-2-mini",
      activeLaunchQuant: "SQ-10",
      activeModelId: "Inkling-2-Mini",
      downloadRegion: "auto",
      apiKey: "e".repeat(32),
      cliVersion: "0.0.0-test",
    }),
    { mode: 0o600 },
  );
  await strata.load();
  await strata.start();
  const row = providers.getRecord(HOME_STRATA_PROVIDER_ID);
  if (row?.enabled) {
    assert.doesNotMatch(String(row.model), /^Inkling-2-Mini$/i);
  }
});

test("start/useNow: warm Qwen sidecar relaunches when Inkling is selected", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-relaunch-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();
  await writeFile(
    join(paths.localEngineStrataDir, process.platform === "win32" ? "strata.cmd" : "strata"),
    process.platform === "win32"
      ? "@echo off\r\nif \"%1\"==\"models\" if \"%2\"==\"list\" (echo {\"schema_version\":1,\"ok\":true,\"scope\":\"local_run_configs\",\"model_count\":1,\"models\":[{\"id\":\"inkling-2-mini-sq-10\",\"component_status\":\"present\",\"missing\":[]}]} & exit /b 0)\r\necho {\"schema_version\":1,\"ok\":true,\"serving\":true}\r\nexit /b 0\r\n"
      : `#!/bin/sh
if [ "$1" = "models" ] && [ "$2" = "list" ]; then
  echo '{"schema_version":1,"ok":true,"scope":"local_run_configs","model_count":1,"models":[{"id":"inkling-2-mini-sq-10","component_status":"present","missing":[]}]}'
  exit 0
fi
echo '{"schema_version":1,"ok":true,"serving":true}'
exit 0
`,
    { mode: 0o755 },
  );
  let probeModel = "qwen3.8-flash-next-q2_0";
  let probeRunning = true;
  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({
      running: probeRunning,
      modelCount: 1,
      keyAccepted: true,
      firstModelId: probeModel,
    }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    waitForReady: async () => {
      probeRunning = true;
      probeModel = "Inkling-2-Mini-SQ-10";
    },
  });
  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({
      enabled: true,
      packReady: true,
      activeFamilyId: "inkling-2-mini",
      activeModelId: "Inkling-2-Mini",
      downloadRegion: "auto",
      apiKey: "d".repeat(32),
      cliVersion: "0.0.0-test",
    }),
    { mode: 0o600 },
  );
  await strata.load();

  await strata.start();
  for (let i = 0; i < 80; i++) {
    if (!(await strata.getStatus()).operationInProgress) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const row = providers.getRecord(HOME_STRATA_PROVIDER_ID);
  assert.equal(row?.model, "Inkling-2-Mini-SQ-10");
  assert.equal(row?.enabled, true);
  assert.doesNotMatch(String(row?.model), /qwen/i);
});

test("V-STRATA-1: pin resolves + sha256 fail-closed; never install scripts", () => {
  const asset = resolveHomeStrataControlAsset(detectLocalPlatform());
  // Unsupported platforms return undefined (fail closed).
  if (asset) {
    assert.equal(asset.tag, HOME_STRATA_RELEASE_TAG);
    assert.match(asset.url, /^https:\/\/github\.com\/Niko1221\/Strata\//);
    assert.ok(asset.sha256.length === 64);
    assert.doesNotThrow(() => assertHomeStrataSha256(asset.sha256, asset.sha256, asset.archiveName));
    assert.throws(
      () => assertHomeStrataSha256("0".repeat(64), asset.sha256, asset.archiveName),
      /sha256 mismatch/,
    );
  }
  // Normative: we never invoke install.sh / install.ps1 — only archive URLs.
  if (asset) {
    assert.equal(asset.url.includes("install.sh"), false);
    assert.equal(asset.url.includes("install.ps1"), false);
  }
});

test("China region prefers operator CDN (download.envoymesh.cn)", () => {
  assert.equal(
    resolveHomeStrataDownloadRegion({ preference: "cn", env: {} }),
    "cn",
  );
  assert.equal(
    resolveHomeStrataDownloadRegion({
      preference: "auto",
      env: { LANG: "zh_CN.UTF-8", TZ: "UTC" },
    }),
    "cn",
  );
  assert.equal(
    resolveHomeStrataDownloadRegion({
      preference: "auto",
      env: { LANG: "en_US.UTF-8", TZ: "America/New_York" },
    }),
    "global",
  );
  const asset = resolveHomeStrataControlAsset({
    os: "darwin",
    arch: "arm64",
  } as import("../dist/local-engine/platform.js").LocalPlatform);
  assert.ok(asset);
  const cnUrls = resolveHomeStrataControlDownloadUrls(asset!, {
    region: "cn",
    env: {},
  });
  assert.match(cnUrls[0]!, /download\.envoymesh\.cn\/EnvoyMesh\/strata-control-/);
  assert.ok(cnUrls.some((u) => u.includes("ghfast.top/")), "CN should include GitHub proxies");
  assert.ok(cnUrls.includes(asset!.url), "CN should fall back to direct GitHub");
  const globalUrls = resolveHomeStrataControlDownloadUrls(asset!, {
    region: "global",
    env: {},
  });
  assert.match(globalUrls[0]!, /github\.com\/Niko1221\/Strata\//);
});

test("pack source attempts: cn ModelScope→mirror→HF; global HF→mirror→ModelScope", () => {
  const cn = resolveHomeStrataPackSourceAttempts("cn");
  assert.deepEqual(
    cn.map((a) => a.id),
    ["modelscope", "hf-mirror", "huggingface"],
  );
  assert.equal(cn[0]!.env.STRATA_SOURCE, "modelscope");
  assert.equal(cn[1]!.env.HF_ENDPOINT, "https://hf-mirror.com");
  assert.equal(cn[2]!.env.STRATA_SOURCE, "huggingface");

  const global = resolveHomeStrataPackSourceAttempts("global");
  assert.deepEqual(
    global.map((a) => a.id),
    ["huggingface", "hf-mirror", "modelscope"],
  );
  assert.equal(global[0]!.env.HF_ENDPOINT, "https://huggingface.co");
  assert.equal(global[2]!.env.STRATA_SOURCE, "modelscope");

  assert.equal(
    isHomeStrataPackSourceFailoverable("failed to connect to modelscope"),
    true,
  );
  assert.equal(
    isHomeStrataPackSourceFailoverable("connection refused huggingface.co"),
    true,
  );
  assert.equal(isHomeStrataPackSourceFailoverable("cancelled"), false);
  assert.equal(
    isHomeStrataPackSourceFailoverable("envoyhome.strata_disk_insufficient: need bytes"),
    false,
  );
  assert.equal(
    isHomeStrataPackSourceFailoverable("no engine for this computer", "cli-error"),
    false,
  );
});

test("CN pack download falls back past ModelScope to Hugging Face", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-srcfb-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();

  const fakeCli = join(paths.localEngineStrataDir, "strata");
  const sourcesLog = join(stateDir, "sources.log");
  await writeFile(
    fakeCli,
    `#!/bin/sh
printf '%s\\n' "$STRATA_SOURCE|$HF_ENDPOINT" >> "${sourcesLog}"
if echo "$@" | grep -q -- '--version'; then echo 'strata 0.0.0-test'; exit 0; fi
if echo "$@" | grep -q -- '--stop'; then echo '{"schema_version":1,"ok":true}'; exit 0; fi
if [ "$STRATA_SOURCE" = "modelscope" ]; then
  echo '{"schema_version":1,"ok":false,"error":{"code":"network","message":"failed to connect to modelscope"}}'
  exit 1
fi
if echo "$@" | grep -q -- '--plan'; then
  echo '{"schema_version":1,"ok":true,"plan":{"download":{"download_gb":1}}}'
  exit 0
fi
echo '{"schema_version":1,"ok":true,"serving":true}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fakeCli, 0o755);

  let probeRunning = false;
  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({
      running: probeRunning,
      modelCount: probeRunning ? 1 : 0,
      ...(probeRunning ? { keyAccepted: true, firstModelId: "Inkling-2-Mini" } : {}),
    }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    waitForReady: async () => {
      probeRunning = true;
    },
  });
  await strata.load();
  await strata.setDownloadRegion("cn");
  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({
      enabled: false,
      packReady: false,
      downloadRegion: "cn",
      apiKey: "b".repeat(32),
      cliVersion: "0.0.0-test",
    }),
    { mode: 0o600 },
  );
  await strata.load();

  await strata.downloadModel("inkling-2-mini");
  for (let i = 0; i < 80; i++) {
    if (!(await strata.getStatus()).operationInProgress) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const st = await strata.getStatus();
  assert.equal(st.operationInProgress, false);
  assert.equal(st.packReady, true, st.lastError?.message ?? "expected pack ready after HF fallback");
  assert.equal(st.phase, "serving");

  const log = await readFile(sourcesLog, "utf8");
  assert.match(log, /modelscope/);
  assert.match(log, /huggingface/);
});

test("global pack download falls back to ModelScope when Hugging Face fails", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-gfb-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();

  const fakeCli = join(paths.localEngineStrataDir, "strata");
  await writeFile(
    fakeCli,
    `#!/bin/sh
printf '%s\\n' "$STRATA_SOURCE|$HF_ENDPOINT" >> "${join(stateDir, "sources.log")}"
if echo "$@" | grep -q -- '--version'; then echo 'strata 0.0.0-test'; exit 0; fi
if echo "$@" | grep -q -- '--stop'; then echo '{"schema_version":1,"ok":true}'; exit 0; fi
# Fail official HF (and mirror) — succeed only on ModelScope.
if [ "$STRATA_SOURCE" = "huggingface" ] || [ -z "$STRATA_SOURCE" ]; then
  echo '{"schema_version":1,"ok":false,"error":{"code":"network","message":"connection refused huggingface.co"}}'
  exit 1
fi
if echo "$@" | grep -q -- '--plan'; then
  echo '{"schema_version":1,"ok":true,"plan":{"download":{"download_gb":1}}}'
  exit 0
fi
echo '{"schema_version":1,"ok":true,"serving":true}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fakeCli, 0o755);

  let probeRunning = false;
  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({
      running: probeRunning,
      modelCount: probeRunning ? 1 : 0,
      ...(probeRunning ? { keyAccepted: true, firstModelId: "Inkling-2-Mini" } : {}),
    }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    waitForReady: async () => {
      probeRunning = true;
    },
  });
  await strata.load();
  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({
      enabled: false,
      packReady: false,
      downloadRegion: "global",
      apiKey: "c".repeat(32),
      cliVersion: "0.0.0-test",
    }),
    { mode: 0o600 },
  );
  await strata.load();

  await strata.downloadModel("inkling-2-mini");
  for (let i = 0; i < 80; i++) {
    if (!(await strata.getStatus()).operationInProgress) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const st = await strata.getStatus();
  assert.equal(st.operationInProgress, false);
  assert.equal(
    st.packReady,
    true,
    st.lastError?.message ?? "expected pack ready after ModelScope fallback",
  );

  const log = await readFile(join(stateDir, "sources.log"), "utf8");
  assert.match(log, /huggingface/);
  assert.match(log, /modelscope/);
});

test("V-STRATA-2: CLI JSON adapter treats exit-0-with-error as failure", async () => {
  const dir = await mkdtemp(join(tmpdir(), "eh-strata-cli-"));
  const fake = join(dir, "strata");
  // Fake CLI: print ok:false envelope and exit 0 (upstream quirk).
  await writeFile(
    fake,
    `#!/bin/sh
echo '{"schema_version":1,"ok":false,"error":{"code":"no-engine","message":"no engine for this computer"}}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fake, 0o755);
  const result = await runStrataCli(fake, ["launch", "--plan"]);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.kind, "cli-error");
    assert.equal(result.code, "no-engine");
  }

  // Envelope parser unit
  const bad = parseStrataEnvelope(
    'noise\n{"schema_version":1,"ok":false,"error":{"code":"x","message":"y"}}\n',
  );
  assert.ok(bad);
  assert.equal(bad.ok, false);
});

test("V-STRATA-3: launch args use :18794, access local, refuse Mesh ports", () => {
  const args = buildStrataLaunchArgs({
    family: "qwen",
    model: "IQ3_S",
    dataDir: "/tmp/strata-data",
    apiKey: "secret-key",
    port: HOME_STRATA_PORT,
  });
  assert.ok(args.includes(String(HOME_STRATA_PORT)));
  assert.ok(args.includes("local"));
  assert.ok(args.includes("off")); // vision off
  assert.equal(args.includes("18790"), false);
  assert.equal(args.includes("18791"), false);
  assert.throws(
    () =>
      buildStrataLaunchArgs({
        family: "x",
        dataDir: "/tmp",
        apiKey: "k",
        port: 18790,
      }),
    /port must be 18794/,
  );
});

test("parseStrataPlanBytes reads plan.download.gb", () => {
  const bytes = parseStrataPlanBytes({
    plan: { download: { download_gb: 12.5 } },
  });
  assert.ok(bytes !== undefined);
  assert.ok(bytes! > 12 * 1024 * 1024 * 1024);
});

test("V-STRATA-4/5/7: useNow clears other locals; key reclaim; borrowed refuse", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-svc-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();

  // Plant a competing local so useNow must disable it (V-STRATA-5).
  await providers.setProvider({
    id: "envoyhome-local",
    kind: "local_llama_cpp",
    enabled: true,
    placement: "local",
    baseUrl: "http://127.0.0.1:18792/v1",
    model: "test",
  });

  // Plant fake CLI as "installed"
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  const fakeCli = join(paths.localEngineStrataDir, "strata");
  await writeFile(
    fakeCli,
    `#!/bin/sh
if echo "$@" | grep -q -- '--version'; then echo 'strata 0.0.0-test'; exit 0; fi
if [ "$1" = "models" ] && [ "$2" = "list" ]; then
  echo '{"schema_version":1,"ok":true,"scope":"local_run_configs","model_count":1,"models":[{"id":"inkling-2-mini-sq-10","component_status":"present","missing":[]}]}'
  exit 0
fi
if echo "$@" | grep -q -- '--stop'; then echo '{"schema_version":1,"ok":true}'; exit 0; fi
if echo "$@" | grep -q -- '--plan'; then echo '{"schema_version":1,"ok":true,"plan":{"download":{"download_gb":1}}}'; exit 0; fi
echo '{"schema_version":1,"ok":true,"serving":true}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fakeCli, 0o755);
  assert.ok(resolveStrataCliPath(paths.localEngineStrataDir));

  let probeRunning = false;
  let probeCount = 0;
  let probeKeyAccepted = false;
  let clearOtherLocalsCalled = 0;
  const strata = new StrataService(paths, providers, undefined, {
    downloadFile: async () => {
      throw new Error("network should not be hit in this test");
    },
    extractArchive: async () => {
      throw new Error("extract should not be hit");
    },
    probeModels: async () => ({
      running: probeRunning,
      modelCount: probeCount,
      ...(probeKeyAccepted ? { keyAccepted: true } : {}),
      ...(probeRunning && probeCount > 0 ? { firstModelId: "Inkling-2-Mini" } : {}),
    }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    // Tests never hit a real :18794 — inject instant readiness.
    waitForReady: async () => {
      probeRunning = true;
      probeCount = 1;
      probeKeyAccepted = true;
    },
    clearOtherLocals: async () => {
      clearOtherLocalsCalled += 1;
      const local = providers.getRecord("envoyhome-local");
      if (local) {
        await providers.setProvider({
          id: "envoyhome-local",
          kind: "local_llama_cpp",
          enabled: false,
        });
      }
    },
  });
  await strata.load();

  // Simulate pack ready without multi-GB download (V-STRATA-4 boot path).
  const cfgPath = paths.localEngineStrataConfigJson;
  await writeFile(
    cfgPath,
    JSON.stringify({
      enabled: true,
      packReady: true,
      activeFamilyId: "inkling-2-mini",
      downloadRegion: "auto",
      apiKey: "a".repeat(32),
      cliVersion: "0.0.0-test",
    }),
    { mode: 0o600 },
  );
  await strata.load();

  // Boot restore must not download (V-STRATA-4); start is detached.
  // Start now selects (2026-12-13o) — may clear the planted competing local.
  probeRunning = false;
  await strata.restoreOnBoot();
  for (let i = 0; i < 200; i++) {
    const st = await strata.getStatus();
    if (!st.operationInProgress) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal((await strata.getStatus()).operationInProgress, false);

  // Re-plant competing local for the borrowed-gate check (boot Start may have cleared it).
  await providers.setProvider({
    id: "envoyhome-local",
    kind: "local_llama_cpp",
    enabled: true,
    placement: "local",
    baseUrl: "http://127.0.0.1:18792/v1",
    model: "test",
  });

  // Borrowed before clearOtherLocals — use a fresh service so weStarted is false.
  const strataBorrowedGate = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({ running: true, modelCount: 1 }),
    waitForReady: async () => {},
    clearOtherLocals: async () => {
      clearOtherLocalsCalled += 1;
    },
  });
  await strataBorrowedGate.load();
  const clearsBefore = clearOtherLocalsCalled;
  await assert.rejects(() => strataBorrowedGate.useNow(), /borrowed/);
  assert.equal(clearOtherLocalsCalled, clearsBefore);
  assert.equal(providers.getRecord("envoyhome-local")?.enabled, true);

  probeRunning = true;
  probeCount = 1;
  probeKeyAccepted = true;
  const used = await strata.useNow();
  assert.equal(used.ok, true);
  assert.equal(used.providerId, HOME_STRATA_PROVIDER_ID);
  assert.equal(clearOtherLocalsCalled, clearsBefore + 1);
  assert.equal(providers.getRecord("envoyhome-local")?.enabled, false);
  // useNow must re-enable Strata config so boot restore can run (V-STRATA-5).
  const cfgAfter = JSON.parse(await readFile(cfgPath, "utf8")) as {
    enabled?: boolean;
    activeModelId?: string;
  };
  assert.equal(cfgAfter.enabled, true);
  // Served model id from /v1/models wins over catalog family name.
  assert.equal(cfgAfter.activeModelId, "Inkling-2-Mini");
  const listed = providers.listProviders("alice");
  assert.equal(JSON.stringify(listed).includes("aaaaaaaa"), false);
  const row = listed.providers.find((p) => p.id === HOME_STRATA_PROVIDER_ID) as {
    enabled?: boolean;
    hasSecret?: boolean;
    model?: string;
  };
  assert.equal(row?.enabled, true);
  assert.equal(row?.hasSecret, true);
  assert.equal(row?.model, "Inkling-2-Mini");

  // Fresh process + keyAccepted ⇒ reclaim (not borrowed); stop allowed.
  const strataReclaim = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({
      running: true,
      modelCount: 1,
      keyAccepted: true,
    }),
  });
  await strataReclaim.load();
  const stReclaim = await strataReclaim.getStatus();
  assert.equal(stReclaim.borrowed, false);
  assert.equal(stReclaim.running, true);
  await strataReclaim.stop(); // must not throw

  // Fresh process + running without keyAccepted ⇒ borrowed; stop refused (V-STRATA-7).
  const strataBorrowed = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({ running: true, modelCount: 1 }),
  });
  await strataBorrowed.load();
  const stBorrowed = await strataBorrowed.getStatus();
  assert.equal(stBorrowed.borrowed, true);
  await assert.rejects(() => strataBorrowed.stop(), /borrowed/);
  await assert.rejects(() => strataBorrowed.downloadModel("inkling-2-mini"), /borrowed/);

  // Catalog fit list
  const cat = await strata.getCatalog();
  assert.ok(cat.entries.length >= 1);
  assert.ok(listHomeStrataCatalogWithFit({ effectiveMemoryBytes: 64 * 1024 ** 3 }).length >= 1);

  // Detached start: returns immediately; job drives readiness (Cancel-capable).
  // Design 2026-12-13o: Start selects Strata even when another local was re-enabled.
  await providers.setProvider({
    id: HOME_STRATA_PROVIDER_ID,
    kind: "local_openai_compat",
    enabled: false,
    placement: "local",
  });
  await providers.setProvider({
    id: "envoyhome-local",
    kind: "local_llama_cpp",
    enabled: true,
    placement: "local",
    baseUrl: "http://127.0.0.1:18792/v1",
    model: "test",
  });
  const clearsBeforeStart = clearOtherLocalsCalled;
  probeRunning = false;
  probeCount = 0;
  probeKeyAccepted = false;
  const startAns = await strata.start();
  assert.equal(startAns.ok, true);
  for (let i = 0; i < 80; i++) {
    const st = await strata.getStatus();
    if (!st.operationInProgress) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  const afterStart = await strata.getStatus();
  assert.equal(afterStart.operationInProgress, false);
  assert.equal(afterStart.running, true);
  assert.equal(afterStart.providerSelected, true);
  assert.ok(clearOtherLocalsCalled > clearsBeforeStart);
  assert.equal(providers.getRecord("envoyhome-local")?.enabled, false);

  probeRunning = false;
  probeCount = 0;
  await strata.stop();
  assert.equal(providers.getRecord(HOME_STRATA_PROVIDER_ID)?.enabled, false);
  const afterStop = await strata.getStatus();
  assert.equal(afterStop.providerSelected, false);
  assert.equal(afterStop.running, false);
  const cfgStopped = JSON.parse(await readFile(cfgPath, "utf8")) as { enabled?: boolean };
  assert.equal(cfgStopped.enabled, false, "owner Stop must opt out of boot restore");

  const strataNoRestore = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({ running: false, modelCount: 0 }),
    waitForReady: async () => {
      throw new Error("restore must not start when owner stopped");
    },
  });
  await strataNoRestore.load();
  await strataNoRestore.restoreOnBoot();
  assert.equal((await strataNoRestore.getStatus()).running, false);
});

test("V-STRATA-8: embed ports untouched by Strata module", async () => {
  const ports = await import("../dist/local-engine/ports.js");
  assert.equal(ports.HOME_EMBED_ENGINE_PORT, 18793);
  assert.equal(ports.HOME_LOCAL_ENGINE_PORT, 18792);
  assert.equal(ports.HOME_STRATA_PORT, 18794);
  assert.notEqual(ports.HOME_STRATA_PORT, ports.HOME_EMBED_ENGINE_PORT);
  // Launch args never point at embed.
  const args = buildStrataLaunchArgs({
    family: "inkling-2-mini",
    model: "SQ-10",
    dataDir: "/tmp/x",
    apiKey: "k",
  });
  assert.equal(args.includes("18793"), false);
});

test("V-STRATA-1 install: CDN is cdn-trusted; GitHub/proxy sha256 fail-closed (Adapt Mesh)", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-inst-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();

  const asset = resolveHomeStrataControlAsset(detectLocalPlatform());
  if (!asset) return;

  let shaCalls = 0;
  let lastDownloadUrl = "";
  const strata = new StrataService(paths, providers, undefined, {
    downloadFile: async (url, dest) => {
      lastDownloadUrl = url;
      // Mesh floor is 10 MiB — write enough to pass size check.
      await writeFile(dest, Buffer.alloc(10_500_000, 1));
    },
    extractArchive: async (_archive, destDir) => {
      await plantMockStrataCliExtract(destDir);
    },
    sha256File: async () => {
      shaCalls += 1;
      return asset.sha256;
    },
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    probeModels: async () => ({ running: false, modelCount: 0 }),
  });
  await strata.load();
  await strata.setDownloadRegion("cn"); // CDN first — Adapt Mesh: skip pin sha
  await strata.install();
  for (let i = 0; i < 50; i++) {
    const st = await strata.getStatus();
    if (!st.operationInProgress) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const st = await strata.getStatus();
  assert.equal(st.cliInstalled, true);
  assert.ok(resolveStrataCliPath(paths.localEngineStrataDir));
  assert.match(lastDownloadUrl, /download\.envoymesh\.cn/);
  assert.equal(shaCalls, 0, "CDN install must not require pin sha256");

  // GitHub/proxy path: sha256 mismatch fails closed (V-STRATA-1).
  const badState = await mkdtemp(join(tmpdir(), "eh-strata-badsha-"));
  const badPaths = homePaths(badState);
  await mkdir(badPaths.providersDir, { recursive: true });
  await mkdir(badPaths.secretsDir, { recursive: true });
  const badProviders = new ProviderStore(badPaths);
  await badProviders.load();
  const bad = new StrataService(badPaths, badProviders, undefined, {
    downloadFile: async (_url, dest) => {
      await writeFile(dest, Buffer.alloc(10_500_000, 2));
    },
    extractArchive: async () => {
      throw new Error("must not extract on sha mismatch");
    },
    sha256File: async () => "0".repeat(64),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    probeModels: async () => ({ running: false, modelCount: 0 }),
  });
  await bad.load();
  await bad.setDownloadRegion("global"); // GitHub first → pending → sha256
  await bad.install();
  for (let i = 0; i < 50; i++) {
    const s = await bad.getStatus();
    if (!s.operationInProgress) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const badSt = await bad.getStatus();
  assert.equal(badSt.cliInstalled, false);
  assert.ok(badSt.lastError, "install must surface lastError on sha mismatch");
  assert.match(badSt.lastError.message, /sha256|download_failed/i);
  void sha256Buffer;
});

test("XDG isolation env overrides root-owned ~/.local/share defaults", () => {
  const env = strataCliEnv(
    {
      PATH: "/usr/bin",
      XDG_DATA_HOME: "/bad/root-share",
      XDG_CONFIG_HOME: "/bad/config",
      TMPDIR: "/bad/tmp",
    },
    {
      XDG_DATA_HOME: "/tmp/eh-strata-xdg",
      XDG_CONFIG_HOME: "/tmp/eh-strata-xdg/config",
      XDG_STATE_HOME: "/tmp/eh-strata-xdg/state",
      XDG_CACHE_HOME: "/tmp/eh-strata-xdg/cache",
      STRATA_HOME: "/tmp/eh-strata-xdg/strata-home",
      TMPDIR: "/tmp/eh-strata-xdg/tmp",
    },
  );
  assert.equal(env.XDG_DATA_HOME, "/tmp/eh-strata-xdg");
  assert.equal(env.XDG_CONFIG_HOME, "/tmp/eh-strata-xdg/config");
  assert.equal(env.TMPDIR, "/tmp/eh-strata-xdg/tmp");
  assert.equal(env.STRATA_HOME, "/tmp/eh-strata-xdg/strata-home");
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(
    isStrataAccessError(
      "Permission denied: '/Users/x/.local/share/strata' — run strata repair-access",
    ),
    true,
  );
  assert.equal(isStrataAccessError("model not found"), false);
  assert.ok(homePaths("/tmp/eh").localEngineStrataXdgHome.endsWith("strata-xdg"));
});

test("repairAccess creates writable strata-xdg tree", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-repair-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();
  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({ running: false, modelCount: 0 }),
  });
  await strata.load();
  const ans = await strata.repairAccess();
  assert.equal(ans.ok, true);
  assert.equal(existsSync(paths.localEngineStrataXdgHome), true);
  assert.equal(existsSync(join(paths.localEngineStrataXdgHome, "strata", "components")), true);
  assert.equal(existsSync(join(paths.localEngineStrataXdgHome, "tmp")), true);
});

test("uninstall: idle CLI removes install dir without stop hang; borrowed refused", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-un-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  await mkdir(paths.localEngineStrataArchivesDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();

  const fakeCli = join(paths.localEngineStrataDir, "strata");
  await writeFile(
    fakeCli,
    `#!/bin/sh
if echo "$@" | grep -q -- '--stop'; then
  sleep 30
  echo '{"schema_version":1,"ok":true}'
  exit 0
fi
echo '{"schema_version":1,"ok":true}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fakeCli, 0o755);
  await writeFile(join(paths.localEngineStrataArchivesDir, "keep.bin"), "x");
  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({
      enabled: true,
      packReady: false,
      downloadRegion: "auto",
      cliVersion: "0.0.0-test",
    }),
    { mode: 0o600 },
  );

  await providers.setProvider({
    id: HOME_STRATA_PROVIDER_ID,
    kind: "local_openai_compat",
    enabled: true,
    placement: "local",
    baseUrl: "http://127.0.0.1:18794/v1",
    model: "test",
  });

  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({ running: false, modelCount: 0 }),
  });
  await strata.load();
  assert.equal((await strata.getStatus()).cliInstalled, true);

  // Idle uninstall must not invoke a long `--stop` (would trip desktop RPC timeout).
  const t0 = Date.now();
  const ans = await strata.uninstall({ deleteModels: false });
  assert.equal(ans.ok, true);
  assert.ok(Date.now() - t0 < 5_000, "idle uninstall must finish quickly");
  assert.equal((await strata.getStatus()).cliInstalled, false);
  assert.equal(existsSync(fakeCli), false);
  assert.equal(existsSync(paths.localEngineStrataArchivesDir), false);
  assert.equal(providers.getRecord(HOME_STRATA_PROVIDER_ID), undefined);

  // Replant + borrowed refuse
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  await writeFile(fakeCli, "#!/bin/sh\necho ok\n", { mode: 0o755 });
  await chmod(fakeCli, 0o755);
  const borrowed = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({ running: true, modelCount: 1 }),
  });
  await borrowed.load();
  await assert.rejects(() => borrowed.uninstall(), /borrowed/);
  assert.equal(existsSync(fakeCli), true);
});

test("uninstall: jobEpoch blocks late install rename after wipe", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-race-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();

  let extractStarted: () => void = () => {};
  const extractGate = new Promise<void>((resolve) => {
    extractStarted = resolve;
  });
  let finishExtract: () => void = () => {};
  const extractHold = new Promise<void>((resolve) => {
    finishExtract = resolve;
  });

  const asset = resolveHomeStrataControlAsset(detectLocalPlatform());
  if (!asset) return;

  const strata = new StrataService(paths, providers, undefined, {
    downloadFile: async (_url, dest) => {
      await writeFile(dest, Buffer.alloc(10_500_000, 1));
    },
    extractArchive: async (_archive, dest) => {
      extractStarted();
      await extractHold;
      await mkdir(dest, { recursive: true });
      await writeFile(join(dest, "strata"), "#!/bin/sh\necho ok\n", { mode: 0o755 });
      await chmod(join(dest, "strata"), 0o755);
    },
    sha256File: async () => asset.sha256,
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    probeModels: async () => ({ running: false, modelCount: 0 }),
  });
  await strata.load();
  await strata.setDownloadRegion("global");

  await strata.install();
  await extractGate;
  // Uninstall while extract is held — bumps epoch; release extract so the job
  // can settle (and self-clean) without waiting the 60s uninstall backup cap.
  const unPromise = strata.uninstall({ deleteModels: false });
  await new Promise((r) => setTimeout(r, 30));
  finishExtract();
  const un = await unPromise;
  assert.equal(un.ok, true);
  for (let i = 0; i < 40; i++) {
    if (!(await strata.getStatus()).operationInProgress) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal((await strata.getStatus()).cliInstalled, false);
  assert.equal(existsSync(join(paths.localEngineStrataDir, "strata")), false);
  assert.equal((await strata.getStatus()).lastError, undefined);
});

test("cancelJob clears a long starting wait", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-cancel-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();

  const fakeCli = join(paths.localEngineStrataDir, "strata");
  await writeFile(
    fakeCli,
    `#!/bin/sh
if echo "$@" | grep -q -- '--plan'; then
  echo '{"schema_version":1,"ok":true,"plan":{"download":{"download_gb":1}}}'
  exit 0
fi
echo '{"schema_version":1,"ok":true,"serving":true}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fakeCli, 0o755);

  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({ running: false, modelCount: 0 }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    waitForReady: async ({ signal }) => {
      while (!signal?.aborted) {
        await new Promise((r) => setTimeout(r, 40));
      }
      throw new Error("cancelled");
    },
  });
  await strata.load();

  await strata.downloadModel("inkling-2-mini");
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await strata.getStatus()).operationInProgress, true);
  await strata.cancelJob();
  const st = await strata.getStatus();
  assert.equal(st.operationInProgress, false);
  assert.notEqual(st.phase, "starting");
});

test("removeModel cancels an in-flight download then deletes partial bytes", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-rm-dl-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();

  const fakeCli = join(paths.localEngineStrataDir, "strata");
  await writeFile(
    fakeCli,
    `#!/bin/sh
if echo "$@" | grep -q -- '--plan'; then
  echo '{"schema_version":1,"ok":true,"plan":{"download":{"download_gb":1}}}'
  exit 0
fi
if echo "$@" | grep -q -- 'launch'; then
  sleep 120
  echo '{"schema_version":1,"ok":true,"serving":true}'
  exit 0
fi
echo '{"schema_version":1,"ok":true}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fakeCli, 0o755);

  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({ running: false, modelCount: 0 }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    waitForReady: async () => undefined,
  });
  await strata.load();

  const partialDir = join(paths.localEngineStrataDataDir, "models", "inkling-2-mini");
  await mkdir(partialDir, { recursive: true });
  await writeFile(
    join(partialDir, "Inkling-2-Mini-SQ-10.strata.part"),
    Buffer.alloc(60 * 1024 * 1024),
  );

  await strata.downloadModel("inkling-2-mini");
  await new Promise((r) => setTimeout(r, 60));
  assert.equal((await strata.getStatus()).operationInProgress, true);

  const rm = await strata.removeModel("inkling-2-mini");
  assert.equal(rm.ok, true);
  assert.ok(rm.removedPaths >= 1);
  const st = await strata.getStatus();
  assert.equal(st.operationInProgress, false);
  assert.ok(!st.catalog?.find((e) => e.id === "inkling-2-mini")?.installed);
  assert.equal(existsSync(partialDir), false);
});

test("setActiveModel + removeModel: multi-pack switch and delete", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-multi-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  const providers = new ProviderStore(paths);
  await providers.load();

  const removeLog = join(stateDir, "remove.log");
  const fakeCli = join(paths.localEngineStrataDir, "strata");
  await writeFile(
    fakeCli,
    `#!/bin/sh
if [ "$1" = "models" ] && [ "$2" = "remove" ]; then
  echo "$@" >> "${removeLog}"
  echo '{"schema_version":1,"ok":true}'
  exit 0
fi
if echo "$@" | grep -q -- '--stop'; then echo '{"schema_version":1,"ok":true}'; exit 0; fi
if echo "$@" | grep -q -- '--plan'; then
  echo '{"schema_version":1,"ok":true,"plan":{"download":{"download_gb":1}}}'
  exit 0
fi
echo '{"schema_version":1,"ok":true,"serving":true}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fakeCli, 0o755);

  let probeRunning = false;
  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({
      running: probeRunning,
      modelCount: probeRunning ? 1 : 0,
      ...(probeRunning ? { keyAccepted: true, firstModelId: "qwen" } : {}),
    }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    waitForReady: async () => {
      probeRunning = true;
    },
  });
  await strata.load();

  await strata.downloadModel("inkling-2-mini");
  for (let i = 0; i < 80; i++) {
    if (!(await strata.getStatus()).operationInProgress) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  let st = await strata.getStatus();
  assert.ok(st.catalog?.find((e) => e.id === "inkling-2-mini")?.installed);

  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({
      ...(JSON.parse(await readFile(paths.localEngineStrataConfigJson, "utf8")) as object),
      installedFamilyIds: ["inkling-2-mini", "qwen3.8-flash-next"],
      activeFamilyId: "qwen3.8-flash-next",
      packReady: true,
      activeLaunchQuant: "IQ2_XS",
      apiKey: "c".repeat(32),
      enabled: true,
    }),
    { mode: 0o600 },
  );
  await strata.load();

  await strata.setActiveModel("inkling-2-mini");
  st = await strata.getStatus();
  assert.equal(st.activeFamilyId, "inkling-2-mini");
  assert.equal(st.packReady, true);

  await mkdir(paths.localEngineStrataDataDir, { recursive: true });
  const qwenDir = join(paths.localEngineStrataDataDir, "models", "qwen");
  await mkdir(qwenDir, { recursive: true });
  await writeFile(
    join(qwenDir, "shard.part"),
    Buffer.alloc(60 * 1024 * 1024),
  );
  await mkdir(paths.localEngineStrataXdgHome, { recursive: true });
  const strataHome = join(paths.localEngineStrataXdgHome, "strata-home");
  await mkdir(strataHome, { recursive: true });
  await writeFile(join(strataHome, "strata-qwen3.8-flash-next-q2_0.json"), "{}\n");

  await strata.removeModel("qwen3.8-flash-next");
  st = await strata.getStatus();
  assert.ok(
    !st.catalog?.find((e) => e.id === "qwen3.8-flash-next")?.installed,
  );
  assert.equal(existsSync(qwenDir), false);
});

test("start: launch uses installed SQ-10, not hardware-pick SQ-20", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-quant-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });

  const launchLog = join(stateDir, "launch.log");
  const fakeCli = join(paths.localEngineStrataDir, "strata");
  await writeFile(
    fakeCli,
    `#!/bin/sh
if [ "$1" = "models" ] && [ "$2" = "list" ]; then
  echo '{"schema_version":1,"ok":true,"scope":"local_run_configs","model_count":1,"models":[{"id":"inkling-2-mini-sq-10","component_status":"present","missing":[]}]}'
  exit 0
fi
if echo "$@" | grep -q -- '--stop'; then echo '{"schema_version":1,"ok":true}'; exit 0; fi
if echo "$@" | grep -q -- 'launch'; then
  echo "$@" >> "${launchLog}"
  echo '{"schema_version":1,"ok":true,"serving":true}'
  exit 0
fi
echo '{"schema_version":1,"ok":true}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fakeCli, 0o755);

  const providers = new ProviderStore(paths);
  await providers.load();

  let probeRunning = false;
  const strata = new StrataService(paths, providers, undefined, {
    probeModels: async () => ({
      running: probeRunning,
      modelCount: probeRunning ? 1 : 0,
      ...(probeRunning ? { keyAccepted: true, firstModelId: "Inkling-2-Mini-SQ-10" } : {}),
    }),
    freeBytes: async () => 100 * 1024 * 1024 * 1024,
    waitForReady: async () => {
      probeRunning = true;
    },
  });

  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({
      enabled: true,
      packReady: true,
      activeFamilyId: "inkling-2-mini",
      activeLaunchQuant: "SQ-20",
      installedFamilyIds: ["inkling-2-mini"],
      downloadRegion: "auto",
      apiKey: "e".repeat(32),
      cliVersion: "0.0.0-test",
    }),
    { mode: 0o600 },
  );
  await strata.load();

  await strata.start();
  for (let i = 0; i < 120; i++) {
    if (!(await strata.getStatus()).operationInProgress) break;
    await new Promise((r) => setTimeout(r, 25));
  }

  const log = await readFile(launchLog, "utf8");
  assert.match(log, /--model/);
  assert.match(log, /SQ-10/);
  assert.doesNotMatch(log, /\bSQ-20\b/);
  const st = await strata.getStatus();
  assert.equal(st.activeFamilyId, "inkling-2-mini");
});

test("pack discovery: stale installedFamilyIds demoted when CLI lists no ready pack", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-strata-stale-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.providersDir, { recursive: true });
  await mkdir(paths.secretsDir, { recursive: true });
  await mkdir(paths.localEngineStrataDir, { recursive: true });

  const fakeCli = join(paths.localEngineStrataDir, "strata");
  await writeFile(
    fakeCli,
    `#!/bin/sh
if [ "$1" = "models" ] && [ "$2" = "list" ]; then
  echo '{"schema_version":1,"ok":true,"scope":"local_run_configs","models":[],"model_count":0}'
  exit 0
fi
echo '{"schema_version":1,"ok":true}'
exit 0
`,
    { mode: 0o755 },
  );
  await chmod(fakeCli, 0o755);

  const providers = new ProviderStore(paths);
  await providers.load();
  const strata = new StrataService(paths, providers);
  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({
      enabled: false,
      packReady: true,
      activeFamilyId: "inkling-2-mini",
      installedFamilyIds: ["inkling-2-mini"],
      downloadRegion: "auto",
      apiKey: "f".repeat(32),
    }),
    { mode: 0o600 },
  );
  await strata.load();
  const cat = await strata.getCatalog();
  const ink = cat.entries.find((e) => e.id === "inkling-2-mini");
  assert.equal(ink?.installed, false);
  const st = await strata.getStatus();
  assert.equal(st.packReady, false);
});
