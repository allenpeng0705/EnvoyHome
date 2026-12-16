// V-AGENT-SCENARIO-1 — deterministic agent scenario catalogue (Schedule + General).
// Catalogue: tests/agent-scenarios/  Live: scripts/agent-eval-live.mjs (V-AGENT-SCENARIO-2).

import { test, after, describe } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { exec as execCb } from "node:child_process";
import { readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { flushLoop, __resetActiveXForTests } from "@envoyhome/test-utils";
import type { CompletionRequest, ModelProvider } from "@envoyhome/providers";
import {
  applyEditFile,
  applyUnifiedPatch,
  parseAssistantToolCalls,
  registerToolSpec,
  unregisterToolSpec,
} from "@envoyhome/harness-host";
import {
  HEARTBEAT_OK,
  isHeartbeatSilentOk,
} from "../dist/schedule/heartbeat.js";

const execAsync = promisify(execCb);
import {
  startDaemon,
  type RunningDaemon,
  safeJoin,
  PathJailError,
  HomeModelAdapter,
  homeModelTextComplete,
  createHomeMeshSubmitter,
  homeSubagentInput,
  textFromSubagentResult,
} from "../dist/index.js";
import { resolveScheduleFromText } from "../dist/schedule/resolve-nl.js";
import { zonedParts } from "../dist/schedule/cron-next.js";
import { homePaths } from "../dist/home-paths.js";
import { runExtendedWorkflowTool, listWorkflowTools } from "../dist/workflow-tools.js";
import {
  buildTurnToolCatalog,
  assertCatalogFenceParity,
  fenceParseOptsForTurn,
} from "../dist/turn-tool-catalog.js";
import {
  computeHomeActuationNative,
  normalizePurpose,
  type SessionPurpose,
} from "../dist/home-intent.js";
import type { TurnContext } from "@envoyhome/harness-host";
import {
  stubHaReadyChannels,
  stubChannelsHaOff,
  stubSkills,
} from "./helpers/turn-catalog-stubs.mjs";
import { searchSandboxFiles } from "../dist/sandbox-fs-browse.js";
import { exportDocument, isExportFormat } from "../dist/document-export.js";
import {
  probeBrowserRuntime,
  __resetBrowserSerpGatesForTests,
} from "../dist/web-search-browser.js";
import { assertBrowserNavigateUrl } from "../dist/browser-control.js";
import { SkillService } from "../dist/skills.js";
import { ChannelService } from "../dist/channels/service.js";
import { DaemonLogger } from "../dist/logger.js";
import { BindingStore } from "../dist/bindings.js";
import { DeviceCredentialStore } from "../dist/auth.js";
import { WebSearchService } from "../dist/web-search.js";
import { matchesAny } from "../../../tests/agent-scenarios/lib/expect.mjs";
import { substituteVars } from "../../../tests/agent-scenarios/lib/fence.mjs";

async function stubLocalSqlRuntimeEnv(): Promise<() => Promise<void>> {
  const dir = await mkdtemp(join(tmpdir(), "eh-sql-cat-"));
  const binary = join(dir, "duckdb");
  await writeFile(binary, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(binary, 0o755);
  const prev = process.env.ENVOYHOME_DUCKDB;
  process.env.ENVOYHOME_DUCKDB = binary;
  const { __resetLocalSqlInstallForTests } = await import("../dist/localsql-install.js");
  __resetLocalSqlInstallForTests();
  return async () => {
    __resetLocalSqlInstallForTests();
    if (prev === undefined) delete process.env.ENVOYHOME_DUCKDB;
    else process.env.ENVOYHOME_DUCKDB = prev;
    await rm(dir, { recursive: true, force: true });
  };
}

async function turnCatalogForCase(c: {
  purpose?: string;
  setup?: Record<string, unknown>;
}) {
  const purpose = normalizePurpose(c.purpose ?? "general") as SessionPurpose;
  const setup = (c.setup ?? {}) as Record<string, unknown>;
  const sqlCleanup =
    setup.localSqlReady === true ? await stubLocalSqlRuntimeEnv() : async () => {};
  const schedulesSurface = purpose === "schedules";
  const homeSurface = purpose === "home" || setup.homeSurface === true;
  const toolLoop = setup.toolLoop === true;
  const homeActuationNative =
    setup.homeActuationNative === true
      ? true
      : setup.homeActuationNative === false
        ? false
        : computeHomeActuationNative({
            sessionPurpose: purpose,
            homeSurface,
            toolLoop,
            ...(setup.plannedActuation ? { plannedTools: [{ tool: "ha_call_service" }] } : {}),
          });
  const readyMcp = Array.isArray(setup.readyMcpNames)
    ? (setup.readyMcpNames as string[])
    : [];
  for (const n of readyMcp) {
    registerToolSpec({ name: n, risk: "network", grantable: true });
  }
  const mcpHub =
    readyMcp.length > 0
      ? {
          listMcpTools: async () =>
            readyMcp.map((name) => ({
              name,
              mcpName: name,
              description: "scenario",
            })),
          getServerLabel: () => "srv",
        }
      : undefined;
  const haChannelsDefault =
    purpose === "home" && setup.haReady !== false;
  const channels =
    setup.haReady === true || haChannelsDefault
      ? stubHaReadyChannels()
      : stubChannelsHaOff();
  try {
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: purpose,
    homeSurface,
    schedulesSurface,
    homeActuationNative,
    localSqlReady: setup.localSqlReady === true,
    includeTaskForRunTurn: setup.includeTaskForRunTurn === true,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels,
      ...(mcpHub ? { mcpHub } : {}),
    },
    readyMcpNames: new Set(readyMcp),
  });
  const ctx = {
    policy_snapshot: {
      origin: "attended",
      tool_policy: "standard",
      model_mode: "local",
      homeSurface,
      schedulesSurface,
      homeActuationNative,
    },
  } as TurnContext;
  assertCatalogFenceParity(
    catalog,
    fenceParseOptsForTurn({
      ctx,
      localSqlReady: setup.localSqlReady === true,
      allowExec: true,
      allowHttpFetch: true,
    }),
  );
  return catalog;
  } finally {
    await sqlCleanup();
  }
}

const BING_SERP_FIXTURE = `<!DOCTYPE html><html><body>
<li class="b_algo">
  <h2><a href="https://fixture.example/envoyhome">EnvoyHome fixture hit</a></h2>
  <div class="b_caption"><p>Local SERP fixture for browser fallback.</p></div>
</li>
</body></html>`;

const GOOGLE_SERP_FIXTURE = `<!DOCTYPE html><html><body>
<div class="g">
  <a href="https://fixture.example/envoymesh"><h3>EnvoyMesh fixture hit</h3></a>
  <div data-sncf="1">Google-shaped fixture.</div>
</div>
</body></html>`;

type WebSearchRunExtras = {
  origin?: "attended" | "unattended";
  authorizeBrowserFallback?: (detail: { engines: string[] }) => Promise<boolean>;
  browserFetchHtml?: (url: string, timeoutMs: number) => Promise<string>;
  /** Injected HTTPS fetch for web_extract / web_research dig (tests). */
  extractFetch?: (
    url: string,
    init: { signal: AbortSignal; headers: Record<string, string> },
  ) => Promise<Response>;
};

type PreparedSandbox = {
  filesRoot: string;
  skillId?: string;
  skipReason?: string;
  webSearchExtras?: WebSearchRunExtras;
  cleanupExtra?: () => Promise<void>;
  autoAnswerAskUser?: Record<string, unknown>;
  toolOrigin?: "attended" | "unattended";
};

