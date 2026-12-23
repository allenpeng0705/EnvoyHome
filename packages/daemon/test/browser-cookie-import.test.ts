import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BROWSER_COOKIE_IMPORT_MAX_TEXT_BYTES,
  cookieDomains,
  mergeOasisCookieRecords,
  parseBrowserCookies,
} from "../dist/browser-cookie-import.js";
import { BrowserControlService } from "../dist/browser-control.js";
import { homePaths } from "../dist/home-paths.js";

const FUTURE = 4102444800;

test("cookie import: JSON normalizes to Oasis cookies and filters domains", () => {
  const text = JSON.stringify([
    { name: "sid", value: "SECRET-SID", domain: ".example.com", path: "/", secure: true, httpOnly: true, sameSite: "lax", expirationDate: FUTURE },
    { name: "pref", value: "x", domain: "example.com", path: "/", sameSite: "unspecified" },
    { name: "other", value: "y", domain: "other.test", path: "/" },
    { name: "old", value: "z", domain: "example.com", expirationDate: 1 },
    { name: "", value: "bad", domain: "example.com" },
  ]);
  const out = parseBrowserCookies(text, { domains: ["example.com"] });
  assert.equal(out.source, "json");
  assert.equal(out.cookies.length, 2);
  assert.equal(out.skipped, 3);
  assert.equal(out.cookies[0]!.name, "sid");
  assert.equal(out.cookies[0]!.domain, "example.com");
  assert.equal(out.cookies[0]!.hostOnly, false);
  assert.equal(out.cookies[0]!.sameSite, "Lax");
  assert.equal(out.cookies[0]!.expiryTime, FUTURE * 1000);
  assert.equal(out.cookies[0]!.persistent, true);
  assert.equal(out.cookies[1]!.expiryTime, null);
  assert.equal(out.cookies[1]!.hostOnly, true);
});

test("cookie import: Netscape cookies.txt and header-only HttpOnly", () => {
  const text =
    "# Netscape HTTP Cookie File\n" +
    ".example.com\tTRUE\t/\tTRUE\t" + FUTURE + "\tsid\tSECRET\n" +
    "#HttpOnly_example.org\tFALSE\t/app\tTRUE\t" + FUTURE + "\tcsrf\tvalue\n";
  const out = parseBrowserCookies(text);
  assert.equal(out.source, "netscape");
  assert.equal(out.cookies.length, 2);
  assert.equal(out.cookies[0]!.name, "sid");
  assert.equal(out.cookies[0]!.hostOnly, false);
  assert.equal(out.cookies[1]!.name, "csrf");
  assert.equal(out.cookies[1]!.httpOnly, true);
  assert.equal(out.cookies[1]!.hostOnly, true);
});

test("cookie import: size cap rejects oversized files", () => {
  assert.throws(
    () => parseBrowserCookies("x".repeat(BROWSER_COOKIE_IMPORT_MAX_TEXT_BYTES + 1)),
    /exceeds/,
  );
});

test("cookie import: merge replaces same key and preserves other cookies", () => {
  const existing = [{ name: "old", value: "1", domain: "example.com", path: "/" }];
  const incoming = parseBrowserCookies(JSON.stringify([
    { name: "sid", value: "2", domain: "example.com", path: "/" },
    { name: "keep", value: "3", domain: "example.org", path: "/" },
  ])).cookies;
  const merged = mergeOasisCookieRecords(existing, incoming);
  assert.equal(merged.length, 3);
  assert.deepEqual(cookieDomains(merged), ["example.com", "example.org"]);
  const again = mergeOasisCookieRecords(merged, parseBrowserCookies(JSON.stringify([
    { name: "sid", value: "replaced", domain: "example.com", path: "/" },
  ])).cookies);
  assert.equal(again.length, 3);
  assert.equal((again.find((c) => c.name === "sid") as { value: string }).value, "replaced");
});

test("cookie import: BrowserControlService persists, reports summary, and does not echo secrets", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-cookie-import-"));
  try {
    const paths = homePaths(stateDir);
    const svc = new BrowserControlService(paths);
    await svc.load();
    const cfg = await svc.setConfig({
      accountId: "acct-a",
      cookiesJson: JSON.stringify([
        { name: "sid", value: "SECRET-VALUE", domain: "example.com", path: "/", expirationDate: FUTURE },
      ]),
      cookieDomains: ["example.com"],
    });
    assert.equal(cfg.cookieImport?.imported, 1);
    assert.equal(cfg.cookieImport?.total, 1);
    assert.equal(cfg.managedCookieCount, 1);
    assert.deepEqual(cfg.managedCookieDomains, ["example.com"]);
    assert.ok(!JSON.stringify(cfg).includes("SECRET-VALUE"));

    const file = join(paths.stateDir, "browser-profiles", "acct-a", "managed-oasis", "cookies.json");
    const saved = JSON.parse(await readFile(file, "utf8")) as Array<Record<string, unknown>>;
    assert.equal(saved.length, 1);
    assert.equal(saved[0]!.value, "SECRET-VALUE");
    assert.equal(saved[0]!.domain, "example.com");

    const after = await svc.getPublicConfig("acct-a");
    assert.equal(after.managedCookieCount, 1);

    // Second import merges, not replaces.
    const merged = await svc.setConfig({
      accountId: "acct-a",
      cookiesJson: JSON.stringify([{ name: "other", value: "v", domain: "other.test", path: "/" }]),
    });
    assert.equal(merged.cookieImport?.total, 2);
    assert.equal(merged.cookieImport?.imported, 1);

    const { readdir, mkdir, writeFile } = await import("node:fs/promises");
    const profileDir = join(paths.stateDir, "browser-profiles", "acct-a", "managed-oasis");
    // Oasis stores session-cookie companions beside cookies.json; clear must remove them too.
    await writeFile(join(profileDir, "cookies.json.members"), "dummy");
    await mkdir(join(profileDir, "cookies.json.writer"), { recursive: true });
    await writeFile(join(profileDir, "cookies.json.writer", "part"), "dummy");

    const cleared = await svc.setConfig({ accountId: "acct-a", clearManagedCookies: true });
    assert.equal(cleared.cookieCleared, true);
    assert.equal(cleared.managedCookieCount, 0);
    assert.deepEqual(cleared.managedCookieDomains, []);
    assert.equal((await svc.getPublicConfig("acct-a")).managedCookieCount, 0);
    assert.equal((await readdir(profileDir)).filter((n) => n.startsWith("cookies.json")).length, 0);
  } finally {
    await rm(stateDir, { recursive: true, force: true });
  }
});

