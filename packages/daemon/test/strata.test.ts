/**
 * V-STRATA-1…5,7,8 — EnvoyHome Local Strata (Design §8.5.2 / P2-T).
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile, chmod, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { homePaths } from "../dist/home-paths.js";
import { ProviderStore } from "../dist/providers-store.js";
import {
  assertHomeStrataSha256,
  HOME_STRATA_RELEASE_TAG,
  resolveHomeStrataControlAsset,
  resolveHomeStrataControlDownloadUrls,
  resolveHomeStrataDownloadRegion,
} from "../dist/local-engine/strata-manifest.js";
import {
  parseStrataEnvelope,
  resolveStrataCliPath,
  runStrataCli,
} from "../dist/local-engine/strata-cli.js";
import { buildStrataLaunchArgs, parseStrataPlanBytes } from "../dist/local-engine/strata-launch.js";
import { HOME_STRATA_PORT, HOME_STRATA_PROVIDER_ID } from "../dist/local-engine/ports.js";
import { StrataService, sha256Buffer } from "../dist/local-engine/strata-service.js";
import { listHomeStrataCatalogWithFit } from "../dist/local-engine/strata-catalog.js";
import { detectLocalPlatform } from "../dist/local-engine/platform.js";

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
    family: "Qwen3.8-Flash-Next",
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
  probeRunning = false;
  await strata.restoreOnBoot();
  for (let i = 0; i < 50; i++) {
    const st = await strata.getStatus();
    if (!st.operationInProgress) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal((await strata.getStatus()).operationInProgress, false);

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
});

test("V-STRATA-8: embed ports untouched by Strata module", async () => {
  const ports = await import("../dist/local-engine/ports.js");
  assert.equal(ports.HOME_EMBED_ENGINE_PORT, 18793);
  assert.equal(ports.HOME_LOCAL_ENGINE_PORT, 18792);
  assert.equal(ports.HOME_STRATA_PORT, 18794);
  assert.notEqual(ports.HOME_STRATA_PORT, ports.HOME_EMBED_ENGINE_PORT);
  // Launch args never point at embed.
  const args = buildStrataLaunchArgs({
    family: "Inkling-2-Mini",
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
      await mkdir(destDir, { recursive: true });
      const cli = join(destDir, "strata");
      await writeFile(cli, "#!/bin/sh\necho strata-test\n", { mode: 0o755 });
      await chmod(cli, 0o755);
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
