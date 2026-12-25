// Opt-in real-site smoke tests. These are intentionally separate from the
// deterministic Oasis suite: public sites change and may be unreachable.
// Run with ENVOYHOME_REAL_SITES_E2E=1.

import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const hasVmModules = typeof (await import("node:vm")).SourceTextModule === "function";
const REAL_SITES_ENABLED = process.env.ENVOYHOME_REAL_SITES_E2E === "1";
const ARTIFACTS_DIR = (process.env.ENVOYHOME_TEST_ARTIFACTS_DIR || "").trim();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function openLiveOasis() {
  const { BrowserControlService } = await import("../dist/browser-control.js");
  const { homePaths } = await import("../dist/home-paths.js");
  const stateDir = await mkdtemp(join(tmpdir(), "eh-live-site-"));
  const paths = homePaths(stateDir);
  const svc = new BrowserControlService(paths);
  await svc.load();
  await svc.setConfig({ enabled: true, managedEngine: "oasis" });
  return {
    svc,
    paths,
    cleanup: async () => {
      await svc.shutdown().catch(() => undefined);
      await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

async function saveLiveArtifact(
  paths: { accountFiles(accountId: string): string },
  relativePath: string | undefined,
  name: string,
) {
  if (!ARTIFACTS_DIR || !relativePath) return;
  const dest = join(resolve(ARTIFACTS_DIR), name);
  await mkdir(resolve(ARTIFACTS_DIR), { recursive: true });
  await copyFile(join(paths.accountFiles("alice"), relativePath), dest);
  console.log(`[oasis-e2e artifact] ${dest}`);
}

function titleOf(r: Record<string, unknown>): string {
  const snap = (r.snapshot || {}) as { scene?: { title?: unknown }; title?: unknown };
  return String(r.title ?? snap.scene?.title ?? snap.title ?? "");
}

test(
  "Live site MDN: docs page → find Array link → scroll → follow → verify article",
  { skip: !hasVmModules || !REAL_SITES_ENABLED, timeout: 240_000 },
  async () => {
    const live = await openLiveOasis();
    try {
      const { svc, paths } = live;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      let nav: Record<string, unknown> | undefined;
      let navError = "";
      for (let i = 0; i < 2 && !nav; i += 1) {
        try {
          nav = await run({ action: "navigate", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript" });
        } catch (err) {
          navError = err instanceof Error ? err.message : String(err);
        }
      }
      assert.ok(nav, `MDN navigation failed: ${navError}`);
      assert.match(titleOf(nav), /JavaScript.*MDN/i);
      assert.ok(String(nav.snapshotId || "").startsWith("s"));

      const found = await run({ action: "find", query: "Array", kind: "LINK", maxResults: 20 });
      const matches = Array.isArray(found.matches) ? found.matches as Array<Record<string, unknown>> : [];
      const arrayLink = matches.find((m) => /\/Reference\/Global_Objects\/Array(?:[?#/]|$)/.test(String(m.href || "")));
      assert.ok(arrayLink?.ref, "MDN should expose a link to the Array reference");
      if (arrayLink.visibleInViewport !== true) {
        await run({ action: "scroll", ref: String(arrayLink.ref), align: "center" });
      }
      const foundAgain = await run({ action: "find", query: "Array", kind: "LINK", maxResults: 20 });
      const matchesAgain = Array.isArray(foundAgain.matches) ? foundAgain.matches as Array<Record<string, unknown>> : [];
      const visibleLink = matchesAgain.find((m) => /\/Reference\/Global_Objects\/Array(?:[?#/]|$)/.test(String(m.href || "")));
      assert.ok(visibleLink?.ref);
      assert.equal(visibleLink.visibleInViewport, true, "scrolled Array link should be visible");
      const clicked = await run({
        action: "act",
        snapshotId: foundAgain.snapshotId,
        kind: "click",
        ref: String(visibleLink.ref),
        verify: "text",
      });
      assert.equal(clicked.ok, true, JSON.stringify(clicked));

      let afterTitle = "";
      for (let i = 0; i < 20 && !/Array.*MDN/i.test(afterTitle); i += 1) {
        await sleep(500);
        afterTitle = titleOf(await run({ action: "snapshot" }));
      }
      assert.match(afterTitle, /Array.*MDN/i);
      const shot = await run({ action: "screenshot" });
      await saveLiveArtifact(paths, String(shot.path || ""), "live-mdn-array.png");
    } finally {
      await live.cleanup();
    }
  },
);

test(
  "Live site MDN: real HTML table basics page exposes and captures a TABLE",
  { skip: !hasVmModules || !REAL_SITES_ENABLED, timeout: 240_000 },
  async () => {
    const live = await openLiveOasis();
    try {
      const { svc, paths } = live;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const nav = await run({
        action: "navigate",
        url: "https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Structuring_content/HTML_table_basics",
      });
      assert.match(titleOf(nav), /HTML table basics/i);
      const snap = nav.snapshot as { elements?: Array<Record<string, unknown>> };
      const table = (snap.elements || []).find((e) => e.kind === "TABLE");
      assert.ok(table?.ref, "MDN should expose its real page TABLE");
      assert.ok(Number((table.childrenHandles as unknown[])?.length || 0) > 0, "TABLE should have child nodes");
      await run({ action: "scroll", ref: String(table.ref), align: "center" });
      const scrolled = await run({ action: "snapshot" });
      const scrolledSnap = scrolled.snapshot as { elements?: Array<Record<string, unknown>> };
      const visibleTable = (scrolledSnap.elements || []).find((e) => e.kind === "TABLE");
      assert.ok(visibleTable?.ref, "TABLE should remain after scrolling");
      const shot = await run({ action: "screenshot" });
      await saveLiveArtifact(paths, String(shot.path || ""), "live-mdn-table.png");
    } finally {
      await live.cleanup();
    }
  },
);

test(
  "Live site MDN home: navigate and capture",
  { skip: !hasVmModules || !REAL_SITES_ENABLED, timeout: 180_000 },
  async () => {
    const live = await openLiveOasis();
    try {
      const { svc, paths } = live;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const nav = await run({ action: "navigate", url: "https://developer.mozilla.org/en-US/" });
      assert.match(titleOf(nav), /MDN Web Docs/i);
      const text = await run({ action: "text" });
      assert.match(String(text.text || ""), /MDN/i);
      const shot = await run({ action: "screenshot" });
      await saveLiveArtifact(paths, String(shot.path || ""), "live-mdn-home.png");
    } finally {
      await live.cleanup();
    }
  },
);

test(
  "Live site GitHub API: public repository JSON through Oasis",
  { skip: !hasVmModules || !REAL_SITES_ENABLED, timeout: 120_000 },
  async () => {
    const live = await openLiveOasis();
    try {
      const { svc, paths } = live;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      const nav = await run({ action: "navigate", url: "https://api.github.com/repos/octocat/Hello-World" });
      assert.ok(String(nav.snapshotId || "").startsWith("s"));
      const text = await run({ action: "text" });
      const body = String(text.text || "");
      assert.match(body, /"full_name":\s*"octocat\/Hello-World"/);
      assert.match(body, /"name":\s*"Hello-World"/);
      assert.match(body, /"private":\s*false/);
      const shot = await run({ action: "screenshot" });
      await saveLiveArtifact(paths, String(shot.path || ""), "live-github-api.png");
    } finally {
      await live.cleanup();
    }
  },
);

test(
  "Live site LinkedIn: public login page exposes its fields without signing in",
  { skip: !hasVmModules || !REAL_SITES_ENABLED, timeout: 180_000 },
  async () => {
    const live = await openLiveOasis();
    try {
      const { svc, paths } = live;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      let nav: Record<string, unknown> | undefined;
      let navError = "";
      for (let i = 0; i < 2 && !nav; i += 1) {
        try {
          nav = await run({ action: "navigate", url: "https://www.linkedin.com/login" });
        } catch (err) {
          navError = err instanceof Error ? err.message : String(err);
        }
      }
      assert.ok(nav, `LinkedIn navigation failed: ${navError}`);
      assert.match(titleOf(nav), /LinkedIn.*(Login|Sign in)/i);
      const elements = ((nav.snapshot as { elements?: Array<Record<string, unknown>> }).elements || []);
      assert.ok(elements.some((e) => e.kind === "INPUT" && /email|phone/i.test(String(e.name || ""))), "email/phone input should be exposed");
      assert.ok(elements.some((e) => e.kind === "INPUT" && /password/i.test(String(e.name || ""))), "password input should be exposed");
      assert.ok(elements.some((e) => e.kind === "BUTTON" && /^Sign in$/i.test(String(e.name || ""))), "Sign in button should be exposed");
      assert.equal(elements.some((e) => String(e.value || "") === "Password"), false);
      const text = await run({ action: "text" });
      assert.match(String(text.text || ""), /Sign in/i);
      const shot = await run({ action: "screenshot" });
      await saveLiveArtifact(paths, String(shot.path || ""), "live-linkedin-login.png");
    } finally {
      await live.cleanup();
    }
  },
);

test(
  "Live site GitHub HTML: public repo page — README and repository title (skips if unreachable)",
  { skip: !hasVmModules || !REAL_SITES_ENABLED, timeout: 240_000 },
  async (t) => {
    const live = await openLiveOasis();
    try {
      const { svc, paths } = live;
      const run = async (args: Record<string, unknown>) =>
        JSON.parse(await svc.runTool(args, { accountId: "alice" })) as Record<string, unknown>;
      let nav: Record<string, unknown> | undefined;
      let navError = "";
      for (let i = 0; i < 2 && !nav; i += 1) {
        try {
          nav = await run({ action: "navigate", url: "https://github.com/octocat/Hello-World" });
        } catch (err) {
          navError = err instanceof Error ? err.message : String(err);
        }
      }
      if (!nav) {
        t.skip(`GitHub HTML page unreachable via Oasis: ${navError}`);
        return;
      }
      assert.match(titleOf(nav), /octocat\/Hello-World/i);
      const text = await run({ action: "text" });
      assert.match(String(text.text || ""), /Hello World!/);
      assert.match(String(text.text || ""), /My first repository on GitHub!/);
      const found = await run({ action: "find", query: "README", maxResults: 10 });
      assert.ok(Array.isArray(found.matches) && found.matches.length > 0, "README heading should be findable");
      const shot = await run({ action: "screenshot" });
      await saveLiveArtifact(paths, String(shot.path || ""), "live-github-hello-world.png");
    } finally {
      await live.cleanup();
    }
  },
);
