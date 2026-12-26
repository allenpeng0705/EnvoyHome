import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserControlService } from "../dist/browser-control.js";
import { homePaths } from "../dist/home-paths.js";
import { buildWebSessionInfos, WEB_SESSION_PRESETS } from "../dist/web-session-sites.js";

test("web sessions: presets match nested cookie domains", () => {
  const sites = buildWebSessionInfos(WEB_SESSION_PRESETS, [
    { domain: "docs.google.com" },
    { domain: "accounts.google.com" },
    { domain: "github.com" },
    { domain: "evil-github.com" },
  ]);
  const docs = sites.find((s) => s.id === "google-docs")!;
  assert.equal(docs.cookieCount, 2);
  assert.deepEqual(docs.matchedDomains, ["accounts.google.com", "docs.google.com"]);
  assert.equal(docs.connected, true);
  const github = sites.find((s) => s.id === "github")!;
  assert.equal(github.cookieCount, 1);
  assert.deepEqual(github.matchedDomains, ["github.com"]);
});

test("web sessions: custom sites persist, count cookies, validate, and can be removed", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-web-sessions-"));
  try {
    const svc = new BrowserControlService(homePaths(stateDir));
    await svc.load();
    const before = await svc.getPublicConfig("alice");
    assert.ok(before.webSessions && before.webSessions.length >= 4);
    assert.ok(before.webSessions!.some((s) => s.id === "google-docs" && s.connected === false));

    const added = await svc.setConfig({
      accountId: "alice",
      webSessionAdd: {
        label: "My CRM",
        domains: "crm.example.com, app.example.com",
        probeUrl: "https://crm.example.com/login",
      },
    });
    const custom = added.webSessions?.find((s) => s.label === "My CRM");
    assert.ok(custom?.id.startsWith("custom-"));
    assert.equal(custom?.custom, true);
    assert.deepEqual(custom?.domains, ["crm.example.com", "app.example.com"]);
    assert.equal(custom?.probeUrl, "https://crm.example.com/login");
    assert.equal(custom?.connected, false);

    await assert.rejects(
      () => svc.setConfig({ accountId: "alice", webSessionAdd: { label: "My CRM", domains: ["crm.example.com"] } }),
      /already exists/i,
    );
    await assert.rejects(
      () => svc.setConfig({ accountId: "alice", webSessionAdd: { label: "Google Docs", domains: ["example.com"] } }),
      /already exists/i,
    );
    await assert.rejects(
      () => svc.setConfig({ accountId: "alice", webSessionAdd: { label: "Bad", domains: [] } }),
      /at least one domain/i,
    );
    await assert.rejects(
      () => svc.setConfig({ accountId: "alice", webSessionAdd: { label: "Bad URL", domains: ["example.com"], probeUrl: "javascript:alert(1)" } }),
      /probeUrl/,
    );

    const imported = await svc.setConfig({
      accountId: "alice",
      cookiesJson: JSON.stringify([
        { name: "sid", value: "v", domain: "crm.example.com", path: "/" },
        { name: "g", value: "v", domain: "docs.google.com", path: "/" },
      ]),
      cookieDomains: ["crm.example.com", "google.com"],
    });
    const customAfter = imported.webSessions?.find((s) => s.id === custom!.id);
    assert.equal(customAfter?.cookieCount, 1);
    assert.deepEqual(customAfter?.matchedDomains, ["crm.example.com"]);
    assert.equal(customAfter?.connected, true);
    const docsAfter = imported.webSessions?.find((s) => s.id === "google-docs");
    assert.equal(docsAfter?.cookieCount, 1);
    assert.equal(docsAfter?.connected, true);

    const removed = await svc.setConfig({ accountId: "alice", webSessionRemoveId: custom!.id });
    assert.equal(removed.webSessions?.some((s) => s.id === custom!.id), false);
    assert.equal(removed.managedCookieCount, 2);

    // A corrupt optional custom-site store must not hide all built-in site presets.
    await writeFile(join(stateDir, "browser-web-sessions.json"), "{not json", "utf8");
    const afterCorrupt = await svc.getPublicConfig("alice");
    assert.ok((afterCorrupt.webSessions?.length ?? 0) >= 4);
  } finally {
    await rm(stateDir, { recursive: true, force: true });
  }
});

test("web sessions: custom site edit updates in place and validates conflicts", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-web-sessions-edit-"));
  try {
    const svc = new BrowserControlService(homePaths(stateDir));
    await svc.load();
    const added = await svc.setConfig({
      accountId: "alice",
      webSessionAdd: { label: "Portal", domains: ["old.example.com"], probeUrl: "https://old.example.com/" },
    });
    const id = added.webSessions!.find((s) => s.label === "Portal")!.id;
    const edited = await svc.setConfig({
      accountId: "alice",
      webSessionEdit: {
        id,
        label: "New Portal",
        domains: "new.example.com, login.example.com",
        probeUrl: "https://new.example.com/login",
      },
    });
    const site = edited.webSessions!.find((s) => s.id === id)!;
    assert.equal(site.label, "New Portal");
    assert.deepEqual(site.domains, ["new.example.com", "login.example.com"]);
    assert.equal(site.probeUrl, "https://new.example.com/login");
    assert.equal(edited.webSessions!.filter((s) => s.id === id).length, 1);

    const cleared = await svc.setConfig({
      accountId: "alice",
      webSessionEdit: { id, probeUrl: "" },
    });
    assert.equal(cleared.webSessions!.find((s) => s.id === id)!.probeUrl, undefined);
    assert.equal(cleared.webSessions!.find((s) => s.id === id)!.label, "New Portal");

    await assert.rejects(
      () => svc.setConfig({ accountId: "alice", webSessionEdit: { id: "custom-nope", label: "Nope" } }),
      /unknown custom web site/,
    );
    await assert.rejects(
      () => svc.setConfig({ accountId: "alice", webSessionEdit: { id, label: "GitHub" } }),
      /already exists/,
    );
  } finally {
    await rm(stateDir, { recursive: true, force: true });
  }
});