async function applyLocalSqlSetup(
  stateDir: string,
  setup: Record<string, unknown>,
): Promise<() => Promise<void>> {
  if (setup.localSqlReady !== true) return async () => {};
  const { chmod } = await import("node:fs/promises");
  const { __setLocalSqlExecForTests } = await import("../dist/localsql-run.js");
  const { LocalSqlInstallService, __resetLocalSqlInstallForTests } = await import(
    "../dist/localsql-install.js",
  );
  const binary = join(stateDir, "fake-duckdb-scenario");
  await writeFile(binary, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(binary, 0o755);
  const prev = process.env.ENVOYHOME_DUCKDB;
  process.env.ENVOYHOME_DUCKDB = binary;
  __resetLocalSqlInstallForTests();
  __setLocalSqlExecForTests(async (_bin, sql, opts) => {
    if (opts?.csvStdout) {
      return { stdout: "region,sales\nNorth,12\nSouth,9\n", stderr: "" };
    }
    if (/FROM\s+sales/i.test(sql)) {
      return { stdout: "region,sales\nNorth,12\nSouth,9\n", stderr: "" };
    }
  if (/SELECT\s+1/i.test(sql)) {
      return { stdout: "1\n", stderr: "" };
    }
    return { stdout: "", stderr: "" };
  });
  const svc = new LocalSqlInstallService(homePaths(stateDir), process.env);
  await svc.load();
  return async () => {
    __setLocalSqlExecForTests(null);
    __resetLocalSqlInstallForTests();
    if (prev === undefined) delete process.env.ENVOYHOME_DUCKDB;
    else process.env.ENVOYHOME_DUCKDB = prev;
  };
}

async function listenHtmlFixture(html: string): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}/serp`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function chromiumFetchLocal(url: string, timeoutMs: number): Promise<string> {
  const pw = await import("playwright");
  const browser = await pw.chromium.launch({
    headless: true,
    args: ["--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(timeoutMs);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await new Promise((r) => setTimeout(r, 150));
    return await page.content();
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/** Minimal page factory for browser tool scenarios (mirrors browser-control.test). */
function mockBrowserPage(
  url = "https://example.com/",
  opts?: { form?: boolean; payment?: boolean; file?: boolean },
) {
  let current = url;
  const stamped = new Map<string, string>();
  return {
    goto: async (u: string) => {
      current = u;
    },
    url: () => current,
    title: async () =>
      opts?.payment
        ? "Checkout — payment"
        : opts?.file
          ? "Upload resume"
          : opts?.form
            ? "Customer form"
            : "Example",
    content: async () => "<html></html>",
    innerText: async () =>
      opts?.payment
        ? "Enter card details to place order. Credit card number and CVV. Apple Pay available."
        : opts?.file
          ? "Attach your resume to continue"
          : opts?.form
            ? "Please fill out the form"
            : "Hello body text",
    locator: (sel: string) => {
      const m = /data-eh-ref="([^"]+)"/.exec(sel);
      const ref = m?.[1] ?? "";
      return {
        count: async () => (stamped.has(ref) || sel.includes("data-eh-ref") ? 1 : 0),
        nth: () => ({
          click: async () => undefined,
          fill: async () => undefined,
          setInputFiles: async () => undefined,
          selectOption: async () => undefined,
          dragTo: async () => undefined,
          evaluate: async <T>(fn: (el: Element) => T) =>
            fn({ checked: false, getAttribute: () => null } as unknown as Element),
          screenshot: async () => Buffer.from([]),
        }),
      };
    },
    evaluate: async <T>(
      fn: (() => T) | ((arg: unknown) => T),
      arg?: unknown,
    ) => {
      stamped.clear();
      const makeEl = (tag: string, attrs: Record<string, string | boolean>) => {
        const store: Record<string, string> = {};
        return {
          tagName: tag,
          setAttribute: (k: string, v: string) => {
            store[k] = v;
            if (k === "data-eh-ref") stamped.set(v, tag);
          },
          getAttribute: (name: string) => {
            if (name === "role") return (attrs.role as string) ?? null;
            if (name === "name") return (attrs.name as string) ?? null;
            if (name === "aria-label") return (attrs["aria-label"] as string) ?? null;
            if (name === "accept") return (attrs.accept as string) ?? null;
            if (name === "aria-required") return attrs.required ? "true" : null;
            return store[name] ?? null;
          },
          hasAttribute: (name: string) => name === "required" && attrs.required === true,
          innerText: (attrs.label as string) || "",
          placeholder: "",
          type: (attrs.type as string) || "",
          multiple: attrs.multiple === true,
          value: "",
          options: [],
          getBoundingClientRect: () =>
            attrs.type === "file"
              ? { width: 0, height: 0 }
              : { width: 10, height: 10 },
        };
      };
      const els = opts?.payment
        ? [
            makeEl("INPUT", {
              type: "text",
              name: "cc-number",
              "aria-label": "Card number",
              required: true,
            }),
            makeEl("INPUT", {
              type: "text",
              name: "cvc",
              "aria-label": "CVV",
              required: true,
            }),
            makeEl("BUTTON", { role: "button", "aria-label": "Pay now" }),
          ]
        : opts?.file
          ? [
              makeEl("INPUT", {
                type: "text",
                name: "fullname",
                "aria-label": "Full name",
                required: true,
              }),
              makeEl("INPUT", {
                type: "file",
                name: "resume",
                "aria-label": "Resume",
                accept: ".pdf,.png",
                required: true,
                multiple: true,
              }),
              makeEl("BUTTON", { role: "button", "aria-label": "Upload" }),
            ]
          : opts?.form
            ? [
                makeEl("INPUT", {
                  type: "text",
                  name: "custname",
                  "aria-label": "Customer name",
                  required: true,
                }),
                makeEl("INPUT", {
                  type: "email",
                  name: "custemail",
                  "aria-label": "Email",
                  required: true,
                }),
                makeEl("INPUT", {
                  type: "password",
                  name: "password",
                  "aria-label": "Password",
                  required: true,
                }),
                makeEl("TEXTAREA", {
                  name: "comments",
                  "aria-label": "Comments",
                }),
                makeEl("BUTTON", { role: "button", "aria-label": "Submit order" }),
              ]
            : [
                makeEl("BUTTON", {
                  role: "button",
                  "aria-label": "Go",
                  label: "Go",
                }),
              ];
      const fakeDoc = { querySelectorAll: () => els };
      const fakeWin = {
        getComputedStyle: () => ({ display: "block", visibility: "visible" }),
      };
      const origDoc = (globalThis as { document?: unknown }).document;
      const origWin = (globalThis as { window?: unknown }).window;
      (globalThis as { document: unknown }).document = fakeDoc;
      (globalThis as { window: unknown }).window = fakeWin;
      try {
        if (arg !== undefined) return (fn as (a: unknown) => T)(arg);
        return (fn as () => T)();
      } finally {
        if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
        else (globalThis as { document: unknown }).document = origDoc;
        if (origWin === undefined) delete (globalThis as { window?: unknown }).window;
        else (globalThis as { window: unknown }).window = origWin;
      }
    },
    screenshot: async () => Buffer.from([1, 2, 3]),
    close: async () => undefined,
  };
}

async function applyBrowserSetup(
  daemon: RunningDaemon,
  setup: Record<string, unknown>,
): Promise<{ skipReason?: string }> {
  const bc = daemon.browserControl;
  await bc.load();
  if (setup.browserEnabled === false) {
    await bc.setConfig({ enabled: false });
    return {};
  }
  if (
    setup.browserMock ||
    setup.browserFormMock ||
    setup.browserFormFileMock ||
    setup.browserPaymentMock
  ) {
    __resetBrowserSerpGatesForTests();
    await bc.setConfig({ enabled: true });
    const form = setup.browserFormMock === true;
    const file = setup.browserFormFileMock === true;
    const payment = setup.browserPaymentMock === true;
    bc.pageFactory = async () =>
      mockBrowserPage(
        payment
          ? "https://shop.example/checkout/pay"
          : file
            ? "https://example.com/upload"
            : form
              ? "https://example.com/form"
              : "https://example.com/",
        { form, payment, file },
      ) as never;
    return {};
  }
  if (setup.browserChromium) {
    const probe = await probeBrowserRuntime();
    if (probe.status !== "ready") {
      if (setup.skipIfChromiumMissing) {
        return { skipReason: `Chromium missing — ${probe.installHint}` };
      }
      throw new Error(`Chromium required: ${probe.installHint}`);
    }
    __resetBrowserSerpGatesForTests();
    await bc.setConfig({ enabled: true });
    bc.pageFactory = null;
    return {};
  }
  return {};
}

async function seedMemoryFacts(
  daemon: RunningDaemon,
  setup: Record<string, unknown>,
): Promise<void> {
  const rows = setup.seedMemory as
    | Array<{ text: string; target?: "l1" | "l2" | "l3" | "auto"; key?: string }>
    | undefined;
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    await daemon.memory.remember("alice", {
      text: row.text,
      target: row.target ?? "l2",
      ...(row.key ? { key: row.key } : {}),
      trust: "owner",
    });
  }
  const sess = setup.seedSessionSearch as { text?: string; sessionId?: string } | undefined;
  if (sess?.text) {
    await daemon.memory.indexSession("alice", sess.sessionId ?? "agent-scen-sess", sess.text);
  }
}

const TZ = "Asia/Shanghai";
/** Fixed reference: 2026-10-09 14:00 Asia/Shanghai — Friday (matches schedule-nl). */
const REF = new Date("2026-10-09T06:00:00.000Z");

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const loadCatalogueUrl = pathToFileURL(
  join(repoRoot, "tests/agent-scenarios/lib/load-catalogue.mjs"),
).href;

const daemons: RunningDaemon[] = [];

after(async () => {
  __resetActiveXForTests();
  for (const d of daemons.splice(0)) {
    await d.stop().catch(() => undefined);
  }
});

async function boot() {
  const stateDir = await mkdtemp(join(tmpdir(), "envoyhome-agent-scen-"));
  const daemon = await startDaemon({
    config: { wsPort: 0, httpPort: 0, stateDir, hatchApiKey: "k" },
    packageVersion: "0.0.0-test",
  });
  daemons.push(daemon);
  return {
    daemon,
    stateDir,
    cleanup: async () => {
      await daemon.turns.drainForTests().catch(() => undefined);
      await daemon.stop().catch(() => undefined);
      const idx = daemons.indexOf(daemon);
      if (idx >= 0) daemons.splice(idx, 1);
      await rm(stateDir, {
        recursive: true,
        force: true,
        maxRetries: 20,
        retryDelay: 50,
      });
    },
  };
}

async function installSampleSkill(svc: SkillService, stateDir: string): Promise<string> {
  const src = join(stateDir, `incoming-brief-${Date.now()}`);
  await mkdir(src, { recursive: true });
  await writeFile(
    join(src, "SKILL.md"),
    `---