test("Chrome CDP cookie reader: Storage.getCookies and service import from configured Chrome", async () => {
  const { WebSocketServer } = await import("ws");
  const wss = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
  const wsPort = (wss.address() as { port: number }).port;
  let storageCalls = 0;
  wss.on("connection", (ws) => {
    ws.on("message", (raw) => {
      const req = JSON.parse(String(raw)) as { id: number; method: string };
      if (req.method === "Storage.getCookies") storageCalls += 1;
      ws.send(JSON.stringify({
        id: req.id,
        result: {
          cookies: req.method === "Storage.getCookies" || req.method === "Network.getAllCookies"
            ? [
                { name: "sid", value: "SECRET-CHROME", domain: ".example.com", path: "/", secure: true, httpOnly: true, sameSite: "Lax", expires: 4102444800, session: false },
                { name: "other", value: "x", domain: "other.test", path: "/", session: true },
              ]
            : [],
        },
      }));
    });
  });
  const http = await import("node:http");
  const server = http.createServer((req, res) => {
    if (req.url === "/json/version") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ webSocketDebuggerUrl: `ws://127.0.0.1:${wsPort}` }));
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const httpPort = (server.address() as { port: number }).port;
  const stateDir = await mkdtemp(join(tmpdir(), "eh-chrome-cookie-cdp-"));
  try {
    const { readChromeCookies } = await import("../dist/browser-cdp.js");
    const cookies = await readChromeCookies(`http://127.0.0.1:${httpPort}`);
    assert.equal(cookies.length, 2);
    assert.equal(cookies[0]!.name, "sid");
    assert.equal(storageCalls, 1);

    const paths = homePaths(stateDir);
    const svc = new BrowserControlService(paths);
    await svc.load();
    await assert.rejects(
      () => svc.setConfig({ accountId: "acct-a", chromeCookies: true }),
      /acknowledge elevated browser risk/,
    );
    await svc.setConfig({
      acknowledgeElevated: true,
      personalEnabled: true,
      personalCdpEndpoint: `http://127.0.0.1:${httpPort}`,
    });
    const out = await svc.setConfig({
      accountId: "acct-a",
      chromeCookies: true,
      cookieDomains: ["example.com"],
    });
    assert.equal(out.cookieImport?.imported, 1);
    assert.equal(out.cookieImport?.skipped, 1);
    assert.equal(out.cookieImport?.total, 1);
    assert.ok(!JSON.stringify(out).includes("SECRET-CHROME"));
    assert.deepEqual(out.managedCookieDomains, ["example.com"]);

    // No domain filter means the whole Chrome jar (all valid cookies) is imported.
    const all = await svc.setConfig({ accountId: "acct-b", chromeCookies: true });
    assert.equal(all.cookieImport?.imported, 2);
    assert.equal(all.cookieImport?.skipped, 0);
    assert.deepEqual(all.managedCookieDomains, ["example.com", "other.test"]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await rm(stateDir, { recursive: true, force: true });
  }
});

test("Chrome CDP cookie reader: falls back to Network.getAllCookies", async () => {
  const { WebSocketServer } = await import("ws");
  const wss = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
  const port = (wss.address() as { port: number }).port;
  wss.on("connection", (ws) => {
    ws.on("message", (raw) => {
      const req = JSON.parse(String(raw)) as { id: number; method: string };
      if (req.method === "Storage.getCookies") {
        ws.send(JSON.stringify({ id: req.id, error: { code: -32601, message: "not available" } }));
      } else if (req.method === "Network.getAllCookies") {
        ws.send(JSON.stringify({ id: req.id, result: { cookies: [{ name: "sid", value: "x", domain: "example.com", path: "/" }] } }));
      } else {
        ws.send(JSON.stringify({ id: req.id, error: { code: -32601, message: "unknown" } }));
      }
    });
  });
  try {
    const { readChromeCookies } = await import("../dist/browser-cdp.js");
    const cookies = await readChromeCookies(`ws://127.0.0.1:${port}`);
    assert.equal(cookies.length, 1);
    assert.equal(cookies[0]!.name, "sid");
  } finally {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  }
});
