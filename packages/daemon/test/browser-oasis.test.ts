// Oasis managed engine — adapter projection + live SDK smoke.
// The live test needs Node --experimental-vm-modules (the `test:browser-oasis`
// script sets it); it is skipped in the ordinary daemon test run.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  OasisBrowserPage,
  asOasisSession,
  redactSensitiveSketch,
  spatialSnapshotToElements,
} from "../dist/browser-oasis.js";

test("Oasis snapshot projects all SDL nodes to browser-tool elements", () => {
  const snap = {
    nodes: [
      { handle: "@e1", kind: "HEADING", name: "H", text: "H", tag: "h1", role: null, visibility: "visible", sourceId: "h1", state: {} },
      { handle: "@e2", kind: "BUTTON", name: "Go", text: "Go", tag: "button", role: null, visibility: "visible", sourceId: "b1", state: {} },
      { handle: "@e3", kind: "CHECKBOX", name: "Agree", text: "Agree", tag: "input", role: "checkbox", visibility: "visible", sourceId: "c1", state: { checked: true } },
      { handle: "@e4", kind: "INPUT", name: "Hidden", text: "Hidden", tag: "input", role: "textbox", visibility: "offscreen-below", sourceId: "i1", state: { inputType: "text" } },
      { handle: "@e5", kind: "SELECT", name: "Color Red Green", text: "Color Red Green", tag: "select", role: null, visibility: "partially-clipped", sourceId: "s1", state: { options: ["Red", "Green"], value: "Red" } },
    ],
  } as never;
  const out = spatialSnapshotToElements(snap, { cap: 150 });
  assert.equal(out.truncated, false);
  assert.deepEqual(out.elements.map((e) => e.ref), ["@e1", "@e2", "@e3", "@e5"]);
  assert.equal(out.elements[0]!.interactive, false);
  assert.equal(out.elements[1]!.interactive, true);
  assert.equal(out.elements.find((e) => e.ref === "@e3")!.checked, true);
  assert.equal(out.elements.find((e) => e.ref === "@e5")!.role, "combobox");
  assert.deepEqual(out.elements.find((e) => e.ref === "@e5")!.selectOptions, [
    { value: "Red", label: "Red" },
    { value: "Green", label: "Green" },
  ]);
  const hidden = spatialSnapshotToElements(snap, { cap: 150, includeHidden: true });
  assert.equal(hidden.elements.length, 5);
});

test("Oasis snapshot redacts password and OTP-like field values", () => {
  const out = spatialSnapshotToElements({
    nodes: [{
      handle: "@e1", kind: "INPUT", name: "Password", text: "",
      tag: "input", role: "textbox", visibility: "visible", sourceId: "pw1",
      state: { inputType: "password", value: "current-secret" },
    }, {
      handle: "@e2", kind: "INPUT", name: "One-time code", text: "",
      tag: "input", role: "textbox", visibility: "visible", sourceId: "otp1",
      state: { inputType: "text", value: "123456" },
    }, {
      handle: "@e3", kind: "INPUT", name: "Email", text: "",
      tag: "input", role: "textbox", visibility: "visible", sourceId: "mail1",
      state: { inputType: "email", value: "ada@example.test" },
    }],
  } as never);
  assert.equal(out.elements[0]!.interactive, true);
  assert.equal(out.elements[0]!.value, undefined);
  assert.equal(out.elements[1]!.value, undefined);
  assert.equal(out.elements[2]!.value, "ada@example.test");
});

test("Oasis raw sketch redacts sensitive input values but keeps ordinary values", () => {
  const nodes = [
    { handle: "@e1", kind: "INPUT", name: "Password", state: { inputType: "password", value: "secret" }, visibility: "visible" },
    { handle: "@e2", kind: "INPUT", name: "One-time code", state: { inputType: "text", value: "123456" }, visibility: "visible" },
    { handle: "@e3", kind: "INPUT", name: "Email", state: { inputType: "email", value: "ada@example.test" }, visibility: "visible" },
  ] as never;
  const sketch = [
    'INPUT @e1 [0,0 10x3] type=password "Password" val="secret"',
    'INPUT @e2 [10,0 10x3] "One-time code" val="123456"',
    'INPUT @e3 [20,0 10x3] "Email" val="ada@example.test"',
  ].join("\n");
  const redacted = redactSensitiveSketch(sketch, nodes);
  assert.doesNotMatch(redacted, /val="secret"|123456/);
  assert.match(redacted, /@e1 .*val="\[redacted\]"/);
  assert.match(redacted, /@e2 .*val="\[redacted\]"/);
  assert.match(redacted, /@e3 .*val="ada@example\.test"/);
});

test("Oasis snapshot elements cover all 37 SDK SDL kinds and mark interactive nodes", () => {
  const kinds = [
    "PAGE", "HEADER", "NAV", "MAIN", "ASIDE", "FOOTER", "SEARCH",
    "REGION", "MODAL", "DIALOG", "SECTION", "ARTICLE", "FORM",
    "LIST", "ITEM", "TABLE", "ROW", "FIGURE", "DETAILS", "GROUP",
    "HEADING", "TEXT", "IMG", "SVG", "CANVAS", "MEDIA", "IFRAME",
    "LINK", "BUTTON", "INPUT", "TEXTAREA", "SELECT", "CHECKBOX",
    "RADIO", "SWITCH", "TAB", "MENUITEM",
  ];
  const out = spatialSnapshotToElements({
    nodes: kinds.map((kind, i) => ({
      handle: `@e${i + 1}`, kind, name: kind, text: kind,
      tag: kind === "HEADING" ? "h2" : kind === "IMG" ? "img" : null,
      role: null, visibility: "visible", sourceId: `k${i}`, state: {},
    })),
  } as never, { cap: 500 });
  assert.equal(out.elements.length, 37);
  assert.deepEqual(out.elements.map((e) => e.kind), kinds);
  assert.equal(out.elements.filter((e) => e.interactive === true).length, 10);
  const geometry = spatialSnapshotToElements({
    nodes: [{
      handle: "@e1", kind: "BUTTON", name: "Geo", text: "Geo", tag: "button",
      role: null, visibility: "visible", sourceId: "g1", state: {},
      rect: { x: 1, y: 2, w: 3, h: 4 }, cssRect: { x: 10, y: 20, w: 30, h: 40 },
      clippedCssRect: { x: 10, y: 20, w: 20, h: 40 }, logicalIndex: 2, paintIndex: 5,
      parentHandle: "@e0", childrenHandles: ["@e2"], overlaps: ["s-cover"],
      visual: { color: "#fff" },
    }],
  } as never);
  assert.deepEqual(geometry.elements[0]!.rect, { x: 1, y: 2, w: 3, h: 4 });
  assert.equal(geometry.elements[0]!.paintIndex, 5);
  assert.deepEqual(geometry.elements[0]!.overlaps, ["s-cover"]);
  assert.equal(geometry.elements[0]!.parentHandle, "@e0");
});

test("Oasis snapshot conversion respects the element cap", () => {
  const nodes = Array.from({ length: 5 }, (_, i) => ({
    handle: `@e${i}`,
    kind: "BUTTON",
    name: `b${i}`,
    text: `b${i}`,
    tag: "button",
    role: "button",
    visibility: "visible",
    sourceId: `s${i}`,
    state: {},
  }));
  const out = spatialSnapshotToElements({ nodes } as never, { cap: 2 });
  assert.equal(out.elements.length, 2);
  assert.equal(out.truncated, true);
});

const hasVmModules = typeof (await import("node:vm")).SourceTextModule === "function";

// Opt-in visual evidence from live tests. Oasis screenshots are written inside the
// temporary accountFiles dir and deleted by cleanup; copy named evidence out before
// that happens. Set ENVOYHOME_TEST_ARTIFACTS_DIR to an absolute path (recommended).
const TEST_ARTIFACTS_DIR = (process.env.ENVOYHOME_TEST_ARTIFACTS_DIR || "").trim();

async function saveTestEvidence(
  paths: { accountFiles(accountId: string): string },
  accountId: string,
  relativePath: string | undefined,
  fileName: string,
): Promise<void> {
  if (!TEST_ARTIFACTS_DIR || !relativePath) return;
  const { copyFile, mkdir } = await import("node:fs/promises");
  const { join, resolve } = await import("node:path");
  const dir = resolve(TEST_ARTIFACTS_DIR);
  await mkdir(dir, { recursive: true });
  const dest = join(dir, fileName);
  await copyFile(join(paths.accountFiles(accountId), relativePath), dest);
  console.log(`[oasis-e2e artifact] ${dest}`);
}
const chromeExecutable =
  process.env.ENVOYHOME_CHROME_PATH ||
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : process.platform === "win32"
      ? `${process.env.PROGRAMFILES ?? "C:\\Program Files"}\\Google\\Chrome\\Application\\chrome.exe`
      : "");
const hasChrome = chromeExecutable.length > 0 && existsSync(chromeExecutable);

test(
  "Oasis SDK live: observe -> type -> select -> read back (requires vm modules)",
  { skip: !hasVmModules },
  async () => {
    const { loadOasisBrowserSdk } = await import("../dist/harness-oasis-bridge.js");
    const mod = await loadOasisBrowserSdk();
    const raw = await mod.launch({
      html:
        '<title>Oasis test</title><label>Name <input id="n"></label>' +
        '<label>Color <select id="s"><option>Red</option><option>Green</option></select></label>' +
        '<label><input id="c" type="checkbox"> Agree</label><button id="b">Go</button>',
      headless: true,
    });
    const session = asOasisSession(raw);
    assert.ok(session);
    const page = new OasisBrowserPage(session!);
    try {
      const obs = await page.observe();
      assert.equal(obs.available, true);
      const els = spatialSnapshotToElements(obs.snapshot, { cap: 150 }).elements;
      const input = els.find((e) => e.inputType === "text");
      const select = els.find((e) => e.role === "combobox");
      const checkbox = els.find((e) => e.role === "checkbox");
      assert.ok(input && select && checkbox);

      const r1 = await session!.typeIntoHandle({
        handle: String(input!.ref),
        text: "Ada",
        revision: page.lastRevision,
        clear: true,
      });
      assert.equal(r1.ok, true);
      await page.observe();
      const inputAfter = page.snapshotNodes().find((n) => n.kind === "INPUT");
      assert.equal(inputAfter?.state.value, "Ada");

      const sel = await page.selectByValue(String(select!.ref), "Green");
      assert.equal(sel.ok, true);
      const selAfter = page.snapshotNodes().find((n) => n.kind === "SELECT");
      assert.equal(selAfter?.state.value, "Green");

      const click = await session!.clickHandle({
        handle: String(checkbox!.ref),
        revision: page.lastRevision,
      });
      assert.equal(click.ok, true);
      await page.observe();
      const cbAfter = page.snapshotNodes().find((n) => n.kind === "CHECKBOX");
      assert.equal(cbAfter?.state.checked, true);
    } finally {
      await page.close();
    }
  },
);

test("probeOasisRuntime reports missing without --experimental-vm-modules", async () => {
  if (hasVmModules) return; // positive path is covered by the live test above.
  const { probeOasisRuntime } = await import("../dist/browser-oasis.js");
  const r = await probeOasisRuntime();
  assert.equal(r.status, "missing");
});

test(
  "browser tool: Oasis managed engine end-to-end (navigate → snapshot → act)",
  { skip: !hasVmModules },
  async (t) => {
    const dns = await import("node:dns/promises");
    try {
      await dns.lookup("127.0.0.1.nip.io");
    } catch {
      t.skip("127.0.0.1.nip.io does not resolve in this environment");
      return;
    }
    const http = await import("node:http");
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { BrowserControlService } = await import("../dist/browser-control.js");
    const { homePaths } = await import("../dist/home-paths.js");
    const html =
      '<!doctype html><title>Oasis tool test</title><h1>Oasis tool test</h1>' +
      '<label>Name <input id="name"></label>' +
      '<label>Color <select id="sel"><option>Red</option><option>Green</option></select></label>' +
      '<button id="go" type="button">Go</button><div id="status">idle</div>' +
      '<script>addEventListener("DOMContentLoaded",()=>{document.getElementById("go").addEventListener("click",()=>{document.getElementById("status").textContent="clicked"})})</script>';
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as { port: number }).port;
    const url = `http://127.0.0.1.nip.io:${port}/`;
    const stateDir = await mkdtemp(join(tmpdir(), "eh-browser-oasis-"));
    const svc = new BrowserControlService(homePaths(stateDir));
    svc.oasisAllowPrivateNetworkForTests = true;
    await svc.load();
    try {
      const cfg = await svc.setConfig({ enabled: true, managedEngine: "oasis" });
      assert.equal(cfg.effectiveManagedEngine, "oasis");
      const nav = JSON.parse(
        await svc.runTool({ action: "navigate", url }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      assert.ok(nav.snapshotId.startsWith("s"));
      assert.ok(nav.snapshot.elements.some((e) => e.role === "button"));
      const btn = nav.snapshot.elements.find((e) => e.role === "button")!;
      const act = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: nav.snapshotId, kind: "click", ref: String(btn.ref) },
          { accountId: "alice" },
        ),
      ) as { ok: boolean };
      assert.equal(act.ok, true);
      const snap2 = JSON.parse(await svc.runTool({ action: "snapshot" }, { accountId: "alice" })) as {
        snapshot: { elements: Array<Record<string, unknown>> };
      };
      const input = snap2.snapshot.elements.find((e) => e.inputType === "text");
      assert.ok(input, "Oasis text input should be projected");
      const snap3 = JSON.parse(await svc.runTool({ action: "text" }, { accountId: "alice" })) as {
        text?: string;
      };
      assert.match(snap3.text ?? "", /clicked/);
      await svc.runTool({ action: "stop" }, { accountId: "alice" });
    } finally {
      await svc.shutdown().catch(() => undefined);
      server.close();
      await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
    }
  },
);

test("Oasis engine choices are preferred when ready", async () => {
  const ea = await import("../dist/engine-auto.js");
  const ready = { oasisReady: true };
  assert.equal(ea.resolveManagedEngine("auto", ready), "oasis");
  assert.equal(ea.resolveSerpBrowserEngine("auto", ready), "oasis");
  assert.equal(ea.resolveExtractBackend("auto", ready), "oasis");
  assert.equal(ea.resolveManagedEngine("oasis", {}), null);
  assert.equal(ea.resolveManagedEngine("oasis", { oasisReady: true }), "oasis");
  assert.equal(ea.isHeadlessEngineReady("oasis", { oasisReady: false }), false);
  assert.equal(ea.isExtractBackendReady("oasis", { oasisReady: true }), true);
});

test("web_extract dispatches the oasis backend via injected runner", async () => {
  const { runWebExtract } = await import("../dist/web-extract.js");
  const raw = await runWebExtract(
    { url: "https://example.com/page", maxChars: 1000 },
    {
      backend: "oasis",
      oasisRunner: async (url) => ({
        url,
        title: "Example",
        markdown: "hello world",
        chars: 11,
        backend: "oasis",
      }),
    },
  );
  const out = JSON.parse(raw) as { backend?: string; markdown?: string; title?: string };
  assert.equal(out.backend, "oasis");
  assert.equal(out.markdown, "hello world");
  assert.equal(out.title, "Example");
});

test("Oasis form extras merge fills nameAttr/autocomplete/accept/multiple", async () => {
  const mod = await import("../dist/browser-oasis.js");
  const elements = [
    { tag: "input", inputType: "text", name: "Email" },
    { tag: "select", role: "combobox" },
    { tag: "input", inputType: "file", name: "File" },
  ];
  mod.mergeOasisFormExtras(elements, [
    { tag: "input", type: "text", nameAttr: "email", autocomplete: "email" },
    { tag: "select", type: "select-one" },
    { tag: "input", type: "file", accept: ".pdf", multiple: true },
  ]);
  assert.equal(elements[0]!.nameAttr, "email");
  assert.equal(elements[0]!.autocomplete, "email");
  assert.equal(elements[2]!.accept, ".pdf");
  assert.equal(elements[2]!.multiple, true);
});

test(
  "Oasis SDK live: drag via SDK pointer dispatchers",
  { skip: !hasVmModules },
  async () => {
    const { loadOasisBrowserSdk } = await import("../dist/harness-oasis-bridge.js");
    const mod = await loadOasisBrowserSdk();
    const raw = await mod.launch({
      html:
        '<title>drag</title><div id="box" style="width:80px;height:80px;background:#c33">drag me</div>' +
        '<div id="zone" style="width:200px;height:100px;border:2px solid #333">drop zone</div>' +
        '<div id="out">none</div>' +
        '<script>let dragging=false;box.addEventListener("pointerdown",()=>{dragging=true});zone.addEventListener("pointerup",()=>{if(dragging) out.textContent="dropped"});</script>',
      headless: true,
    });
    const page = new OasisBrowserPage(asOasisSession(raw)!);
    try {
      await page.observe();
      const box = page.snapshotNodes().find((n) => n.name === "drag me");
      const zone = page.snapshotNodes().find((n) => n.name === "drop zone");
      assert.ok(box && zone);
      const r = await page.dragByHandle(box!.handle, zone!.handle);
      assert.equal(r.ok, true);
      const after = page.snapshotNodes().find((n) => n.text === "dropped");
      assert.ok(after, "drop handler should have fired");
    } finally {
      await page.close();
    }
  },
);

// ---------------------------------------------------------------------------
// Broader live browser-tool contract coverage on the Oasis managed engine.
// ---------------------------------------------------------------------------

