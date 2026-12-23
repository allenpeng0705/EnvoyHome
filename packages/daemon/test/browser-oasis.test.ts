// Oasis managed engine — adapter projection + live SDK smoke.
// The live test needs Node --experimental-vm-modules (the `test:browser-oasis`
// script sets it); it is skipped in the ordinary daemon test run.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  OasisBrowserPage,
  asOasisSession,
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

test("Oasis snapshot exposes password field values now that SDL exposes state", () => {
  const out = spatialSnapshotToElements({
    nodes: [{
      handle: "@e1", kind: "INPUT", name: "Password", text: "",
      tag: "input", role: "textbox", visibility: "visible", sourceId: "pw1",
      state: { inputType: "password", value: "current-secret" },
    }],
  } as never);
  assert.equal(out.elements[0]!.interactive, true);
  assert.equal(out.elements[0]!.value, "current-secret");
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
    const mod = await import("@oasiswww/browser");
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
    const mod = await import("@oasiswww/browser");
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
    const mod = await import("@oasiswww/browser");
    const raw = await mod.launch({ profileDir, downloadsDir, headless: true });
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
            actions: [
              {
                type: "stroke",
                ref,
                points: [
                  { x: 10, y: 50, pressure: 0.2 },
                  { x: 50, y: 60, pressure: 0.8 },
                  { x: 90, y: 40, pressure: 0.1 },
                ],
                steps: 2,
              },
              {
                type: "stroke",
                ref,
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
              const mod = await import("@oasiswww/browser");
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
