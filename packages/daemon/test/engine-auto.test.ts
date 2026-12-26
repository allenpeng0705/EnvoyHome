// V-OUT-34 — Oasis-only engine choice (Design §9.5f.1).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  __resetEngineReadinessForTests,
  __setEngineReadinessForTests,
  isExtractBackendChoice,
  isExtractBackendReady,
  isHeadlessEngineReady,
  isManagedEngineChoice,
  isSerpBrowserEngineChoice,
  probeEngineReadiness,
  resolveExtractBackend,
  resolveManagedEngine,
  resolveSerpBrowserEngine,
} from "../dist/engine-auto.js";
import { WebSearchService } from "../dist/web-search.js";
import { BrowserControlService } from "../dist/browser-control.js";
import { homePaths } from "../dist/home-paths.js";

const dirs: string[] = [];
after(async () => {
  __resetEngineReadinessForTests();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }).catch(() => undefined);
});

async function stateDir(prefix: string): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

test("V-OUT-34: engine choice validators accept only auto/fetch/oasis", () => {
  for (const v of ["auto", "fetch", "oasis"]) assert.equal(isExtractBackendChoice(v), true);
  for (const v of ["webkit", "firefox"]) assert.equal(isExtractBackendChoice(v), false);
  for (const v of ["auto", "oasis"]) {
    assert.equal(isSerpBrowserEngineChoice(v), true);
    assert.equal(isManagedEngineChoice(v), true);
  }
  for (const v of ["webkit", "firefox"]) {
    assert.equal(isSerpBrowserEngineChoice(v), false);
    assert.equal(isManagedEngineChoice(v), false);
  }
});

test("V-OUT-34: resolve Oasis when ready, fetch/null otherwise", () => {
  assert.equal(resolveExtractBackend("auto", { oasisReady: true }), "oasis");
  assert.equal(resolveExtractBackend("auto", {}), "fetch");
  assert.equal(resolveExtractBackend("fetch", { oasisReady: true }), "fetch");
  assert.equal(resolveExtractBackend("oasis", {}), "oasis");

  assert.equal(resolveSerpBrowserEngine("auto", { oasisReady: true }), "oasis");
  assert.equal(resolveSerpBrowserEngine("auto", {}), null);
  assert.equal(resolveSerpBrowserEngine("oasis", {}), null);

  assert.equal(resolveManagedEngine("auto", { oasisReady: true }), "oasis");
  assert.equal(resolveManagedEngine("auto", {}), null);

  assert.equal(isHeadlessEngineReady(null, { oasisReady: true }), false);
  assert.equal(isHeadlessEngineReady("oasis", { oasisReady: true }), true);
  assert.equal(isHeadlessEngineReady("oasis", {}), false);
  assert.equal(isExtractBackendReady("fetch", {}), true);
  assert.equal(isExtractBackendReady("oasis", { oasisReady: true }), true);
  assert.equal(isExtractBackendReady("oasis", {}), false);
});

test("V-OUT-34: probeEngineReadiness maps probeOasis result", async () => {
  __resetEngineReadinessForTests();
  assert.deepEqual(await probeEngineReadiness({ probeOasis: async () => ({ status: "ready" }) }), { oasisReady: true });
  assert.deepEqual(await probeEngineReadiness({ probeOasis: async () => ({ status: "missing" }) }), { oasisReady: false });
});

test("V-OUT-34: web_search public config is Oasis-only and has no legacy runtime fields", async () => {
  __setEngineReadinessForTests({ oasisReady: true });
  const d = await stateDir("eh-auto-oasis-");
  try {
    const web = new WebSearchService(homePaths(d));
    await web.load();
    await web.setConfig({ provider: "browser", fallback: "browser", serpBrowserEngine: "auto", extractBackend: "auto" });
    const pub = await web.getPublicConfig();
    assert.equal(pub.effectiveExtractBackend, "oasis");
    assert.equal(pub.effectiveSerpBrowserEngine, "oasis");
    assert.equal(pub.oasisRuntime, "ready");
    assert.equal("browserInstallHint" in pub, false);

    await web.setConfig({ serpBrowserEngine: "oasis", extractBackend: "oasis" });
    assert.equal((await web.getPublicConfig()).serpBrowserEngine, "oasis");
  } finally {
    __resetEngineReadinessForTests();
  }
});

test("V-OUT-34: web_search reports Oasis missing when not ready", async () => {
  __setEngineReadinessForTests({ oasisReady: false });
  const d = await stateDir("eh-auto-missing-");
  try {
    const web = new WebSearchService(homePaths(d));
    await web.load();
    await web.setConfig({ provider: "browser", fallback: "browser", serpBrowserEngine: "auto", extractBackend: "auto" });
    const pub = await web.getPublicConfig();
    assert.equal(pub.effectiveExtractBackend, "fetch");
    assert.equal(pub.effectiveSerpBrowserEngine, undefined);
    assert.equal(pub.ready, false);
    assert.equal(pub.oasisRuntime, "missing");
    assert.match(pub.unavailableReason ?? "", /Oasis/i);
  } finally {
    __resetEngineReadinessForTests();
  }
});

test("V-OUT-34: managed browser config requires Oasis and exposes no legacy engine choices", async () => {
  __setEngineReadinessForTests({ oasisReady: true });
  const d = await stateDir("eh-auto-managed-");
  try {
    const browser = new BrowserControlService(homePaths(d));
    await browser.load();
    await browser.setConfig({ enabled: true, managedEngine: "auto" });
    const pub = await browser.getPublicConfig();
    assert.equal(pub.effectiveManagedEngine, "oasis");
    assert.equal(pub.oasisRuntime, "ready");
  } finally {
    __resetEngineReadinessForTests();
  }
});

test("V-OUT-34: managed browser is not ready when Oasis is missing", async () => {
  __setEngineReadinessForTests({ oasisReady: false });
  const d = await stateDir("eh-auto-managed-missing-");
  try {
    const browser = new BrowserControlService(homePaths(d));
    await browser.load();
    await browser.setConfig({ enabled: true, managedEngine: "auto" });
    const pub = await browser.getPublicConfig();
    assert.equal(pub.effectiveManagedEngine, undefined);
    assert.equal(pub.ready, false);
    assert.match(pub.unavailableReason ?? "", /Oasis/i);
  } finally {
    __resetEngineReadinessForTests();
  }
});