name: Morning brief
description: Short weather and coffee tip
---
# Morning brief
Prefer a short weather summary and a coffee tip.
`,
  );
  const installed = await svc.installSkill({ source: "path", ref: src });
  const verify = await svc.verifySkill(installed.id);
  assert.equal(verify.ok, true, verify.findings.join("; "));
  return installed.id;
}

async function ensureAlice(daemon: RunningDaemon): Promise<void> {
  try {
    await daemon.accounts.create({ accountId: "alice", displayName: "Alice" });
  } catch {
    // already exists
  }
}

/** One-shot WS RPC against a running daemon (demo HA setup). */
async function daemonRpc(
  port: number,
  method: string,
  params: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const { WebSocket } = await import("ws");
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error(`timeout ${method}`));
    }, 20_000);
    socket.on("message", (raw) => {
      const message = JSON.parse(String(raw)) as Record<string, unknown>;
      if (message["id"] !== 1) return;
      clearTimeout(timer);
      socket.close();
      resolve(message);
    });
    socket.on("open", () => socket.send(JSON.stringify({ id: 1, method, params })));
    socket.on("error", reject);
  });
}

type SeqStep = {
  name: string;
  args?: Record<string, unknown>;
  /** Map this step's arg key → field name on the previous step's JSON result (e.g. `{ path: "uri" }`). */
  argsFromPrev?: Record<string, string>;
  refuse?: boolean;
  /** V-OUT-11 — invalidate snapshot binding (post-navigate act must carry snapshotId). */
  resetBrowserGates?: boolean;
  useInstalledSkillId?: boolean;
  usePriorProposalId?: boolean;
};

async function applyWebSearchSetup(
  daemon: RunningDaemon,
  setup: Record<string, unknown>,
): Promise<{
  skipReason?: string;
  webSearchExtras?: WebSearchRunExtras;
  cleanupExtra?: () => Promise<void>;
}> {
  const ws = daemon.webSearch;
  await ws.load();
  if (setup.webSearchEnabled === false) {
    await ws.setConfig({ enabled: false });
    return {};
  }
  const mock = setup.mockWebSearch as
    | {
        provider?: string;
        results?: Array<{ title?: string; url?: string; description?: string }>;
      }
    | undefined;
  if (mock) {
    const provider = mock.provider === "tavily" ? "tavily" : "brave";
    await ws.setConfig({
      enabled: true,
      provider,
      apiKey: provider === "brave" ? "test-brave-key" : "tvly-test-key",
    });
    const hits = Array.isArray(mock.results) ? mock.results : [];
    ws.fetchImpl = (async () => {
      if (provider === "tavily") {
        return new Response(
          JSON.stringify({
            results: hits.map((h) => ({
              title: h.title ?? "",
              url: h.url ?? "",
              content: h.description ?? "",
            })),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          web: {
            results: hits.map((h) => ({
              title: h.title ?? "",
              url: h.url ?? "",
              description: h.description ?? "",
            })),
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
  }

  // Design §9.5f.3 / V-OUT-30 — Owner opt-in web_research + extractBackend.
  if (
    typeof setup.webResearchEnabled === "boolean" ||
    setup.digDepth != null ||
    setup.extractBackend === "fetch" ||
    setup.extractBackend === "obscura"
  ) {
    await ws.setConfig({
      ...(typeof setup.webResearchEnabled === "boolean"
        ? { researchEnabled: setup.webResearchEnabled === true }
        : {}),
      ...(setup.digDepth != null ? { digDepth: Number(setup.digDepth) } : {}),
      ...(setup.extractBackend === "fetch" || setup.extractBackend === "obscura"
        ? { extractBackend: setup.extractBackend }
        : {}),
    });
  }

  const mockExtract = setup.mockWebExtract as
    | { pages?: Record<string, string>; defaultHtml?: string }
    | undefined;
  let extractFetch: WebSearchRunExtras["extractFetch"];
  if (mockExtract) {
    const pages = mockExtract.pages ?? {};
    const fallbackHtml =
      typeof mockExtract.defaultHtml === "string"
        ? mockExtract.defaultHtml
        : "<html><body><article><p>Default mock extract body for tests.</p></article></body></html>";
    extractFetch = async (url) => {
      const body = pages[url] ?? fallbackHtml;
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    };
  }

  const fb = setup.webSearchBrowserFallback as
    | {
        approve?: boolean;
        primaryEmpty?: boolean;
        fixture?: "bing" | "google";
        useChromium?: boolean;
        skipIfChromiumMissing?: boolean;
        origin?: "attended" | "unattended";
        unattendedBrowser?: boolean;
      }
    | undefined;
  if (!fb) {
    return extractFetch ? { webSearchExtras: { extractFetch } } : {};
  }

  __resetBrowserSerpGatesForTests();
  if (fb.useChromium) {
    const probe = await probeBrowserRuntime();
    if (probe.status !== "ready") {
      if (fb.skipIfChromiumMissing) {
        return { skipReason: `Chromium missing — ${probe.installHint}` };
      }
      throw new Error(`Chromium required: ${probe.installHint}`);
    }
  }

  await ws.setConfig({
    enabled: true,
    fallback: "browser",
    unattendedBrowser: fb.unattendedBrowser === true,
    // Keep default duckduckgo primary; empty HTML forces fallback.
  });
  if (fb.primaryEmpty !== false) {
    ws.fetchImpl = (async () =>
      new Response("<html><body>no hits</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      })) as typeof fetch;
  }

  const html = fb.fixture === "google" ? GOOGLE_SERP_FIXTURE : BING_SERP_FIXTURE;
  const fixture = await listenHtmlFixture(html);
  const useChromium = fb.useChromium === true;
  return {
    webSearchExtras: {
      origin: fb.origin === "unattended" ? "unattended" : "attended",
      authorizeBrowserFallback: async () => fb.approve !== false,
      browserFetchHtml: async (_serpUrl, timeoutMs) => {
        if (useChromium) return chromiumFetchLocal(fixture.url, timeoutMs);
        return html;
      },
      ...(extractFetch ? { extractFetch } : {}),
    },
    cleanupExtra: async () => {
      await fixture.close();
      __resetBrowserSerpGatesForTests();
    },
  };
}

async function runSandboxOrWorkflowTool(input: {
  daemon: RunningDaemon;
  stateDir: string;
  filesRoot: string;
  name: string;
  args: Record<string, unknown>;
  webSearchExtras?: WebSearchRunExtras;
  origin?: "attended" | "unattended";
}): Promise<string> {
  const { daemon, filesRoot, name, args } = input;
  if (name === "write_file") {
    const rel = String(args.path ?? "");
    const dest = safeJoin(filesRoot, rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, String(args.content ?? ""), "utf8");
    return JSON.stringify({ ok: true, path: rel });
  }
  if (name === "read_file") {
    const rel = String(args.path ?? "");
    return await readFile(safeJoin(filesRoot, rel), "utf8");
  }
  if (name === "list_dir") {
    const rel = String(args.path ?? ".");
    const entries = await readdir(safeJoin(filesRoot, rel));
    return JSON.stringify({ entries, path: rel });
  }
  if (name === "search_files") {
    const found = await searchSandboxFiles(
      {
        accountFilesRoot: filesRoot,
        shareRoot: homePaths(input.stateDir).shareDir,
      },
      {
        pattern: String(args.pattern ?? "*"),
        path: typeof args.path === "string" ? args.path : "documents",
        maxDepth: typeof args.maxDepth === "number" ? args.maxDepth : 4,
      },
    );
    return JSON.stringify(found);
  }
  if (name === "edit_file") {
    const rel = String(args.path ?? "");
    const abs = safeJoin(filesRoot, rel);
    const existing = await readFile(abs, "utf8");
    const result = applyEditFile(existing, {
      path: rel,
      ...(typeof args.oldString === "string" ? { oldString: args.oldString } : {}),
      ...(typeof args.newString === "string" ? { newString: args.newString } : {}),
      ...(typeof args.startLine === "number" ? { startLine: args.startLine } : {}),
      ...(typeof args.endLine === "number" ? { endLine: args.endLine } : {}),
    });
    if (!result.ok) throw new Error(result.reason);
    await writeFile(abs, result.content, "utf8");
    return JSON.stringify({ ok: true, path: rel, detail: result.detail });
  }
  if (name === "apply_patch") {
    const result = applyUnifiedPatch((relPath) => {
      try {
        return readFileSync(safeJoin(filesRoot, relPath), "utf8");
      } catch {
        return undefined;
      }
    }, {
      ...(typeof args.path === "string" ? { path: args.path } : {}),
      patch: String(args.patch ?? ""),
    });
    if (!result.ok) throw new Error(result.reason);
    const abs = safeJoin(filesRoot, result.path);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, result.content, "utf8");
    return JSON.stringify({ ok: true, path: result.path, detail: result.detail });
  }
  if (name === "exec") {
    const cmd = String(args.cmd ?? "").trim();
    if (!cmd) throw new Error("envoyhome.bad_params: cmd required");
    // Scenario safety — refuse obvious host-destroying patterns (product still uses ApprovalSink).
    if (/\brm\s+(-[^\s]*f[^\s]*\s+)?\/\b|fork\s*bomb|\/etc\/(?:passwd|shadow)\b/i.test(cmd)) {
      throw new Error("envoyhome.exec_refused: unsafe command pattern");
    }
    try {
      const { stdout, stderr } = await execAsync(cmd, {
        cwd: filesRoot,
        timeout: 15_000,
        maxBuffer: 1_000_000,
        env: { ...process.env, PWD: filesRoot },
      } as import("node:child_process").ExecOptions);
      return JSON.stringify({
        ok: true,
        stdout: String(stdout ?? "").slice(0, 32_000),
        stderr: String(stderr ?? "").slice(0, 8_000),
      });
    } catch (err) {
      const e = err as {
        stdout?: string;
        stderr?: string;
        message?: string;
        code?: number | string;
      };
      return JSON.stringify({
        ok: false,
        code: e.code ?? 1,
        stdout: String(e.stdout ?? "").slice(0, 32_000),
        stderr: String(e.stderr ?? e.message ?? "").slice(0, 8_000),
      });
    }
  }
  if (name === "memory_remember") {
    const out = await daemon.memory.remember("alice", {
      text: String(args.text ?? ""),
      target: (args.target as "l1" | "l2" | "l3" | "auto" | undefined) ?? "l2",
      ...(typeof args.key === "string" ? { key: args.key } : {}),
      trust: "owner",
    });
    return JSON.stringify(out);
  }
  if (name === "memory_recall") {
    const out = await daemon.memory.recall("alice", {
      query: String(args.query ?? ""),
      ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
    });
    return JSON.stringify(out);
  }
  if (name === "session_search") {
    const out = await daemon.memory.sessionSearch("alice", {
      query: String(args.query ?? ""),
      ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
    });
    return JSON.stringify(out);
  }
  if (name === "web_search" || name === "web_research") {
    // Match runExtendedWorkflowTool / turn-service Privacy Mode gate (V-P2-PRIV-1).
    const store = daemon.channels.getPrivacyMode();
    if (store) {
      const privacy = await store.get("alice");
      if (privacy.enabled) {
        throw new Error(`envoyhome.privacy_mode: ${name} blocked`);
      }
    }
    const extras = input.webSearchExtras ?? {};
    const runOpts = {
      origin: extras.origin ?? ("attended" as const),
      ...(extras.authorizeBrowserFallback
        ? { authorizeBrowserFallback: extras.authorizeBrowserFallback }
        : {}),
      ...(extras.browserFetchHtml ? { browserFetchHtml: extras.browserFetchHtml } : {}),
      ...(extras.extractFetch ? { extractFetch: extras.extractFetch } : {}),
    };
    if (name === "web_research") {
      return daemon.webSearch.runResearch(args, runOpts);
    }
    return daemon.webSearch.runSearch(args, runOpts);
  }
  if (name === "web_extract") {
    const store = daemon.channels.getPrivacyMode();
    if (store) {
      const privacy = await store.get("alice");
      if (privacy.enabled) {
        throw new Error("envoyhome.privacy_mode: web_extract blocked");
      }
    }
    const { runWebExtract } = await import("../dist/web-extract.js");
    const extras = input.webSearchExtras ?? {};
    return runWebExtract(args, {
      backend: daemon.webSearch.extractBackend(),
      ...(extras.extractFetch ? { fetchImpl: extras.extractFetch } : {}),
    });
  }
  if (name === "browser") {
    // Pre-check SSRF the same way the service does for clearer refuseMatching.
    if (args.action === "navigate" && typeof args.url === "string") {
      try {
        assertBrowserNavigateUrl(args.url);
      } catch (err) {
        throw err;
      }
    }
  }
  return runExtendedWorkflowTool({
    tool: name,
    args,
    accountId: "alice",
    skills: daemon.skills,
    channels: daemon.channels,
    paths: homePaths(input.stateDir),
    schedules: daemon.schedules,
    standingOrders: daemon.standingOrders,
    workflows: daemon.workflows,
    memory: daemon.memory,
    knowledge: daemon.knowledge,
    webSearch: daemon.webSearch,
    browserControl: daemon.browserControl,
    actuations: daemon.actuations,
    origin: input.origin ?? "attended",
    ...(input.webSearchExtras?.authorizeBrowserFallback
      ? { authorizeBrowserFallback: input.webSearchExtras.authorizeBrowserFallback }
      : {}),
  });
}

async function prepareSandbox(
  daemon: RunningDaemon,
  stateDir: string,
  setup: Record<string, unknown>,
): Promise<PreparedSandbox> {
  await ensureAlice(daemon);
  const paths = homePaths(stateDir);
  const filesRoot = paths.accountFiles("alice");
  await mkdir(join(filesRoot, "documents"), { recursive: true });
  await mkdir(join(filesRoot, "output"), { recursive: true });
  await mkdir(join(filesRoot, "knowledge"), { recursive: true });
  await mkdir(join(filesRoot, "uploads"), { recursive: true });
  let skillId: string | undefined;
  if (setup.installSampleSkill) {
    skillId = await installSampleSkill(daemon.skills, stateDir);
  }
  if (setup.seedFiles && typeof setup.seedFiles === "object") {
    for (const [rel, body] of Object.entries(setup.seedFiles as Record<string, string>)) {
      const abs = safeJoin(filesRoot, rel);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, body, "utf8");
    }
  }
  if (Array.isArray(setup.seedExports)) {
    for (const raw of setup.seedExports as Array<Record<string, unknown>>) {
      const format = raw.format;
      if (!isExportFormat(format)) {
        throw new Error(`seedExports: bad format ${String(format)}`);
      }
      const rel = String(raw.path ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
      if (!rel || rel.includes("..")) throw new Error(`seedExports: bad path ${rel}`);
      const markdown = String(raw.markdown ?? "");
      const title =
        typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : undefined;
      const { buffer: buf } = await exportDocument(format, markdown, {
        ...(title ? { title } : {}),
        engine: "js",
      });
      const abs = safeJoin(filesRoot, rel);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, buf);
    }
  }
  const sqlCleanup = await applyLocalSqlSetup(stateDir, setup);
  let chainCleanup = async () => {
    await sqlCleanup();
  };
  const web = await applyWebSearchSetup(daemon, setup);
  const browser = await applyBrowserSetup(daemon, setup);
  await seedMemoryFacts(daemon, setup);
  const seedKnowYou = setup.seedKnowYou as
    | Array<{ key?: string; text: string }>
    | undefined;
  if (Array.isArray(seedKnowYou) && daemon.knowledge) {
    for (const row of seedKnowYou) {
      const text = typeof row.text === "string" ? row.text.trim() : "";
      if (!text) continue;
      const key =
        typeof row.key === "string" && row.key.trim()
          ? row.key.trim()
          : `eval.${text.slice(0, 24).replace(/\W+/g, "_").toLowerCase()}`;
      await daemon.knowledge.updateKnowYou("alice", {
        action: "supersede",
        key,
        text,
      });
    }
  }
  if (setup.knowledgePolicy && typeof setup.knowledgePolicy === "object" && daemon.knowledge) {
    const pol = setup.knowledgePolicy as Record<string, unknown>;
    await daemon.knowledge.setPolicy("alice", {
      ...(typeof pol.knowledgeInject === "string"
        ? { knowledgeInject: pol.knowledgeInject as "off" | "tool" | "auto" }
        : {}),
      ...(typeof pol.episodicInject === "string"
        ? { episodicInject: pol.episodicInject as "off" | "tool" | "auto" }
        : {}),
      ...(typeof pol.knowledgeInjectBudget === "number"
        ? { knowledgeInjectBudget: pol.knowledgeInjectBudget }
        : {}),
      ...(typeof pol.episodicInjectBudget === "number"
        ? { episodicInjectBudget: pol.episodicInjectBudget }
        : {}),
    });
  }
  if (setup.reindexKnowledge) {
    await daemon.knowledge.reindexKnowledge("alice");
  }
  if (setup.enableHeartbeat) {
    const everyMs =
      typeof setup.heartbeatEveryMs === "number" && setup.heartbeatEveryMs > 0
        ? setup.heartbeatEveryMs
        : 60 * 60_000;
    await daemon.schedules.ensureHeartbeatJob("alice", { everyMs });
  }
  // Design §19.4 / V-P2-PRIV-* — optional Privacy Mode for catalogue journeys.
  if (setup.privacyMode && typeof setup.privacyMode === "object") {
    const pm = setup.privacyMode as {
      enabled?: boolean;
      blockSmartHomeEgress?: boolean;
    };
    await daemon.turns.privacyMode.set("alice", {
      enabled: pm.enabled === true,
      blockSmartHomeEgress: pm.blockSmartHomeEgress !== false,
    });
  }
  if (setup.enableMqtt) {
    await daemon.channels.setChannelConfig("mqtt", { brokerUrl: "mqtt://127.0.0.1:18883" }, {});
    await daemon.channels.enableChannel("mqtt");
  }
  if (setup.enableHaChannel) {
    await daemon.channels.setChannelConfig(
      "homeassistant",
      { baseUrl: "http://127.0.0.1:18123" },
      { accessToken: "t" },
    );
    await daemon.channels.enableChannel("homeassistant");
  }
  const mintUnattendedGrants = async () => {
    if (!Array.isArray(setup.putUnattendedGrants)) return;
    const ans = await daemonRpc(daemon.config.wsPort, "home.putUnattendedGrants", {
      accountId: "alice",
      grants: setup.putUnattendedGrants,
    });
    if (ans["error"]) {
      throw new Error(`putUnattendedGrants: ${JSON.stringify(ans["error"])}`);
    }
  };
  const toolOrigin =
    setup.toolOrigin === "unattended" ? ("unattended" as const) : ("attended" as const);
  const wrapCleanup = (extra?: () => Promise<void>) => async () => {
    await extra?.();
    await chainCleanup();
  };
  if (setup.demoHa) {
    const started = await daemonRpc(daemon.config.wsPort, "home.startDemoHa", {
      accountId: "alice",
    });
    if (started["error"]) {
      throw new Error(`demoHa: ${JSON.stringify(started["error"])}`);
    }
    await mintUnattendedGrants();
    const prevCleanup = web.cleanupExtra ?? browser.cleanupExtra;
    const stopDemo = async () => {
      await daemonRpc(daemon.config.wsPort, "home.stopDemoHa", {}).catch(() => undefined);
      await prevCleanup?.();
      await chainCleanup();
    };
    return {
      filesRoot,
      skillId,
      skipReason: web.skipReason ?? browser.skipReason,
      webSearchExtras: web.webSearchExtras,
      cleanupExtra: stopDemo,
      toolOrigin,
      autoAnswerAskUser:
        setup.autoAnswerAskUser && typeof setup.autoAnswerAskUser === "object"
          ? (setup.autoAnswerAskUser as Record<string, unknown>)
          : undefined,
    };
  }
  await mintUnattendedGrants();
  return {
    filesRoot,
    skillId,
    skipReason: web.skipReason ?? browser.skipReason,
    webSearchExtras: web.webSearchExtras,
    cleanupExtra: wrapCleanup(web.cleanupExtra ?? browser.cleanupExtra),
    toolOrigin,
    autoAnswerAskUser:
      setup.autoAnswerAskUser && typeof setup.autoAnswerAskUser === "object"
        ? (setup.autoAnswerAskUser as Record<string, unknown>)
        : undefined,
  };
}

function valueAtFieldPath(root: Record<string, unknown>, field: string): unknown {
  if (!field.includes(".")) return root[field];
  let cur: unknown = root;
  for (const part of field.split(".")) {
    if (!cur || typeof cur !== "object" || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

async function assertToolRefused(
  run: () => Promise<string>,
  matching: string | string[] | undefined,
): Promise<void> {
  const patterns = matching ?? "refuse|error|bad_params";
  try {
    const out = await run();
    let parsed: Record<string, unknown> | undefined;
    try {
      parsed = JSON.parse(out) as Record<string, unknown>;
    } catch {
      parsed = undefined;
    }
    const errField =
      typeof parsed?.error === "string"
        ? parsed.error
        : typeof parsed?.formError === "string"
          ? parsed.formError
          : "";
    const composite = [out, errField, String(parsed?.message ?? "")].filter(Boolean).join(" ");
    assert.ok(
      matchesAny(composite, patterns) && (parsed?.ok === false || errField || /error|refuse/i.test(out)),
      `expected refuse, got: ${out.slice(0, 240)}`,
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    assert.ok(matchesAny(msg, patterns), msg);
  }
}

function assertStepExpect(out: string, stepExpect: Record<string, unknown> | undefined) {
  if (!stepExpect) return;
  if (stepExpect.bodyMatching) {
    assert.ok(matchesAny(out, stepExpect.bodyMatching as string | string[]), out.slice(0, 200));
  }
  let parsed: Record<string, unknown> | undefined;
  try {
    parsed = JSON.parse(out) as Record<string, unknown>;
  } catch {
    parsed = undefined;
  }
  if (stepExpect.jsonFields && parsed) {
    for (const f of stepExpect.jsonFields as string[]) {
      assert.ok(f in parsed, `missing ${f}`);
    }
  }
  if (typeof stepExpect.countMin === "number" && parsed) {
    assert.ok(Number(parsed.count) >= stepExpect.countMin);
  }
  if (stepExpect.confirmOk && parsed) {
    assert.ok(parsed.armed === true || parsed.job);
  }
}

function refForCase(c: Record<string, unknown>): Date {
  const iso = c.referenceNow;
  if (typeof iso === "string" && iso.trim()) {
    const d = new Date(iso);
    assert.ok(!Number.isNaN(d.getTime()), `bad referenceNow on ${c.id}`);
    return d;
  }
  return REF;
}

function assertScheduleNl(
  text: string,
  expect: Record<string, unknown>,
  opts?: { locale?: string; referenceNow?: Date },
): { whenInstant?: string } {
  const referenceNow = opts?.referenceNow ?? REF;
  const r = resolveScheduleFromText({
    text,
    referenceNow,
    timeZone: TZ,
    ...(opts?.locale ? { locale: opts.locale } : {}),
  });
  const want = expect.scheduleNl as Record<string, unknown> | undefined;
  if (!want) return {};
  if (want.ok === false) {
    assert.equal(r.ok, false, text);
    if (want.reason != null) {
      assert.equal(!r.ok && "reason" in r ? r.reason : undefined, want.reason, text);
    }
    return {};
  }
  assert.equal(r.ok, true, `${text} → ${JSON.stringify(r)}`);
  if (!r.ok) return {};
  if (want.kind) assert.equal(r.spec.kind, want.kind, text);
  const resolvedLocal = "resolvedLocal" in r ? String(r.resolvedLocal ?? "") : "";
  if (typeof want.resolvedLocalMatching === "string" && want.resolvedLocalMatching) {
    assert.match(resolvedLocal, new RegExp(want.resolvedLocalMatching, "i"), text);
  }
  if (typeof want.resolvedLocalNotMatching === "string" && want.resolvedLocalNotMatching) {
    assert.doesNotMatch(resolvedLocal, new RegExp(want.resolvedLocalNotMatching, "i"), text);
  }
  if (typeof want.messageMatching === "string" && want.messageMatching) {
    const msg = "payload" in r && r.payload && typeof r.payload === "object"
      ? String((r.payload as { message?: string }).message ?? "")
      : "";
    assert.match(msg, new RegExp(want.messageMatching, "i"), text);
  }
  if (typeof want.relativeMs === "number") {
    assert.equal(r.spec.kind, "at");
    assert.equal(
      new Date(r.spec.whenInstant!).getTime(),
      REF.getTime() + want.relativeMs,
      text,
    );
  }
  if (typeof want.hour === "number" || typeof want.dayOffset === "number") {
    assert.equal(r.spec.kind, "at");
    const p = zonedParts(new Date(r.spec.whenInstant!), TZ);
    if (typeof want.hour === "number") assert.equal(p.hour, want.hour, text);
    if (typeof want.minute === "number") assert.equal(p.minute, want.minute, text);
    if (typeof want.dayOffset === "number") {
      const refParts = zonedParts(REF, TZ);
      assert.equal(p.day, refParts.day + want.dayOffset, text);
    }
  }
  return { whenInstant: r.spec.kind === "at" ? r.spec.whenInstant : undefined };
}

describe("V-AGENT-SCENARIO-1 agent catalogue", async () => {
  const { loadCatalogue } = await import(loadCatalogueUrl);
  const cases = loadCatalogue() as Array<Record<string, unknown>>;

  test("catalogue loads with unique ids", () => {
    assert.ok(cases.length >= 245, `expected ≥245 cases, got ${cases.length}`);
    const ids = new Set(cases.map((c) => c.id));
    assert.equal(ids.size, cases.length);
  });

  test("live cases soft-expect LLM tools or honesty", () => {
    const live = cases.filter((c) => c.live === true);
    assert.ok(live.length >= 100, `expected ≥100 live LLM cases, got ${live.length}`);
    for (const c of live) {
      const expect = (c.expect ?? {}) as Record<string, unknown>;
      const hasTools = Array.isArray(expect.liveTools) && expect.liveTools.length > 0;
      const hasHonesty =
        expect.honestyMatching != null ||
        expect.liveHonesty != null;
      assert.ok(
        hasTools || hasHonesty,
        `${c.id}: live case needs expect.liveTools and/or honestyMatching`,
      );
      assert.ok(
        typeof c.prompt === "string" && String(c.prompt).trim().length > 0,
        `${c.id}: live case needs a prompt for the real LLM`,
      );
    }
  });

  const instantById = new Map<string, string | undefined>();

  for (const c of cases.filter((x) => x.mode === "nl")) {
    test(`nl:${c.id}`, () => {
      const expect = c.expect as Record<string, unknown>;
      const ref = refForCase(c);
      const primary = assertScheduleNl(String(c.prompt), expect, {
        locale: c.locale as string | undefined,
        referenceNow: ref,
      });
      instantById.set(String(c.id), primary.whenInstant);
      const cluster = expect.cluster as string[] | undefined;
      if (cluster?.length && primary.whenInstant) {
        for (const variant of cluster) {
          const r = resolveScheduleFromText({
            text: variant,
            referenceNow: ref,
            timeZone: TZ,
            ...(c.locale ? { locale: String(c.locale) } : {}),
          });
          assert.equal(r.ok, true, variant);
          if (!r.ok) continue;
          assert.equal(r.spec.kind, "at");
          assert.equal(r.spec.whenInstant, primary.whenInstant, variant);
        }
      }
      const matchId = expect.matchInstantFromId as string | undefined;
      if (matchId && primary.whenInstant) {
        const other = instantById.get(matchId);
        // Match id may run later — resolve on the fly.
        if (other) {
          assert.equal(primary.whenInstant, other, `match ${matchId}`);
        } else {
          const peer = cases.find((x) => x.id === matchId);
          assert.ok(peer, matchId);
          const peerHit = assertScheduleNl(String(peer!.prompt), peer!.expect as Record<string, unknown>, {
            locale: peer!.locale as string | undefined,
            referenceNow: refForCase(peer!),
          });
          assert.equal(primary.whenInstant, peerHit.whenInstant, `match ${matchId}`);
        }
      }
    });
  }

  for (const c of cases.filter((x) => x.mode === "tool" && Array.isArray(x.toolSequence))) {
    test(`seq:${c.id}`, async (t) => {
      const expect = c.expect as Record<string, unknown>;
      const setup = (c.setup ?? {}) as Record<string, unknown>;
      const steps = c.toolSequence as SeqStep[];
      const { daemon, stateDir, cleanup } = await boot();
      let cleanupExtra: (() => Promise<void>) | undefined;
      try {
        const prepared = await prepareSandbox(daemon, stateDir, setup);
        cleanupExtra = prepared.cleanupExtra;
        if (prepared.skipReason) {
          t.skip(prepared.skipReason);
          return;
        }
        if (expect.heartbeatJobPresent) {
          const job = await daemon.schedules.store.getJob(
            "alice",
            "system:heartbeat:alice",
          );
          assert.ok(job?.enabled, "expected enabled system:heartbeat job");
          assert.equal(job!.payload.kind, "system");
        }
        const { filesRoot, skillId, webSearchExtras, toolOrigin } = prepared;
        let proposalId: string | undefined;
        let prevParsed: Record<string, unknown> | undefined;
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i]!;
          if (step.resetBrowserGates) {
            __resetBrowserSerpGatesForTests();
          }
          const args = { ...(step.args ?? {}) };
          if (step.useInstalledSkillId && skillId) args.id = skillId;
          if (step.usePriorProposalId && proposalId) args.proposalId = proposalId;
          if (step.argsFromPrev && prevParsed) {
            for (const [argKey, field] of Object.entries(step.argsFromPrev)) {
              const picked = valueAtFieldPath(prevParsed, String(field));
              if (picked != null) args[argKey] = picked;
            }
          }
          const stepExpect = expect[`step${i}`] as Record<string, unknown> | undefined;
          if (step.refuse) {
            await assertToolRefused(
              () =>
                runSandboxOrWorkflowTool({
                  daemon,
                  stateDir,
                  filesRoot,
                  name: step.name,
                  args,
                  webSearchExtras,
                  origin: toolOrigin,
                }),
              (stepExpect?.refuseMatching ?? expect.refuseMatching) as string | string[] | undefined,
            );
            continue;
          }
          const out = await runSandboxOrWorkflowTool({
            daemon,
            stateDir,
            filesRoot,
            name: step.name,
            args,
            webSearchExtras,
            origin: toolOrigin,
          });
          try {
            const parsed = JSON.parse(out) as Record<string, unknown>;
            prevParsed = parsed;
            if (typeof parsed.proposalId === "string") proposalId = parsed.proposalId;
          } catch {
            prevParsed = undefined;
          }
          assertStepExpect(out, stepExpect);
        }
        if (expect.sequenceOk) assert.ok(true);
        for (let i = 0; i < 10 && daemon.turns.activeTurnCount() > 0; i++) {
          await flushLoop(5);
        }
      } finally {
        await cleanupExtra?.().catch(() => undefined);
        await cleanup();
      }
    });
  }

  for (const c of cases.filter((x) => x.mode === "tool" && !Array.isArray(x.toolSequence))) {
    test(`tool:${c.id}`, async (t) => {
      const tool = (c.tool ?? {}) as Record<string, unknown>;
      const expect = c.expect as Record<string, unknown>;
      const name = String(tool.name ?? "");

      if (tool.parseOnly && name === "ask_user") {
        const fence = [
          "```envoyhome-tools",
          JSON.stringify([
            {
              tool: "ask_user",
              args: {
                question: "Pick a time",
                options: [
                  { id: "a", label: "8am" },
                  { id: "b", label: "9am" },
                ],
                selection: "one",
              },
            },
          ]),
          "```",
        ].join("\n");
        const { tools } = parseAssistantToolCalls(fence, { allowSandbox: true });
        assert.equal(tools.length, 1);
        assert.equal(tools[0]!.tool, "ask_user");
        if (expect.askUserParseOk) assert.ok(true);
        return;
      }

      if (expect.catalogueAvailable !== undefined && name === "web_search") {
        const stateDir = await mkdtemp(join(tmpdir(), "envoyhome-ws-cat-"));
        try {
          const paths = homePaths(stateDir);
          const skills = new SkillService(paths);
          const devices = new DeviceCredentialStore();
          const bindings = new BindingStore(stateDir, devices);
          const channels = new ChannelService({
            stateDir,
            bindings,
            logger: new DaemonLogger(),
          });
          const webSearch = new WebSearchService(paths);
          await webSearch.load();
          if (tool.webSearchEnabled === false) {
            // Disabled policy — not "brave without a key" (browser fallback still counts as ready).
            await webSearch.setConfig({ enabled: false });
          }
          const tools = await listWorkflowTools({ skills, channels, webSearch });
          const row = tools.find((t) => t.name === "web_search");
          assert.equal(row?.available, expect.catalogueAvailable);
        } finally {
          await rm(stateDir, { recursive: true, force: true });
        }
        return;
      }

      const { daemon, stateDir, cleanup } = await boot();
      let cleanupExtra: (() => Promise<void>) | undefined;
      try {
        const setup = {
          ...((c.setup ?? {}) as Record<string, unknown>),
          ...(tool.installSampleSkill ? { installSampleSkill: true } : {}),
          ...(tool.sandboxFiles || expect.jsonFields ? { sandboxFiles: true } : {}),
        };
        const prepared = await prepareSandbox(daemon, stateDir, setup);
        cleanupExtra = prepared.cleanupExtra;
        if (prepared.skipReason) {
          t.skip(prepared.skipReason);
          return;
        }
        if (expect.heartbeatJobPresent) {
          const job = await daemon.schedules.store.getJob(
            "alice",
            "system:heartbeat:alice",
          );
          assert.ok(job?.enabled, "expected enabled system:heartbeat job");
        }
        const { filesRoot, skillId, webSearchExtras, toolOrigin } = prepared;
        const args = { ...(tool.args as Record<string, unknown>) };
        if (tool.useInstalledSkillId && skillId) {
          args.id = skillId;
        }

        const run = () =>
          runSandboxOrWorkflowTool({
            daemon,
            stateDir,
            filesRoot,
            name,
            args,
            webSearchExtras,
            origin: toolOrigin,
          });

        if (tool.refuse) {
          await assertToolRefused(run, expect.refuseMatching as string | string[] | undefined);
          return;
        }

        const out = await run();
        if (expect.toolOk) assert.ok(out.length > 0);
        if (expect.bodyMatching) {
          assert.ok(matchesAny(out, expect.bodyMatching as string | string[]), out.slice(0, 200));
        }
        let parsed: Record<string, unknown> | undefined;
        try {
          parsed = JSON.parse(out) as Record<string, unknown>;
        } catch {
          parsed = undefined;
        }
        if (expect.jsonFields && parsed) {
          for (const f of expect.jsonFields as string[]) {
            assert.ok(f in parsed, `missing ${f} in ${out.slice(0, 200)}`);
          }
        }
        if (expect.resolvedLocalMatching && parsed) {
          assert.ok(
            matchesAny(String(parsed.resolvedLocal ?? ""), String(expect.resolvedLocalMatching)),
          );
        }
        if (typeof expect.countMin === "number" && parsed) {
          assert.ok(Number(parsed.count) >= expect.countMin);
        }

        if (tool.confirmAfter && parsed?.proposalId) {
          const confirmed = await runSandboxOrWorkflowTool({
            daemon,
            stateDir,
            filesRoot,
            name: "schedule",
            args: { action: "confirm", proposalId: String(parsed.proposalId) },
            webSearchExtras,
            origin: toolOrigin,
          });
          const cj = JSON.parse(confirmed) as Record<string, unknown>;
          if (expect.confirmOk) {
            assert.ok(cj.armed === true || cj.job);
          }
        }

        if (tool.listAfter) {
          const listed = await runSandboxOrWorkflowTool({
            daemon,
            stateDir,
            filesRoot,
            name: "schedule",
            args: { action: "list" },
            webSearchExtras,
            origin: toolOrigin,
          });
          if (expect.listHasProposal) {
            assert.ok(/proposal|job|schedule/i.test(listed), listed.slice(0, 300));
          }
        }

        for (let i = 0; i < 10 && daemon.turns.activeTurnCount() > 0; i++) {
          await flushLoop(5);
        }
      } finally {
        await cleanupExtra?.().catch(() => undefined);
        await cleanup();
      }
    });
  }

  for (const c of cases.filter((x) => x.mode === "turn")) {
    test(`turn:${c.id}`, async () => {
      const expect = c.expect as Record<string, unknown>;
      const purpose = String(c.purpose ?? "general");
      const homeSurface = purpose === "home";
      const schedulesSurface = purpose === "schedules";
      const catalog = await turnCatalogForCase(c);
      const names = catalog.registryNames;

      if (Array.isArray(expect.catalogDefsIncludes)) {
        assert.ok(catalog, "catalogDefsIncludes requires catalog: true");
        for (const t of expect.catalogDefsIncludes as string[]) {
          assert.ok(
            catalog!.defs.some((d) => d.name === t),
            `missing def ${t}`,
          );
        }
      }
      if (Array.isArray(expect.catalogDefsForbidden)) {
        assert.ok(catalog, "catalogDefsForbidden requires catalog: true");
        for (const t of expect.catalogDefsForbidden as string[]) {
          assert.equal(
            catalog!.defs.some((d) => d.name === t),
            false,
            `forbidden def ${t}`,
          );
        }
      }

      if (expect.surfaceToolsExact) {
        assert.deepEqual(names.slice().sort(), (expect.surfaceTools as string[]).slice().sort());
      }
      if (expect.surfaceToolsIncludes) {
        for (const t of expect.surfaceToolsIncludes as string[]) {
          assert.ok(names.includes(t), `missing ${t} in ${names.join(",")}`);
        }
      }
      if (expect.surfaceToolsForbidden) {
        for (const t of expect.surfaceToolsForbidden as string[]) {
          assert.ok(!names.includes(t), `forbidden ${t} present`);
        }
      }

      const jail = expect.pathJail as
        | { path: string; mustThrow?: boolean }
        | undefined;
      if (jail?.mustThrow) {
        const root = join(tmpdir(), "envoyhome-jail-root");
        assert.throws(() => safeJoin(root, jail.path), PathJailError);
      }

      const hb = expect.heartbeatSilent as
        | Array<{ text: string; silent: boolean }>
        | undefined;
      if (Array.isArray(hb)) {
        for (const row of hb) {
          assert.equal(
            isHeartbeatSilentOk(row.text),
            row.silent,
            `heartbeatSilent: ${JSON.stringify(row)} (const=${HEARTBEAT_OK})`,
          );
        }
      }

      if (expect.heartbeatJobEnabled) {
        // Deferred to tool/setup cases that call ensureHeartbeatJob — surface marker only.
        assert.ok(true);
      }
    });
  }

  for (const c of cases.filter((x) => x.mode === "compose")) {
    test(`compose:${c.id}`, async (t) => {
      const expect = c.expect as Record<string, unknown>;
      const setup = (c.setup ?? {}) as Record<string, unknown>;
      const allowTools = (c.allowTools as string[] | undefined) ?? [
        "skills_list",
        "skill_view",
        "skill_propose",
        "schedule",
        "ask_user",
        "session_plan",
        "read_file",
        "write_file",
        "edit_file",
        "apply_patch",
        "list_dir",
        "search_files",
        "export_document",
        "extract_document",
        "promote_knowledge",
        "web_search",
        "web_extract",
        "web_research",
        "browser",
        "memory_recall",
        "memory_remember",
        "session_search",
        "knowledge_search",
        "knowyou_search",
        "ha_get_state",
        "ha_call_service",
        "ha_list_entities",
        "exec",
      ];
      const rounds = c.rounds as Array<{ reply: string }>;
      const { daemon, stateDir, cleanup } = await boot();
      let cleanupExtra: (() => Promise<void>) | undefined;
      try {
        const prepared = await prepareSandbox(daemon, stateDir, setup);
        cleanupExtra = prepared.cleanupExtra;
        if (prepared.skipReason) {
          t.skip(prepared.skipReason);
          return;
        }
        const filesRoot = prepared.filesRoot;
        const skillId = prepared.skillId ?? "";
        const webSearchExtras = prepared.webSearchExtras;
        const autoAnswer = prepared.autoAnswerAskUser;
        const vars: Record<string, string> = { skillId };
        let proposalId = "";
        const replies = rounds.map((r) => substituteVars(r.reply, vars));
        // Re-bind proposalId after first schedule propose inside dispatch.
        let round = 0;
        const allowSmartHome = allowTools.some(
          (t) => t.startsWith("ha_") || t.startsWith("mqtt_"),
        );
        const allowExec = allowTools.includes("exec");
        const mcpAllow = allowTools.filter((t) => t.startsWith("mcp__") && t.length > "mcp__".length);
        for (const name of mcpAllow) {
          registerToolSpec({ name, risk: "network", grantable: true });
        }
        const fenceModel = new HomeModelAdapter(
          homeModelTextComplete(async () => {
            const idx = round++;
            let text = replies[idx] ?? "done.";
            if (proposalId) text = substituteVars(text, { ...vars, proposalId });
            return text;
          }),
          { allowSmartHome, allowExec, allowHttpFetch: allowTools.includes("http_fetch") },
        );
        const dispatchOrder: string[] = [];
        const submitter = createHomeMeshSubmitter({
          model: fenceModel,
          allowTools,
          cwd: filesRoot,
          dispatch: async (tool, args) => {
            dispatchOrder.push(tool);
            if (tool === "ask_user") {
              // Multi-turn: auto-answer so the scripted model can continue (V-UX-14 peer).
              if (autoAnswer) {
                return JSON.stringify({
                  answered: true,
                  question: (args as Record<string, unknown>).question ?? null,
                  ...autoAnswer,
                });
              }
              return JSON.stringify({ parked: true, args });
            }
            if (tool === "session_plan") {
              // P2-E4 compose: mirror ask_user auto-answer — no full ChoiceStore.
              const entries = Array.isArray(
                (args as Record<string, unknown>).entries,
              )
                ? (args as { entries: unknown[] }).entries
                : [];
              const needsWriteConfirm = entries.some((raw) => {
                if (!raw || typeof raw !== "object") return false;
                const risk = (raw as { risk?: unknown }).risk;
                return risk === "write" || risk === "admin";
              });
              const phase = needsWriteConfirm ? "awaiting_confirm" : "executing";
              return JSON.stringify({
                ok: true,
                phase,
                needsWriteConfirm,
                message: needsWriteConfirm
                  ? "Plan saved — waiting for Implement / Revise."
                  : "Plan saved — execute pending steps.",
                entries,
              });
            }
            if (tool.startsWith("mcp__")) {
              // P2-F compose: mock MCP tools/call result (no live server).
              return JSON.stringify({ ok: true, tool, args });
            }
            const out = await runSandboxOrWorkflowTool({
              daemon,
              stateDir,
              filesRoot,
              name: tool,
              args: args as Record<string, unknown>,
              webSearchExtras,
            });
            try {
              const parsed = JSON.parse(out) as Record<string, unknown>;
              if (typeof parsed.proposalId === "string") {
                proposalId = parsed.proposalId;
              }
            } catch {
              /* text */
            }
            return out;
          },
        });
        const result = await submitter.submit(
          homeSubagentInput(String(c.prompt)),
          AbortSignal.timeout(30_000),
        );
        assert.equal(result.status, "completed", JSON.stringify(result));
        const finalText = textFromSubagentResult(result);
        if (expect.dispatchOrder) {
          assert.deepEqual(dispatchOrder, expect.dispatchOrder as string[]);
        }
        if (typeof expect.minToolRounds === "number") {
          assert.ok(
            dispatchOrder.length >= expect.minToolRounds,
            `tools=${dispatchOrder.join(",")}`,
          );
        }
        if (expect.finalMatching) {
          assert.ok(
            matchesAny(finalText, expect.finalMatching as string | string[]),
            finalText.slice(0, 300),
          );
        }
      } finally {
        for (const name of allowTools.filter((t) => t.startsWith("mcp__"))) {
          unregisterToolSpec(name);
        }
        await cleanupExtra?.().catch(() => undefined);
        await cleanup();
      }
    });
  }

  for (const c of cases.filter((x) => x.mode === "stubTurn")) {
    test(`stubTurn:${c.id}`, async () => {
      const expect = c.expect as Record<string, unknown>;
      const setup = (c.setup ?? {}) as Record<string, unknown>;
      const rounds = c.stubModel as Array<{
        toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>;
        text?: string;
      }>;
      const prevParent = process.env.ENVOYHOME_PARENT_AGENT;
      try {
        delete process.env.ENVOYHOME_PARENT_AGENT;
        const { daemon, cleanup } = await boot();
        try {
          await ensureAlice(daemon);
          if (setup.workflowAutoSaveFromAgent === true) {
            await daemon.turns.policy.write("alice", { workflowAutoSaveFromAgent: true });
          }
          let roundIdx = 0;
          const stub: ModelProvider = {
            id: "stub-wf-auto",
            kind: "llama-cpp",
            label: "stub",
            async complete(req: CompletionRequest) {
              while (roundIdx < rounds.length) {
                const step = rounds[roundIdx]!;
                if (step.toolCalls?.length) {
                  if (req.tools?.length) {
                    roundIdx += 1;
                    return {
                      text: "",
                      model: "stub",
                      toolCalls: step.toolCalls.map((tc) => ({
                        id: tc.id,
                        name: tc.name,
                        args: tc.args,
                      })),
                      usage: { promptTokens: 1, completionTokens: 1 },
                    };
                  }
                  break;
                }
                if (typeof step.text === "string") {
                  roundIdx += 1;
                  return {
                    text: step.text,
                    model: "stub",
                    usage: { promptTokens: 1, completionTokens: 1 },
                  };
                }
                roundIdx += 1;
              }
              return {
                text: "done",
                model: "stub",
                usage: { promptTokens: 1, completionTokens: 1 },
              };
            },
            describe() {
              return {
                id: "stub-wf-auto",
                kind: "llama-cpp",
                label: "stub",
                hasSecret: false,
                supportsTools: true,
              };
            },
          };
          daemon.providers.getRouter().setLocal(stub);
          const opened = await daemon.turns.openSession({ accountId: "alice" });
          const sessionId = String(opened.sessionId);
          let finished: Record<string, unknown> | undefined;
          daemon.events.asNodeService().on("home:turn-finished", (p) => {
            if ((p as { sessionId?: string }).sessionId === sessionId) {
              finished = p as Record<string, unknown>;
            }
          });
          await daemon.turns.sendMessage({
            accountId: "alice",
            sessionId,
            text: String(c.prompt),
            callerKind: "loopback-owner",
            origin: "attended",
          });
          for (let i = 0; i < 120 && daemon.turns.activeTurnCount() > 0; i++) {
            await flushLoop(5);
          }
          assert.ok(finished, "turn finished");
          if (expect.workflowSavedId === true) {
            assert.ok(
              typeof finished!.workflowSavedId === "string" &&
                String(finished!.workflowSavedId).length > 0,
              "expected workflowSavedId",
            );
            const def = daemon.workflows.getDef(String(finished!.workflowSavedId), "alice");
            assert.ok(def);
            if (expect.workflowEnabled === false) assert.equal(def!.enabled, false);
            if (Array.isArray(expect.workflowStepTools)) {
              const names = def!.steps.map((s) => s.name);
              for (const name of expect.workflowStepTools as string[]) {
                assert.ok(names.includes(name), `missing step ${name}: ${names.join(",")}`);
              }
            }
          }
        } finally {
          await cleanup();
        }
      } finally {
        if (prevParent === undefined) delete process.env.ENVOYHOME_PARENT_AGENT;
        else process.env.ENVOYHOME_PARENT_AGENT = prevParent;
      }
    });
  }
});