async function openOasisFixture(
  t: { skip: (msg?: string) => void },
  html: string,
): Promise<{
  svc: import("../dist/browser-control.js").BrowserControlService;
  paths: import("../dist/home-paths.js").HomePaths;
  url: string;
  cleanup: () => Promise<void>;
} | null> {
  const dns = await import("node:dns/promises");
  try {
    await dns.lookup("127.0.0.1.nip.io");
  } catch {
    t.skip("127.0.0.1.nip.io does not resolve in this environment");
    return null;
  }
  const http = await import("node:http");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { BrowserControlService } = await import("../dist/browser-control.js");
  const { homePaths } = await import("../dist/home-paths.js");
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  const stateDir = await mkdtemp(join(tmpdir(), "eh-browser-oasis-flow-"));
  const paths = homePaths(stateDir);
  const svc = new BrowserControlService(paths);
  svc.oasisAllowPrivateNetworkForTests = true;
  await svc.load();
  await svc.setConfig({ enabled: true, managedEngine: "oasis" });
  return {
    svc,
    paths,
    url: `http://127.0.0.1.nip.io:${port}/`,
    cleanup: async () => {
      await svc.shutdown().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

test(
  "Oasis browser tool: snapshotId freshness, type/select, press, waits, verify, screenshot, drag",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis flow</title><h1>Oasis flow</h1>' +
      '<label>Name <input id="name"></label>' +
      '<label>Color <select id="color"><option>Red</option><option>Green</option></select></label>' +
      '<button id="go" type="button">Go</button><div id="status">idle</div>' +
      '<script>' +
      'const $=id=>document.getElementById(id);' +
      '$("name").addEventListener("keydown",e=>{if(e.key==="Enter")$("status").textContent+=" pressed"});' +
      '$("go").addEventListener("click",()=>{$("status").textContent=$("name").value+"/"+$("color").value});' +
      '</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const status = JSON.parse(
        await svc.runTool({ action: "status" }, { accountId: "alice" }),
      ) as { oasisRuntime?: string; effectiveManagedEngine?: string };
      assert.equal(status.oasisRuntime, "ready");
      assert.equal(status.effectiveManagedEngine, "oasis");
      const nav = JSON.parse(
        await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" }),
      ) as { targetId: string; snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      assert.ok(nav.snapshotId.startsWith("s"));
      const nameRef = String(nav.snapshot.elements.find((e) => e.inputType === "text")?.ref);
      const selectRef = String(nav.snapshot.elements.find((e) => e.role === "combobox")?.ref);
      const goRef = String(nav.snapshot.elements.find((e) => e.name === "Go")?.ref);
      assert.ok(nameRef && selectRef && goRef);

      // Stale/unknown snapshot must fail closed with no side effect.
      const stale = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: "s999", kind: "type", ref: nameRef, text: "Nope" },
          { accountId: "alice" },
        ),
      ) as { error?: string };
      assert.equal(stale.error, "stale_snapshot");

      const typed = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: nav.snapshotId, kind: "type", ref: nameRef, text: "Ada", verify: "none" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; snapshotConsumed?: boolean };
      assert.equal(typed.ok, true);
      assert.equal(typed.snapshotConsumed, true);

      // Press Enter after typing (input should still be focused).
      const pressed = JSON.parse(
        await svc.runTool({ action: "press", key: "Enter" }, { accountId: "alice" }),
      ) as { ok: boolean };
      assert.equal(pressed.ok, true);

      const snap2 = JSON.parse(
        await svc.runTool({ action: "snapshot" }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const sel2 = String(snap2.snapshot.elements.find((e) => e.role === "combobox")?.ref);
      const selected = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: snap2.snapshotId, kind: "select", ref: sel2, value: "Green", verify: "none" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean };
      assert.equal(selected.ok, true);

      const waitLoad = JSON.parse(
        await svc.runTool({ action: "wait", until: "load", ms: 2000 }, { accountId: "alice" }),
      ) as { ok: boolean };
      assert.equal(waitLoad.ok, true);
      const waitSel = JSON.parse(
        await svc.runTool({ action: "wait", until: "selector", selector: "#status", ms: 2000 }, { accountId: "alice" }),
      ) as { ok: boolean };
      assert.equal(waitSel.ok, true);
      const waitTimeout = JSON.parse(
        await svc.runTool({ action: "wait", until: "timeout", ms: 5 }, { accountId: "alice" }),
      ) as { ok: boolean; waitedMs?: number };
      assert.equal(waitTimeout.ok, true);
      assert.ok((waitTimeout.waitedMs ?? 0) >= 4);

      const snap3 = JSON.parse(
        await svc.runTool({ action: "snapshot" }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const go3 = String(snap3.snapshot.elements.find((e) => e.name === "Go")?.ref);
      const click = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: snap3.snapshotId, kind: "click", ref: go3, verify: "text" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; verify?: { mode?: string; text?: string }; diff?: string };
      assert.equal(click.ok, true);
      assert.equal(click.verify?.mode, "text");
      assert.match(click.verify?.text ?? "", /Ada\/Green/);
      assert.ok(typeof click.diff === "string" && click.diff.length > 0, "Oasis scene diff should be returned");

      const shot = JSON.parse(
        await svc.runTool({ action: "screenshot" }, { accountId: "alice" }),
      ) as { path?: string; bytes?: number };
      assert.ok(shot.path?.startsWith("output/browser/"));
      assert.ok((shot.bytes ?? 0) > 0);
      const { stat } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const st = await stat(join(fx.paths.accountFiles("alice"), shot.path!));
      assert.ok(st.size > 0);

      const netIdle = JSON.parse(
        await svc.runTool({ action: "wait", until: "networkidle", ms: 2000 }, { accountId: "alice" }),
      ) as { ok: boolean };
      assert.equal(netIdle.ok, true);
      const snapShot = JSON.parse(
        await svc.runTool({ action: "snapshot" }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const goShot = String(snapShot.snapshot.elements.find((e) => e.name === "Go")?.ref);
      const actedShot = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: snapShot.snapshotId, kind: "click", ref: goShot, verify: "screenshot" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; verify?: { mode?: string; path?: string; bytes?: number } };
      assert.equal(actedShot.ok, true);
      assert.equal(actedShot.verify?.mode, "screenshot");
      assert.ok(actedShot.verify?.path?.startsWith("output/browser/"));
      assert.ok((actedShot.verify?.bytes ?? 0) > 0);

      // Oasis is one in-process page: open reuses the tab, tabs/focus/close still work.
      const tabs = JSON.parse(await svc.runTool({ action: "tabs" }, { accountId: "alice" })) as {
        tabs: Array<{ targetId: string }>;
      };
      assert.equal(tabs.tabs.length, 1);
      assert.equal(tabs.tabs[0]!.targetId, nav.targetId);
      const opened = JSON.parse(
        await svc.runTool({ action: "open", url: fx.url }, { accountId: "alice" }),
      ) as { targetId: string };
      assert.equal(opened.targetId, nav.targetId);
      const focus = JSON.parse(
        await svc.runTool({ action: "focus", targetId: nav.targetId }, { accountId: "alice" }),
      ) as { action?: string };
      assert.equal(focus.action, "focus");
      const closed = JSON.parse(
        await svc.runTool({ action: "close", targetId: nav.targetId }, { accountId: "alice" }),
      ) as { ok?: boolean };
      assert.equal(closed.ok, true);
      await svc.runTool({ action: "stop" }, { accountId: "alice" });
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis browser tool: select uses real option values, not only labels",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis select</title>' +
      '<label>Color <select id="s"><option value="r">Red</option><option value="g">Green</option></select></label>' +
      '<div id="out">none</div>' +
      '<script>document.getElementById("s").addEventListener("change",e=>{document.getElementById("out").textContent=e.target.value});</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const nav = JSON.parse(
        await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const select = nav.snapshot.elements.find((e) => e.role === "combobox");
      assert.ok(select);
      const opts = select!.selectOptions as Array<{ value: string; label: string }>;
      assert.deepEqual(opts, [
        { value: "r", label: "Red" },
        { value: "g", label: "Green" },
      ]);
      const act = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: nav.snapshotId, kind: "select", ref: String(select!.ref), value: "g", verify: "text" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; verify?: { text?: string } };
      assert.equal(act.ok, true);
      assert.match(act.verify?.text ?? "", /\bg\b/);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis browser tool: networkidle waits for fetch started by a prior action",
  { skip: !hasVmModules },
  async (t) => {
    const http = await import("node:http");
    const httpModule = await import("node:http");
    const server = httpModule.default.createServer((req, res) => {
      if (req.url === "/slow") {
        setTimeout(() => {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("slow");
        }, 600);
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        '<button id="go">Go</button><div id="out">idle</div>' +
          '<script>document.getElementById("go").addEventListener("click",()=>{setTimeout(()=>fetch("/slow").then(r=>r.text()).then(t=>{document.getElementById("out").textContent=t}),30)});</script>',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as { port: number }).port;
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const stateDir = await mkdtemp(join(tmpdir(), "eh-oasis-netidle-"));
    const { BrowserControlService } = await import("../dist/browser-control.js");
    const { homePaths } = await import("../dist/home-paths.js");
    const svc = new BrowserControlService(homePaths(stateDir));
    svc.oasisAllowPrivateNetworkForTests = true;
    await svc.load();
    await svc.setConfig({ enabled: true, managedEngine: "oasis" });
    try {
      const dns = await import("node:dns/promises");
      try {
        await dns.lookup("127.0.0.1.nip.io");
      } catch {
        t.skip("127.0.0.1.nip.io does not resolve in this environment");
        return;
      }
      const nav = JSON.parse(
        await svc.runTool(
          { action: "navigate", url: `http://127.0.0.1.nip.io:${port}/` },
          { accountId: "alice" },
        ),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const go = String(nav.snapshot.elements.find((e) => e.name === "Go")?.ref);
      assert.ok(go);
      await svc.runTool(
        { action: "act", snapshotId: nav.snapshotId, kind: "click", ref: go, verify: "none" },
        { accountId: "alice" },
      );
      const started = Date.now();
      const waited = JSON.parse(
        await svc.runTool({ action: "wait", until: "networkidle", ms: 5000 }, { accountId: "alice" }),
      ) as { ok: boolean; waitedMs?: number };
      assert.equal(waited.ok, true) ;
      // networkidle must include the in-flight fetch (600ms) and then 500ms quiet.
      assert.ok(Date.now() - started >= 900, `waited only ${Date.now() - started}ms`);
      const text = JSON.parse(await svc.runTool({ action: "text" }, { accountId: "alice" })) as { text?: string };
      assert.match(text.text ?? "", /slow/);
    } finally {
      await svc.shutdown().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
    }
    void http;
  },
);

test(
  "Oasis browser tool: drag act uses snapshot refs on a fresh page",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis drag</title>' +
      '<div id="box" draggable="true" style="width:80px;height:80px;background:#c33">drag me</div>' +
      '<div id="zone" draggable="true" style="width:200px;height:100px;border:2px solid #333">drop zone</div>' +
      '<div id="out">none</div>' +
      '<script>document.getElementById("box").addEventListener("pointerdown",()=>{window.__drag=true});' +
      'document.getElementById("zone").addEventListener("pointerup",()=>{if(window.__drag)document.getElementById("out").textContent="dropped"});</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const nav = JSON.parse(
        await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const boxRef = String(nav.snapshot.elements.find((e) => e.name === "drag me")?.ref);
      const zoneRef = String(nav.snapshot.elements.find((e) => e.name === "drop zone")?.ref);
      assert.ok(boxRef && zoneRef);
      const dragged = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: nav.snapshotId, kind: "drag", ref: boxRef, toRef: zoneRef, steps: 2, path: [{ x: 1, y: 1 }], verify: "none" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean };
      assert.equal(dragged.ok, true, JSON.stringify(dragged));
      const textAfter = JSON.parse(
        await svc.runTool({ action: "text" }, { accountId: "alice" }),
      ) as { text?: string };
      assert.match(textAfter.text ?? "", /dropped/);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis browser tool: propose_form → apply_form (text/select/checkbox/file) → submit",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis form</title>' +
      '<form id="f"><label>Full name <input id="fullname" name="fullname" autocomplete="name"></label>' +
      '<label>Email <input id="email" name="email" type="email"></label>' +
      '<label>Color <select id="color" name="color"><option>Red</option><option>Green</option></select></label>' +
      '<label><input id="agree" type="checkbox" name="agree"> Agree</label>' +
      '<label>Resume <input id="resume" type="file" name="resume" accept=".txt"></label>' +
      '<button type="submit">Save</button></form><div id="out">idle</div>' +
      '<script>document.getElementById("f").addEventListener("submit",e=>{e.preventDefault();const $=id=>document.getElementById(id);$("out").textContent=[$("fullname").value,$("email").value,$("color").value,$("agree").checked,$("resume").files.length,$("resume").files[0]?.name].join("|")});</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      const proposed = JSON.parse(
        await svc.runTool({ action: "propose_form" }, { accountId: "alice" }),
      ) as {
        ok?: boolean;
        snapshotId: string;
        targetId: string;
        fields?: Array<Record<string, unknown>>;
        submitRef?: string;
      };
      assert.equal(proposed.ok, true);
      const fields = proposed.fields ?? [];
      assert.ok(fields.some((f) => f.kind === "select"));
      assert.ok(fields.some((f) => f.kind === "checkbox"));
      assert.ok(fields.some((f) => f.kind === "file"));
      assert.ok(fields.some((f) => f.kind === "text"));

      const { mkdir, writeFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      await mkdir(join(paths.accountFiles("alice"), "uploads"), { recursive: true });
      await writeFile(join(paths.accountFiles("alice"), "uploads", "resume.txt"), "Oasis resume\n");
      const values: Record<string, string | boolean> = {};
      for (const f of fields) {
        const id = String(f.id);
        if (f.kind === "checkbox") values[id] = true;
        else if (f.kind === "select") values[id] = "Green";
        else if (f.kind === "file") values[id] = "uploads/resume.txt";
        else if (String(f.label).toLowerCase().includes("email")) values[id] = "ada@example.test";
        else values[id] = "Ada";
      }
      const applied = JSON.parse(
        await svc.runTool(
          {
            action: "apply_form",
            snapshotId: proposed.snapshotId,
            targetId: proposed.targetId,
            fields,
            fieldValues: values,
            verify: "text",
            ...(proposed.submitRef ? { submitRef: proposed.submitRef } : {}),
          },
          { accountId: "alice", internal: true },
        ),
      ) as { ok: boolean; submitted?: boolean; verify?: { text?: string }; filledCount?: number };
      assert.equal(applied.ok, true);
      assert.ok((applied.filledCount ?? 0) >= 4);
      assert.match(applied.verify?.text ?? "", /Ada\|ada@example\.test\|Green\|true\|1\|resume\.txt/);
      const formShot = JSON.parse(
        await svc.runTool({ action: "screenshot" }, { accountId: "alice" }),
      ) as { path?: string };
      await saveTestEvidence(fx.paths, "alice", formShot.path, "form-success.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis browser tool: downloads action lists and reads a downloaded text file",
  { skip: !hasVmModules },
  async (t) => {
    const dns = await import("node:dns/promises");
    try {
      await dns.lookup("127.0.0.1.nip.io");
    } catch {
      t.skip("127.0.0.1.nip.io does not resolve in this environment");
      return;
    }
    const http = await import("node:http");
    const server = http.createServer((req, res) => {
      if (req.url === "/file") {
        res.writeHead(200, {
          "content-type": "text/plain",
          "content-disposition": 'attachment; filename="sample.txt"',
        });
        res.end("download body");
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end('<a href="/file" download="sample.txt">download sample</a>');
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as { port: number }).port;
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const stateDir = await mkdtemp(join(tmpdir(), "eh-oasis-dl-tool-"));
    const { BrowserControlService } = await import("../dist/browser-control.js");
    const { homePaths } = await import("../dist/home-paths.js");
    const svc = new BrowserControlService(homePaths(stateDir));
    svc.oasisAllowPrivateNetworkForTests = true;
    await svc.load();
    await svc.setConfig({ enabled: true, managedEngine: "oasis" });
    try {
      const nav = JSON.parse(
        await svc.runTool(
          { action: "navigate", url: `http://127.0.0.1.nip.io:${port}/` },
          { accountId: "alice" },
        ),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const link = String(nav.snapshot.elements.find((e) => e.role === "link")?.ref);
      assert.ok(link);
      const clicked = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: nav.snapshotId, kind: "click", ref: link, verify: "none" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean };
      assert.equal(clicked.ok, true, JSON.stringify(clicked));
      const listed = JSON.parse(
        await svc.runTool({ action: "downloads" }, { accountId: "alice" }),
      ) as { ok: boolean; downloads: Array<Record<string, unknown>> };
      assert.equal(listed.ok, true);
      assert.equal(listed.downloads.length, 1);
      assert.equal(listed.downloads[0]!.filename, "sample.txt");
      assert.equal(listed.downloads[0]!.state, "completed");
      const read = JSON.parse(
        await svc.runTool(
          { action: "downloads", downloadId: listed.downloads[0]!.id },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; text?: string; truncated?: boolean };
      assert.equal(read.ok, true);
      assert.equal(read.text, "download body");
      assert.equal(read.truncated, false);
      const tiny = JSON.parse(
        await svc.runTool(
          { action: "downloads", downloadId: listed.downloads[0]!.id, maxChars: 5 },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; text?: string; truncated?: boolean };
      assert.equal(tiny.ok, true);
      assert.equal(tiny.text, "downl");
      assert.equal(tiny.truncated, true);
    } finally {
      await svc.shutdown().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
    }
  },
);

test(
  "Oasis SDK live: downloads land in downloadsDir and are listed",
  { skip: !hasVmModules },
  async (t) => {
    const dns = await import("node:dns/promises");
    try {
      await dns.lookup("127.0.0.1.nip.io");
    } catch {
      t.skip("127.0.0.1.nip.io does not resolve in this environment");
      return;
    }
    const http = await import("node:http");
    const { mkdtemp, rm, readFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const server = http.createServer((req, res) => {
      if (req.url === "/file") {
        res.writeHead(200, {
          "content-type": "text/plain",
          "content-disposition": 'attachment; filename="sample.txt"',
        });
        res.end("download body");
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end('<a href="/file" download="sample.txt">download sample</a>');
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as { port: number }).port;
    const profileDir = await mkdtemp(join(tmpdir(), "eh-oasis-dl-prof-"));
    const downloadsDir = await mkdtemp(join(tmpdir(), "eh-oasis-dl-"));
    const { loadOasisBrowserSdk } = await import("../dist/harness-oasis-bridge.js");
    const mod = await loadOasisBrowserSdk();
    const raw = await mod.launch({ profileDir, downloadsDir, headless: true, allowPrivateNetwork: true });
    const session = asOasisSession(raw);
    assert.ok(session);
    const page = new OasisBrowserPage(session!);
    try {
      await page.goto(`http://127.0.0.1.nip.io:${port}/`);
      await page.observe();
      const link = page.snapshotNodes().find((n) => n.kind === "LINK");
      assert.ok(link);
      const click = await session!.clickHandle({
        handle: link!.handle,
        revision: page.lastRevision,
      });
      assert.equal(click.ok, true);
      const downloads = await session!.listDownloads({ waitForPending: true });
      assert.equal(downloads.length, 1);
      assert.equal(downloads[0]!.state, "completed");
      assert.match(downloads[0]!.suggestedFilename, /sample\.txt$/);
      const content = await readFile(join(downloadsDir, downloads[0]!.savedPath.split(/[\\/]/).pop()!), "utf8").catch(
        async () => await readFile(downloads[0]!.savedPath, "utf8"),
      );
      assert.equal(content, "download body");
    } finally {
      await page.close();
      await rm(profileDir, { recursive: true, force: true }).catch(() => undefined);
      await rm(downloadsDir, { recursive: true, force: true }).catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);

test(
  "Oasis browser tool: SDL sketch, findInScene, scroll and surgical screenshot crop",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis explore</title><h1>Explore</h1>' +
      '<button id="top">Top Action</button><div id="spacer" style="height:1400px"></div>' +
      '<button id="bottom">Bottom Action</button><div id="out">idle</div>' +
      '<script>document.getElementById("top").addEventListener("click",e=>{document.getElementById("out").textContent=e.shiftKey?"shift clicked":"top clicked"});' +
      'document.getElementById("bottom").addEventListener("click",()=>{document.getElementById("out").textContent="bottom clicked"});</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      const nav = JSON.parse(
        await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" }),
      ) as {
        snapshotId: string;
        snapshot: {
          sketch?: string;
          scene?: Record<string, any>;
          elements: Array<Record<string, unknown>>;
        };
      };
      assert.ok(nav.snapshot.sketch?.startsWith("SCENE "));
      assert.match(nav.snapshot.sketch ?? "", /Explore/);
      assert.ok(Number(nav.snapshot.scene?.viewport?.width) > 0);
      assert.ok(Number(nav.snapshot.scene?.documentExtent?.height) > 800);

      const top = nav.snapshot.elements.find((e) => e.name === "Top Action");
      assert.ok(top);
      const crop = JSON.parse(
        await svc.runTool(
          { action: "screenshot", ref: String(top!.ref), padding: 4, scale: 0.5, grid: "10x10" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; crop?: boolean; grid?: string; path?: string; bytes?: number };
      assert.equal(crop.ok, true);
      assert.equal(crop.crop, true);
      assert.equal(crop.grid, "10x10");
      assert.ok(crop.path?.startsWith("output/browser/crop-"));
      assert.ok((crop.bytes ?? 0) > 0);
      const { readFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const png = await readFile(join(paths.accountFiles("alice"), crop.path!));
      // PNG IHDR: width/height at bytes 16/20 (big-endian). Crop should be smaller than viewport.
      assert.ok(png.readUInt32BE(16) > 0 && png.readUInt32BE(16) < 1280);

      // Find a control by semantic text/kind; returned snapshotId makes it actionable.
      const found = JSON.parse(
        await svc.runTool(
          { action: "find", query: "Top Action", kind: "BUTTON" },
          { accountId: "alice" },
        ),
      ) as {
        ok: boolean;
        totalMatches?: number;
        matches?: Array<Record<string, unknown>>;
        snapshotId?: string;
      };
      assert.equal(found.ok, true);
      assert.ok((found.totalMatches ?? 0) >= 1);
      const m = found.matches![0]!;
      assert.ok(m.ref && m.scrollTargetY !== undefined);

      const shifted = JSON.parse(
        await svc.runTool(
          {
            action: "act",
            snapshotId: found.snapshotId,
            kind: "click",
            ref: String(m.ref),
            modifiers: ["Shift"],
            verify: "text",
          },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; verify?: { text?: string } };
      assert.equal(shifted.ok, true, JSON.stringify(shifted));
      assert.match(shifted.verify?.text ?? "", /shift clicked/);

      const bottomFound = JSON.parse(
        await svc.runTool(
          { action: "find", query: "Bottom Action", kind: "BUTTON" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; matches?: Array<Record<string, unknown>> };
      assert.equal(bottomFound.ok, true);
      assert.ok(bottomFound.matches && bottomFound.matches.length >= 1);

      const scrolled = JSON.parse(
        await svc.runTool(
          { action: "scroll", deltaY: 900 },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; scroll?: { y?: number }; snapshot?: { sketch?: string } };
      assert.equal(scrolled.ok, true);
      assert.ok((scrolled.scroll?.y ?? 0) > 0);
      assert.ok(scrolled.snapshot?.sketch?.startsWith("SCENE "));

      const afterScroll = JSON.parse(
        await svc.runTool(
          { action: "find", query: "Bottom Action", kind: "BUTTON" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; matches?: Array<Record<string, unknown>>; snapshotId?: string };
      assert.equal(afterScroll.ok, true);
      assert.ok((afterScroll.matches?.[0]?.visibleInViewport as boolean) === true);
      const clicked = JSON.parse(
        await svc.runTool(
          {
            action: "act",
            snapshotId: afterScroll.snapshotId,
            kind: "click",
            ref: String(afterScroll.matches![0]!.ref),
            verify: "text",
          },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; verify?: { text?: string } };
      assert.equal(clicked.ok, true, JSON.stringify(clicked));
      assert.match(clicked.verify?.text ?? "", /bottom clicked/);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis browser tool: document, subtree and camera snapshot apertures",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis apertures</title><header><h1>Top Section</h1></header>' +
      '<button id="top">Top Button</button><div style="height:1600px"></div>' +
      '<section><h2>Deep Section</h2><button id="deep">Deep Button</button></section>' +
      '<button id="ghost" style="display:none">Ghost Button</button>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const nav = JSON.parse(
        await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" }),
      ) as { snapshot: { elements: Array<Record<string, unknown>> } };
      assert.ok(nav.snapshot.elements.some((e) => e.name === "Top Button"));
      assert.ok(!nav.snapshot.elements.some((e) => e.name === "Deep Button"));
      assert.ok(!nav.snapshot.elements.some((e) => e.name === "Ghost Button"));

      const doc = JSON.parse(
        await svc.runTool(
          { action: "snapshot", mode: "document", maxChars: 40000 },
          { accountId: "alice" },
        ),
      ) as {
        snapshotId: string;
        snapshot: {
          scene?: Record<string, any>;
          elements: Array<Record<string, unknown>>;
        };
      };
      assert.equal(doc.snapshot.scene?.mode, "document");
      assert.equal(doc.snapshot.scene?.schemaVersion, 1);
      assert.equal(doc.snapshot.scene?.url, fx.url);
      assert.equal(doc.snapshot.scene?.title, "Oasis apertures");
      assert.equal(typeof doc.snapshot.scene?.digest, "string");
      assert.ok(Array.isArray(doc.snapshot.scene?.rootHandles));
      assert.ok(doc.snapshot.scene?.provenance?.revisionToken);
      assert.equal(doc.snapshot.scene?.provenance?.sceneRevision, doc.snapshot.scene?.provenance?.sceneRevision);
      const deep = doc.snapshot.elements.find((e) => e.name === "Deep Button");
      assert.ok(deep, "document aperture must include below-fold interactive nodes: " + JSON.stringify(doc.snapshot.elements.map((e) => e.name)));
      assert.ok(deep!.rect && typeof (deep!.rect as { w?: number }).w === "number");
      assert.ok(deep!.cssRect && typeof (deep!.cssRect as { w?: number }).w === "number");
      assert.equal(typeof deep!.paintIndex, "number");
      assert.equal(typeof deep!.logicalIndex, "number");

      const withOptions = JSON.parse(
        await svc.runTool(
          { action: "snapshot", includeUnpainted: true, includeNestedFrames: true, pageIndex: 0, maxBytes: 20000, maxChars: 40000 },
          { accountId: "alice" },
        ),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      assert.ok(withOptions.snapshotId.startsWith("s"));
      assert.ok(Array.isArray(withOptions.snapshot.elements));

      const tiny = JSON.parse(
        await svc.runTool({ action: "snapshot", maxChars: 100 }, { accountId: "alice" }),
      ) as { snapshot: { elements: unknown[]; sketch?: string; sketchTruncated?: boolean } };
      assert.equal(tiny.snapshot.sketchTruncated, true);
      assert.equal(tiny.snapshot.sketch, undefined);
      assert.equal(tiny.snapshot.elements.length, 0);
      await assert.rejects(
        () => svc.runTool({ action: "snapshot", pageIndex: -1 }, { accountId: "alice" }),
        /pageIndex/i,
      );
      await assert.rejects(
        () => svc.runTool({ action: "snapshot", maxBytes: 1 }, { accountId: "alice" }),
        /maxBytes/i,
      );

      const subtree = JSON.parse(
        await svc.runTool(
          { action: "snapshot", mode: "subtree", ref: String(deep!.ref) },
          { accountId: "alice" },
        ),
      ) as { snapshotId: string; snapshot: { scene?: Record<string, any>; elements: unknown[] } };
      assert.equal(subtree.snapshot.scene?.mode, "subtree");
      assert.equal(subtree.snapshot.scene?.subtreeRootHandle, String(deep!.ref));
      assert.ok(subtree.snapshot.elements.length >= 1);

      const camera = JSON.parse(
        await svc.runTool(
          { action: "snapshot", camera: { x: 0, y: 900, width: 1280, height: 800 }, maxChars: 40000 },
          { accountId: "alice" },
        ),
      ) as { snapshotId: string; snapshot: { elements: unknown[] } };
      assert.ok(camera.snapshotId.startsWith("s"));
      assert.ok(Array.isArray(camera.snapshot.elements));

      await assert.rejects(
        () => svc.runTool({ action: "snapshot", mode: "subtree" }, { accountId: "alice" }),
        /subtree requires/i,
      );
      await assert.rejects(
        () => svc.runTool({ action: "snapshot", mode: "bogus" }, { accountId: "alice" }),
        /snapshot mode/i,
      );
    } finally {
      await fx.cleanup();
    }
  },
);


test(
  "Oasis browser tool: hover and scroll-to-handle",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis hover</title>' +
      '<button id="hover" style="width:100px;height:30px">Hover Me</button><div id="out">idle</div>' +
      '<div style="height:1700px"></div><button id="bottom">Bottom Button</button>' +
      '<script>document.getElementById("hover").addEventListener("mouseover",()=>{document.getElementById("out").textContent="hovered"});</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const nav = JSON.parse(
        await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const hov = nav.snapshot.elements.find((e) => e.name === "Hover Me");
      assert.ok(hov);
      const hovered = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: nav.snapshotId, kind: "hover", ref: String(hov!.ref), verify: "text" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; verify?: { text?: string } };
      assert.equal(hovered.ok, true, JSON.stringify(hovered));
      assert.match(hovered.verify?.text ?? "", /hovered/);

      const found = JSON.parse(
        await svc.runTool({ action: "find", query: "Bottom Button", kind: "BUTTON" }, { accountId: "alice" }),
      ) as { ok: boolean; matches?: Array<Record<string, unknown>> };
      assert.equal(found.ok, true);
      assert.ok(found.matches?.[0]?.ref);
      const scrolled = JSON.parse(
        await svc.runTool(
          { action: "scroll", ref: String(found.matches![0]!.ref) },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; scroll?: { y?: number }; snapshot?: { elements?: Array<Record<string, unknown>> } };
      assert.equal(scrolled.ok, true, JSON.stringify(scrolled));
      assert.ok((scrolled.scroll?.y ?? 0) > 0);
      assert.ok(scrolled.snapshot?.elements?.some((e) => e.name === "Bottom Button"));
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis browser tool: stroke and stroke_batch draw on a canvas with pen pressure",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis draw</title>' +
      '<canvas id="c" width="200" height="100" aria-label="Drawing canvas" style="width:200px;height:100px;border:1px solid #333"></canvas>' +
      '<div id="out">none</div>' +
      '<script>' +
      'const c=document.getElementById("c"), ctx=c.getContext("2d");' +
      'let down=false, moves=0, type="";' +
      'c.addEventListener("pointerdown",e=>{down=true; moves=0; type=e.pointerType; ctx.beginPath(); ctx.moveTo(e.offsetX,e.offsetY);});' +
      'c.addEventListener("pointermove",e=>{if(!down)return; moves++; ctx.lineTo(e.offsetX,e.offsetY); ctx.stroke();});' +
      'c.addEventListener("pointerup",e=>{down=false; document.getElementById("out").textContent=type+" "+moves+" "+Math.round(e.pressure*10)/10;});' +
      '</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      const found = JSON.parse(
        await svc.runTool(
          { action: "find", query: "Drawing canvas", kind: "CANVAS" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; matches?: Array<Record<string, unknown>>; snapshotId?: string };
      assert.equal(found.ok, true, JSON.stringify(found));
      assert.ok(found.matches?.[0]?.ref, "findInScene should expose the canvas handle");
      const ref = String(found.matches![0]!.ref);

      const batch = JSON.parse(
        await svc.runTool(
          {
            action: "stroke_batch",
            snapshotId: found.snapshotId,
            ref,
            actions: [
              {
                type: "stroke",
                points: [
                  { x: 10, y: 50, pressure: 0.2 },
                  { x: 50, y: 60, pressure: 0.8 },
                  { x: 90, y: 40, pressure: 0.1 },
                ],
                steps: 2,
              },
              {
                type: "stroke",
                points: [
                  { x: 20, y: 80 },
                  { x: 80, y: 20 },
                ],
                pressureProfile: "taper-end",
              },
            ],
          },
          { accountId: "alice" },
        ),
      ) as {
        ok: boolean;
        strokeCount?: number;
        keyCount?: number;
        pointsDispatched?: number;
      };
      assert.equal(batch.ok, true, JSON.stringify(batch));
      assert.equal(batch.strokeCount, 2);
      assert.equal(batch.keyCount, 0);
      assert.equal(batch.pointsDispatched, 18);

      const drawn = JSON.parse(
        await svc.runTool({ action: "text" }, { accountId: "alice" }),
      ) as { text?: string };
      assert.match(drawn.text ?? "", /pen\s+\d+\s+0/);

      const found2 = JSON.parse(
        await svc.runTool(
          { action: "find", query: "Drawing canvas", kind: "CANVAS" },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; matches?: Array<Record<string, unknown>>; snapshotId?: string };
      assert.equal(found2.ok, true);
      const single = JSON.parse(
        await svc.runTool(
          {
            action: "stroke",
            snapshotId: found2.snapshotId,
            ref: String(found2.matches![0]!.ref),
            points: [
              { x: 30, y: 30 },
              { x: 70, y: 70 },
            ],
            curve: "linear",
            pointerType: "mouse",
          },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; pointsDispatched?: number; pointerType?: string };
      assert.equal(single.ok, true, JSON.stringify(single));
      assert.equal(single.pointsDispatched, 2);
      assert.equal(single.pointerType, "mouse");

      // Stroke consumes the snapshot like other mutating acts.
      const stale = JSON.parse(
        await svc.runTool(
          {
            action: "stroke",
            snapshotId: found2.snapshotId,
            ref,
            points: [{ x: 20, y: 20 }],
          },
          { accountId: "alice" },
        ),
      ) as { error?: string };
      assert.equal(stale.error, "stale_snapshot");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis browser tool: print current page to PDF artifact",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis PDF report</title>' +
      '<style>@media print {.screen-only{display:none}} @media screen {.print-only{display:none}}' +
      'body{font-family:Arial}</style>' +
      '<h1>Oasis PDF report</h1><p>This is the printable content.</p>' +
      '<div class="screen-only">screen only</div><div class="print-only">print only</div>' +
      '<div style="break-before:page">Second page content</div>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      const printed = JSON.parse(
        await svc.runTool(
          {
            action: "print",
            format: "A4",
            landscape: true,
            printBackground: true,
            mediaType: "print",
            pageRanges: "1-2",
            title: "Oasis PDF test",
          },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; path?: string; bytes?: number; format?: string; landscape?: boolean };
      assert.equal(printed.ok, true, JSON.stringify(printed));
      assert.ok(printed.path?.startsWith("output/browser/page-"));
      assert.ok((printed.bytes ?? 0) > 1000);
      assert.equal(printed.format, "A4");
      assert.equal(printed.landscape, true);
      const { readFile, stat } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const abs = join(paths.accountFiles("alice"), printed.path!);
      const buf = await readFile(abs);
      assert.equal(buf.subarray(0, 5).toString("latin1"), "%PDF-");
      assert.equal((await stat(abs)).size, printed.bytes);

      const bad = await assert.rejects(
        () => svc.runTool({ action: "print", format: "B5" }, { accountId: "alice" }),
        /bad_params|print format/i,
      );
      void bad;
      await assert.rejects(
        () => svc.runTool({ action: "print", pageSize: "A4" }, { accountId: "alice" }),
        /pageSize must be/i,
      );
      await assert.rejects(
        () => svc.runTool({ action: "print", margins: "wide" }, { accountId: "alice" }),
        /margins must be/i,
      );
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis VMPrint engine: export_document Markdown to PDF",
  { skip: !hasVmModules },
  async () => {
    const { exportDocument } = await import("../dist/document-export.js");
    const md =
      "# Oasis VMPrint report\n\n" +
      "A short paragraph with **bold** and a table.\n\n" +
      "| Item | Value |\n|------|-------|\n| Pages | 2 |\n\n" +
      "## Method\n\n- Deterministic layout\n- Vector PDF\n";
    const out = await exportDocument("pdf", md, {
      title: "Oasis VMPrint report",
      engine: "oasis",
      pdfOptions: { format: "A4", landscape: false, printBackground: true, pageRanges: "1" },
    });
    assert.equal(out.engine, "oasis");
    assert.ok(out.buffer.length > 1000);
    assert.equal(out.buffer.subarray(0, 5).toString("latin1"), "%PDF-");

    await assert.rejects(
      () => exportDocument("docx", md, { engine: "oasis" }),
      /engine "oasis" supports PDF export only/,
    );
  },
);

test(
  "Oasis browser tool: imported managed cookies are read by the next Oasis session",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis cookies</title>' +
      '<div id="cookie">pending</div>' +
      '<script>document.getElementById("cookie").textContent=document.cookie;</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      await fx.svc.setConfig({
        accountId: "alice",
        cookiesJson: JSON.stringify([
          {
            name: "sid",
            value: "from-import",
            domain: "127.0.0.1.nip.io",
            path: "/",
            sameSite: "Lax",
            expirationDate: 4102444800,
          },
        ]),
      });
      await fx.svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      const text = JSON.parse(
        await fx.svc.runTool({ action: "text" }, { accountId: "alice" }),
      ) as { text?: string };
      assert.match(text.text ?? "", /sid=from-import/);

      const cleared = await fx.svc.setConfig({ accountId: "alice", clearManagedCookies: true });
      assert.equal(cleared.cookieCleared, true);
      assert.equal(cleared.managedCookieCount, 0);
      await fx.svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      const afterClear = JSON.parse(
        await fx.svc.runTool({ action: "text" }, { accountId: "alice" }),
      ) as { text?: string };
      assert.doesNotMatch(afterClear.text ?? "", /sid=from-import/);
    } finally {
      await fx.cleanup();
    }
  },
);


test(
  "Oasis e2e: real Chrome cookie -> Import from Chrome -> managed Oasis page reads it",
  { skip: !hasVmModules || !hasChrome },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis Chrome cookie</title>' +
      '<div id="cookie">pending</div>' +
      '<script>document.getElementById("cookie").textContent=document.cookie;</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    const { spawn } = await import("node:child_process");
    const { mkdtemp, readFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const chromeDir = await mkdtemp(join(tmpdir(), "eh-real-chrome-cookie-e2e-"));
    let child: import("node:child_process").ChildProcess | null = null;
    try {
      child = spawn(
        chromeExecutable,
        [
          "--headless=new",
          "--remote-debugging-port=0",
          `--user-data-dir=${chromeDir}`,
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-gpu",
          "about:blank",
        ],
        { stdio: "ignore" },
      );
      let wsUrl = "";
      const portFile = join(chromeDir, "DevToolsActivePort");
      for (let i = 0; i < 200; i += 1) {
        try {
          const [port, path] = (await readFile(portFile, "utf8")).trim().split(/\r?\n/);
          if (port && path) {
            wsUrl = `ws://127.0.0.1:${port}${path}`;
            break;
          }
        } catch {
          /* Chrome is still starting. */
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(wsUrl, "Chrome DevToolsActivePort should appear");
      const host = new URL(fx.url).hostname;

      const ws = new WebSocket(wsUrl);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("CDP WebSocket open timeout")), 5000);
        ws.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
        ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("CDP WebSocket error")); }, { once: true });
      });
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Storage.setCookies timeout")), 5000);
        ws.addEventListener("message", (ev) => {
          const m = JSON.parse(String(ev.data)) as { id?: number; error?: unknown };
          if (m.id !== 1) return;
          clearTimeout(timer);
          if (m.error) reject(new Error(JSON.stringify(m.error)));
          else resolve();
        });
        ws.send(JSON.stringify({
          id: 1,
          method: "Storage.setCookies",
          params: { cookies: [{
            name: "sid", value: "from-real-chrome", domain: host, path: "/",
            secure: false, httpOnly: false, sameSite: "Lax", expires: 4102444800,
          }] },
        }));
      });
      ws.close();

      const { readChromeCookies } = await import("../dist/browser-cdp.js");
      assert.ok((await readChromeCookies(wsUrl)).some((c) => c.name === "sid"));

      await fx.svc.setConfig({
        acknowledgeElevated: true,
        personalEnabled: true,
        personalCdpEndpoint: wsUrl,
      });
      const imported = await fx.svc.setConfig({
        accountId: "alice",
        chromeCookies: true,
        cookieDomains: [host],
      });
      assert.ok((imported.cookieImport?.imported ?? 0) >= 1, JSON.stringify(imported.cookieImport));
      assert.ok((imported.managedCookieDomains ?? []).includes(host));
      assert.ok(!JSON.stringify(imported).includes("from-real-chrome"));

      await fx.svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      const text = JSON.parse(
        await fx.svc.runTool({ action: "text" }, { accountId: "alice" }),
      ) as { text?: string };
      assert.match(text.text ?? "", /sid=from-real-chrome/);
    } finally {
      if (child) {
        const exited = new Promise<void>((resolve) => child!.once("exit", () => resolve()));
        child.kill("SIGTERM");
        await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
        if (child.exitCode === null) child.kill("SIGKILL");
      }
      await rm(chromeDir, { recursive: true, force: true }).catch(() => undefined);
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: Baidu browser SERP fallback through Oasis-rendered results",
  { skip: !hasVmModules },
  async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { WebSearchService } = await import("../dist/web-search.js");
    const { homePaths } = await import("../dist/home-paths.js");
    const { serpUrl, __resetBrowserSerpGatesForTests } = await import(
      "../dist/web-search-browser.js"
    );
    const stateDir = await mkdtemp(join(tmpdir(), "eh-oasis-baidu-serp-"));
    try {
      __resetBrowserSerpGatesForTests();
      const search = new WebSearchService(homePaths(stateDir));
      await search.load();
      await search.setConfig({
        provider: "brave",
        fallback: "browser",
        browserEngines: ["baidu"],
        apiKey: null,
      });
      let requested = "";
      const query = "EnvoyHome 百度搜索";
      const out = JSON.parse(
        await search.runSearch(
          { query, count: 3 },
          {
            origin: "attended",
            authorizeBrowserFallback: async () => true,
            browserFetchHtml: async (url) => {
              requested = url;
              const html =
                '<!doctype html><html lang="zh"><head><title>百度搜索</title></head><body>' +
                '<div class="c-container result" mu="https://baidu-hit.example/zh">' +
                '<h3 class="t"><a href="https://www.baidu.com/link?url=abc">EnvoyHome 中文首页</a></h3>' +
                '<span class="c-abstract">This is a local Baidu SERP fixture</span>' +
                '</div>' +
                '<div class="c-container result" mu="https://second.example/page">' +
                '<h3 class="t"><a href="https://www.baidu.com/link?url=def">Second result</a></h3>' +
                '</div></body></html>';
              const { loadOasisBrowserSdk } = await import("../dist/harness-oasis-bridge.js");
    const mod = await loadOasisBrowserSdk();
              const session = await mod.launch({ headless: true, html });
              try {
                return await session.html();
              } finally {
                await session.close().catch(() => undefined);
              }
            },
          },
        ),
      ) as {
        provider: string;
        fallback?: string;
        engine?: string;
        results: Array<{ title: string; url: string; description?: string }>;
      };
      assert.equal(requested, serpUrl("baidu", query));
      assert.match(requested, /^https:\/\/www\.baidu\.com\/s\?wd=/);
      assert.equal(out.fallback, "browser");
      assert.equal(out.engine, "baidu");
      assert.equal(out.results.length, 2);
      assert.equal(out.results[0]!.url, "https://baidu-hit.example/zh");
      assert.equal(out.results[0]!.title, "EnvoyHome 中文首页");
      assert.match(out.results[0]!.description ?? "", /local Baidu SERP fixture/);
      assert.equal(out.results[1]!.url, "https://second.example/page");
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  },
);

test(
  "Oasis browser tool: report/app presets and timeline deck printing",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis deck</title>' +
      '<h1>Deck</h1><p>One frame of a deterministic PDF timeline.</p>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      await fx.svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      const report = JSON.parse(
        await fx.svc.runTool({ action: "print", preset: "report" }, { accountId: "alice" }),
      ) as { ok: boolean; preset?: string; bytes?: number; path?: string };
      assert.equal(report.ok, true, JSON.stringify(report));
      assert.equal(report.preset, "report");
      assert.ok((report.bytes ?? 0) > 1000);

      const deck = JSON.parse(
        await fx.svc.runTool(
          { action: "print", preset: "deck", frames: 3, intervalMs: 120, startMs: 5 },
          { accountId: "alice" },
        ),
      ) as { ok: boolean; preset?: string; timeline?: Record<string, number>; path?: string };
      assert.equal(deck.ok, true, JSON.stringify(deck));
      assert.equal(deck.preset, "deck");
      assert.deepEqual(deck.timeline, { frames: 3, intervalMs: 120, startMs: 5 });
      const { readFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const bytes = await readFile(join(fx.paths.accountFiles("alice"), deck.path!));
      assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-");
      const pages = (bytes.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
      assert.ok(pages >= 3, `expected a 3-frame PDF page deck, got ${pages} pages`);

      const defaults = JSON.parse(
        await fx.svc.runTool({ action: "print", preset: "deck" }, { accountId: "alice" }),
      ) as { ok: boolean; timeline?: Record<string, number> };
      assert.equal(defaults.ok, true, JSON.stringify(defaults));
      assert.deepEqual(defaults.timeline, { frames: 8, intervalMs: 100, startMs: 0 });

      await assert.rejects(
        () => fx.svc.runTool({ action: "print", preset: "nope" }, { accountId: "alice" }),
        /print preset|preset must/i,
      );
      await assert.rejects(
        () => fx.svc.runTool({ action: "print", intervalMs: 100 }, { accountId: "alice" }),
        /require frames or preset=deck/i,
      );
    } finally {
      await fx.cleanup();
    }
  },
);


test(
  "Oasis browser tool: doctor/status, start, tabs, focus, close, stop lifecycle",
  { skip: !hasVmModules },
  async (t) => {
    const html = '<!doctype html><title>Oasis lifecycle</title><h1>Oasis lifecycle</h1><button>Lifecycle button</button>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const before = JSON.parse(
        await fx.svc.runTool({ action: "doctor" }, { accountId: "alice" }),
      ) as { action?: string; oasisRuntime?: string; session?: unknown };
      assert.equal(before.action, "doctor");
      assert.equal(before.oasisRuntime, "ready");
      assert.equal(before.session, null);

      const started = JSON.parse(
        await fx.svc.runTool({ action: "start" }, { accountId: "alice" }),
      ) as { ok?: boolean };
      assert.equal(started.ok, true);
      const afterStart = JSON.parse(
        await fx.svc.runTool({ action: "status" }, { accountId: "alice" }),
      ) as { session?: { managedEngine?: string; tabs?: number } | null };
      assert.equal(afterStart.session?.managedEngine, "oasis");
      assert.equal(afterStart.session?.tabs, 0);
      const emptyTabs = JSON.parse(
        await fx.svc.runTool({ action: "tabs" }, { accountId: "alice" }),
      ) as { tabs: unknown[] };
      assert.equal(emptyTabs.tabs.length, 0);

      const opened = JSON.parse(
        await fx.svc.runTool({ action: "open", url: fx.url }, { accountId: "alice" }),
      ) as { targetId: string; snapshotId?: string };
      assert.ok(opened.targetId && opened.snapshotId);
      const withTab = JSON.parse(
        await fx.svc.runTool({ action: "doctor" }, { accountId: "alice" }),
      ) as { session?: { tabs?: number; focusedId?: string | null } | null };
      assert.equal(withTab.session?.tabs, 1);
      assert.equal(withTab.session?.focusedId, opened.targetId);

      await assert.rejects(
        () => fx.svc.runTool({ action: "focus", targetId: "no-such-tab" }, { accountId: "alice" }),
        /unknown targetId/i,
      );
      const closed = JSON.parse(
        await fx.svc.runTool({ action: "close", targetId: opened.targetId }, { accountId: "alice" }),
      ) as { ok?: boolean };
      assert.equal(closed.ok, true);
      const afterClose = JSON.parse(
        await fx.svc.runTool({ action: "status" }, { accountId: "alice" }),
      ) as { session?: { tabs?: number; focusedId?: string | null } | null };
      assert.equal(afterClose.session?.tabs, 0);
      assert.equal(afterClose.session?.focusedId, null);

      const stopped = JSON.parse(
        await fx.svc.runTool({ action: "stop" }, { accountId: "alice" }),
      ) as { ok?: boolean };
      assert.equal(stopped.ok, true);
      const afterStop = JSON.parse(
        await fx.svc.runTool({ action: "doctor" }, { accountId: "alice" }),
      ) as { session?: unknown };
      assert.equal(afterStop.session, null);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: interactive site search uses find, type, Enter, and follows the result",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis site search</title>' +
      '<form id="search"><label for="q">Search the site</label>' +
      '<input id="q" name="q" aria-label="Search query">' +
      '<button type="submit">Search</button></form>' +
      '<div id="results"></div><div id="opened">nothing opened</div>' +
      '<script>' +
      'document.getElementById("search").addEventListener("submit",e=>{' +
      'e.preventDefault();const q=document.getElementById("q").value.trim();' +
      'const r=document.getElementById("results");r.innerHTML="";' +
      'const h=document.createElement("h2");h.textContent="Results for "+q;r.appendChild(h);' +
      'const a=document.createElement("a");a.textContent="Oasis Home result";a.href="#oasis-hit";' +
      'a.addEventListener("click",ev=>{ev.preventDefault();document.getElementById("opened").textContent="Opened Oasis result";});' +
      'r.appendChild(a);});' +
      '</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      const inputFound = JSON.parse(
        await svc.runTool({ action: "find", query: "Search query", kind: "INPUT" }, { accountId: "alice" }),
      ) as { ok: boolean; matches?: Array<Record<string, unknown>>; snapshotId?: string };
      assert.equal(inputFound.ok, true, JSON.stringify(inputFound));
      const queryRef = String(inputFound.matches?.[0]?.ref ?? "");
      assert.ok(queryRef, "search input should be discoverable with find");
      const typed = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: inputFound.snapshotId, kind: "type", ref: queryRef, text: "oasis home", verify: "none" },
          { accountId: "alice" },
        ),
      ) as { ok?: boolean };
      assert.equal(typed.ok, true, JSON.stringify(typed));
      const submitted = JSON.parse(
        await svc.runTool({ action: "press", key: "Enter" }, { accountId: "alice" }),
      ) as { ok?: boolean };
      assert.equal(submitted.ok, true);

      const resultFound = JSON.parse(
        await svc.runTool({ action: "find", query: "Oasis Home result" }, { accountId: "alice" }),
      ) as { ok: boolean; matches?: Array<Record<string, unknown>>; snapshotId?: string };
      assert.equal(resultFound.ok, true, JSON.stringify(resultFound));
      const result = resultFound.matches?.find((m) => /Oasis Home result/i.test(String(m.name ?? m.text ?? "")));
      assert.ok(result?.ref, "submitted search result should be findable in SDL");
      assert.equal(result?.visibleInViewport, true);
      const searchShot = JSON.parse(
        await svc.runTool({ action: "screenshot" }, { accountId: "alice" }),
      ) as { path?: string };
      await saveTestEvidence(fx.paths, "alice", searchShot.path, "search-results.png");
      const followed = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: resultFound.snapshotId, kind: "click", ref: String(result!.ref), verify: "text" },
          { accountId: "alice" },
        ),
      ) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(followed.ok, true, JSON.stringify(followed));
      assert.match(followed.verify?.text ?? "", /Opened Oasis result/);
      const openedShot = JSON.parse(
        await svc.runTool({ action: "screenshot" }, { accountId: "alice" }),
      ) as { path?: string };
      await saveTestEvidence(fx.paths, "alice", openedShot.path, "search-opened.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: login retries a failed password, succeeds, and the cookie persists after navigation",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Oasis login</title>' +
      '<form id="login"><label>Email <input id="email" name="email" type="email"></label>' +
      '<label>Password <input id="password" name="password" type="password"></label>' +
      '<button type="submit">Sign in</button></form><div id="out">logged out</div>' +
      '<script>' +
      'const out=document.getElementById("out");' +
      'if(document.cookie.includes("oasis_session=yes"))out.textContent="Welcome back";' +
      'document.getElementById("login").addEventListener("submit",e=>{' +
      'e.preventDefault();const email=document.getElementById("email").value;' +
      'const pw=document.getElementById("password").value;' +
      'if(pw==="correct horse"){out.textContent="Welcome "+email;document.cookie="oasis_session=yes; path=/";}' +
      'else{out.textContent="Invalid credentials";}});' +
      '</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      const emailFound = JSON.parse(
        await svc.runTool({ action: "find", query: "Email", kind: "INPUT" }, { accountId: "alice" }),
      ) as { ok: boolean; matches?: Array<Record<string, unknown>>; snapshotId?: string };
      assert.equal(emailFound.ok, true, JSON.stringify(emailFound));
      const emailRef = String(emailFound.matches?.[0]?.ref ?? "");
      assert.ok(emailRef, "email input should be discoverable");
      await svc.runTool(
        { action: "act", snapshotId: emailFound.snapshotId, kind: "type", ref: emailRef, text: "alice@example.com", verify: "none" },
        { accountId: "alice" },
      );

      const passwordFound = JSON.parse(
        await svc.runTool({ action: "find", query: "Password", kind: "INPUT" }, { accountId: "alice" }),
      ) as { ok: boolean; matches?: Array<Record<string, unknown>>; snapshotId?: string };
      const passwordRef = String(passwordFound.matches?.[0]?.ref ?? "");
      assert.ok(passwordRef, "password input should be discoverable");
      await svc.runTool(
        { action: "act", snapshotId: passwordFound.snapshotId, kind: "type", ref: passwordRef, text: "wrong password", verify: "none" },
        { accountId: "alice" },
      );
      await svc.runTool({ action: "press", key: "Enter" }, { accountId: "alice" });
      let text = JSON.parse(await svc.runTool({ action: "text" }, { accountId: "alice" })) as { text?: string };
      assert.match(text.text ?? "", /Invalid credentials/);

      const passwordAgain = JSON.parse(
        await svc.runTool({ action: "find", query: "Password", kind: "INPUT" }, { accountId: "alice" }),
      ) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      await svc.runTool(
        { action: "act", snapshotId: passwordAgain.snapshotId, kind: "type", ref: String(passwordAgain.matches?.[0]?.ref ?? ""), text: "correct horse", verify: "none" },
        { accountId: "alice" },
      );
      await svc.runTool({ action: "press", key: "Enter" }, { accountId: "alice" });
      text = JSON.parse(await svc.runTool({ action: "text" }, { accountId: "alice" })) as { text?: string };
      assert.match(text.text ?? "", /Welcome alice@example\.com/);

      await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      text = JSON.parse(await svc.runTool({ action: "text" }, { accountId: "alice" })) as { text?: string };
      assert.match(text.text ?? "", /Welcome back/);
      const loginShot = JSON.parse(
        await svc.runTool({ action: "screenshot" }, { accountId: "alice" }),
      ) as { path?: string };
      await saveTestEvidence(fx.paths, "alice", loginShot.path, "login-success.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: paint studio — toolbar, size select, pressure strokes, stroke_batch hotkeys, grid crop, undo, clear",
  { skip: !hasVmModules },
  async (t) => {
    const html = [
      "<!doctype html><title>Oasis paint studio</title>",
      "<style>#canvas{width:400px;height:240px;border:1px solid #333}</style>",
      '<canvas id="canvas" width="400" height="240" aria-label="Paint canvas"></canvas>',
      '<div role="toolbar" aria-label="Paint tools">',
      '<button id="red" type="button">Red</button>',
      '<button id="blue" type="button">Blue</button>',
      '<select id="size" name="size" aria-label="Brush size"><option value="8">Small</option><option value="20">Large</option></select>',
      '<button id="undo" type="button">Undo</button><button id="clear" type="button">Clear</button>',
      "</div><div id=\"status\">state idle</div>",
      "<script>",
      "const c=document.getElementById('canvas'),ctx=c.getContext('2d');",
      "ctx.lineCap='round';ctx.lineJoin='round';",
      "let color='#c81e1e',size=20,strokes=[],cur=null,lastType='',lastPressure=0;",
      "const statusEl=document.getElementById('status');",
      "function redraw(){ctx.clearRect(0,0,c.width,c.height);for(const s of strokes){ctx.strokeStyle=s.color;ctx.lineWidth=s.size;ctx.beginPath();s.points.forEach((p,i)=>{if(i===0)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);});ctx.stroke();}statusEl.textContent='strokes='+strokes.length+' color='+color+' size='+size+' type='+lastType+' p='+lastPressure.toFixed(1);}",
      "function pt(e){const r=c.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top,pressure:e.pressure};}",
      "c.addEventListener('pointerdown',e=>{lastType=e.pointerType;lastPressure=e.pressure;cur={color,size,points:[pt(e)]};ctx.strokeStyle=color;ctx.lineWidth=size;ctx.beginPath();ctx.moveTo(pt(e).x,pt(e).y);});",
      "c.addEventListener('pointermove',e=>{if(!cur)return;lastPressure=e.pressure;const p=pt(e);cur.points.push(p);ctx.lineTo(p.x,p.y);ctx.stroke();});",
      "c.addEventListener('pointerup',e=>{if(!cur)return;cur.points.push(pt(e));strokes.push(cur);cur=null;redraw();});",
      "document.getElementById('red').onclick=()=>{color='#c81e1e';redraw();};",
      "document.getElementById('blue').onclick=()=>{color='#1d4ed8';redraw();};",
      "document.getElementById('size').onchange=e=>{size=Number(e.target.value);redraw();};",
      "document.getElementById('undo').onclick=()=>{strokes.pop();redraw();};",
      "document.getElementById('clear').onclick=()=>{strokes=[];cur=null;redraw();};",
      "window.addEventListener('keydown',e=>{if(e.key==='b'){color='#1d4ed8';redraw();}if(e.key==='['){size=Math.max(2,size-4);redraw();}});",
      "redraw();",
      "</script>",
    ].join("");
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      let nav = JSON.parse(
        await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      for (let attempt = 0; attempt < 5 && !nav.snapshot.elements.some((e) => e.kind === "CANVAS"); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        nav = JSON.parse(
          await svc.runTool({ action: "snapshot" }, { accountId: "alice" }),
        ) as typeof nav;
      }
      const pick = (els: Array<Record<string, unknown>>, name: string) =>
        els.find((e) => e.name === name);

      const canvas0 = nav.snapshot.elements.find((e) => e.kind === "CANVAS");
      assert.ok(canvas0?.ref, "SDL should expose the canvas");
      const blue0 = pick(nav.snapshot.elements, "Blue");
      const size0 = nav.snapshot.elements.find((e) => e.kind === "SELECT");
      assert.ok(blue0?.ref && size0?.ref);
      const clickedBlue = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: nav.snapshotId, kind: "click", ref: String(blue0!.ref), verify: "text" },
          { accountId: "alice" },
        ),
      ) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(clickedBlue.ok, true, JSON.stringify(clickedBlue));
      assert.match(clickedBlue.verify?.text ?? "", /color=#1d4ed8/);

      const snap1 = JSON.parse(
        await svc.runTool({ action: "snapshot" }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const size1 = snap1.snapshot.elements.find((e) => e.kind === "SELECT");
      const selectedSize = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: snap1.snapshotId, kind: "select", ref: String(size1!.ref), value: "20", verify: "text" },
          { accountId: "alice" },
        ),
      ) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(selectedSize.ok, true, JSON.stringify(selectedSize));
      assert.match(selectedSize.verify?.text ?? "", /size=20/);

      const snap2 = JSON.parse(
        await svc.runTool({ action: "snapshot" }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const canvas2 = snap2.snapshot.elements.find((e) => e.kind === "CANVAS");
      const pen = JSON.parse(
        await svc.runTool(
          {
            action: "stroke", snapshotId: snap2.snapshotId, ref: String(canvas2!.ref),
            points: [
              { x: 12, y: 50, pressure: 0.2 },
              { x: 40, y: 35, pressure: 0.8 },
              { x: 75, y: 60, pressure: 0.4 },
            ],
            steps: 3, curve: "catmull-rom", pointerType: "pen",
          },
          { accountId: "alice" },
        ),
      ) as { ok?: boolean; pointsDispatched?: number };
      assert.equal(pen.ok, true, JSON.stringify(pen));
      let text = JSON.parse(await svc.runTool({ action: "text" }, { accountId: "alice" })) as { text?: string };
      assert.match(text.text ?? "", /strokes=1/);
      assert.match(text.text ?? "", /type=pen/);
      assert.match(text.text ?? "", /p=0\.[48]/);

      const snap3 = JSON.parse(
        await svc.runTool({ action: "snapshot" }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const canvas3 = snap3.snapshot.elements.find((e) => e.kind === "CANVAS");
      const batch = JSON.parse(
        await svc.runTool(
          {
            action: "stroke_batch", snapshotId: snap3.snapshotId,
            actions: [
              { type: "pressKey", key: "b" },
              { type: "stroke", ref: String(canvas3!.ref), points: [{ x: 20, y: 20 }, { x: 60, y: 80 }], pointerType: "mouse" },
              { type: "pressKey", key: "[" },
              { type: "stroke", ref: String(canvas3!.ref), points: [{ x: 70, y: 30 }, { x: 30, y: 70 }], pointerType: "pen" },
            ],
          },
          { accountId: "alice" },
        ),
      ) as { ok?: boolean; strokeCount?: number; keyCount?: number };
      assert.equal(batch.ok, true, JSON.stringify(batch));
      assert.equal(batch.strokeCount, 2);
      assert.equal(batch.keyCount, 2);
      text = JSON.parse(await svc.runTool({ action: "text" }, { accountId: "alice" })) as { text?: string };
      assert.match(text.text ?? "", /strokes=3/);
      assert.match(text.text ?? "", /size=16/);

      const snap4 = JSON.parse(
        await svc.runTool({ action: "snapshot" }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const canvas4 = snap4.snapshot.elements.find((e) => e.kind === "CANVAS");
      const crop = JSON.parse(
        await svc.runTool(
          { action: "screenshot", ref: String(canvas4!.ref), grid: "10x10", padding: 4, scale: 2 },
          { accountId: "alice" },
        ),
      ) as { ok?: boolean; path?: string; bytes?: number };
      assert.equal(crop.ok, true, JSON.stringify(crop));
      assert.ok(crop.path?.startsWith("output/browser/crop-"));
      assert.ok((crop.bytes ?? 0) > 100);
      await saveTestEvidence(fx.paths, "alice", crop.path, "paint-studio-grid.png");

      const undoBtn = snap4.snapshot.elements.find((e) => e.name === "Undo");
      const undone = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: snap4.snapshotId, kind: "click", ref: String(undoBtn!.ref), verify: "text" },
          { accountId: "alice" },
        ),
      ) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(undone.ok, true, JSON.stringify(undone));
      assert.match(undone.verify?.text ?? "", /strokes=2/);

      const snap5 = JSON.parse(
        await svc.runTool({ action: "snapshot" }, { accountId: "alice" }),
      ) as { snapshotId: string; snapshot: { elements: Array<Record<string, unknown>> } };
      const clearBtn = pick(snap5.snapshot.elements, "Clear");
      const cleared = JSON.parse(
        await svc.runTool(
          { action: "act", snapshotId: snap5.snapshotId, kind: "click", ref: String(clearBtn!.ref), verify: "text" },
          { accountId: "alice" },
        ),
      ) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(cleared.ok, true, JSON.stringify(cleared));
      assert.match(cleared.verify?.text ?? "", /strokes=0/);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: Google-Docs-style editor — title, body, formatting, save, share modal",
  { skip: !hasVmModules },
  async (t) => {
    const html = [
      "<!doctype html><title>Oasis Docs</title>",
      '<input id="doc-title" aria-label="Document title" value="Untitled document">',
      '<div role="toolbar" aria-label="Formatting toolbar">',
      '<select id="style" aria-label="Paragraph style"><option value="normal">Normal text</option><option value="heading">Heading 1</option></select>',
      '<button id="bold" type="button" aria-pressed="false">Bold</button>',
      '<button id="save" type="button">Save</button>',
      '<button id="share" type="button">Share</button></div>',
      '<textarea id="body" aria-label="Document body"></textarea>',
      '<div id="preview"></div><div id="status">Unsaved</div>',
      '<dialog id="share-dialog"><h2>Share document</h2>',
      '<label>Invite email <input id="invite" type="email"></label>',
      '<label>Permission <select id="role"><option>Viewer</option><option>Editor</option></select></label>',
      '<button id="send-share" type="button">Send</button><button id="cancel-share" type="button">Cancel</button>',
      "</dialog>",
      "<script>",
      "let bold=false,style='normal',saved=null;",
      "const title=document.getElementById('doc-title'),body=document.getElementById('body'),status=document.getElementById('status'),preview=document.getElementById('preview'),dialog=document.getElementById('share-dialog');",
      "const render=()=>{preview.textContent='[style='+style+'] [bold='+bold+'] '+title.value+' | '+body.value;};",
      "document.getElementById('style').onchange=e=>{style=e.target.value;render();};",
      "document.getElementById('bold').onclick=()=>{bold=!bold;document.getElementById('bold').setAttribute('aria-pressed',String(bold));render();};",
      "document.getElementById('save').onclick=()=>{saved={title:title.value,body:body.value,style,bold};status.textContent='Saved: '+saved.title+' | '+saved.body+' | '+saved.style+' | bold='+saved.bold;render();};",
      "document.getElementById('share').onclick=()=>dialog.showModal();",
      "document.getElementById('cancel-share').onclick=()=>dialog.close();",
      "document.getElementById('send-share').onclick=()=>{const email=document.getElementById('invite').value;const role=document.getElementById('role').value;dialog.close();status.textContent='Shared with '+email+' as '+role;};",
      "render();",
      "</script>",
    ].join("");
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      await svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });

      const titleF = JSON.parse(await svc.runTool({ action: "find", query: "Document title", kind: "INPUT" }, { accountId: "alice" })) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      assert.ok(titleF.matches?.[0]?.ref, "title input should be findable");
      await svc.runTool(
        { action: "act", snapshotId: titleF.snapshotId, kind: "type", ref: String(titleF.matches![0]!.ref), text: "Q4 Plan", verify: "none" },
        { accountId: "alice" },
      );

      const bodyF = JSON.parse(await svc.runTool({ action: "find", query: "Document body", kind: "TEXTAREA" }, { accountId: "alice" })) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      assert.ok(bodyF.matches?.[0]?.ref, "document body should be findable");
      await svc.runTool(
        { action: "act", snapshotId: bodyF.snapshotId, kind: "type", ref: String(bodyF.matches![0]!.ref), text: "Goal: ship the Q4 release", verify: "none" },
        { accountId: "alice" },
      );

      const styleF = JSON.parse(await svc.runTool({ action: "find", query: "Paragraph style", kind: "SELECT" }, { accountId: "alice" })) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      assert.ok(styleF.matches?.[0]?.ref, "paragraph style control should be findable");
      const styled = JSON.parse(await svc.runTool(
        { action: "act", snapshotId: styleF.snapshotId, kind: "select", ref: String(styleF.matches![0]!.ref), value: "heading", verify: "text" },
        { accountId: "alice" },
      )) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(styled.ok, true, JSON.stringify(styled));
      assert.match(styled.verify?.text ?? "", /style=heading/);

      const boldF = JSON.parse(await svc.runTool({ action: "find", query: "Bold", kind: "BUTTON" }, { accountId: "alice" })) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      const bolder = JSON.parse(await svc.runTool(
        { action: "act", snapshotId: boldF.snapshotId, kind: "click", ref: String(boldF.matches![0]!.ref), verify: "text" },
        { accountId: "alice" },
      )) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(bolder.ok, true, JSON.stringify(bolder));
      assert.match(bolder.verify?.text ?? "", /bold=true/);

      const saveF = JSON.parse(await svc.runTool({ action: "find", query: "Save", kind: "BUTTON" }, { accountId: "alice" })) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      const saved = JSON.parse(await svc.runTool(
        { action: "act", snapshotId: saveF.snapshotId, kind: "click", ref: String(saveF.matches![0]!.ref), verify: "text" },
        { accountId: "alice" },
      )) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(saved.ok, true, JSON.stringify(saved));
      assert.match(saved.verify?.text ?? "", /Saved: Q4 Plan \| Goal: ship the Q4 release \| heading \| bold=true/);

      const shareF = JSON.parse(await svc.runTool({ action: "find", query: "Share", kind: "BUTTON" }, { accountId: "alice" })) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      const openedShare = JSON.parse(await svc.runTool(
        { action: "act", snapshotId: shareF.snapshotId, kind: "click", ref: String(shareF.matches![0]!.ref), verify: "text" },
        { accountId: "alice" },
      )) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(openedShare.ok, true, JSON.stringify(openedShare));
      assert.match(openedShare.verify?.text ?? "", /Share document/);

      const inviteF = JSON.parse(await svc.runTool({ action: "find", query: "Invite email", kind: "INPUT" }, { accountId: "alice" })) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      assert.ok(inviteF.matches?.[0]?.ref, "share dialog email input should be findable");
      await svc.runTool(
        { action: "act", snapshotId: inviteF.snapshotId, kind: "type", ref: String(inviteF.matches![0]!.ref), text: "bob@example.com", verify: "none" },
        { accountId: "alice" },
      );
      const roleF = JSON.parse(await svc.runTool({ action: "find", query: "Permission", kind: "SELECT" }, { accountId: "alice" })) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      await svc.runTool(
        { action: "act", snapshotId: roleF.snapshotId, kind: "select", ref: String(roleF.matches![0]!.ref), value: "Editor", verify: "none" },
        { accountId: "alice" },
      );
      const sendF = JSON.parse(await svc.runTool({ action: "find", query: "Send", kind: "BUTTON" }, { accountId: "alice" })) as { snapshotId?: string; matches?: Array<Record<string, unknown>> };
      const shared = JSON.parse(await svc.runTool(
        { action: "act", snapshotId: sendF.snapshotId, kind: "click", ref: String(sendF.matches![0]!.ref), verify: "text" },
        { accountId: "alice" },
      )) as { ok?: boolean; verify?: { text?: string } };
      assert.equal(shared.ok, true, JSON.stringify(shared));
      assert.match(shared.verify?.text ?? "", /Shared with bob@example\.com as Editor/);
      const docsShot = JSON.parse(
        await svc.runTool({ action: "screenshot" }, { accountId: "alice" }),
      ) as { path?: string };
      await saveTestEvidence(fx.paths, "alice", docsShot.path, "google-docs-share-success.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: Web Session probe detects a signed-in-looking page and a login wall",
  { skip: !hasVmModules },
  async (t) => {
    const dashboard = await openOasisFixture(t, "<!doctype html><title>Dashboard</title><h1>Dashboard</h1><p>Welcome back</p>");
    if (!dashboard) return;
    try {
      const added = await dashboard.svc.setConfig({
        accountId: "alice",
        webSessionAdd: {
          label: "Local dashboard",
          domains: ["127.0.0.1.nip.io"],
          probeUrl: dashboard.url,
        },
      });
      const site = added.webSessions!.find((s) => s.label === "Local dashboard")!;
      const tested = await dashboard.svc.setConfig({ accountId: "alice", webSessionTestId: site.id });
      assert.equal(tested.webSessionTest?.ok, true, JSON.stringify(tested.webSessionTest));
      assert.equal(tested.webSessionTest?.status, "likely_signed_in");
      assert.equal(tested.webSessionTest?.finalUrl, dashboard.url);
      assert.equal(tested.webSessionTest?.title, "Dashboard");
    } finally {
      await dashboard.cleanup();
    }

    const loginPage = await openOasisFixture(t, "<!doctype html><title>Sign in</title><h1>Please sign in to continue</h1>");
    if (!loginPage) return;
    try {
      const added = await loginPage.svc.setConfig({
        accountId: "alice",
        webSessionAdd: {
          label: "Local login wall",
          domains: ["127.0.0.1.nip.io"],
          probeUrl: loginPage.url,
        },
      });
      const site = added.webSessions!.find((s) => s.label === "Local login wall")!;
      const tested = await loginPage.svc.setConfig({ accountId: "alice", webSessionTestId: site.id });
      assert.equal(tested.webSessionTest?.ok, false, JSON.stringify(tested.webSessionTest));
      assert.equal(tested.webSessionTest?.status, "login_wall");
      assert.equal(tested.webSessionTest?.blocked, "login_wall");
    } finally {
      await loginPage.cleanup();
    }
  },
);

test(
  "Oasis SDK live: prealpha.15 denies private-network navigation by default",
  { skip: !hasVmModules },
  async (t) => {
    const fx = await openOasisFixture(t, "<!doctype html><title>Local target</title><h1>Local target</h1>");
    if (!fx) return;
    try {
      fx.svc.oasisAllowPrivateNetworkForTests = false;
      let outcome = "";
      try {
        outcome = await fx.svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      } catch (err) {
        outcome = err instanceof Error ? err.message : String(err);
      }
      assert.match(outcome, /private network access denied|private address/i);
    } finally {
      await fx.cleanup();
    }
  },
);

const PHOTOPEA_LIVE_E2E = process.env.ENVOYHOME_PHOTOPEA_E2E === "1";

test(
  "Oasis live Photopea e2e: New Project → Brush → multi-shape flowchart diagram → visual change",
  { skip: !hasVmModules || !PHOTOPEA_LIVE_E2E, timeout: 300_000 },
  async (t) => {
    const { mkdtemp, readFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { createHash } = await import("node:crypto");
    const { BrowserControlService } = await import("../dist/browser-control.js");
    const { homePaths } = await import("../dist/home-paths.js");
    const stateDir = await mkdtemp(join(tmpdir(), "eh-photopea-e2e-"));
    const paths = homePaths(stateDir);
    const svc = new BrowserControlService(paths);
    await svc.load();
    const accountId = "alice";
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    type Snap = {
      snapshotId: string;
      sketch?: string;
      snapshot: { elements: Array<Record<string, unknown>> };
    };
    const run = async (args: Record<string, unknown>): Promise<Record<string, unknown>> =>
      JSON.parse(await svc.runTool(args, { accountId })) as Record<string, unknown>;
    const snapshot = () => run({ action: "snapshot" }) as unknown as Promise<Snap>;
    const waitFor = async (
      predicate: (s: Snap) => boolean,
      label: string,
      attempts = 30,
      delayMs = 500,
    ): Promise<Snap> => {
      let last: Snap | undefined;
      for (let i = 0; i < attempts; i += 1) {
        last = await snapshot();
        if (predicate(last)) return last;
        await sleep(delayMs);
      }
      const kinds = last
        ? [...new Set(last.snapshot.elements.map((e) => String(e.kind)))].join(",")
        : "none";
      assert.fail(
        `Photopea timeout waiting for ${label}; elements=${last?.snapshot.elements.length ?? 0}; kinds=${kinds}; loading=${/\bLoading\b/.test(String(last?.sketch || ""))}`,
      );
    };
    const pendingPublication = (r: Record<string, unknown>) =>
      r.ok === false && /Spatial scene publication is pending/i.test(String(r.message || ""));
    const click = async (s: Snap, predicate: (e: Record<string, unknown>) => boolean) => {
      let cur = s;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const el = cur.snapshot.elements.find(predicate);
        assert.ok(el?.ref, "target control should be present in the current snapshot");
        const r = await run({
          action: "act",
          snapshotId: cur.snapshotId,
          kind: "click",
          ref: String(el.ref),
          verify: "none",
        });
        if (r.ok === true) return;
        if (!pendingPublication(r)) assert.fail(JSON.stringify(r));
        await sleep(300);
        cur = await snapshot();
      }
      assert.fail("Photopea click remained pending after fresh snapshots");
    };
    const typeField = async (label: string, text: string) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const cur = await snapshot();
        const field = cur.snapshot.elements.find(
          (e) => e.kind === "INPUT" && String(e.name || "") === label,
        );
        assert.ok(field?.ref, `New Project ${label} input should be present`);
        const r = await run({
          action: "act",
          snapshotId: cur.snapshotId,
          kind: "type",
          ref: String(field.ref),
          text,
          verify: "none",
        });
        if (r.ok === true) return;
        if (!pendingPublication(r)) assert.fail(JSON.stringify(r));
        await sleep(300);
      }
      assert.fail(`Photopea typeField(${label}) remained pending after fresh snapshots`);
    };
    try {
      await svc.setConfig({ enabled: true, managedEngine: "oasis" });
      let nav: Snap | undefined;
      let loadError: unknown;
      for (let attempt = 0; attempt < 2 && !nav; attempt += 1) {
        try {
          nav = (await run({ action: "navigate", url: "https://www.photopea.com" })) as unknown as Snap;
        } catch (err) {
          loadError = err;
          await sleep(1000);
        }
      }
      assert.ok(nav?.snapshotId, `Photopea should load: ${loadError instanceof Error ? loadError.message : String(loadError || "no snapshot")}`);
      const start = nav.snapshot.elements.find(
        (e) => e.kind === "BUTTON" && /start using photopea/i.test(String(e.name || "")),
      );
      assert.ok(start?.ref, "Photopea landing page should expose Start using Photopea");
      await click(nav, (e) => e.kind === "BUTTON" && /start using photopea/i.test(String(e.name || "")));
      let s = await waitFor(
        (x) =>
          x.snapshot.elements.some((e) => e.kind === "BUTTON" && e.name === "File") &&
          !/\bLoading\b/.test(String(x.sketch || "")),
        "Photopea editor to finish loading",
        40,
        750,
      );
      await click(s, (e) => e.kind === "BUTTON" && e.name === "File");
      s = await waitFor(
        (x) => x.snapshot.elements.some((e) => String(e.name || "") === "New..."),
        "File > New menu",
        16,
        250,
      );
      await click(s, (e) => String(e.name || "") === "New...");
      s = await waitFor(
        (x) => x.snapshot.elements.some((e) => e.kind === "BUTTON" && e.name === "Create"),
        "New Project dialog",
        20,
        250,
      );
      const docName = `Oasis E2E ${String(Date.now()).slice(-5)}`;
      for (const [label, text] of [
        ["Name", docName],
        ["Width", "480"],
        ["Height", "320"],
      ] as const) {
        await typeField(label, text);
      }
      s = await snapshot();
      await click(s, (e) => e.kind === "BUTTON" && e.name === "Create");
      let docReady = false;
      for (let attempt = 0; attempt < 40 && !docReady; attempt += 1) {
        await sleep(500);
        const found = await run({ action: "find", query: docName });
        docReady = Array.isArray(found.matches) &&
          found.matches.some((m) => String((m as Record<string, unknown>).name || "").includes(`${docName}.psd`));
      }
      assert.ok(docReady, "Photopea should open the new document (page-wide find)");
      s = await waitFor(
        (x) => x.snapshot.elements.some((e) => e.kind === "BUTTON" && /^Brush Tool\b/i.test(String(e.name || ""))),
        "Photopea document toolbar",
        30,
        500,
      );
      await click(s, (e) => e.kind === "BUTTON" && /^Brush Tool\b/i.test(String(e.name || "")));
      await sleep(250);
      const before = await run({ action: "screenshot" });
      const beforePath = String(before.path || "");
      assert.ok(beforePath.startsWith("output/browser/"), JSON.stringify(before));
      await saveTestEvidence(paths, accountId, beforePath, "photopea-before.png");
      const lineStroke = (coords: Array<[number, number]>) => ({
        type: "stroke",
        curve: "linear",
        pointerType: "pen",
        pressureProfile: "flat",
        steps: 1,
        points: coords.map(([x, y]) => ({ x, y })),
      });
      const diagram = [
        lineStroke([[22, 30], [22, 45], [42, 45], [42, 30], [22, 30]]),
        lineStroke([[58, 30], [58, 45], [78, 45], [78, 30], [58, 30]]),
        lineStroke([[40, 56], [40, 70], [60, 70], [60, 56], [40, 56]]),
        lineStroke([[42, 37.5], [58, 37.5]]),
        lineStroke([[54, 34.5], [58, 37.5], [54, 40.5]]),
        lineStroke([[32, 45], [32, 51], [40, 59]]),
        lineStroke([[36, 58], [40, 59], [40, 55]]),
        lineStroke([[68, 45], [68, 51], [60, 59]]),
        lineStroke([[60, 55], [60, 59], [64, 58]]),
        lineStroke([[45, 62], [49, 66], [56, 59]]),
        lineStroke([[20, 25], [80, 25]]),
        {
          type: "stroke",
          curve: "catmull-rom",
          pointerType: "pen",
          pressureProfile: "taper-both",
          steps: 4,
          points: [
            { x: 20, y: 73, pressure: 0.2 },
            { x: 36, y: 68, pressure: 0.8 },
            { x: 52, y: 75, pressure: 0.4 },
            { x: 68, y: 69, pressure: 0.9 },
            { x: 80, y: 73, pressure: 0.3 },
          ],
        },
      ];
      let stroke: Record<string, unknown> = {};
      let canvasRef = "";
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const canvasFound = await run({ action: "find", kind: "CANVAS" });
        const canvasMatches = Array.isArray(canvasFound.matches)
          ? (canvasFound.matches as Array<Record<string, unknown>>)
          : [];
        assert.ok(canvasMatches.length > 0, `the document canvas should be found: ${JSON.stringify(canvasFound).slice(0, 2000)}`);
        const canvasArea = (m: Record<string, unknown>) => {
          // findInScene matches expose cssRect (not the projected `rect` field).
          const r = m.cssRect as { w?: unknown; h?: unknown } | undefined;
          return Number(r?.w) * Number(r?.h);
        };
        const mainCanvas = [...canvasMatches].sort((a, b) => canvasArea(b) - canvasArea(a))[0]!;
        canvasRef = String(mainCanvas.ref || "");
        assert.ok(canvasArea(mainCanvas) > 100_000, "largest CANVAS should be the main document artboard");
        const canvasSnapshotId = String(canvasFound.snapshotId || "");
        assert.ok(canvasRef, "the document canvas should have a ref");
        assert.ok(canvasSnapshotId, "find should return a fresh snapshotId");
        stroke = await run({
          action: "stroke_batch",
          snapshotId: canvasSnapshotId,
          ref: canvasRef,
          actions: diagram,
        });
        if (stroke.ok === true) break;
        if (!/publication is pending/i.test(String(stroke.message || ""))) break;
        await sleep(500);
      }
      assert.equal(stroke.ok, true, JSON.stringify(stroke));
      assert.ok(Number(stroke.strokeCount || 0) >= diagram.length, JSON.stringify(stroke));
      assert.ok(Number(stroke.pointsDispatched || 0) > 30, JSON.stringify(stroke));
      await sleep(600);
      const after = await run({ action: "screenshot" });
      const afterPath = String(after.path || "");
      assert.ok(afterPath.startsWith("output/browser/"), JSON.stringify(after));
      await saveTestEvidence(paths, accountId, afterPath, "photopea-after.png");
      const filesDir = paths.accountFiles(accountId);
      const beforeBytes = await readFile(join(filesDir, beforePath));
      const afterBytes = await readFile(join(filesDir, afterPath));
      const digest = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
      assert.notEqual(
        digest(beforeBytes),
        digest(afterBytes),
        "the pen stroke should change the Photopea canvas pixels",
      );
    } finally {
      await svc.shutdown().catch(() => undefined);
      await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
    }
  },
);

test(
  "Oasis e2e: Photopea-style New Project dialog → Brush → pen stroke → Undo (deterministic)",
  { skip: !hasVmModules },
  async (t) => {
    const html = [
      "<!doctype html><title>Offline Photo Studio</title>",
      '<button id="filemenu" type="button">File</button>',
      '<div id="file-menu" hidden><button id="newitem" type="button">New...</button></div>',
      '<div id="dialog" role="dialog" hidden><h2>New Project</h2>',
      '<label>Name <input id="name" aria-label="Name" value="Untitled"></label>',
      '<label>Width <input id="width" aria-label="Width" value="1280"></label>',
      '<label>Height <input id="height" aria-label="Height" value="720"></label>',
      '<label>Background <select id="background" aria-label="Background"><option value="white">White</option><option value="transparent">Transparent</option></select></label>',
      '<button id="create" type="button">Create</button></div>',
      '<div id="toolbar" hidden><button id="brush" type="button">Brush Tool</button><button id="undo" type="button">Undo</button></div>',
      '<div id="status">no document</div>',
      '<canvas id="artboard" width="480" height="320" aria-label="Artboard" hidden></canvas>',
      "<script>",
      "const $=id=>document.getElementById(id),c=$('artboard'),ctx=c.getContext('2d');",
      "let doc=null,strokes=[],tool='move',cur=null;ctx.lineCap='round';ctx.lineJoin='round';",
      "function redraw(){ctx.clearRect(0,0,c.width,c.height);for(const s of strokes){ctx.strokeStyle='#111';ctx.lineWidth=6;ctx.beginPath();s.points.forEach((p,i)=>{if(i===0)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);});ctx.stroke();}}",
      "function render(){if(!doc){$('status').textContent='no document';return;}$('status').textContent='doc='+doc.name+' '+doc.width+'x'+doc.height+' bg='+doc.bg+' tool='+tool+' strokes='+strokes.length;}",
      "$('filemenu').onclick=()=>{$('file-menu').hidden=false;};",
      "$('newitem').onclick=()=>{$('file-menu').hidden=true;$('dialog').hidden=false;};",
      "$('create').onclick=()=>{doc={name:$('name').value,width:Number($('width').value),height:Number($('height').value),bg:$('background').value};c.width=doc.width;c.height=doc.height;c.hidden=false;$('dialog').hidden=true;$('toolbar').hidden=false;strokes=[];render();};",
      "$('brush').onclick=()=>{tool='brush';render();};",
      "$('undo').onclick=()=>{strokes.pop();redraw();render();};",
      "const p=e=>{const r=c.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top,pressure:e.pressure};};",
      "c.addEventListener('pointerdown',e=>{if(tool!=='brush')return;cur={points:[p(e)],type:e.pointerType};});",
      "c.addEventListener('pointermove',e=>{if(!cur)return;cur.points.push(p(e));ctx.lineTo(p(e).x,p(e).y);ctx.stroke();});",
      "c.addEventListener('pointerup',e=>{if(!cur)return;cur.points.push(p(e));strokes.push(cur);cur=null;$('status').textContent=doc.name+' '+doc.width+'x'+doc.height+' bg='+doc.bg+' tool='+tool+' strokes='+strokes.length+' type='+strokes[strokes.length-1].type;redraw();});",
      "</script>",
    ].join("");
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      const accountId = "alice";
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId })) as Record<string, unknown>;
      const snap = async () =>
        (await run({ action: "snapshot" })) as {
          snapshotId: string;
          snapshot: { elements: Array<Record<string, unknown>> };
        };
      const click = async (s: Awaited<ReturnType<typeof snap>>, name: string) => {
        const el = s.snapshot.elements.find((e) => String(e.name || "") === name);
        assert.ok(el?.ref, `control ${name} should be exposed`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(el.ref), verify: "none" });
        assert.equal(r.ok, true, JSON.stringify(r));
      };
      await run({ action: "navigate", url: fx.url });
      let s = await snap();
      await click(s, "File");
      s = await snap();
      await click(s, "New...");
      s = await snap();
      for (const [name, value] of [["Name", "Skill Test"], ["Width", "480"], ["Height", "320"]] as const) {
        const el = s.snapshot.elements.find((e) => e.kind === "INPUT" && e.name === name);
        assert.ok(el?.ref, `${name} input should be exposed`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "type", ref: String(el.ref), text: value, verify: "none" });
        assert.equal(r.ok, true, JSON.stringify(r));
        s = await snap();
      }
      const bg = s.snapshot.elements.find((e) => e.kind === "SELECT" && e.name === "Background");
      assert.ok(bg?.ref, "Background select should be exposed");
      const selected = await run({ action: "act", snapshotId: s.snapshotId, kind: "select", ref: String(bg.ref), value: "transparent", verify: "none" });
      assert.equal(selected.ok, true, JSON.stringify(selected));
      s = await snap();
      await click(s, "Create");
      s = await snap();
      let text = (await run({ action: "text" })) as { text?: string };
      assert.match(text.text ?? "", /doc=Skill Test 480x320 bg=transparent tool=move strokes=0/);
      const canvas = s.snapshot.elements.find((e) => e.kind === "CANVAS");
      assert.ok(canvas?.ref, "Artboard CANVAS should be exposed after Create");
      await click(s, "Brush Tool");
      s = await snap();
      const canvasAfter = s.snapshot.elements.find((e) => e.kind === "CANVAS");
      const before = await run({ action: "screenshot" });
      await saveTestEvidence(paths, accountId, String(before.path || ""), "photostudio-before.png");
      const stroke = await run({
        action: "stroke",
        snapshotId: s.snapshotId,
        ref: String(canvasAfter!.ref),
        points: [{ x: 15, y: 20, pressure: 0.2 }, { x: 45, y: 55, pressure: 0.8 }, { x: 80, y: 35, pressure: 0.3 }],
        curve: "catmull-rom",
        pressureProfile: "taper-both",
        steps: 4,
        pointerType: "pen",
      });
      assert.equal(stroke.ok, true, JSON.stringify(stroke));
      text = (await run({ action: "text" })) as { text?: string };
      assert.match(text.text ?? "", /strokes=1 type=pen/);
      const after = await run({ action: "screenshot" });
      await saveTestEvidence(paths, accountId, String(after.path || ""), "photostudio-after.png");
      const { readFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const beforeBytes = await readFile(join(paths.accountFiles(accountId), String(before.path)));
      const afterBytes = await readFile(join(paths.accountFiles(accountId), String(after.path)));
      assert.notEqual(Buffer.compare(beforeBytes, afterBytes), 0, "stroke should change the canvas screenshot");
      s = await snap();
      await click(s, "Undo");
      text = (await run({ action: "text" })) as { text?: string };
      assert.match(text.text ?? "", /strokes=0/);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: complex multi-step application form — validation, conditional fields, file upload, review, submit",
  { skip: !hasVmModules },
  async (t) => {
    const html = [
      "<!doctype html><title>Oasis complex application</title>",
      '<form id="wizard" novalidate>',
      '<section id="step1"><h2>Applicant</h2>',
      '<label>Full name <input id="fullName" name="fullName" aria-label="Full name" required></label>',
      '<label>Email <input id="email" name="email" type="email" aria-label="Email" required></label>',
      '<label>Country <select id="country" name="country" aria-label="Country"><option value="">Choose</option><option value="ca">Canada</option><option value="us">United States</option></select></label>',
      '<label>State or province <select id="region" name="region" aria-label="State or province"><option value="">Choose</option></select></label>',
      '<label>Account type <select id="accountType" aria-label="Account type"><option value="personal">Personal</option><option value="business">Business</option></select></label>',
      '<div id="business" hidden><label>Company name <input id="company" aria-label="Company name"></label>',
      '<label>Company size <select id="employees" aria-label="Company size"><option value="">Choose</option><option value="small">1-10</option><option value="medium">11-50</option><option value="large">51+</option></select></label></div>',
      '<div id="errors1" role="alert"></div><button id="next1" type="button">Continue</button></section>',
      '<section id="step2" hidden><h2>Preferences</h2>',
      '<label>Plan <select id="plan" aria-label="Plan"><option value="starter">Starter</option><option value="pro">Pro</option></select></label>',
      '<label>Start date (YYYY-MM-DD) <input id="start" type="text" placeholder="YYYY-MM-DD" aria-label="Start date" pattern="\\d{4}-\\d{2}-\\d{2}"></label>',
      '<label>Team seats <input id="seats" type="number" min="1" max="50" value="1" aria-label="Team seats"></label>',
      '<label>Notes <textarea id="notes" aria-label="Notes" rows="3"></textarea></label>',
      '<label><input id="beta" aria-label="Join beta program" type="checkbox"> Join beta program</label>',
      '<label><input id="updates" aria-label="Product updates" type="checkbox"> Product updates</label>',
      '<label>Verification document <input id="doc" name="doc" type="file" aria-label="Verification document" accept=".txt"></label>',
      '<div id="errors2" role="alert"></div><button id="review" type="button">Review application</button></section>',
      '<section id="step3" hidden><h2>Review</h2><pre id="summary"></pre>',
      '<label><input id="confirm" aria-label="I confirm" type="checkbox"> I confirm the information is accurate</label>',
      '<div id="errors3" role="alert"></div><button id="submit" type="button">Submit application</button></section>',
      '<div id="result">not submitted</div></form>',
      "<script>",
      "const $=id=>document.getElementById(id);",
      "const regions={ca:['Ontario','Quebec'],us:['California','New York']};",
      "$('country').addEventListener('change',()=>{$('region').innerHTML='<option value=\"\">Choose</option>'+regions[$('country').value].map(x=>'<option>'+x+'</option>').join('');});",
      "$('accountType').addEventListener('change',()=>{$('business').hidden=$('accountType').value!=='business';});",
      "const show=(id,msg)=>$(id).textContent=msg.join(' · ');",
      "let review={};",
      "$('next1').onclick=()=>{const e=[];if(!$('fullName').value.trim())e.push('Full name is required');if(!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test($('email').value))e.push('A valid email is required');if(!$('country').value)e.push('Country is required');if(!$('region').value)e.push('State or province is required');if($('accountType').value==='business'&&!$('company').value.trim())e.push('Company name is required');if($('accountType').value==='business'&&!$('employees').value)e.push('Company size is required');show('errors1',e);if(e.length)return;$('step1').hidden=true;$('step2').hidden=false;};",
      "$('review').onclick=()=>{const e=[];if(!$('doc').files.length)e.push('Verification document is required');if(!$('start').value)e.push('Start date is required');const seats=Number($('seats').value);if(!Number.isInteger(seats)||seats<2||seats>50)e.push('Team seats must be between 2 and 50');if($('notes').value.trim().length<20)e.push('Notes must be at least 20 characters');show('errors2',e);if(e.length)return;review={name:$('fullName').value,email:$('email').value,country:$('country').value,region:$('region').value,type:$('accountType').value,company:$('company').value,employees:$('employees').value,plan:$('plan').value,startDate:$('start').value,seats,notes:$('notes').value,beta:$('beta').checked,updates:$('updates').checked,file:$('doc').files[0].name};$('summary').textContent=JSON.stringify(review);$('step2').hidden=true;$('step3').hidden=false;};",
      "$('submit').onclick=()=>{if(!$('confirm').checked){show('errors3',['Confirmation is required']);return;}show('errors3',[]);$('result').textContent='submitted:'+JSON.stringify(review);};",
      "</script>",
    ].join("");
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      const accountId = "alice";
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId })) as Record<string, unknown>;
      const snapshot = async () => (await run({ action: "snapshot" })) as {
        snapshotId: string;
        snapshot: { elements: Array<Record<string, unknown>> };
      };
      const clickName = async (name: string, verify: "text" | "none" = "none") => {
        const s = await snapshot();
        const el = s.snapshot.elements.find((e) => String(e.name || "") === name);
        assert.ok(el?.ref, `control ${name} should be present`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(el.ref), verify });
        assert.equal(r.ok, true, JSON.stringify(r));
        return r;
      };
      const fill = async (name: string, text: string) => {
        const s = await snapshot();
        const el = s.snapshot.elements.find((e) => (e.kind === "INPUT" || e.kind === "TEXTAREA") && String(e.name || "") === name);
        assert.ok(el?.ref, `field ${name} should be present`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "type", ref: String(el.ref), text, verify: "none" });
        assert.equal(r.ok, true, JSON.stringify(r));
        return r;
      };
      const select = async (name: string, value: string) => {
        const s = await snapshot();
        const el = s.snapshot.elements.find((e) => e.kind === "SELECT" && String(e.name || "") === name);
        assert.ok(el?.ref, `select ${name} should be present`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "select", ref: String(el.ref), value, verify: "none" });
        assert.equal(r.ok, true, JSON.stringify(r));
        return r;
      };
      const pageText = async () => String(((await run({ action: "text" })) as { text?: string }).text || "");

      await run({ action: "navigate", url: fx.url });
      // Empty submit: validation errors keep step 1 active.
      const emptyTry = await clickName("Continue", "text");
      assert.match(String((emptyTry.verify as { text?: string })?.text || ""), /Full name is required/);
      assert.match(await pageText(), /A valid email is required/);

      await fill("Full name", "Ada Lovelace");
      await fill("Email", "not-an-email");
      await select("Country", "us");
      let s = await snapshot();
      const region = s.snapshot.elements.find((e) => e.kind === "SELECT" && e.name === "State or province");
      assert.deepEqual((region?.selectOptions as Array<{ value?: string }>)?.map((o) => o.value), ["", "California", "New York"]);
      await select("State or province", "California");
      await select("Account type", "business");
      s = await snapshot();
      assert.ok(s.snapshot.elements.some((e) => e.kind === "INPUT" && e.name === "Company name"), "conditional business fields should appear");
      await fill("Company name", "Analytical Engines");
      await select("Company size", "medium");
      const badEmail = await clickName("Continue", "text");
      assert.match(String((badEmail.verify as { text?: string })?.text || ""), /A valid email is required/);
      await fill("Email", "ada@example.test");
      await clickName("Continue");
      let text = await pageText();
      assert.match(text, /Preferences/);
      assert.match(text, /Plan/);

      const proposed = JSON.parse(await svc.runTool({ action: "propose_form" }, { accountId })) as {
        ok?: boolean;
        snapshotId: string;
        fields?: Array<Record<string, unknown>>;
        targetId?: string;
      };
      assert.equal(proposed.ok, true);
      const fields = proposed.fields ?? [];
      assert.ok(fields.some((f) => f.kind === "file"), "step 2 should expose the file input");
      assert.ok(fields.some((f) => f.kind === "select" && /plan/i.test(String(f.label))));
      assert.ok(fields.some((f) => f.kind === "checkbox" && /beta/i.test(String(f.label))));
      assert.ok(fields.some((f) => f.kind === "textarea" && /notes/i.test(String(f.label))));
      assert.ok(fields.some((f) => /start date/i.test(String(f.label))));
      assert.ok(fields.some((f) => /team seats/i.test(String(f.label))));
      const { mkdir, writeFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      await mkdir(join(paths.accountFiles(accountId), "uploads"), { recursive: true });
      await writeFile(join(paths.accountFiles(accountId), "uploads", "verification.txt"), "verified\n");
      const proposalValues = (fs: Array<Record<string, unknown>>, valid: boolean) => {
        const vals: Record<string, string | boolean> = {};
        for (const f of fs) {
          const id = String(f.id);
          const label = String(f.label).toLowerCase();
          if (f.kind === "file") vals[id] = "uploads/verification.txt";
          else if (f.kind === "checkbox") vals[id] = label.includes("beta") || label.includes("updates");
          else if (f.kind === "select") vals[id] = "pro";
          else if (label.includes("start date")) vals[id] = valid ? "2027-03-15" : "";
          else if (label.includes("team seats")) vals[id] = valid ? "3" : "1";
          else if (label.includes("notes")) vals[id] = valid ? "Please onboard our research team." : "short";
          else vals[id] = "";
        }
        return vals;
      };
      const invalidApply = JSON.parse(
        await svc.runTool(
          {
            action: "apply_form",
            snapshotId: proposed.snapshotId,
            targetId: proposed.targetId,
            fields,
            fieldValues: proposalValues(fields, false),
            verify: "text",
          },
          { accountId, internal: true },
        ),
      ) as { ok?: boolean; filledCount?: number };
      assert.equal(invalidApply.ok, true, JSON.stringify(invalidApply));
      const invalidReview = await clickName("Review application", "text");
      const invalidText = String((invalidReview.verify as { text?: string })?.text || "");
      assert.match(invalidText, /Start date is required/);
      assert.match(invalidText, /Team seats must be between 2 and 50/);
      assert.match(invalidText, /Notes must be at least 20 characters/);

      const proposedValid = JSON.parse(await svc.runTool({ action: "propose_form" }, { accountId })) as typeof proposed;
      assert.equal(proposedValid.ok, true);
      const fieldsValid = proposedValid.fields ?? [];
      const applied = JSON.parse(
        await svc.runTool(
          {
            action: "apply_form",
            snapshotId: proposedValid.snapshotId,
            targetId: proposedValid.targetId,
            fields: fieldsValid,
            fieldValues: proposalValues(fieldsValid, true),
            verify: "text",
          },
          { accountId, internal: true },
        ),
      ) as { ok?: boolean; filledCount?: number; verify?: { text?: string } };
      assert.equal(applied.ok, true, JSON.stringify({ fields: fieldsValid.map((f) => ({ label: f.label, kind: f.kind, options: f.options })), applied }));
      assert.ok((applied.filledCount ?? 0) >= 7);

      await clickName("Review application", "text");
      text = await pageText();
      assert.match(text, /"name":"Ada Lovelace"/);
      assert.match(text, /"region":"California"/);
      assert.match(text, /"type":"business"/);
      assert.match(text, /"company":"Analytical Engines"/);
      assert.match(text, /"plan":"pro"/);
      assert.match(text, /"startDate":"2027-03-15"/);
      assert.match(text, /"seats":3/);
      assert.match(text, /"notes":"Please onboard our research team\.",/);
      assert.match(text, /"file":"verification\.txt"/);

      const unconfirmed = await clickName("Submit application", "text");
      assert.match(String((unconfirmed.verify as { text?: string })?.text || ""), /Confirmation is required/);
      s = await snapshot();
      const confirm = s.snapshot.elements.find((e) => e.kind === "CHECKBOX" && /confirm/i.test(String(e.name || "")));
      assert.ok(confirm?.ref, "review confirmation checkbox should be present");
      let r = await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(confirm.ref), verify: "none" });
      assert.equal(r.ok, true, JSON.stringify(r));
      await clickName("Submit application", "text");
      text = await pageText();
      assert.match(text, /submitted:/);
      assert.match(text, /verification\.txt/);
      const shot = await run({ action: "screenshot" });
      await saveTestEvidence(fx.paths, accountId, String(shot.path || ""), "form-wizard-success.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: nested iframe sketch is observable but its inner handles are not actionable",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Nested frame</title><h1>Outer heading</h1>' +
      '<iframe title="Child frame" srcdoc="<h1>Inner heading</h1><button id=inner>Inner button</button>"></iframe>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      const accountId = "alice";
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId })) as Record<string, unknown>;
      const nav = (await run({ action: "navigate", url: fx.url })) as {
        snapshotId: string;
        snapshot: { elements: Array<Record<string, unknown>> };
      };
      const iframeBefore = nav.snapshot.elements.find((e) => e.kind === "IFRAME");
      assert.ok(iframeBefore?.ref, "iframe should be exposed");
      await new Promise((resolve) => setTimeout(resolve, 300));
      const s = (await run({ action: "snapshot", includeNestedFrames: true })) as {
        snapshotId: string;
        snapshot: { elements: Array<Record<string, unknown>> };
      };
      const iframe = s.snapshot.elements.find((e) => e.kind === "IFRAME");
      const nested = iframe?.nestedFrame as
        | { sameOrigin?: boolean; sketch?: string; title?: string; url?: string }
        | undefined;
      assert.ok(nested, "includeNestedFrames should add nestedFrame metadata");
      assert.equal(nested.sameOrigin, true);
      assert.match(String(nested.sketch || ""), /Inner heading/);
      assert.match(String(nested.sketch || ""), /Inner button/);
      assert.equal(
        s.snapshot.elements.some((e) => String(e.name || "") === "Inner button"),
        false,
        "inner-frame nodes must not be merged into snapshot.elements",
      );
      const shot = (await run({ action: "screenshot" })) as { path?: string };
      await saveTestEvidence(paths, accountId, shot.path, "nested-frame.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: data table — filter, paginate, stable row identity, CSV download",
  { skip: !hasVmModules },
  async (t) => {
    const html = [
      "<!doctype html><title>Orders table</title>",
      '<label>Filter by status <select id="filter" aria-label="Filter by status"><option value="all">All</option><option value="open">Open</option><option value="closed">Closed</option></select></label>',
      '<table aria-label="Orders table"><thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th></tr></thead><tbody id="tbody"></tbody></table>',
      '<div id="pageinfo">Page 1</div><button id="prev" type="button">Previous</button><button id="next" type="button">Next</button>',
      '<button id="export" type="button">Export CSV</button>',
      '<script>',
      "const data=[{id:'1001',customer:'Alice',total:120,status:'open'},{id:'1002',customer:'Bob',total:80,status:'closed'},{id:'1003',customer:'Carol',total:310,status:'open'},{id:'1004',customer:'Dan',total:45,status:'closed'},{id:'1005',customer:'Eve',total:62,status:'open'},{id:'1006',customer:'Frank',total:99,status:'closed'}];",
      "let page=0,status='all';const PAGE=2;",
      "const cur=()=>status==='all'?data:data.filter(x=>x.status===status);",
      "function render(){const rows=cur();const pages=Math.max(1,Math.ceil(rows.length/PAGE));page=Math.min(page,pages-1);document.getElementById('tbody').innerHTML=rows.slice(page*PAGE,page*PAGE+PAGE).map(r=>'<tr data-id=\"'+r.id+'\"><td>#'+r.id+'</td><td>'+r.customer+'</td><td>$'+r.total+'</td><td>'+r.status+'</td></tr>').join('');document.getElementById('pageinfo').textContent='Page '+(page+1)+' of '+pages;document.getElementById('next').disabled=page>=pages-1;document.getElementById('prev').disabled=page===0;}",
      "document.getElementById('filter').onchange=e=>{status=e.target.value;page=0;render();};",
      "document.getElementById('next').onclick=()=>{page++;render();};document.getElementById('prev').onclick=()=>{page--;render();};",
      "document.getElementById('export').onclick=()=>{const rows=cur();const csv='Order,Customer,Total,Status\\n'+rows.map(r=>[r.id,r.customer,r.total,r.status].join(',')).join('\\n')+'\\n';const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='orders.csv';document.body.appendChild(a);a.click();a.remove();};",
      "render();",
      "</script>",
    ].join("");
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      const accountId = "alice";
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId })) as Record<string, unknown>;
      const snapshot = async () =>
        (await run({ action: "snapshot" })) as {
          snapshotId: string;
          snapshot: { elements: Array<Record<string, unknown>> };
        };
      const cellsOf = (s: { snapshot: { elements: Array<Record<string, unknown>> } }) => {
        const table = s.snapshot.elements.find((e) => e.kind === "TABLE");
        const handles = Array.isArray(table?.childrenHandles)
          ? (table.childrenHandles as Array<unknown>).map(String)
          : [];
        const byRef = new Map(s.snapshot.elements.map((e) => [String(e.ref), e]));
        return handles.map((ref) => String(byRef.get(ref)?.text || byRef.get(ref)?.name || "")).filter(Boolean);
      };
      const text = async () => String(((await run({ action: "text" })) as { text?: string }).text || "");
      await run({ action: "navigate", url: fx.url });
      await new Promise((resolve) => setTimeout(resolve, 250));
      let s = await snapshot();
      assert.ok(s.snapshot.elements.some((e) => e.kind === "TABLE"), "Oasis should expose the order table");
      const initialCells = cellsOf(s);
      assert.ok(initialCells.includes("Order") && initialCells.includes("Alice"), JSON.stringify(initialCells));
      assert.ok(initialCells.includes("#1001") && initialCells.includes("#1002"), JSON.stringify(initialCells));
      assert.equal(initialCells.includes("#1003"), false, "page 1 should not show page-2 rows");

      s = await snapshot();
      const filter = s.snapshot.elements.find((e) => e.kind === "SELECT" && e.name === "Filter by status");
      assert.ok(filter?.ref);
      let r = await run({ action: "act", snapshotId: s.snapshotId, kind: "select", ref: String(filter.ref), value: "open", verify: "text" });
      assert.equal(r.ok, true, JSON.stringify(r));
      s = await snapshot();
      let cells = cellsOf(s);
      assert.ok(cells.includes("#1001") && cells.includes("#1003"), JSON.stringify(cells));
      assert.equal(cells.includes("#1002") || cells.includes("#1004"), false, "status filter should hide closed rows");
      r = await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(s.snapshot.elements.find((e) => e.name === "Next")?.ref), verify: "text" });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.match(await text(), /Page 2 of 2/);
      s = await snapshot();
      cells = cellsOf(s);
      assert.ok(cells.includes("#1005") && cells.includes("Eve"), JSON.stringify(cells));
      assert.ok(cellsOf(s).includes("#1005"), JSON.stringify(cellsOf(s)));
      assert.equal(cellsOf(s).filter((c) => /^#\d{4}$/.test(c)).length, 1, "page 2 should show one order");
      // Back to page 1: the same business row (1001) should return.
      const prev = s.snapshot.elements.find((e) => e.name === "Previous");
      assert.ok(prev?.ref);
      await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(prev.ref), verify: "none" });
      s = await snapshot();
      assert.ok(cellsOf(s).includes("#1001"), "order 1001 should return after pagination");

      const exportBtn = s.snapshot.elements.find((e) => e.name === "Export CSV");
      assert.ok(exportBtn?.ref);
      await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(exportBtn.ref), verify: "none" });
      let listed: Record<string, unknown> = {};
      for (let i = 0; i < 20; i += 1) {
        listed = await run({ action: "downloads" });
        const downloads = Array.isArray(listed.downloads) ? listed.downloads as Array<Record<string, unknown>> : [];
        if (downloads.some((d) => d.state === "completed")) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const downloads = Array.isArray(listed.downloads) ? listed.downloads as Array<Record<string, unknown>> : [];
      const exported = downloads.find((d) => /orders\.csv$/i.test(String(d.filename || "")));
      assert.ok(exported?.id, JSON.stringify(listed));
      const csv = (await run({ action: "downloads", downloadId: exported.id })) as { text?: string };
      assert.match(String(csv.text || ""), /Order,Customer,Total,Status/);
      assert.match(String(csv.text || ""), /1001,Alice/);
      assert.match(String(csv.text || ""), /1003,Carol/);
      assert.doesNotMatch(String(csv.text || ""), /1002,Bob|1004,Dan/);
      const shot = (await run({ action: "screenshot" })) as { path?: string };
      await saveTestEvidence(paths, accountId, shot.path, "data-table-filtered.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: OAuth account chooser, consent scopes, and switching between two accounts",
  { skip: !hasVmModules },
  async (t) => {
    const html = [
      "<!doctype html><title>OAuth demo app</title>",
      '<h1>Oasis Tasks</h1><button id="signin" type="button">Sign in with ExampleID</button>',
      '<div id="chooser" hidden><h2>Choose an account</h2>',
      '<button type="button" class="account" data-id="ada">Ada Lovelace (ada@example.test)</button>',
      '<button type="button" class="account" data-id="grace">Grace Hopper (grace@example.test)</button></div>',
      '<div id="consent" hidden><h2>Authorize Oasis Tasks</h2><p id="scopes">Oasis Tasks would like to view your profile and email address.</p>',
      '<button id="allow" type="button">Allow access</button><button id="deny" type="button">Cancel</button></div>',
      '<div id="signedin" hidden>Signed in as <strong id="who"></strong> in <span id="workspace"></span>',
      '<button id="switch" type="button">Switch account</button></div>',
      "<script>",
      "const $=id=>document.getElementById(id);const accts={ada:{name:'Ada Lovelace',email:'ada@example.test',ws:'Personal'},grace:{name:'Grace Hopper',email:'grace@example.test',ws:'Research'}};let pending='';",
      "$('signin').onclick=()=>{$('chooser').hidden=false;};",
      "document.querySelectorAll('.account').forEach(b=>b.onclick=()=>{pending=b.dataset.id;$('chooser').hidden=true;$('consent').hidden=false;});",
      "$('allow').onclick=()=>{const a=accts[pending];$('who').textContent=a.name+' ('+a.email+')';$('workspace').textContent=a.ws;$('consent').hidden=true;$('signedin').hidden=false;};",
      "$('switch').onclick=()=>{$('signedin').hidden=true;$('chooser').hidden=false;};",
      "</script>",
    ].join("");
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const snapshot = async () =>
        (await run({ action: "snapshot" })) as {
          snapshotId: string;
          snapshot: { elements: Array<Record<string, unknown>> };
        };
      const text = async () => String(((await run({ action: "text" })) as { text?: string }).text || "");
      const clickContains = async (needle: string) => {
        const s = await snapshot();
        const el = s.snapshot.elements.find(
          (e) => e.kind === "BUTTON" && String(e.name || "").includes(needle),
        );
        assert.ok(el?.ref, `button containing ${needle} should be present`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(el.ref), verify: "text" });
        assert.equal(r.ok, true, JSON.stringify(r));
        return r;
      };
      await run({ action: "navigate", url: fx.url });
      await clickContains("Sign in with ExampleID");
      let textNow = await text();
      assert.match(textNow, /Choose an account/);
      assert.match(textNow, /Ada Lovelace/);
      assert.match(textNow, /Grace Hopper/);
      await clickContains("Grace Hopper");
      textNow = await text();
      assert.match(textNow, /Authorize Oasis Tasks/);
      assert.match(textNow, /profile and email/);
      let shot = await run({ action: "screenshot" });
      await saveTestEvidence(paths, "alice", String(shot.path || ""), "oauth-consent.png");
      await clickContains("Allow access");
      textNow = await text();
      assert.match(textNow, /Signed in as Grace Hopper \(grace@example\.test\) in Research/);
      shot = await run({ action: "screenshot" });
      await saveTestEvidence(paths, "alice", String(shot.path || ""), "oauth-signed-in-grace.png");
      await clickContains("Switch account");
      assert.match(await text(), /Choose an account/);
      await clickContains("Ada Lovelace");
      await clickContains("Allow access");
      textNow = await text();
      assert.match(textNow, /Signed in as Ada Lovelace \(ada@example\.test\) in Personal/);
      shot = await run({ action: "screenshot" });
      await saveTestEvidence(paths, "alice", String(shot.path || ""), "oauth-switched-ada.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: repeatable team-member rows, duplicate validation, transient submit error, safe retry",
  { skip: !hasVmModules },
  async (t) => {
    const html = [
      "<!doctype html><title>Team setup</title><h1>Team setup</h1>",
      '<section id="step1"><h2>Members</h2><div id="members"></div>',
      '<button id="addMember" type="button">Add another member</button><div id="err1" role="alert"></div>',
      '<button id="next1" type="button">Continue</button></section>',
      '<section id="step2" hidden><h2>Billing</h2>',
      '<label>Team name <input id="team" aria-label="Team name"></label>',
      '<label>Billing plan <select id="plan" aria-label="Billing plan"><option value="monthly">Monthly</option><option value="annual">Annual</option></select></label>',
      '<label><input id="terms" aria-label="Accept team terms" type="checkbox"> Accept team terms</label>',
      '<div id="err2" role="alert"></div><button id="review" type="button">Review setup</button></section>',
      '<section id="step3" hidden><h2>Review</h2><pre id="summary"></pre><div id="err3" role="alert"></div>',
      '<button id="submit" type="button">Submit setup</button></section><div id="result">not saved</div>',
      "<script>",
      "const $=id=>document.getElementById(id);let id=0,attempts=0,saved=0,team='';",
      "function addRow(){id++;const d=document.createElement('div');d.className='member';d.innerHTML='<label>Member '+id+' name <input aria-label=\"Member '+id+' name\"></label><label>Member '+id+' email <input aria-label=\"Member '+id+' email\" type=email></label><label>Member '+id+' role <select aria-label=\"Member '+id+' role\"><option value=Owner>Owner</option><option value=Admin>Admin</option><option value=Viewer>Viewer</option></select></label>';$('members').appendChild(d);}",
      "addRow();addRow();$('addMember').onclick=()=>{if(id<4)addRow();};",
      "const show=(id,a)=>$(id).textContent=a.join(' · ');",
      "function members(){return [...document.querySelectorAll('.member')].map(d=>({name:d.children[0].querySelector('input').value.trim(),email:d.children[1].querySelector('input').value.trim(),role:d.children[2].querySelector('select').value}));}",
      "$('next1').onclick=()=>{const a=[],ms=members();if(ms.some(m=>!m.name))a.push('Member name is required');if(ms.some(m=>!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(m.email)))a.push('A valid member email is required');if(new Set(ms.map(m=>m.email)).size!==ms.length)a.push('Member emails must be unique');if(!ms.some(m=>m.role==='Owner'))a.push('At least one member must be an Owner');show('err1',a);if(a.length)return;$('step1').hidden=true;$('step2').hidden=false;team=ms;};",
      "$('review').onclick=()=>{const a=[];if(!$('team').value.trim())a.push('Team name is required');if(!$('terms').checked)a.push('Team terms must be accepted');show('err2',a);if(a.length)return;$('summary').textContent=JSON.stringify({team:$('team').value,plan:$('plan').value,members:team});$('step2').hidden=true;$('step3').hidden=false;};",
      "$('submit').onclick=()=>{if(saved){$('result').textContent='already saved: team-001';return;}attempts++;if(attempts===1){show('err3',['Service unavailable — not saved']);$('result').textContent='not saved';return;}show('err3',[]);saved=1;$('result').textContent='saved: team-001';};",
      "</script>",
    ].join("");
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const snapshot = async () =>
        (await run({ action: "snapshot" })) as {
          snapshotId: string;
          snapshot: { elements: Array<Record<string, unknown>> };
        };
      const text = async () => String(((await run({ action: "text" })) as { text?: string }).text || "");
      const fill = async (name: string, value: string) => {
        const s = await snapshot();
        const el = s.snapshot.elements.find((e) => e.kind === "INPUT" && e.name === name);
        assert.ok(el?.ref, `field ${name} should be present`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "type", ref: String(el.ref), text: value, verify: "none" });
        assert.equal(r.ok, true, JSON.stringify(r));
      };
      const select = async (name: string, value: string) => {
        const s = await snapshot();
        const el = s.snapshot.elements.find((e) => e.kind === "SELECT" && e.name === name);
        assert.ok(el?.ref, `select ${name} should be present`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "select", ref: String(el.ref), value, verify: "none" });
        assert.equal(r.ok, true, JSON.stringify(r));
      };
      const clickName = async (name: string) => {
        const s = await snapshot();
        const el = s.snapshot.elements.find((e) => e.kind === "BUTTON" && e.name === name);
        assert.ok(el?.ref, `button ${name} should be present`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(el.ref), verify: "text" });
        assert.equal(r.ok, true, JSON.stringify(r));
        return r;
      };
      await run({ action: "navigate", url: fx.url });
      let snap = await snapshot();
      assert.equal(snap.snapshot.elements.filter((e) => /Member 1 name/.test(String(e.name || ""))).length, 1);
      assert.equal(snap.snapshot.elements.filter((e) => /Member 2 name/.test(String(e.name || ""))).length, 1);
      await clickName("Add another member");
      snap = await snapshot();
      assert.ok(snap.snapshot.elements.some((e) => e.name === "Member 3 name"), "third repeatable row should appear");
      const proposed = JSON.parse(await svc.runTool({ action: "propose_form" }, { accountId: "alice" })) as { fields?: Array<Record<string, unknown>> };
      assert.equal(proposed.fields?.filter((f) => /Member \d+ (name|email|role)/.test(String(f.label))).length, 9);

      for (const i of [1, 2, 3]) {
        await fill(`Member ${i} name`, ["Ada Lovelace", "Grace Hopper", "Alan Turing"][i - 1]!);
        await fill(`Member ${i} email`, i === 1 ? "ada@example.test" : i === 2 ? "ada@example.test" : "alan@example.test");
        await select(`Member ${i} role`, i === 1 ? "Owner" : "Viewer");
      }
      let r = await clickName("Continue");
      assert.match(String((r.verify as { text?: string })?.text || ""), /Member emails must be unique/);
      assert.match(await text(), /Member emails must be unique/);
      await fill("Member 2 email", "grace@example.test");
      await clickName("Continue");
      assert.match(await text(), /Billing/);

      await fill("Team name", "Research");
      await select("Billing plan", "annual");
      const s = await snapshot();
      const terms = s.snapshot.elements.find((e) => e.kind === "CHECKBOX" && /Accept team terms/i.test(String(e.name || "")));
      assert.ok(terms?.ref);
      await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(terms.ref), verify: "none" });
      await clickName("Review setup");
      let page = await text();
      assert.ok(page.includes('"team":"Research"'));
      assert.ok(page.includes('"plan":"annual"'));
      assert.ok(page.includes('"name":"Grace Hopper"'));
      assert.ok(page.includes('"email":"alan@example.test"'));
      let shot = await run({ action: "screenshot" });
      await saveTestEvidence(paths, "alice", String(shot.path || ""), "team-form-review.png");
      r = await clickName("Submit setup");
      assert.match(String((r.verify as { text?: string })?.text || ""), /Service unavailable — not saved/);
      assert.match(await text(), /not saved/);
      await clickName("Submit setup");
      assert.match(await text(), /saved: team-001/);
      await clickName("Submit setup");
      assert.match(await text(), /already saved: team-001/);
      shot = await run({ action: "screenshot" });
      await saveTestEvidence(paths, "alice", String(shot.path || ""), "team-form-retry-success.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: GitHub-like issue workflow — repo context, template fields, validation, created issue",
  { skip: !hasVmModules },
  async (t) => {
    const html = [
      "<!doctype html><title>octo / demo · Issues</title>",
      '<header>octo / demo · branch main</header><h1>Issues</h1>',
      '<button id="newissue" type="button">New issue</button>',
      '<section id="newform" hidden><h2>Create new issue</h2>',
      '<label>Issue title <input id="title" aria-label="Issue title"></label>',
      '<label>Description <textarea id="body" aria-label="Issue description"></textarea></label>',
      '<label>Labels <select id="labels" aria-label="Labels"><option>bug</option><option>docs</option><option>enhancement</option></select></label>',
      '<button id="create" type="button">Create issue</button><div id="err" role="alert"></div></section>',
      '<section id="created" hidden><h2>Issue #42 created</h2><pre id="out"></pre></section>',
      "<script>",
      "const $=id=>document.getElementById(id);",
      "$('newissue').onclick=()=>{$('newform').hidden=false;$('created').hidden=true;};",
      "$('create').onclick=()=>{if(!$('title').value.trim()){$('err').textContent='Issue title is required';return;}$('err').textContent='';$('out').textContent=JSON.stringify({repo:'octo/demo',branch:'main',number:42,title:$('title').value,body:$('body').value,label:$('labels').value});$('newform').hidden=true;$('created').hidden=false;};",
      "</script>",
    ].join("");
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc, paths } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const snapshot = async () =>
        (await run({ action: "snapshot" })) as {
          snapshotId: string;
          snapshot: { elements: Array<Record<string, unknown>> };
        };
      const text = async () => String(((await run({ action: "text" })) as { text?: string }).text || "");
      const clickName = async (name: string) => {
        const s = await snapshot();
        const el = s.snapshot.elements.find((e) => e.kind === "BUTTON" && e.name === name);
        assert.ok(el?.ref, `button ${name} should be present`);
        const r = await run({ action: "act", snapshotId: s.snapshotId, kind: "click", ref: String(el.ref), verify: "text" });
        assert.equal(r.ok, true, JSON.stringify(r));
        return r;
      };
      await run({ action: "navigate", url: fx.url });
      let page = await text();
      assert.match(page, /octo \/ demo/);
      assert.match(page, /branch main/);
      await clickName("New issue");
      assert.match(await text(), /Create new issue/);
      let r = await clickName("Create issue");
      assert.match(String((r.verify as { text?: string })?.text || ""), /Issue title is required/);

      let s = await snapshot();
      for (const [name, value] of [
        ["Issue title", "Oasis browser test issue"],
        ["Issue description", "Created via a local GitHub-style issue workflow."],
      ] as const) {
        const el = s.snapshot.elements.find((e) => (e.kind === "INPUT" || e.kind === "TEXTAREA") && e.name === name);
        assert.ok(el?.ref, `field ${name} should be present`);
        r = await run({ action: "act", snapshotId: s.snapshotId, kind: "type", ref: String(el.ref), text: value, verify: "none" });
        assert.equal(r.ok, true, JSON.stringify(r));
        s = await snapshot();
      }
      const labels = s.snapshot.elements.find((e) => e.kind === "SELECT" && e.name === "Labels");
      assert.ok(labels?.ref);
      r = await run({ action: "act", snapshotId: s.snapshotId, kind: "select", ref: String(labels.ref), value: "docs", verify: "none" });
      assert.equal(r.ok, true, JSON.stringify(r));
      await clickName("Create issue");
      page = await text();
      assert.match(page, /Issue #42 created/);
      assert.match(page, /Oasis browser test issue/);
      assert.match(page, /"label":"docs"/);
      assert.match(page, /"repo":"octo\/demo"/);
      const shot = await run({ action: "screenshot" });
      await saveTestEvidence(paths, "alice", String(shot.path || ""), "github-like-issue.png");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: password and OTP-like values are redacted from the complete snapshot payload",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Secret fields</title>' +
      '<label>Email <input type="email" name="email" aria-label="Email" value="ada@example.test"></label>' +
      '<label>Password <input type="password" name="password" aria-label="Password" value="hunter2"></label>' +
      '<label>One-time code <input name="otp" aria-label="One-time code" value="123456"></label>' +
      '<label>API token <input name="apiToken" aria-label="API token" value="tok_abcdef"></label>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const raw = await fx.svc.runTool({ action: "navigate", url: fx.url }, { accountId: "alice" });
      assert.doesNotMatch(raw, /hunter2|123456|tok_abcdef/);
      assert.match(raw, /ada@example\.test/);
      const parsed = JSON.parse(raw) as { snapshot?: { sketch?: string } };
      assert.match(String(parsed.snapshot?.sketch || ""), /val="\[redacted\]"/);
      const fresh = await fx.svc.runTool({ action: "snapshot" }, { accountId: "alice" });
      assert.doesNotMatch(fresh, /hunter2|123456|tok_abcdef/);
      assert.match(fresh, /ada@example\.test/);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: back, forward and reload return fresh snapshots for history states",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>History states</title><h1>History states</h1>' +
      '<button id="next" type="button">Next step</button><div id="state">one</div>' +
      '<script>' +
      'const state=document.getElementById("state");' +
      'const sync=()=>{state.textContent=new URLSearchParams(location.search).get("step")==="2"?"two":"one"};' +
      'sync(); addEventListener("popstate",sync);' +
      'document.getElementById("next").addEventListener("click",()=>{history.pushState({},"","?step=2");sync()});' +
      '</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const pageText = async () =>
        String(((await run({ action: "text" })) as { text?: string }).text || "");
      const nav = await run({ action: "navigate", url: fx.url });
      const btn = ((nav.snapshot as { elements?: Array<Record<string, unknown>> }).elements || [])
        .find((e) => e.kind === "BUTTON" && e.name === "Next step");
      assert.ok(btn?.ref);
      const clicked = await run({ action: "act", snapshotId: nav.snapshotId, kind: "click", ref: btn.ref, verify: "none" });
      assert.equal(clicked.ok, true);
      assert.match(await pageText(), /two/);
      const back = await run({ action: "back" });
      assert.ok(String(back.snapshotId || "").startsWith("s"));
      assert.match(await pageText(), /one/);
      assert.doesNotMatch(String(back.url || ""), /step=2/);
      const forward = await run({ action: "forward" });
      assert.ok(String(forward.snapshotId || "").startsWith("s"));
      assert.match(await pageText(), /two/);
      const reload = await run({ action: "reload" });
      assert.ok(String(reload.snapshotId || "").startsWith("s"));
      assert.match(await pageText(), /two/);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: wait until=script observes an asynchronous page condition",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Script wait</title><button id="start" type="button">Start async</button>' +
      '<div id="status">waiting</div><script>' +
      'document.getElementById("start").addEventListener("click",()=>{setTimeout(()=>{window.scriptReady=true;document.getElementById("status").textContent="ready"},250)});' +
      '</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const nav = await run({ action: "navigate", url: fx.url });
      const btn = ((nav.snapshot as { elements?: Array<Record<string, unknown>> }).elements || [])
        .find((e) => e.name === "Start async");
      assert.ok(btn?.ref);
      await run({ action: "act", snapshotId: nav.snapshotId, kind: "click", ref: btn.ref, verify: "none" });
      const waited = await run({
        action: "wait",
        until: "script",
        script: "window.scriptReady === true",
        ms: 3000,
      });
      assert.equal(waited.ok, true, JSON.stringify(waited));
      const text = await run({ action: "text" });
      assert.match(String(text.text || ""), /ready/);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: structured diff and resolve — redacts OTP values and validates handles",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Diff redaction</title><button id="change" type="button">Change</button>' +
      '<label>One-time code <input id="otp" aria-label="One-time code"></label>' +
      '<div id="out">before</div><script>' +
      'document.getElementById("change").addEventListener("click",()=>{' +
      'document.getElementById("otp").value="123456";document.getElementById("out").textContent="after";});' +
      '</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const nav = await run({ action: "navigate", url: fx.url });
      const snapshot = nav.snapshot as { elements?: Array<Record<string, unknown>>; scene?: { provenance?: { revisionToken?: string } } };
      const rev = String(snapshot.scene?.provenance?.revisionToken || "");
      assert.ok(rev);
      const btn = (snapshot.elements || []).find((e) => e.name === "Change");
      assert.ok(btn?.ref);
      const acted = await run({ action: "act", snapshotId: nav.snapshotId, kind: "click", ref: btn.ref, verify: "none" });
      assert.equal(acted.ok, true);
      assert.doesNotMatch(JSON.stringify(acted), /123456/);
      assert.match(String(acted.diff || ""), /\[redacted\]/);

      const d = await run({ action: "diff", sinceRevision: rev });
      assert.equal(d.ok, true, JSON.stringify(d));
      assert.equal(d.baselineMissing, false);
      assert.ok(Number(d.changedCount) >= 1);
      assert.ok(Number(d.addedCount) >= 1);
      assert.doesNotMatch(JSON.stringify(d), /123456/);
      assert.match(String(d.text || ""), /\[redacted\]/);
      assert.ok(String(d.snapshotId || "").startsWith("s"));

      const fresh = await run({ action: "snapshot" });
      const btn2 = ((fresh.snapshot as { elements?: Array<Record<string, unknown>> }).elements || [])
        .find((e) => e.name === "Change");
      assert.ok(btn2?.ref);
      const resolved = await run({ action: "resolve", ref: btn2.ref });
      assert.equal(resolved.ok, true, JSON.stringify(resolved));
      assert.equal((resolved.target as { kind?: string }).kind, "BUTTON");
      assert.equal("value" in (resolved.target as Record<string, unknown>), false);

      const unknown = await run({ action: "resolve", ref: "@e999" });
      assert.equal(unknown.ok, false);
      assert.equal(unknown.error, "unknown-handle");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: screenshot_diff compares real screenshots and writes a path-jailed diff PNG",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Visual QA</title><button id="change" type="button">Change</button>' +
      '<div id="panel" style="width:200px;height:80px;background:#ef4444;color:white">before</div>' +
      '<script>document.getElementById("change").addEventListener("click",()=>{' +
      'document.getElementById("panel").style.background="#2563eb";document.getElementById("panel").textContent="after";});</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const { readFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const nav = await run({ action: "navigate", url: fx.url });
      const before = await run({ action: "screenshot" });
      const btn = ((nav.snapshot as { elements?: Array<Record<string, unknown>> }).elements || [])
        .find((e) => e.name === "Change");
      assert.ok(btn?.ref);
      assert.equal((await run({ action: "act", snapshotId: nav.snapshotId, kind: "click", ref: btn.ref })).ok, true);
      const after = await run({ action: "screenshot" });
      const missing = await run({ action: "screenshot_diff", baseline: "output/browser/missing.png", current: before.path });
      assert.equal(missing.ok, false);
      assert.equal(missing.error, "file_missing");
      const same = await run({ action: "screenshot_diff", baseline: before.path, current: before.path });
      assert.equal(same.ok, true, JSON.stringify(same));
      assert.equal(same.identical, true);
      assert.equal(same.changedPixels, 0);
      const result = await run({
        action: "screenshot_diff",
        baseline: before.path,
        current: after.path,
        diffPath: "output/browser/test-visual-diff.png",
      });
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.identical, false);
      assert.ok(Number(result.changedPixels) > 0);
      assert.ok(result.bounds && typeof result.bounds === "object");
      const diffPng = await readFile(join(fx.paths.accountFiles("alice"), "output/browser/test-visual-diff.png"));
      assert.equal(diffPng[0], 0x89);
      assert.equal(diffPng[1], 0x50);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: eval and html provide instrumentation hooks for web debugging",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Debug hooks</title><div id="status">before</div>' +
      '<script>window.__debug={answer:42};</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      await run({ action: "navigate", url: fx.url });
      const read = await run({ action: "eval", expression: "window.__debug.answer" });
      assert.equal(read.ok, true, JSON.stringify(read));
      assert.equal(JSON.parse(String(read.value)), 42);
      const mutate = await run({
        action: "eval",
        expression: "document.getElementById('status').textContent='changed'; 'ok'",
      });
      assert.equal(mutate.ok, true, JSON.stringify(mutate));
      assert.equal(JSON.parse(String(mutate.value)), "ok");
      assert.match(String((await run({ action: "text" })).text || ""), /changed/);
      const htmlResult = await run({ action: "html" });
      assert.equal(htmlResult.ok, true, JSON.stringify(htmlResult));
      assert.match(String(htmlResult.html || ""), /id="status"/);
      const failed = await run({ action: "eval", expression: "(() => { throw new Error('boom') })()" });
      assert.equal(failed.ok, false);
      assert.equal(failed.error, "eval_failed");
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: compact snapshot returns bounded geometry/labels and remains actionable",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Compact snapshot</title><h1>Compact snapshot</h1>' +
      '<button id="go" type="button">Go</button><div id="out">idle</div>' +
      '<script>document.getElementById("go").addEventListener("click",()=>{document.getElementById("out").textContent="clicked"});</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      await run({ action: "navigate", url: fx.url });
      const compact = await run({ action: "snapshot", compact: true, compactMaxNodes: 10 });
      const snap = compact.snapshot as {
        snapshotId?: string;
        compact?: boolean;
        compactNodes?: Array<Record<string, unknown>>;
        compactTotalNodeCount?: number;
        compactReturnedNodeCount?: number;
        elements?: unknown;
        sketch?: unknown;
      };
      assert.equal(compact.snapshotId, snap.snapshotId);
      assert.equal(snap.compact, true);
      assert.equal(snap.elements, undefined);
      assert.equal(snap.sketch, undefined);
      assert.equal(snap.compactReturnedNodeCount, snap.compactNodes?.length);
      assert.ok(Number(snap.compactTotalNodeCount) >= Number(snap.compactReturnedNodeCount));
      const go = (snap.compactNodes || []).find((n) => n.name === "Go");
      assert.ok(go?.ref);
      assert.ok(go.cssRect && go.viewportRect);
      assert.equal("overlaps" in go, false);
      const clicked = await run({
        action: "act",
        snapshotId: compact.snapshotId,
        kind: "click",
        ref: go.ref,
        verify: "none",
      });
      assert.equal(clicked.ok, true, JSON.stringify(clicked));
      assert.match(String((await run({ action: "text" })).text || ""), /clicked/);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: find supports geometry filters with exact filtered totals",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Filtered find</title><div id="top">' +
      '<button id="alpha" style="width:260px;height:44px" type="button">Action Alpha</button>' +
      '<button id="small" style="width:70px;height:20px" type="button">Action Small</button>' +
      '</div><div style="height:1400px"></div>' +
      '<button id="bottom" style="width:260px;height:44px" type="button">Action Bottom</button>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      await run({ action: "navigate", url: fx.url });
      const all = await run({ action: "find", query: "Action" });
      assert.equal(all.ok, true);
      assert.equal(all.totalMatches, 3);

      const wide = await run({ action: "find", query: "Action", minWidth: 150 });
      assert.equal(wide.totalMatches, 2);
      assert.ok((wide.matches as Array<Record<string, unknown>>).every((m) => String(m.name || "").includes("Alpha") || String(m.name || "").includes("Bottom")));

      const tall = await run({ action: "find", query: "Action", minHeight: 40 });
      assert.equal(tall.totalMatches, 2);

      const alpha = (all.matches as Array<Record<string, unknown>>).find((m) => m.name === "Action Alpha");
      assert.ok(alpha?.ref && alpha?.cssRect);
      const within = await run({ action: "find", query: "Action", within: alpha.ref });
      assert.equal(within.ok, true, JSON.stringify(within));
      assert.equal(within.totalMatches, 1);
      assert.equal((within.matches as Array<Record<string, unknown>>)[0]?.name, "Action Alpha");

      const byRect = await run({ action: "find", query: "Action", rect: alpha.cssRect });
      assert.equal(byRect.totalMatches, 1);
      assert.equal((byRect.matches as Array<Record<string, unknown>>)[0]?.name, "Action Alpha");

      const visible = await run({ action: "find", query: "Action", visibleOnly: true });
      assert.equal(visible.ok, true, JSON.stringify(visible));
      assert.equal(visible.totalMatches, 2);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: screenshot rect, scale and fullDocument produce the requested PNG geometry",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Shot geometry</title><div style="width:600px;height:1600px;background:linear-gradient(#ef4444,#2563eb)">tall</div>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const { readFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const { createRequire } = await import("node:module");
      const { PNG } = createRequire(import.meta.url)("pngjs") as {
        PNG: { sync: { read(data: Uint8Array): { width: number; height: number } } };
      };
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const readShot = async (r: Record<string, unknown>) =>
        PNG.sync.read(await readFile(join(fx.paths.accountFiles("alice"), String(r.path || ""))));
      await run({ action: "navigate", url: fx.url });
      const region = await run({
        action: "screenshot",
        rect: { x: 0, y: 0, width: 300, height: 160 },
        scale: 0.5,
      });
      const regionPng = await readShot(region);
      assert.deepEqual([regionPng.width, regionPng.height], [150, 80]);
      assert.equal((region.rect as { width?: number })?.width, 300);
      assert.equal(region.scale, 0.5);
      const full = await run({ action: "screenshot", fullDocument: true });
      const fullPng = await readShot(full);
      assert.ok(fullPng.height > 800, JSON.stringify(fullPng));
      assert.equal(full.fullDocument, true);
      await assert.rejects(
        run({ action: "screenshot", rect: { x: 0, y: 0, width: 10, height: 10 }, fullDocument: true }),
        /screenshot accepts rect or fullDocument/,
      );
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: press supports modifier chords and repeated key presses",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Key chords</title><button>Focusable</button><script>' +
      'window.__keys=[];addEventListener("keydown",e=>window.__keys.push({' +
      'key:e.key,ctrl:e.ctrlKey,meta:e.metaKey,shift:e.shiftKey}));</script>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      await run({ action: "navigate", url: fx.url });
      const chord = await run({ action: "press", key: "Control+a" });
      assert.equal(chord.ok, true, JSON.stringify(chord));
      assert.equal(chord.chord, "Control+a");
      assert.deepEqual(chord.modifiers, ["Control"]);
      const repeat = await run({ action: "press", key: "x", repeat: 3 });
      assert.equal(repeat.ok, true, JSON.stringify(repeat));
      assert.equal(repeat.repeat, 3);
      const events = await run({ action: "eval", expression: "window.__keys" });
      const keys = JSON.parse(String(events.value)) as Array<Record<string, unknown>>;
      assert.equal(keys.length, 4, JSON.stringify(keys));
      assert.equal(keys[0]?.ctrl, true, JSON.stringify(keys[0]));
      assert.equal(keys[0]?.key, "a", JSON.stringify(keys[0]));
      assert.deepEqual(keys.slice(1).map((k) => k.key), ["x", "x", "x"]);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: batched fill preflights all refs before editing and fills fields",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Batched fill</title>' +
      '<label>First name <input id="first" aria-label="First name"></label>' +
      '<label>Email <input id="email" aria-label="Email"></label>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const nav = await run({ action: "navigate", url: fx.url });
      const snap = nav.snapshot as { elements?: Array<Record<string, unknown>> };
      const first = (snap.elements || []).find((e) => e.name === "First name");
      const email = (snap.elements || []).find((e) => e.name === "Email");
      assert.ok(first?.ref && email?.ref);

      const rejected = await run({
        action: "fill",
        snapshotId: nav.snapshotId,
        fields: [
          { ref: first.ref, text: "Should not write" },
          { ref: "@e999", text: "bad" },
        ],
      });
      assert.equal(rejected.ok, false);
      assert.equal(rejected.error, "stale_ref");
      assert.equal(rejected.failedIndex, 1);
      const before = await run({ action: "snapshot" });
      const firstBefore = ((before.snapshot as { elements?: Array<Record<string, unknown>> }).elements || [])
        .find((e) => e.name === "First name");
      assert.ok(!String(firstBefore?.value || "").includes("Should not write"));

      const filled = await run({
        action: "fill",
        snapshotId: before.snapshotId,
        fields: [
          { ref: firstBefore?.ref, text: "Ada" },
          { ref: email.ref, text: "ada@example.test" },
        ],
      });
      assert.equal(filled.ok, true, JSON.stringify(filled));
      assert.equal(filled.filledCount, 2);
      assert.equal(filled.snapshotConsumed, true);
      const after = await run({ action: "snapshot" });
      const values = ((after.snapshot as { elements?: Array<Record<string, unknown>> }).elements || [])
        .filter((e) => e.inputType === "text" || e.inputType === "email")
        .map((e) => String(e.value || ""));
      assert.deepEqual(values, ["Ada", "ada@example.test"]);
    } finally {
      await fx.cleanup();
    }
  },
);

test(
  "Oasis e2e: fill refuses a challenge page before editing fields",
  { skip: !hasVmModules },
  async (t) => {
    const html =
      '<!doctype html><title>Just a moment...</title><h1>Checking your browser</h1>' +
      '<label>Email <input aria-label="Email"></label><p>Verification challenge</p>';
    const fx = await openOasisFixture(t, html);
    if (!fx) return;
    try {
      const { svc } = fx;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const nav = await run({ action: "navigate", url: fx.url });
      assert.equal(nav.blocked, "challenge");
      const email = ((nav.snapshot as { elements?: Array<Record<string, unknown>> }).elements || [])
        .find((e) => e.name === "Email");
      assert.ok(email?.ref);
      const attempted = await run({
        action: "fill",
        snapshotId: nav.snapshotId,
        fields: [{ ref: email.ref, text: "should-not-write" }],
      });
      assert.equal(attempted.ok, false);
      assert.equal(attempted.blocked, "challenge");
      const text = await run({ action: "text" });
      assert.doesNotMatch(String(text.text || ""), /should-not-write/);
    } finally {
      await fx.cleanup();
    }
  },
);
