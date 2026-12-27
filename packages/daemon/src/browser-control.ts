// Built-in browser control — Design §9.5g / V-OUT-8 + §9.5g.1 / V-OUT-9/10 + §9.5g.2 / V-OUT-11…15 + §9.5g.3 / V-OUT-16…19 + §9.5i / V-OUT-20…24 + P2-J / V-OUT-25…27.

import { mkdir, open, readFile, writeFile, unlink, stat, rename, readdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { HomePaths } from "./home-paths.js";
import {
  tryAcquireBrowserGate,
  releaseBrowserGate,
} from "./web-search-browser.js";
import {
  applyReadinessOverride,
  isHeadlessEngineReady,
  isManagedEngineChoice,
  probeEngineReadiness,
  resolveManagedEngine,
  type ManagedEngineChoice,
  type EffectiveManagedEngine,
} from "./engine-auto.js";
import {
  OasisBrowserPage,
  asOasisSession,
  collectOasisDraggableElements,
  collectOasisFormExtras,
  type OasisObservationAperture,
  mergeOasisDraggableElements,
  mergeOasisFormExtras,
  oasisInstallHint,
  oasisPdfPresetOptions,
  isOasisPdfPreset,
  OASIS_PDF_DECK_DEFAULTS,
  isSensitiveSnapshotInput,
  probeOasisRuntime,
  redactSensitiveSketch,
  searchOasisSceneNodes,
  spatialSnapshotToElements,
} from "./browser-oasis.js";
import {
  cookieDomains,
  mergeOasisCookieRecords,
  parseBrowserCookies,
  type ParseBrowserCookiesResult,
} from "./browser-cookie-import.js";
import {
  WEB_SESSION_PRESETS,
  buildWebSessionInfos,
  normalizeWebSessionDomains,
  type WebSessionInfo,
  type WebSessionSite,
} from "./web-session-sites.js";
import {
  assertBrowserNavigateUrl,
  assertBrowserNetworkUrl,
  createOasisRequestPolicy,
} from "./browser-request-policy.js";
export { assertBrowserNavigateUrl, assertBrowserNetworkUrl } from "./browser-request-policy.js";
import { assertHandoffOpenUrl } from "./outbound-url.js";
import {
  resolveSandboxPath,
  safeJoin,
  type WorkspaceMode,
  type WorkspaceMountRef,
} from "./fs-jail.js";
import { CHAT_MEDIA_MAX_BYTES } from "./chat-media.js";
import { DOCUMENT_EXPORT_MAX_OUTPUT_BYTES } from "./document-export.js";
import { comparePngFiles } from "./browser-visual-diff.js";
import { applyHarnessOasisEnvForBrowserEnabled, loadOasisBrowserSdk } from "./harness-oasis-bridge.js";
import {
  BROWSER_FORM_FILE_MAX_COUNT,
  deriveBrowserFormFields,
  detectPaymentWall,
  isAllowedBrowserFormFileExt,
  isAllowedBrowserFormFileMime,
  isDeniedBrowserFormFileMagic,
  isPaymentFieldElement,
  matchesBrowserFormFileAccept,
  mimeFromBrowserFormFileName,
  parseBrowserFormFilePaths,
  type BrowserFormField,
} from "./browser-form.js";

/** Optional R3 workspace mounts for form file apply (§9.5g.3 / P2-J). */
export type BrowserWorkspaceMountResolver = (
  accountId: string,
) => Promise<WorkspaceMountRef[]>;

export { assertHandoffOpenUrl } from "./outbound-url.js";
export {
  deriveBrowserFormFields,
  detectPaymentWall,
  isAllowedBrowserFormFileExt,
  isAllowedBrowserFormFileMime,
  isDeniedBrowserFormFileMagic,
  isPaymentFieldElement,
  matchesBrowserFormFileAccept,
  mimeFromBrowserFormFileName,
  parseBrowserFormFilePaths,
  BROWSER_FORM_FIELD_CAP,
  BROWSER_FORM_FILE_EXT_ALLOW,
  BROWSER_FORM_FILE_EXT_MIME,
  BROWSER_FORM_FILE_MAX_COUNT,
  BROWSER_FORM_FILE_MIME_ALLOW,
  type BrowserFormField,
  type BrowserFormFieldKind,
} from "./browser-form.js";

export const BROWSER_CONTROL_ACTION_TIMEOUT_MS = 30_000;
export const BROWSER_CONTROL_MAX_CHARS = 40_000;
export const BROWSER_CONTROL_IDLE_MS = 5 * 60_000;
/** Max screenshot file size written under output/browser/ (Design §9.5g). */
export const BROWSER_CONTROL_SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;
/** Design §9.5g.2 — `wait` ms cap. */
export const BROWSER_CONTROL_WAIT_MS_CAP = 15_000;
export const BROWSER_CONTROL_SNAPSHOT_ELEMENT_CAP = 150;
export const BROWSER_CONTROL_WAIT_RETRIES = 3;
export const BROWSER_CONTROL_VERIFY_TEXT_CHARS = 1_200;
export const DEFAULT_PERSONAL_CDP = "http://127.0.0.1:9222";
const REMOTE_TOKEN_FILE = "browser_remote_cdp_token.secret";

const COMPACT_ELEMENT_OMIT = new Set([
  "overlaps",
  "childrenHandles",
  "nestedFrame",
  "rect",
  "logicalIndex",
  "paintIndex",
  "parentHandle",
  "role",
  "tag",
]);

function compactSnapshotElement(el: Record<string, unknown>, scrollX: number, scrollY: number) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(el)) {
    if (COMPACT_ELEMENT_OMIT.has(key)) continue;
    if (key === "text" && value === el.name) continue;
    out[key] = value;
  }
  const rect = el.cssRect as { x: number; y: number; w: number; h: number } | undefined;
  if (rect) {
    out.viewportRect = {
      x: rect.x - scrollX,
      y: rect.y - scrollY,
      w: rect.w,
      h: rect.h,
    };
  }
  return out;
}

export type BrowserProfile = "managed" | "personal" | "remote";

export type BrowserControlAction =
  | "doctor"
  | "status"
  | "start"
  | "stop"
  | "tabs"
  | "open"
  | "focus"
  | "close"
  | "navigate"
  | "back"
  | "forward"
  | "reload"
  | "snapshot"
  | "find"
  | "diff"
  | "resolve"
  | "scroll"
  | "screenshot"
  | "screenshot_diff"
  | "eval"
  | "html"
  | "print"
  | "downloads"
  | "act"
  | "fill"
  | "text"
  | "stroke"
  | "stroke_batch"
  | "wait"
  | "press"
  | "propose_form"
  | "apply_form"
  | "propose_handoff";

export type BrowserVerifyMode = "none" | "text" | "screenshot";
export type BrowserBlockedKind = "captcha" | "login_wall" | "challenge" | "payment";

const ACTIONS = new Set<BrowserControlAction>([
  "doctor",
  "status",
  "start",
  "stop",
  "tabs",
  "open",
  "focus",
  "close",
  "navigate",
  "back",
  "forward",
  "reload",
  "snapshot",
  "find",
  "diff",
  "resolve",
  "scroll",
  "screenshot",
  "screenshot_diff",
  "eval",
  "html",
  "print",
  "downloads",
  "act",
  "fill",
  "text",
  "stroke",
  "stroke_batch",
  "wait",
  "press",
  "propose_form",
  "apply_form",
  "propose_handoff",
]);

const PRESS_KEYS = new Set([
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Space",
]);

const PRESS_MODIFIER_ALIASES: Record<string, string> = {
  control: "Control",
  ctrl: "Control",
  meta: "Meta",
  cmd: "Meta",
  command: "Meta",
  alt: "Alt",
  option: "Alt",
  shift: "Shift",
};

function isAllowedPressKey(key: string): boolean {
  return (
    PRESS_KEYS.has(key) ||
    key.length === 1 ||
    /^F(?:[1-9]|1[0-2])$/.test(key)
  );
}

function parsePressChord(
  keyInput: string,
  modifiersInput: unknown,
): { key: string; chord: string; modifiers: string[]; repeat: number } {
  let key = keyInput === " " ? "Space" : keyInput.trim();
  const modifiers: string[] = [];
  const addModifier = (raw: string) => {
    const normalized = PRESS_MODIFIER_ALIASES[raw.trim().toLowerCase()];
    if (!normalized) {
      throw Object.assign(
        new Error(`envoyhome.bad_params: unknown press modifier: ${raw}`),
        { code: "bad_params" },
      );
    }
    if (!modifiers.includes(normalized)) modifiers.push(normalized);
  };
  if (key !== "+" && key.includes("+")) {
    const parts = key.split("+");
    key = String(parts.pop() ?? "").trim();
    for (const part of parts) {
      if (part.trim()) addModifier(part);
    }
  }
  if (modifiersInput !== undefined) {
    if (!Array.isArray(modifiersInput)) {
      throw Object.assign(new Error("envoyhome.bad_params: press modifiers must be an array"), {
        code: "bad_params",
      });
    }
    for (const item of modifiersInput) {
      if (typeof item !== "string") {
        throw Object.assign(new Error("envoyhome.bad_params: press modifiers must be strings"), {
          code: "bad_params",
        });
      }
      addModifier(item);
    }
  }
  if (!key || !isAllowedPressKey(key)) {
    throw Object.assign(
      new Error("envoyhome.bad_params: press key must be a named key, single printable character, F1-F12, or a chord"),
      { code: "bad_params" },
    );
  }
  const sendKey = key === "Space" ? " " : key;
  return {
    key,
    chord: [...modifiers, sendKey].join("+"),
    modifiers,
    repeat: 1,
  };
}

const PROFILES = new Set<BrowserProfile>(["managed", "personal", "remote"]);

/** Effective managed engine after Stage E resolve (personal/remote ignore). */
export type ManagedBrowserEngine = "oasis";

export type { ManagedEngineChoice };

export type BrowserControlConfigFile = {
  enabled: boolean;
  unattendedEnabled: boolean;
  defaultProfile: BrowserProfile;
  managedEngine: ManagedEngineChoice;
  personal: { enabled: boolean; cdpEndpoint: string };
  remote: { enabled: boolean; cdpUrl: string };
  elevatedAcknowledgedAt: string | null;
  updatedAt: string;
};

export type WebSessionTestResult = {
  ok: boolean;
  status: "likely_signed_in" | "login_wall" | "blocked" | "unavailable" | "error";
  finalUrl?: string;
  title?: string;
  blocked?: string;
  message?: string;
};

export type BrowserCookieImportResult = {
  imported: number;
  skipped: number;
  total: number;
  domains: string[];
  source: ParseBrowserCookiesResult["source"];
};

export type BrowserControlPublicConfig = {
  enabled: boolean;
  unattendedEnabled: boolean;
  ready: boolean;
  managedEngine: ManagedEngineChoice;
  /** Resolved managed engine when available; omitted if neither ready under auto. */
  effectiveManagedEngine?: EffectiveManagedEngine;
  oasisRuntime?: "ready" | "missing";
  oasisInstallHint?: string;
  defaultProfile: BrowserProfile;
  personalEnabled: boolean;
  personalCdpEndpoint: string;
  personalReady: boolean;
  remoteEnabled: boolean;
  remoteCdpUrl: string;
  hasRemoteToken: boolean;
  remoteReady: boolean;
  elevatedAcknowledged: boolean;
  unavailableReason?: string;
  updatedAt?: string;
  managedCookieCount?: number;
  managedCookieDomains?: string[];
  cookieImport?: BrowserCookieImportResult;
  cookieCleared?: boolean;
  /** Site-centric view of the account's managed profile cookies (only when accountId given). */
  webSessions?: WebSessionInfo[];
  /** One-shot result of webSessionTestId on a setConfig call. */
  webSessionTest?: WebSessionTestResult;
};

type PageLike = {
  /** Set only by the Oasis managed page adapter. */
  oasis?: true;
  goto(url: string, opts?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  goBack?(): Promise<unknown>;
  goForward?(): Promise<unknown>;
  reload?(): Promise<unknown>;
  url(): string;
  title(): Promise<string>;
  content(): Promise<string>;
  innerText(selector: string): Promise<string>;
  /** Optional request route for SSRF on redirects/subresources. */
  route?(
    pattern: string,
    handler: (route: {
      request(): { url(): string };
      continue(): Promise<void>;
      abort(reason?: string): Promise<void>;
    }) => Promise<void> | void,
  ): Promise<void>;
  locator(selector: string): {
    count(): Promise<number>;
    nth(i: number): {
      click(opts?: { timeout?: number }): Promise<void>;
      fill(text: string, opts?: { timeout?: number }): Promise<void>;
      selectOption(value: string | string[]): Promise<unknown>;
      /** Set file input paths (§9.5g.3 / P2-J). */
      setInputFiles?(
        files: string | string[],
        opts?: { timeout?: number },
      ): Promise<void>;
      dragTo(target: { click(): Promise<void> }): Promise<void>;
      evaluate<T>(fn: (el: Element) => T): Promise<T>;
      screenshot(opts: { path: string; type?: string }): Promise<Buffer>;
    };
  };
  evaluate<T>(fn: (() => T | Promise<T>) | ((arg: unknown) => T | Promise<T>), arg?: unknown): Promise<T>;
  screenshot(opts: { path: string; fullPage?: boolean; type?: string }): Promise<Buffer>;
  waitForLoadState?(state: string, opts?: { timeout?: number }): Promise<void>;
  waitForSelector?(selector: string, opts?: { timeout?: number }): Promise<unknown>;
  waitForScript?(expression: string, opts?: { timeout?: number }): Promise<unknown>;
  evaluateExpression?(expression: string): Promise<unknown>;
  waitForTimeout?(ms: number): Promise<void>;
  keyboard?: { press(key: string): Promise<void> };
  close(): Promise<void>;
};

type BrowserSession = {
  profile: BrowserProfile;
  /** When true, stop must not kill the attached Chrome process — only disconnect. */
  attachOnly: boolean;
  browser: { close(): Promise<void> };
  context: {
    newPage(): Promise<PageLike>;
    close(): Promise<void>;
  };
  tabs: Map<string, PageLike>;
  /** Per-tab monotonic snapshot id (Design §9.5g.2). */
  snapshotByTab: Map<string, string>;
  /** Last stamped elements per tab (for §9.5g.3 form derive / apply). */
  elementsByTab: Map<string, Array<Record<string, unknown>>>;
  snapshotSeq: number;
  focusedId: string | null;
  lastUsedAt: number;
  /** Stage C — which managed engine opened this session (engine switch must recreate). */
  managedEngine?: ManagedBrowserEngine;
  /** Oasis managed engine page (SDK-backed); present only for managedEngine "oasis". */
  oasisPage?: OasisBrowserPage;
};

/** Test inject — create a page without launching a browser. */
export type BrowserPageFactory = () => Promise<PageLike>;

/** Test inject — simulate CDP connect. */
export type BrowserCdpConnect = (endpoint: string) => Promise<{
  browser: { close(): Promise<void>; contexts(): Array<{ pages(): PageLike[]; newPage(): Promise<PageLike> }> };
}>;

function defaultConfig(): BrowserControlConfigFile {
  return {
    enabled: false,
    unattendedEnabled: false,
    defaultProfile: "managed",
    managedEngine: "auto",
    personal: { enabled: false, cdpEndpoint: DEFAULT_PERSONAL_CDP },
    remote: { enabled: false, cdpUrl: "" },
    elevatedAcknowledgedAt: null,
    updatedAt: new Date(0).toISOString(),
  };
}

function isProfile(v: unknown): v is BrowserProfile {
  return typeof v === "string" && PROFILES.has(v as BrowserProfile);
}

export function isElevatedProfile(p: BrowserProfile): boolean {
  return p === "personal" || p === "remote";
}

/**
 * Design §7.4 / §9.5g — unattended (incl. schedule agentTurn) never defaults to elevated.
 * V-CRON-12: schedule fire path MUST use this so personal/remote are not the silent default.
 */
export function browserDefaultProfileForOrigin(
  origin: "attended" | "unattended",
  configuredDefault?: string | null,
): BrowserProfile {
  if (origin === "unattended") return "managed";
  if (configuredDefault === "personal" || configuredDefault === "remote" || configuredDefault === "managed") {
    return configuredDefault;
  }
  return "managed";
}

/** Personal CDP must be loopback-only. */
export function assertPersonalCdpEndpoint(raw: string): URL {
  let url: URL;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw Object.assign(new Error("envoyhome.bad_params: invalid personal CDP endpoint"), {
      code: "bad_params",
    });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw Object.assign(new Error("envoyhome.unsafe: personal CDP must be http(s)/ws(s)"), {
      code: "unsafe",
    });
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw Object.assign(
      new Error("envoyhome.unsafe: personal CDP endpoint must be loopback"),
      { code: "unsafe" },
    );
  }
  return url;
}

/** Remote CDP URL — Owner-typed; refuse metadata/link-local; no credentials-in-URL. */
export function assertRemoteCdpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw Object.assign(new Error("envoyhome.bad_params: invalid remote CDP URL"), {
      code: "bad_params",
    });
  }
  if (
    url.protocol !== "http:" &&
    url.protocol !== "https:" &&
    url.protocol !== "ws:" &&
    url.protocol !== "wss:"
  ) {
    throw Object.assign(new Error("envoyhome.unsafe: remote CDP must be http(s)/ws(s)"), {
      code: "unsafe",
    });
  }
  // Owner may target LAN Browserless; still refuse cloud metadata + link-local.
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "metadata.google.internal" || host === "169.254.169.254") {
    throw Object.assign(new Error("envoyhome.unsafe: remote CDP host refused"), {
      code: "unsafe",
    });
  }
  const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 169 && b === 254) {
      throw Object.assign(new Error("envoyhome.unsafe: remote CDP host refused"), {
        code: "unsafe",
      });
    }
  }
  return url;
}

const SSRF_GUARDED_PAGES = new WeakSet<object>();

/** Install a request route that aborts SSRF-unsafe requests (incl. redirects). Idempotent per page. */
export async function installBrowserSsrfGuard(page: PageLike): Promise<void> {
  if (typeof page.route !== "function") return;
  if (SSRF_GUARDED_PAGES.has(page as object)) return;
  SSRF_GUARDED_PAGES.add(page as object);
  await page.route("**/*", async (route) => {
    try {
      assertBrowserNetworkUrl(route.request().url());
      await route.continue();
    } catch {
      await route.abort("blockedbyclient");
    }
  });
}

function clampMaxChars(raw: unknown): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n <= 0) return BROWSER_CONTROL_MAX_CHARS;
  return Math.min(BROWSER_CONTROL_MAX_CHARS, Math.floor(n));
}

function isAction(v: unknown): v is BrowserControlAction {
  return typeof v === "string" && ACTIONS.has(v as BrowserControlAction);
}

function parseVerifyMode(
  raw: unknown,
  origin: "attended" | "unattended",
): BrowserVerifyMode {
  if (raw === "none" || raw === "text" || raw === "screenshot") return raw;
  return origin === "unattended" ? "none" : "text";
}

/**
 * Design §9.5g.2 — honest wall/challenge refuse (never solve).
 *
 * `mode: "act"` — fail-closed only on strong captcha/challenge signals (URL/title/body
 * captcha markers, Cloudflare interstitial). Generic “Sign in” footer copy MUST NOT
 * block act on normal sites.
 * `mode: "advisory"` (navigate/snapshot) — also flag login-path URLs and strong
 * login-required title/body phrases as `login_wall` (warn; snapshot still returned).
 */
export function detectBrowserBlocked(input: {
  url: string;
  title?: string;
  textSample?: string;
  mode?: "act" | "advisory";
}): { blocked: BrowserBlockedKind; message: string } | null {
  const mode = input.mode ?? "advisory";
  const url = (input.url || "").toLowerCase();
  const title = (input.title || "").toLowerCase();
  const text = (input.textSample || "").toLowerCase();
  const head = `${url}\n${title}`;
  const blob = `${head}\n${text}`;

  if (
    /recaptcha|hcaptcha|cf-turnstile|captcha|challenge-platform|geo\.captcha|arkose/i.test(
      blob,
    )
  ) {
    return {
      blocked: "captcha",
      message:
        "CAPTCHA / bot challenge detected — hand off to Owner; Home will not solve it.",
    };
  }
  if (
    /cloudflare|attention required|just a moment|access denied|bot detection/i.test(blob)
  ) {
    return {
      blocked: "challenge",
      message:
        "Interstitial challenge page detected — hand off to Owner; Home will not bypass it.",
    };
  }

  // §9.5i / V-OUT-21 — page-level payment / wallet wall (URL/title/body only).
  // Per-ref payment fields are refused in runAct / runApplyForm via isPaymentFieldElement
  // so a settings page with one card widget does not block typing into other fields.
  if (
    detectPaymentWall({
      url: input.url,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.textSample !== undefined ? { textSample: input.textSample } : {}),
    })
  ) {
    return {
      blocked: "payment",
      message:
        "Payment / wallet wall detected — hand off via propose_handoff (https Open); Home will not fill card data.",
    };
  }

  // Act: stop here — do not treat nav chrome "Sign in" as a hard wall.
  if (mode === "act") return null;

  const loginPath =
    /\/login\b|\/signin\b|\/sign-in\b|\/sso\b|accounts\.google\.com\/v3\/signin|login\.microsoftonline|auth0\.com/i.test(
      url,
    );
  const strongLoginCopy =
    /\b(login required|please sign in|sign in to continue|log in to continue|verify you are human)\b/i.test(
      `${title}\n${text.slice(0, 400)}`,
    );
  if (loginPath || strongLoginCopy) {
    return {
      blocked: "login_wall",
      message:
        "Login wall detected — use an elevated personal/remote profile (Owner ack) or sign in yourself.",
    };
  }
  return null;
}

async function probeCdpEndpoint(endpoint: string): Promise<boolean> {
  try {
    const base = endpoint.replace(/^ws/, "http").replace(/\/$/, "");
    const ctrl = AbortSignal.timeout(1500);
    const res = await fetch(`${base}/json/version`, { signal: ctrl });
    return res.ok;
  } catch {
    return false;
  }
}

export class BrowserControlService {
  /** Tests may explicitly allow loopback fixtures; production stays default-deny. */
  oasisAllowPrivateNetworkForTests = false;

  private cfg: BrowserControlConfigFile = defaultConfig();
  private remoteToken = "";
  private sessions = new Map<string, BrowserSession>();
  /** Injectable for tests. */
  pageFactory: BrowserPageFactory | null = null;
  /** Injectable CDP connect for tests. */
  cdpConnect: BrowserCdpConnect | null = null;
  /** Soft CDP probe override for tests. */
  cdpProbe: ((endpoint: string) => Promise<boolean>) | null = null;
  /**
   * Optional R3 workspace mounts (Design §4.2.1) for `workspace/…` form file paths.
   * Wired by the daemon from AccountStore; tests may inject.
   */
  workspaceMountsFor: BrowserWorkspaceMountResolver | null = null;

  constructor(private readonly paths: HomePaths) {}

  private secretPath(): string {
    return join(this.paths.secretsDir, REMOTE_TOKEN_FILE);
  }

  private managedProfileDir(accountId: string): string {
    return join(this.paths.stateDir, "browser-profiles", accountId, "managed-oasis");
  }

  private webSessionStorePath(): string {
    return join(this.paths.stateDir, "browser-web-sessions.json");
  }

  private async readWebSessionStore(): Promise<Record<string, WebSessionSite[]>> {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(this.webSessionStorePath(), "utf8")) as unknown;
    } catch (err) {
      if (err && typeof err === "object" && (err as { code?: string }).code === "ENOENT") return {};
      throw err;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Record<string, WebSessionSite[]> = {};
    for (const [accountId, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const sites: WebSessionSite[] = [];
      for (const item of value) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const x = item as Record<string, unknown>;
        const id = typeof x.id === "string" ? x.id.trim() : "";
        const label = typeof x.label === "string" ? x.label.trim() : "";
        const domains = normalizeWebSessionDomains(x.domains);
        if (!id || !label || domains.length === 0) continue;
        sites.push({
          id,
          label,
          domains,
          custom: true,
          ...(typeof x.probeUrl === "string" && x.probeUrl ? { probeUrl: x.probeUrl } : {}),
          ...(typeof x.createdAt === "string" ? { createdAt: x.createdAt } : {}),
        });
      }
      out[accountId] = sites;
    }
    return out;
  }

  private async writeWebSessionStore(store: Record<string, WebSessionSite[]>): Promise<void> {
    await mkdir(this.paths.stateDir, { recursive: true });
    await writeFile(this.webSessionStorePath(), `${JSON.stringify(store, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  /** Site preset/custom entries plus cookie match counts (no cookie values returned). */
  async listWebSessions(
    accountId: string,
    cookieRecords: readonly unknown[],
  ): Promise<WebSessionInfo[]> {
    let custom: WebSessionSite[] = [];
    try {
      custom = (await this.readWebSessionStore())[accountId] ?? [];
    } catch {
      // A corrupt optional site registry must not hide built-in presets.
      custom = [];
    }
    return buildWebSessionInfos([...WEB_SESSION_PRESETS, ...custom], cookieRecords);
  }

  private async addWebSession(accountId: string, input: {
    label?: unknown;
    domains?: unknown;
    probeUrl?: unknown;
  }): Promise<WebSessionSite> {
    const label = typeof input.label === "string" ? input.label.trim().slice(0, 80) : "";
    const domains = normalizeWebSessionDomains(input.domains);
    if (!label || domains.length === 0) {
      throw Object.assign(new Error("envoyhome.bad_params: custom site needs a label and at least one domain"), {
        code: "bad_params",
      });
    }
    let probeUrl: string | undefined;
    if (typeof input.probeUrl === "string" && input.probeUrl.trim()) {
      try {
        const u = new URL(input.probeUrl.trim());
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("unsupported protocol");
        probeUrl = u.href;
      } catch {
        throw Object.assign(new Error("envoyhome.bad_params: custom site probeUrl must be an http(s) URL"), {
          code: "bad_params",
        });
      }
    }
    const store = await this.readWebSessionStore();
    const list = store[accountId] ?? [];
    if ([...WEB_SESSION_PRESETS, ...list].some((s) => s.label.toLowerCase() === label.toLowerCase())) {
      throw Object.assign(new Error("envoyhome.bad_params: a web-session site with this label already exists"), {
        code: "bad_params",
      });
    }
    const site: WebSessionSite = {
      id: `custom-${randomUUID().slice(0, 8)}`,
      label,
      domains,
      custom: true,
      createdAt: new Date().toISOString(),
      ...(probeUrl ? { probeUrl } : {}),
    };
    store[accountId] = [...list, site];
    await this.writeWebSessionStore(store);
    return site;
  }

  private async removeWebSession(accountId: string, id: string): Promise<void> {
    const store = await this.readWebSessionStore();
    const list = store[accountId] ?? [];
    const next = list.filter((s) => s.id !== id);
    if (next.length === list.length) {
      throw Object.assign(new Error("envoyhome.bad_params: unknown custom web site"), { code: "bad_params" });
    }
    if (next.length === 0) delete store[accountId];
    else store[accountId] = next;
    await this.writeWebSessionStore(store);
  }

  private validateWebSessionProbeUrl(value: unknown): string | undefined {
    if (typeof value !== "string" || !value.trim()) return undefined;
    try {
      const u = new URL(value.trim());
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("unsupported protocol");
      return u.href;
    } catch {
      throw Object.assign(new Error("envoyhome.bad_params: custom site probeUrl must be an http(s) URL"), {
        code: "bad_params",
      });
    }
  }

  private async editWebSession(accountId: string, input: {
    id?: unknown;
    label?: unknown;
    domains?: unknown;
    probeUrl?: unknown;
  }): Promise<WebSessionSite> {
    const id = typeof input.id === "string" ? input.id.trim() : "";
    const store = await this.readWebSessionStore();
    const list = store[accountId] ?? [];
    const idx = list.findIndex((s) => s.id === id);
    if (!id || idx < 0) {
      throw Object.assign(new Error("envoyhome.bad_params: unknown custom web site"), { code: "bad_params" });
    }
    const current = list[idx]!;
    const label = typeof input.label === "string" ? input.label.trim().slice(0, 80) : current.label;
    const domains = input.domains === undefined ? current.domains : normalizeWebSessionDomains(input.domains);
    if (!label || domains.length === 0) {
      throw Object.assign(new Error("envoyhome.bad_params: custom site needs a label and at least one domain"), {
        code: "bad_params",
      });
    }
    const others = list.filter((_, i) => i !== idx);
    if ([...WEB_SESSION_PRESETS, ...others].some((s) => s.label.toLowerCase() === label.toLowerCase())) {
      throw Object.assign(new Error("envoyhome.bad_params: a web-session site with this label already exists"), {
        code: "bad_params",
      });
    }
    const next: WebSessionSite = { ...current, label, domains };
    if (input.probeUrl !== undefined) {
      const probeUrl = this.validateWebSessionProbeUrl(input.probeUrl);
      if (probeUrl) next.probeUrl = probeUrl;
      else delete next.probeUrl;
    }
    list[idx] = next;
    store[accountId] = list;
    await this.writeWebSessionStore(store);
    return next;
  }

  /** Navigate the managed Oasis profile to the site's probe URL and infer login state. */
  private async testWebSession(accountId: string, siteId: string): Promise<WebSessionTestResult> {
    let site: WebSessionSite | undefined;
    try {
      const store = await this.readWebSessionStore();
      site = [...WEB_SESSION_PRESETS, ...(store[accountId] ?? [])].find((s) => s.id === siteId);
    } catch (err) {
      return { ok: false, status: "error", message: `could not read web-session store: ${String(err)}` };
    }
    if (!site) {
      throw Object.assign(new Error("envoyhome.bad_params: unknown web-session site"), { code: "bad_params" });
    }
    if (!site.probeUrl) {
      throw Object.assign(new Error("envoyhome.bad_params: web-session site has no probeUrl"), { code: "bad_params" });
    }
    try {
      const raw = await this.runTool(
        { action: "navigate", url: site.probeUrl, profile: "managed" },
        { accountId },
      );
      const nav = JSON.parse(raw) as {
        error?: string;
        blocked?: string;
        url?: string;
        title?: string;
        message?: string;
      };
      if (nav.error) {
        return {
          ok: false,
          status: nav.error === "runtime_missing" ? "unavailable" : "error",
          ...(nav.url ? { finalUrl: nav.url } : {}),
          message: nav.message || nav.error,
        };
      }
      if (nav.blocked === "login_wall") {
        return {
          ok: false,
          status: "login_wall",
          blocked: nav.blocked,
          ...(nav.url ? { finalUrl: nav.url } : {}),
          ...(nav.title ? { title: nav.title } : {}),
          ...(nav.message ? { message: nav.message } : {}),
        };
      }
      if (nav.blocked) {
        return {
          ok: false,
          status: "blocked",
          blocked: nav.blocked,
          ...(nav.url ? { finalUrl: nav.url } : {}),
          ...(nav.title ? { title: nav.title } : {}),
          ...(nav.message ? { message: nav.message } : {}),
        };
      }
      return {
        ok: true,
        status: "likely_signed_in",
        ...(nav.url ? { finalUrl: nav.url } : {}),
        ...(nav.title ? { title: nav.title } : {}),
      };
    } catch (err) {
      const error = err as { code?: string; message?: string };
      return {
        ok: false,
        status: error?.code === "tool_unavailable" ? "unavailable" : "error",
        message: error instanceof Error ? error.message : String(err),
      };
    }
  }

  /** Read-only summary for the UI; never returns cookie values. */
  private async readManagedCookieRecords(accountId: string): Promise<unknown[]> {
    try {
      const raw = await readFile(join(this.managedProfileDir(accountId), "cookies.json"), "utf8");
      const data = JSON.parse(raw) as unknown;
      return Array.isArray(data) ? data : [];
    } catch (err) {
      if (err && typeof err === "object" && (err as { code?: string }).code === "ENOENT") return [];
      throw err;
    }
  }

  /**
   * Owner-scoped manual cookie import. Stops the account's managed session first
   * so Oasis flushes its cookie jar; the next browser action reloads the merged
   * persistent profile. Cookie values never enter the result.
   */
  /**
   * Remove the account's managed-Oasis cookie state (including Oasis's archive
   * companion/journal files, not merely cookies.json). Also stops the session.
   */
  async clearManagedCookies(accountId: string): Promise<boolean> {
    if (!accountId || /[\\/]|\.\./.test(accountId)) {
      throw Object.assign(new Error("envoyhome.bad_params: accountId required to clear cookies"), {
        code: "bad_params",
      });
    }
    await this.stopSession(accountId, "managed");
    const profileDir = this.managedProfileDir(accountId);
    let names: string[] = [];
    try {
      names = await readdir(profileDir);
    } catch (err) {
      if (err && typeof err === "object" && (err as { code?: string }).code === "ENOENT") return false;
      throw err;
    }
    let cleared = false;
    for (const name of names) {
      if (name === "cookies.json" || name.startsWith("cookies.json.")) {
        await rm(join(profileDir, name), { recursive: true, force: true });
        cleared = true;
      }
    }
    return cleared;
  }

  /**
   * Read all cookies from the already-configured personal/remote Chrome CDP
   * endpoint (Chrome is only the cookie source) and merge them into managed Oasis.
   */
  async importCookiesFromChrome(
    accountId: string,
    domains?: string[],
  ): Promise<BrowserCookieImportResult> {
    if (!this.cfg.elevatedAcknowledgedAt) {
      throw Object.assign(
        new Error("envoyhome.bad_params: acknowledge elevated browser risk before Chrome cookie import"),
        { code: "bad_params" },
      );
    }
    let endpoint: string;
    if (this.cfg.personal.enabled) {
      endpoint = assertPersonalCdpEndpoint(this.cfg.personal.cdpEndpoint || DEFAULT_PERSONAL_CDP).href;
    } else if (this.cfg.remote.enabled && this.cfg.remote.cdpUrl) {
      endpoint = this.buildRemoteEndpoint();
    } else {
      throw Object.assign(
        new Error("envoyhome.bad_params: enable personal Chrome CDP (or remote CDP) before importing Chrome cookies"),
        { code: "bad_params" },
      );
    }
    try {
      const { readChromeCookies } = await import("./browser-cdp.js");
      const cookies = await readChromeCookies(endpoint);
      return await this.importManagedCookies(accountId, JSON.stringify(cookies), domains);
    } catch (err) {
      if (err && typeof err === "object" && (err as { code?: string }).code === "bad_params") throw err;
      throw Object.assign(
        new Error(`envoyhome.tool_unavailable: Chrome CDP cookie import failed: ${
          err instanceof Error ? err.message : String(err)
        }`),
        { code: "tool_unavailable" },
      );
    }
  }

  async importManagedCookies(
    accountId: string,
    cookiesText: string,
    domains?: string[],
  ): Promise<BrowserCookieImportResult> {
    if (!accountId || /[\\/]|\.\./.test(accountId)) {
      throw Object.assign(new Error("envoyhome.bad_params: accountId required for cookie import"), {
        code: "bad_params",
      });
    }
    const parsed = parseBrowserCookies(cookiesText, { ...(domains ? { domains } : {}) });
    if (parsed.cookies.length === 0) {
      throw Object.assign(
        new Error("envoyhome.bad_params: no valid, unexpired cookies matched the import"),
        { code: "bad_params" },
      );
    }
    await this.stopSession(accountId, "managed");
    const profileDir = this.managedProfileDir(accountId);
    await mkdir(profileDir, { recursive: true });
    const cookieFile = join(profileDir, "cookies.json");
    let existing: unknown[] = [];
    try {
      const raw = await readFile(cookieFile, "utf8");
      const data = JSON.parse(raw) as unknown;
      if (!Array.isArray(data)) throw new Error("cookies.json is not an array");
      existing = data;
    } catch (err) {
      if (!(err && typeof err === "object" && (err as { code?: string }).code === "ENOENT")) {
        throw Object.assign(
          new Error(`envoyhome.bad_params: existing managed cookies.json is invalid: ${
            err instanceof Error ? err.message : String(err)
          }`),
          { code: "bad_params" },
        );
      }
    }
    const merged = mergeOasisCookieRecords(existing, parsed.cookies);
    const tmp = `${cookieFile}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(merged, null, 2)}
`, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, cookieFile);
    return {
      imported: parsed.cookies.length,
      skipped: parsed.skipped,
      total: merged.length,
      domains: cookieDomains(merged),
      source: parsed.source,
    };
  }

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(
        await readFile(this.paths.browserControlJson, "utf8"),
      ) as Record<string, unknown>;
      const personalRaw =
        raw.personal && typeof raw.personal === "object"
          ? (raw.personal as Record<string, unknown>)
          : {};
      const remoteRaw =
        raw.remote && typeof raw.remote === "object"
          ? (raw.remote as Record<string, unknown>)
          : {};
      const defaultProfile = isProfile(raw.defaultProfile) ? raw.defaultProfile : "managed";
      this.cfg = {
        enabled: raw.enabled === true,
        unattendedEnabled: raw.unattendedEnabled === true,
        defaultProfile,
        managedEngine: isManagedEngineChoice(raw.managedEngine)
          ? raw.managedEngine
          : "auto",
        personal: {
          enabled: personalRaw.enabled === true,
          cdpEndpoint:
            typeof personalRaw.cdpEndpoint === "string" && personalRaw.cdpEndpoint.trim()
              ? personalRaw.cdpEndpoint.trim()
              : DEFAULT_PERSONAL_CDP,
        },
        remote: {
          enabled: remoteRaw.enabled === true,
          cdpUrl: typeof remoteRaw.cdpUrl === "string" ? remoteRaw.cdpUrl.trim() : "",
        },
        elevatedAcknowledgedAt:
          typeof raw.elevatedAcknowledgedAt === "string" && raw.elevatedAcknowledgedAt
            ? raw.elevatedAcknowledgedAt
            : null,
        updatedAt:
          typeof raw.updatedAt === "string" && raw.updatedAt
            ? raw.updatedAt
            : new Date(0).toISOString(),
      };
    } catch {
      this.cfg = defaultConfig();
    }
    try {
      this.remoteToken = (await readFile(this.secretPath(), "utf8")).trim();
    } catch {
      this.remoteToken = "";
    }
    if (this.cfg.enabled) {
      applyHarnessOasisEnvForBrowserEnabled();
    }
  }

  readyInfo(): { ok: boolean; reason?: string } {
    if (!this.cfg.enabled) {
      return {
        ok: false,
        reason: "Browser control is disabled under Connections → Browser",
      };
    }
    return { ok: true };
  }

  private managedUnavailableReason(
    _choice: ManagedEngineChoice,
    oasisHint: string = oasisInstallHint(),
  ): string {
    // Oasis is the only managed browser engine now.
    return `Managed browser needs Oasis on the daemon host — ${oasisHint}`;
  }

  unattendedAllowed(): boolean {
    return this.cfg.unattendedEnabled === true;
  }

  resolveProfile(args: Record<string, unknown>): BrowserProfile {
    if (isProfile(args.profile)) return args.profile;
    return this.cfg.defaultProfile;
  }

  private async persistConfig(): Promise<void> {
    await mkdir(this.paths.stateDir, { recursive: true });
    await writeFile(
      this.paths.browserControlJson,
      `${JSON.stringify(
        {
          enabled: this.cfg.enabled,
          unattendedEnabled: this.cfg.unattendedEnabled,
          defaultProfile: this.cfg.defaultProfile,
          managedEngine: this.cfg.managedEngine,
          personal: this.cfg.personal,
          remote: {
            enabled: this.cfg.remote.enabled,
            cdpUrl: this.cfg.remote.cdpUrl,
          },
          elevatedAcknowledgedAt: this.cfg.elevatedAcknowledgedAt,
          updatedAt: this.cfg.updatedAt,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  }

  async getPublicConfig(accountId?: string): Promise<BrowserControlPublicConfig> {
    const oasis = await probeOasisRuntime();
    const readyInfo = this.readyInfo();
    const elevatedAck = !!this.cfg.elevatedAcknowledgedAt;
    const personalEndpoint = this.cfg.personal.cdpEndpoint || DEFAULT_PERSONAL_CDP;
    let personalReady = false;
    if (
      readyInfo.ok &&
      this.cfg.personal.enabled &&
      elevatedAck
    ) {
      const probe = this.cdpProbe ?? probeCdpEndpoint;
      personalReady = await probe(personalEndpoint);
    }
    let remoteReady = false;
    if (readyInfo.ok && this.cfg.remote.enabled && elevatedAck && this.cfg.remote.cdpUrl) {
      const probe = this.cdpProbe ?? probeCdpEndpoint;
      remoteReady = await probe(this.buildRemoteEndpoint());
    }
    const defaultProfile = this.cfg.defaultProfile;
    const readiness = applyReadinessOverride({
      oasisReady: oasis.status === "ready",
    });
    const effectiveManaged = resolveManagedEngine(this.cfg.managedEngine, readiness);
    // Forced engine with binary missing must not report ready (V-OUT-34).
    const managedReady = isHeadlessEngineReady(effectiveManaged, readiness);
    let ready = false;
    if (readyInfo.ok) {
      if (defaultProfile === "managed") ready = managedReady;
      else if (defaultProfile === "personal") ready = personalReady;
      else ready = remoteReady;
    }
    const out: BrowserControlPublicConfig = {
      enabled: this.cfg.enabled,
      unattendedEnabled: this.cfg.unattendedEnabled,
      ready,
      managedEngine: this.cfg.managedEngine,
      ...(effectiveManaged ? { effectiveManagedEngine: effectiveManaged } : {}),
      oasisRuntime: readiness.oasisReady === true ? "ready" : "missing",
      oasisInstallHint: oasis.installHint,
      defaultProfile,
      personalEnabled: this.cfg.personal.enabled,
      personalCdpEndpoint: personalEndpoint,
      personalReady,
      remoteEnabled: this.cfg.remote.enabled,
      remoteCdpUrl: this.cfg.remote.cdpUrl,
      hasRemoteToken: this.remoteToken.length > 0,
      remoteReady,
      elevatedAcknowledged: elevatedAck,
    };
    if (this.cfg.updatedAt && this.cfg.updatedAt !== new Date(0).toISOString()) {
      out.updatedAt = this.cfg.updatedAt;
    }
    if (accountId) {
      try {
        const records = await this.readManagedCookieRecords(accountId);
        out.managedCookieCount = records.length;
        out.managedCookieDomains = cookieDomains(records);
        out.webSessions = await this.listWebSessions(accountId, records);
      } catch {
        // Cookie summary is optional; a corrupt jar must not hide browser settings.
      }
    }
    if (!ready) {
      const reason = readyInfo.reason;
      if (!this.cfg.enabled && typeof reason === "string" && reason.length > 0) {
        out.unavailableReason = reason;
      } else if (defaultProfile === "managed" && !managedReady) {
        out.unavailableReason = this.managedUnavailableReason(
          this.cfg.managedEngine,
          oasis.installHint,
        );
      } else if (defaultProfile === "personal" && !elevatedAck) {
        out.unavailableReason = "Acknowledge elevated browser risk in Settings";
      } else if (defaultProfile === "personal" && !this.cfg.personal.enabled) {
        out.unavailableReason = "Personal profile is disabled";
      } else if (defaultProfile === "personal") {
        out.unavailableReason = `Personal Chrome CDP not reachable at ${personalEndpoint}`;
      } else if (defaultProfile === "remote" && !elevatedAck) {
        out.unavailableReason = "Acknowledge elevated browser risk in Settings";
      } else if (defaultProfile === "remote" && !this.cfg.remote.enabled) {
        out.unavailableReason = "Remote profile is disabled";
      } else if (defaultProfile === "remote" && !this.cfg.remote.cdpUrl) {
        out.unavailableReason = "Remote CDP URL not configured";
      } else if (defaultProfile === "remote") {
        out.unavailableReason = "Remote CDP not reachable";
      }
    }
    return out;
  }

  private buildRemoteEndpoint(): string {
    let url = this.cfg.remote.cdpUrl.trim();
    if (this.remoteToken && !url.includes("token=") && !url.includes("@")) {
      const sep = url.includes("?") ? "&" : "?";
      url = `${url}${sep}token=${encodeURIComponent(this.remoteToken)}`;
    }
    return url;
  }

  async setConfig(input: {
    enabled?: boolean;
    unattendedEnabled?: boolean;
    defaultProfile?: string;
    managedEngine?: string;
    personalEnabled?: boolean;
    personalCdpEndpoint?: string;
    remoteEnabled?: boolean;
    remoteCdpUrl?: string;
    remoteToken?: string | null;
    acknowledgeElevated?: boolean;
    accountId?: string;
    cookiesJson?: string;
    cookieDomains?: string[];
    chromeCookies?: boolean;
    clearManagedCookies?: boolean;
    webSessionAdd?: { label?: unknown; domains?: unknown; probeUrl?: unknown };
    webSessionEdit?: { id?: unknown; label?: unknown; domains?: unknown; probeUrl?: unknown };
    webSessionRemoveId?: string;
    webSessionTestId?: string;
  }): Promise<BrowserControlPublicConfig> {
    if (input.acknowledgeElevated === true) {
      this.cfg.elevatedAcknowledgedAt = new Date().toISOString();
    }
    if (typeof input.enabled === "boolean") this.cfg.enabled = input.enabled;
    if (typeof input.unattendedEnabled === "boolean") {
      this.cfg.unattendedEnabled = input.unattendedEnabled;
    }
    if (typeof input.managedEngine === "string") {
      const e = input.managedEngine.trim().toLowerCase();
      if (!isManagedEngineChoice(e)) {
        throw Object.assign(
          new Error(`envoyhome.bad_params: unknown managedEngine: ${input.managedEngine}`),
          { code: "bad_params" },
        );
      }
      const prev = this.cfg.managedEngine;
      this.cfg.managedEngine = e;
      // Engine switch must not reuse a session from another runtime.
      if (prev !== e) {
        await this.stopAllManagedSessions();
      }
    }
    if (typeof input.personalEnabled === "boolean") {
      if (input.personalEnabled && !this.cfg.elevatedAcknowledgedAt) {
        throw Object.assign(
          new Error("envoyhome.bad_params: acknowledge elevated browser risk first"),
          { code: "bad_params" },
        );
      }
      this.cfg.personal.enabled = input.personalEnabled;
    }
    if (typeof input.personalCdpEndpoint === "string") {
      const u = assertPersonalCdpEndpoint(input.personalCdpEndpoint);
      this.cfg.personal.cdpEndpoint = u.href.replace(/\/$/, "");
    }
    if (typeof input.remoteEnabled === "boolean") {
      if (input.remoteEnabled && !this.cfg.elevatedAcknowledgedAt) {
        throw Object.assign(
          new Error("envoyhome.bad_params: acknowledge elevated browser risk first"),
          { code: "bad_params" },
        );
      }
      this.cfg.remote.enabled = input.remoteEnabled;
    }
    if (typeof input.remoteCdpUrl === "string") {
      if (input.remoteCdpUrl.trim()) {
        const u = assertRemoteCdpUrl(input.remoteCdpUrl);
        if (u.username || u.password) {
          throw Object.assign(
            new Error("envoyhome.unsafe: put CDP token in remoteToken, not the URL"),
            { code: "unsafe" },
          );
        }
        this.cfg.remote.cdpUrl = u.href.replace(/\/$/, "");
      } else {
        this.cfg.remote.cdpUrl = "";
      }
    }
    if (input.remoteToken !== undefined) {
      await mkdir(this.paths.secretsDir, { recursive: true, mode: 0o700 });
      if (input.remoteToken === null || input.remoteToken === "") {
        this.remoteToken = "";
        await unlink(this.secretPath()).catch(() => undefined);
      } else {
        this.remoteToken = String(input.remoteToken);
        await writeFile(this.secretPath(), this.remoteToken, { encoding: "utf8", mode: 0o600 });
      }
    }
    if (typeof input.defaultProfile === "string") {
      if (!isProfile(input.defaultProfile)) {
        throw Object.assign(new Error("envoyhome.bad_params: invalid defaultProfile"), {
          code: "bad_params",
        });
      }
      if (isElevatedProfile(input.defaultProfile)) {
        if (!this.cfg.elevatedAcknowledgedAt) {
          throw Object.assign(
            new Error("envoyhome.bad_params: acknowledge elevated browser risk first"),
            { code: "bad_params" },
          );
        }
        if (input.defaultProfile === "personal" && !this.cfg.personal.enabled) {
          throw Object.assign(
            new Error("envoyhome.bad_params: enable personal profile first"),
            { code: "bad_params" },
          );
        }
        if (input.defaultProfile === "remote" && !this.cfg.remote.enabled) {
          throw Object.assign(
            new Error("envoyhome.bad_params: enable remote profile first"),
            { code: "bad_params" },
          );
        }
      }
      this.cfg.defaultProfile = input.defaultProfile;
    }
    let cookieImport: BrowserCookieImportResult | undefined;
    let cookieCleared = false;
    if (input.cookiesJson !== undefined && input.chromeCookies === true) {
      throw Object.assign(new Error("envoyhome.bad_params: use either cookiesJson or chromeCookies, not both"), {
        code: "bad_params",
      });
    }
    if (input.clearManagedCookies === true) {
      if (input.cookiesJson !== undefined || input.chromeCookies === true) {
        throw Object.assign(new Error("envoyhome.bad_params: use either clearManagedCookies or an import, not both"), {
          code: "bad_params",
        });
      }
      if (!input.accountId) {
        throw Object.assign(new Error("envoyhome.bad_params: accountId required to clear cookies"), {
          code: "bad_params",
        });
      }
      cookieCleared = await this.clearManagedCookies(input.accountId);
    } else if (input.cookiesJson !== undefined) {
      if (!input.accountId) {
        throw Object.assign(new Error("envoyhome.bad_params: accountId required for cookie import"), {
          code: "bad_params",
        });
      }
      cookieImport = await this.importManagedCookies(
        input.accountId,
        input.cookiesJson,
        input.cookieDomains,
      );
    } else if (input.chromeCookies === true) {
      if (!input.accountId) {
        throw Object.assign(new Error("envoyhome.bad_params: accountId required for Chrome cookie import"), {
          code: "bad_params",
        });
      }
      cookieImport = await this.importCookiesFromChrome(input.accountId, input.cookieDomains);
    }
    const wsOps = [
      input.webSessionAdd !== undefined,
      input.webSessionEdit !== undefined,
      input.webSessionRemoveId !== undefined,
      input.webSessionTestId !== undefined,
    ].filter(Boolean).length;
    if (wsOps > 1) {
      throw Object.assign(new Error("envoyhome.bad_params: use only one web-session operation per call"), {
        code: "bad_params",
      });
    }
    if (wsOps === 1) {
      if (!input.accountId) {
        throw Object.assign(new Error("envoyhome.bad_params: accountId required for web session change"), {
          code: "bad_params",
        });
      }
      if (input.webSessionAdd !== undefined) {
        await this.addWebSession(input.accountId, input.webSessionAdd);
      } else if (input.webSessionEdit !== undefined) {
        await this.editWebSession(input.accountId, input.webSessionEdit);
      } else if (input.webSessionRemoveId !== undefined) {
        await this.removeWebSession(input.accountId, input.webSessionRemoveId);
      }
    }
    this.cfg.updatedAt = new Date().toISOString();
    if (this.cfg.enabled) {
      applyHarnessOasisEnvForBrowserEnabled();
    }
    await this.persistConfig();
    const webSessionTest = input.webSessionTestId !== undefined
      ? await this.testWebSession(input.accountId ?? "", input.webSessionTestId)
      : undefined;
    const out = await this.getPublicConfig(input.accountId);
    if (cookieImport) out.cookieImport = cookieImport;
    if (cookieCleared) out.cookieCleared = true;
    if (webSessionTest) out.webSessionTest = webSessionTest;
    return out;
  }

  async runTool(
    args: Record<string, unknown>,
    opts: {
      accountId: string;
      origin?: "attended" | "unattended";
      ownerAccountId?: string | null;
      /**
       * Daemon-only: `apply_form` carries secrets and MUST NOT be agent-callable
       * (Design §9.5g.3 / V-OUT-18). Set only from ChoiceStore answer path.
       */
      internal?: boolean;
    },
  ): Promise<string> {
    const ready = this.readyInfo();
    if (!ready.ok) {
      throw Object.assign(
        new Error(`envoyhome.tool_unavailable: ${ready.reason ?? "browser unavailable"}`),
        { code: "tool_unavailable" },
      );
    }

    // Fail closed before profile gates — never let model tool args carry fieldValues.
    if (args.action === "apply_form" && opts.internal !== true) {
      throw Object.assign(
        new Error(
          "envoyhome.bad_params: apply_form is daemon-internal — use propose_form + form card",
        ),
        { code: "bad_params" },
      );
    }

    const profile = this.resolveProfile(args);
    const origin = opts.origin ?? "attended";

    if (isElevatedProfile(profile)) {
      if (origin === "unattended") {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: elevated browser profiles refuse unattended"),
          { code: "tool_unavailable" },
        );
      }
      if (!this.cfg.elevatedAcknowledgedAt) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: elevated browser risk not acknowledged"),
          { code: "tool_unavailable" },
        );
      }
      if (profile === "personal" && !this.cfg.personal.enabled) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: personal profile is disabled"),
          { code: "tool_unavailable" },
        );
      }
      if (profile === "remote" && !this.cfg.remote.enabled) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: remote profile is disabled"),
          { code: "tool_unavailable" },
        );
      }
      const ownerId = opts.ownerAccountId ?? null;
      if (!ownerId || opts.accountId !== ownerId) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: elevated browser is Owner-account only"),
          { code: "tool_unavailable" },
        );
      }
    } else if (origin === "unattended") {
      if (!this.cfg.unattendedEnabled) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: unattended browser control is off"),
          { code: "tool_unavailable" },
        );
      }
      if (profile !== "managed") {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: unattended browser requires managed profile"),
          { code: "tool_unavailable" },
        );
      }
    }

    const action = args.action;
    if (!isAction(action)) {
      throw Object.assign(
        new Error(`envoyhome.bad_params: unknown browser action: ${String(action)}`),
        { code: "bad_params" },
      );
    }

    if (action === "doctor" || action === "status") {
      const pub = await this.getPublicConfig();
      const session = this.sessions.get(this.sessionKey(opts.accountId, profile));
      return JSON.stringify({
        action,
        profile,
        enabled: pub.enabled,
        managedEngine: pub.managedEngine,
        ...(pub.effectiveManagedEngine
          ? { effectiveManagedEngine: pub.effectiveManagedEngine }
          : {}),
        ...(pub.oasisRuntime ? { oasisRuntime: pub.oasisRuntime } : {}),
        ...(pub.oasisInstallHint ? { oasisInstallHint: pub.oasisInstallHint } : {}),
        ready: pub.ready,
        personalReady: pub.personalReady,
        remoteReady: pub.remoteReady,
        session: session
          ? {
              tabs: session.tabs.size,
              focusedId: session.focusedId,
              profile: session.profile,
              ...(session.managedEngine ? { managedEngine: session.managedEngine } : {}),
            }
          : null,
      });
    }

    // §9.5i — handoff card needs no browser session (https openUrl only).
    if (action === "propose_handoff") {
      return this.runProposeHandoff(args);
    }

    if (profile === "managed" && !this.pageFactory) {
      const readiness = await probeEngineReadiness();
      const effective = resolveManagedEngine(this.cfg.managedEngine, readiness);
      if (!isHeadlessEngineReady(effective, readiness)) {
        return JSON.stringify({
          action,
          profile,
          managedEngine: this.cfg.managedEngine,
          ...(effective ? { effectiveManagedEngine: effective } : {}),
          error: "runtime_missing",
          browserInstallHint: this.managedUnavailableReason(
            this.cfg.managedEngine,
            oasisInstallHint(),
          ),
        });
      }
    }

    if (action === "stop") {
      await this.stopSession(opts.accountId, profile);
      return JSON.stringify({ action: "stop", profile, ok: true });
    }

    // Concurrency 1 with SERP; no SERP 10s rate limit on interactive browser (§9.5g).
    const acquired = tryAcquireBrowserGate({ rateLimit: false });
    if (!acquired.ok) {
      return JSON.stringify({
        action,
        profile,
        error: acquired.code,
        message: acquired.error,
      });
    }
    try {
      return await this.dispatchAction(action, args, opts.accountId, profile, origin);
    } finally {
      releaseBrowserGate();
    }
  }

  private sessionKey(accountId: string, profile: BrowserProfile): string {
    return `${accountId}:${profile}`;
  }

  private async dispatchAction(
    action: BrowserControlAction,
    args: Record<string, unknown>,
    accountId: string,
    profile: BrowserProfile,
    origin: "attended" | "unattended",
  ): Promise<string> {
    if (action === "start") {
      await this.ensureSession(accountId, profile);
      return JSON.stringify({ action: "start", profile, ok: true });
    }

    const session = await this.ensureSession(accountId, profile);
    session.lastUsedAt = Date.now();

    if (action === "tabs") {
      const tabs = [];
      for (const [id, page] of session.tabs) {
        tabs.push({
          targetId: id,
          url: page.url(),
          title: await page.title().catch(() => ""),
          focused: id === session.focusedId,
          snapshotId: session.snapshotByTab.get(id) ?? null,
        });
      }
      return JSON.stringify({ action: "tabs", profile, tabs });
    }

    if (action === "open" || action === "navigate") {
      const url = assertBrowserNavigateUrl(String(args.url ?? "")).href;
      let page: PageLike;
      let targetId: string;
      const wantsNewTab = action === "open" && session.managedEngine !== "oasis";
      if (wantsNewTab || !session.focusedId || !session.tabs.has(session.focusedId)) {
        page = await this.newPage(session);
        await installBrowserSsrfGuard(page);
        targetId = randomUUID().slice(0, 8);
        session.tabs.set(targetId, page);
        session.focusedId = targetId;
      } else {
        targetId = session.focusedId;
        page = session.tabs.get(targetId)!;
        // Defense in depth — reuse path must keep the SSRF route guard.
        await installBrowserSsrfGuard(page);
      }
      try {
        await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: BROWSER_CONTROL_ACTION_TIMEOUT_MS,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/blockedbyclient|net::ERR_BLOCKED|SSRF|unsafe|refused/i.test(msg)) {
          throw Object.assign(
            new Error("envoyhome.unsafe: browser navigation blocked (SSRF)"),
            { code: "unsafe" },
          );
        }
        throw err;
      }
      // Re-check final URL after redirects (defense in depth).
      try {
        assertBrowserNavigateUrl(page.url());
      } catch {
        throw Object.assign(
          new Error("envoyhome.unsafe: browser landed on refused URL after redirect"),
          { code: "unsafe" },
        );
      }
      const title = await page.title().catch(() => "");
      const textSample = await page.innerText("body").catch(() => "");
      const blocked = detectBrowserBlocked({
        url: page.url(),
        title,
        textSample: textSample.slice(0, 2_000),
        mode: "advisory",
      });
      const snap = await this.stampSnapshot(
        session,
        targetId,
        page,
        clampMaxChars(args.maxChars),
        args.includeHidden === true,
      );
      if (blocked) {
        return JSON.stringify({
          action,
          profile,
          targetId,
          url: page.url(),
          title,
          snapshotId: snap.snapshotId,
          snapshot: snap,
          blocked: blocked.blocked,
          message: blocked.message,
        });
      }
      return JSON.stringify({
        action,
        profile,
        targetId,
        url: page.url(),
        title,
        snapshotId: snap.snapshotId,
        snapshot: snap,
      });
    }

    if (action === "focus" || action === "close") {
      const targetId = String(args.targetId ?? "");
      if (!targetId || !session.tabs.has(targetId)) {
        throw Object.assign(new Error("envoyhome.bad_params: unknown targetId"), {
          code: "bad_params",
        });
      }
      if (action === "focus") {
        session.focusedId = targetId;
        return JSON.stringify({ action: "focus", profile, targetId });
      }
      const page = session.tabs.get(targetId)!;
      session.tabs.delete(targetId);
      session.snapshotByTab.delete(targetId);
      session.elementsByTab.delete(targetId);
      if (session.focusedId === targetId) {
        session.focusedId = session.tabs.keys().next().value ?? null;
      }
      await page.close().catch(() => undefined);
      return JSON.stringify({ action: "close", profile, targetId, ok: true });
    }

    const page = this.requireFocusedPage(session, args.targetId);
    const targetId = session.focusedId!;

    if (action === "downloads") {
      if (page.oasis !== true) {
        throw Object.assign(
          new Error(
            "envoyhome.tool_unavailable: downloads action is only available for the managed Oasis profile",
          ),
          { code: "tool_unavailable" },
        );
      }
      return await this.runOasisDownloads(page as unknown as OasisBrowserPage, args, profile, targetId);
    }

    if (action === "find") {
      if (page.oasis !== true) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: find action is only available for the managed Oasis profile"),
          { code: "tool_unavailable" },
        );
      }
      return await this.runOasisFind(page as unknown as OasisBrowserPage, session, args, profile, targetId);
    }

    if (action === "diff" || action === "resolve") {
      if (page.oasis !== true) {
        throw Object.assign(
          new Error(`envoyhome.tool_unavailable: ${action} action is only available for the managed Oasis profile`),
          { code: "tool_unavailable" },
        );
      }
      if (action === "diff") {
        return await this.runOasisDiff(page as unknown as OasisBrowserPage, session, args, profile, targetId);
      }
      return await this.runOasisResolve(
        page as unknown as OasisBrowserPage,
        session,
        args,
        profile,
        targetId,
      );
    }

    if (action === "scroll") {
      if (page.oasis !== true) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: scroll action is only available for the managed Oasis profile"),
          { code: "tool_unavailable" },
        );
      }
      return await this.runOasisScroll(page as unknown as OasisBrowserPage, session, args, profile, targetId);
    }

    if (action === "snapshot") {
      const title = await page.title().catch(() => "");
      const textSample = await page.innerText("body").catch(() => "");
      const blocked = detectBrowserBlocked({
        url: page.url(),
        title,
        textSample: textSample.slice(0, 2_000),
        mode: "advisory",
      });
      const aperture = this.parseOasisAperture(args);
      const snap = await this.stampSnapshot(
        session,
        targetId,
        page,
        clampMaxChars(args.maxChars),
        args.includeHidden === true,
        aperture,
      );
      if (args.compact === true) {
        const requested = args.compactMaxNodes === undefined ? 200 : Number(args.compactMaxNodes);
        if (!Number.isFinite(requested) || requested < 1) {
          throw Object.assign(
            new Error("envoyhome.bad_params: compactMaxNodes must be a positive integer"),
            { code: "bad_params" },
          );
        }
        const maxNodes = Math.min(1000, Math.floor(requested));
        const scene = (snap.scene || {}) as {
          scroll?: { x?: number; y?: number };
          nodeCount?: number;
        };
        const scrollX = Number(scene.scroll?.x ?? 0);
        const scrollY = Number(scene.scroll?.y ?? 0);
        const limit = clampMaxChars(args.maxChars);
        const compactNodes: Array<Record<string, unknown>> = [];
        let compactTruncated = snap.truncated || snap.elements.length > maxNodes;
        for (const element of snap.elements.slice(0, maxNodes)) {
          const candidate = compactSnapshotElement(element, scrollX, scrollY);
          if (JSON.stringify([...compactNodes, candidate]).length > limit) {
            compactTruncated = true;
            break;
          }
          compactNodes.push(candidate);
        }
        if (compactNodes.length < snap.elements.length && !compactTruncated) {
          compactTruncated = true;
        }
        return JSON.stringify({
          action: "snapshot",
          profile,
          targetId,
          url: page.url(),
          title,
          snapshotId: snap.snapshotId,
          snapshot: {
            snapshotId: snap.snapshotId,
            compact: true,
            compactNodes,
            compactTotalNodeCount: Number(scene.nodeCount ?? snap.elements.length),
            compactReturnedNodeCount: compactNodes.length,
            truncated: compactTruncated,
            ...(snap.scene ? { scene: snap.scene } : {}),
          },
          ...(blocked
            ? { blocked: blocked.blocked, message: blocked.message }
            : {}),
        });
      }
      return JSON.stringify({
        action: "snapshot",
        profile,
        targetId,
        url: page.url(),
        title,
        snapshotId: snap.snapshotId,
        snapshot: snap,
        ...(blocked
          ? { blocked: blocked.blocked, message: blocked.message }
          : {}),
      });
    }

    if (action === "back" || action === "forward" || action === "reload") {
      const navigateHistory =
        action === "back"
          ? page.goBack
          : action === "forward"
            ? page.goForward
            : page.reload;
      if (typeof navigateHistory !== "function") {
        throw Object.assign(
          new Error(`envoyhome.tool_unavailable: ${action} is not available for this profile`),
          { code: "tool_unavailable" },
        );
      }
      try {
        await navigateHistory.call(page);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/blockedbyclient|net::ERR_BLOCKED|SSRF|unsafe|refused/i.test(msg)) {
          throw Object.assign(
            new Error("envoyhome.unsafe: browser history navigation blocked (SSRF)"),
            { code: "unsafe" },
          );
        }
        throw err;
      }
      try {
        assertBrowserNavigateUrl(page.url());
      } catch {
        throw Object.assign(
          new Error("envoyhome.unsafe: browser history landed on a refused URL"),
          { code: "unsafe" },
        );
      }
      const title = await page.title().catch(() => "");
      const textSample = await page.innerText("body").catch(() => "");
      const blocked = detectBrowserBlocked({
        url: page.url(),
        title,
        textSample: textSample.slice(0, 2_000),
        mode: "advisory",
      });
      const snap = await this.stampSnapshot(
        session,
        targetId,
        page,
        clampMaxChars(args.maxChars),
        args.includeHidden === true,
      );
      return JSON.stringify({
        action,
        profile,
        targetId,
        url: page.url(),
        title,
        snapshotId: snap.snapshotId,
        snapshot: snap,
        ...(blocked
          ? { blocked: blocked.blocked, message: blocked.message }
          : {}),
      });
    }

    if (action === "text") {
      const maxChars = clampMaxChars(args.maxChars);
      const selector =
        typeof args.selector === "string" && args.selector.trim()
          ? args.selector.trim()
          : "body";
      let text = "";
      try {
        text = await page.innerText(selector);
      } catch {
        text = await page.evaluate(() => document.body?.innerText ?? "");
      }
      text = (text || "").trim();
      const truncated = text.length > maxChars;
      if (truncated) text = text.slice(0, maxChars);
      return JSON.stringify({
        action: "text",
        profile,
        targetId,
        text,
        truncated,
      });
    }

    if (action === "screenshot") {
      const ref = typeof args.ref === "string" ? args.ref.trim() : "";
      if (ref) {
        if (page.oasis !== true) {
          throw Object.assign(
            new Error("envoyhome.tool_unavailable: screenshot ref crops are only available for the managed Oasis profile"),
            { code: "tool_unavailable" },
          );
        }
        const oasisPage = page as unknown as OasisBrowserPage;
        if (!oasisPage.hasRef(ref)) {
          return JSON.stringify({
            action: "screenshot",
            profile,
            targetId,
            ok: false,
            error: "stale_ref",
            message: "ref not found — take a new snapshot",
          });
        }
        let shot: { path: string; bytes: number };
        try {
          shot = await this.writeOasisRefScreenshot(oasisPage, accountId, ref, args);
        } catch (err) {
          if (err && typeof err === "object" && (err as { code?: string }).code === "bad_params") {
            throw err;
          }
          return JSON.stringify({
            action: "screenshot",
            profile,
            targetId,
            ok: false,
            error: "stale_ref",
            message: `Oasis crop failed — take a new snapshot: ${
              err instanceof Error ? err.message : String(err)
            }`,
          });
        }
        return JSON.stringify({
          action: "screenshot",
          profile,
          targetId,
          ok: true,
          ref,
          crop: true,
          ...(args.grid ? { grid: args.grid } : {}),
          path: shot.path,
          bytes: shot.bytes,
        });
      }
      if (
        page.oasis !== true &&
        (args.rect !== undefined || args.scale !== undefined)
      ) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: screenshot rect/scale are only available for the managed Oasis profile"),
          { code: "tool_unavailable" },
        );
      }
      if (
        page.oasis === true &&
        (args.rect !== undefined || args.scale !== undefined || args.fullDocument !== undefined)
      ) {
        const regionShot = await this.writeOasisGeometryScreenshot(
          page as unknown as OasisBrowserPage,
          accountId,
          args,
        );
        return JSON.stringify({
          action: "screenshot",
          profile,
          targetId,
          ...(regionShot.rect ? { rect: regionShot.rect } : {}),
          ...(regionShot.fullDocument ? { fullDocument: true } : {}),
          ...(regionShot.scale !== undefined ? { scale: regionShot.scale } : {}),
          path: regionShot.path,
          bytes: regionShot.bytes,
        });
      }
      const shot = await this.writeScreenshot(
        page,
        accountId,
        args.fullPage === true || args.fullDocument === true,
      );
      return JSON.stringify({
        action: "screenshot",
        profile,
        targetId,
        path: shot.path,
        bytes: shot.bytes,
      });
    }

    if (action === "screenshot_diff") {
      const resolveShot = (value: unknown, label: string): string => {
        const rel = typeof value === "string" ? value.trim() : "";
        if (
          !rel ||
          rel.includes("\0") ||
          !rel.toLowerCase().endsWith(".png") ||
          rel.startsWith("/") ||
          rel.includes("://")
        ) {
          throw Object.assign(
            new Error(`envoyhome.bad_params: screenshot_diff ${label} must be a relative account-files PNG path`),
            { code: "bad_params" },
          );
        }
        try {
          return safeJoin(this.paths.accountFiles(accountId), rel);
        } catch {
          throw Object.assign(
            new Error(`envoyhome.bad_params: screenshot_diff ${label} path is outside account files`),
            { code: "bad_params" },
          );
        }
      };
      const baselinePath = resolveShot(args.baseline, "baseline");
      const currentPath = resolveShot(args.current, "current");
      for (const [label, path] of [
        ["baseline", baselinePath],
        ["current", currentPath],
      ] as const) {
        const st = await stat(path).catch(() => null);
        if (!st || !st.isFile()) {
          return JSON.stringify({
            action: "screenshot_diff",
            profile,
            targetId,
            ok: false,
            error: "file_missing",
            message: `screenshot_diff ${label} PNG is missing`,
          });
        }
        if (st.size > BROWSER_CONTROL_SCREENSHOT_MAX_BYTES) {
          return JSON.stringify({
            action: "screenshot_diff",
            profile,
            targetId,
            ok: false,
            error: "file_too_large",
            message: `screenshot_diff ${label} PNG exceeds ${BROWSER_CONTROL_SCREENSHOT_MAX_BYTES} bytes`,
          });
        }
      }
      let diffPath: string | undefined;
      if (args.diffPath !== undefined && args.diffPath !== null) {
        const diffRel = typeof args.diffPath === "string" ? args.diffPath.trim() : "";
        if (!diffRel.startsWith("output/browser/")) {
          throw Object.assign(
            new Error("envoyhome.bad_params: screenshot_diff diffPath must be under output/browser/"),
            { code: "bad_params" },
          );
        }
        diffPath = resolveShot(diffRel, "diffPath");
      }
      const rawThreshold = Number(args.threshold);
      const threshold =
        Number.isFinite(rawThreshold) && rawThreshold >= 0 && rawThreshold <= 1
          ? rawThreshold
          : 0.1;
      const result = await comparePngFiles({
        baselinePath,
        currentPath,
        ...(diffPath ? { diffPath } : {}),
        threshold,
        includeAA: args.includeAA === true,
      });
      return JSON.stringify({
        action: "screenshot_diff",
        profile,
        targetId,
        ...result,
        baseline: args.baseline,
        current: args.current,
        ...(diffPath
          ? { diffPath: String(args.diffPath ?? "").trim() }
          : {}),
      });
    }

    if (action === "eval" || action === "html") {
      if (page.oasis !== true) {
        throw Object.assign(
          new Error(`envoyhome.tool_unavailable: ${action} is only available for the managed Oasis profile`),
          { code: "tool_unavailable" },
        );
      }
      const limit = clampMaxChars(args.maxChars);
      if (action === "html") {
        const html = await page.content();
        return JSON.stringify({
          action: "html",
          profile,
          targetId,
          ok: true,
          html: html.slice(0, limit),
          truncated: html.length > limit,
        });
      }
      const expression = String(args.expression ?? args.script ?? "").trim();
      if (!expression) {
        throw Object.assign(new Error("envoyhome.bad_params: eval requires expression"), {
          code: "bad_params",
        });
      }
      try {
        const oasisPage = page as unknown as OasisBrowserPage;
        if (typeof oasisPage.evaluateExpression !== "function") {
          throw new Error("Oasis page has no evaluateExpression");
        }
        const value = await oasisPage.evaluateExpression(expression);
        let serialized: string;
        try {
          serialized = JSON.stringify(value) ?? String(value);
        } catch {
          serialized = String(value);
        }
        return JSON.stringify({
          action: "eval",
          profile,
          targetId,
          ok: true,
          value: serialized.slice(0, limit),
          truncated: serialized.length > limit,
        });
      } catch (err) {
        return JSON.stringify({
          action: "eval",
          profile,
          targetId,
          ok: false,
          error: "eval_failed",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (action === "stroke" || action === "stroke_batch") {
      if (page.oasis !== true) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: stroke actions are only available for the managed Oasis profile"),
          { code: "tool_unavailable" },
        );
      }
      return await this.runOasisStroke(
        page as unknown as OasisBrowserPage,
        session,
        args,
        action,
        profile,
        targetId,
      );
    }

    if (action === "print") {
      if (page.oasis !== true) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: print is only available for the managed Oasis profile"),
          { code: "tool_unavailable" },
        );
      }
      return await this.runOasisPrint(
        page as unknown as OasisBrowserPage,
        accountId,
        args,
        profile,
        targetId,
      );
    }

    if (action === "wait") {
      return this.runWait(page, session, args, profile, targetId);
    }

    if (action === "press") {
      return this.runPress(page, session, args, profile, targetId);
    }

    if (action === "propose_form") {
      return this.runProposeForm(page, session, args, profile, origin, targetId);
    }

    if (action === "apply_form") {
      return this.runApplyForm(page, session, args, profile, origin, accountId, targetId);
    }

    if (action === "act") {
      return this.runAct(page, session, args, profile, origin, accountId, targetId);
    }

    if (action === "fill") {
      if (page.oasis !== true) {
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: fill is only available for the managed Oasis profile"),
          { code: "tool_unavailable" },
        );
      }
      return await this.runOasisFill(
        page as unknown as OasisBrowserPage,
        session,
        args,
        profile,
        targetId,
      );
    }

    throw Object.assign(new Error(`envoyhome.bad_params: unhandled action ${action}`), {
      code: "bad_params",
    });
  }

  /** Parse optional Oasis snapshot aperture args (document/subtree/camera + SDL options). */
  private parseOasisAperture(args: Record<string, unknown>): OasisObservationAperture | undefined {
    const keys = [
      "mode",
      "camera",
      "handle",
      "ref",
      "includeUnpainted",
      "includeNestedFrames",
      "pageIndex",
      "maxBytes",
    ];
    if (keys.every((k) => args[k] === undefined)) return undefined;
    const modeRaw = args.mode;
    let mode: OasisObservationAperture["mode"];
    if (modeRaw !== undefined) {
      if (modeRaw !== "viewport" && modeRaw !== "document" && modeRaw !== "subtree") {
        throw Object.assign(new Error("envoyhome.bad_params: snapshot mode must be viewport|document|subtree"), {
          code: "bad_params",
        });
      }
      mode = modeRaw;
    }
    const handleRaw = args.handle !== undefined ? args.handle : args.ref;
    const handle = typeof handleRaw === "string" ? handleRaw.trim() : "";
    if (mode === "subtree" && !handle) {
      throw Object.assign(new Error("envoyhome.bad_params: snapshot mode=subtree requires handle/ref"), {
        code: "bad_params",
      });
    }
    if (handle && mode !== "subtree") {
      throw Object.assign(new Error("envoyhome.bad_params: snapshot handle is only valid with mode=subtree"), {
        code: "bad_params",
      });
    }
    const aperture: OasisObservationAperture = {};
    if (mode) aperture.mode = mode;
    if (handle) aperture.handle = handle;
    if (args.camera !== undefined) {
      const c = args.camera as Record<string, unknown> | null;
      if (!c || typeof c !== "object") {
        throw Object.assign(new Error("envoyhome.bad_params: snapshot camera must be {x,y,width,height}"), {
          code: "bad_params",
        });
      }
      const nums = ["x", "y", "width", "height"].map((k) => Number(c[k]));
      if (nums.some((n) => !Number.isFinite(n)) || nums[2]! <= 0 || nums[3]! <= 0) {
        throw Object.assign(new Error("envoyhome.bad_params: snapshot camera requires finite x/y and positive width/height"), {
          code: "bad_params",
        });
      }
      aperture.camera = { x: nums[0]!, y: nums[1]!, width: nums[2]!, height: nums[3]! };
    }
    for (const key of ["includeUnpainted", "includeNestedFrames"] as const) {
      if (args[key] === undefined) continue;
      if (typeof args[key] !== "boolean") {
        throw Object.assign(new Error(`envoyhome.bad_params: snapshot ${key} must be boolean`), {
          code: "bad_params",
        });
      }
      aperture[key] = args[key];
    }
    if (args.pageIndex !== undefined) {
      const n = Number(args.pageIndex);
      if (!Number.isInteger(n) || n < 0) {
        throw Object.assign(new Error("envoyhome.bad_params: snapshot pageIndex must be a non-negative integer"), {
          code: "bad_params",
        });
      }
      aperture.pageIndex = n;
    }
    if (args.maxBytes !== undefined) {
      const n = Number(args.maxBytes);
      if (!Number.isFinite(n) || n < 256) {
        throw Object.assign(new Error("envoyhome.bad_params: snapshot maxBytes must be >= 256"), {
          code: "bad_params",
        });
      }
      aperture.maxBytes = Math.floor(n);
    }
    return aperture;
  }

  private async stampSnapshot(
    session: BrowserSession,
    targetId: string,
    page: PageLike,
    maxChars: number,
    includeHidden: boolean,
    aperture?: OasisObservationAperture,
  ): Promise<{
    snapshotId: string;
    elements: Array<Record<string, unknown>>;
    truncated: boolean;
    sketch?: string;
    sketchTruncated?: boolean;
    scene?: Record<string, unknown>;
  }> {
    session.snapshotSeq += 1;
    const snapshotId = `s${session.snapshotSeq}`;
    session.snapshotByTab.set(targetId, snapshotId);
    const built = await this.buildSnapshot(page, maxChars, includeHidden, aperture);
    session.elementsByTab.set(targetId, built.elements);
    return { snapshotId, ...built };
  }

  private clearTabSnapshot(session: BrowserSession, targetId: string): void {
    session.snapshotByTab.delete(targetId);
    session.elementsByTab.delete(targetId);
  }

  /** Preflighted multi-field fill via Oasis fillForm (sourceId-safe across edits). */
  private async runOasisFill(
    page: OasisBrowserPage,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    const currentSnap = session.snapshotByTab.get(targetId);
    const givenSnap = typeof args.snapshotId === "string" ? args.snapshotId.trim() : "";
    if (!givenSnap || !currentSnap || givenSnap !== currentSnap) {
      return JSON.stringify({
        action: "fill",
        profile,
        targetId,
        error: "stale_snapshot",
        message: "snapshotId missing or stale — take a new snapshot",
        expectedSnapshotId: currentSnap ?? null,
        gotSnapshotId: givenSnap || null,
      });
    }
    const beforeUrl = page.url();
    const title = await page.title().catch(() => "");
    const textSample = await page.innerText("body").catch(() => "");
    const blocked = detectBrowserBlocked({
      url: beforeUrl,
      title,
      textSample: textSample.slice(0, 2_000),
      mode: "act",
    });
    if (blocked) {
      return JSON.stringify({
        action: "fill",
        profile,
        ok: false,
        targetId,
        snapshotId: currentSnap,
        blocked: blocked.blocked,
        message: blocked.message,
        url: beforeUrl,
      });
    }
    const rawFields = Array.isArray(args.fields) ? args.fields : [];
    if (rawFields.length === 0 || rawFields.length > 50) {
      throw Object.assign(new Error("envoyhome.bad_params: fill requires 1..50 fields"), {
        code: "bad_params",
      });
    }
    const fields: Array<{ handle: string; text: string; clear?: boolean; keystrokes?: boolean }> = [];
    for (let i = 0; i < rawFields.length; i += 1) {
      const rec = rawFields[i];
      if (!rec || typeof rec !== "object" || Array.isArray(rec)) {
        throw Object.assign(new Error(`envoyhome.bad_params: fill fields[${i}] must be an object`), {
          code: "bad_params",
        });
      }
      const f = rec as Record<string, unknown>;
      const handle = typeof f.ref === "string" ? f.ref.trim() : "";
      if (!handle || typeof f.text !== "string") {
        throw Object.assign(
          new Error(`envoyhome.bad_params: fill fields[${i}] requires ref and string text`),
          { code: "bad_params" },
        );
      }
      fields.push({
        handle,
        text: f.text,
        ...(f.clear === true ? { clear: true } : {}),
        ...(f.keystrokes === true ? { keystrokes: true } : {}),
      });
    }
    const stampedEls = session.elementsByTab.get(targetId) ?? [];
    for (let i = 0; i < fields.length; i += 1) {
      if (!page.hasRef(fields[i]!.handle)) {
        return JSON.stringify({
          action: "fill",
          profile,
          targetId,
          ok: false,
          error: "stale_ref",
          message: `field ${i} ref not found — take a new snapshot`,
          failedIndex: i,
          snapshotId: currentSnap,
        });
      }
      const meta = stampedEls.find((e) => String(e.ref ?? "") === fields[i]!.handle);
      if (meta && isPaymentFieldElement(meta)) {
        return JSON.stringify({
          action: "fill",
          profile,
          targetId,
          ok: false,
          error: "blocked",
          blocked: "payment",
          message: "Payment / card field refused — use propose_handoff.",
          failedIndex: i,
          snapshotId: currentSnap,
        });
      }
    }
    if (!page.lastRevision) {
      return JSON.stringify({
        action: "fill",
        profile,
        targetId,
        ok: false,
        error: "stale_ref",
        message: "no Oasis observation revision — take a new snapshot",
        snapshotId: currentSnap,
      });
    }
    await page.ensureNetworkTracker();
    let result: Awaited<ReturnType<OasisBrowserPage["session"]["fillForm"]>>;
    try {
      result = await page.session.fillForm({
        fields,
        revision: page.lastRevision,
        ...(args.submit === true ? { submit: true } : {}),
      });
    } catch (err) {
      return JSON.stringify({
        action: "fill",
        profile,
        targetId,
        ok: false,
        error: "fill_failed",
        message: err instanceof Error ? err.message : String(err),
        snapshotId: currentSnap,
      });
    }
    if (!result.ok) {
      const failedTarget =
        "handle" in result
          ? { ref: result.handle, kind: result.kind, name: result.name }
          : {};
      return JSON.stringify({
        action: "fill",
        profile,
        targetId,
        ok: false,
        error: result.reason,
        message: result.message,
        failedIndex: result.failedIndex,
        ...failedTarget,
        snapshotId: currentSnap,
      });
    }
    page.noteActionRevision(result.revision);
    this.clearTabSnapshot(session, targetId);
    return JSON.stringify({
      action: "fill",
      profile,
      targetId,
      ok: true,
      snapshotId: currentSnap,
      snapshotConsumed: true,
      filledCount: result.filledCount,
      fields: result.fields,
      navigated: result.navigated,
      url: result.url,
      ...(args.submit === true ? { submit: true } : {}),
    });
  }

  /** §9.5i — validate handoff payload; turn-service parks the choice card. */
  private runProposeHandoff(args: Record<string, unknown>): string {
    const openUrl = assertHandoffOpenUrl(String(args.openUrl ?? "")).href;
    const question =
      typeof args.question === "string" && args.question.trim()
        ? args.question.trim().slice(0, 500)
        : "Finish in your app (Open), then pay there — Home will not enter card details.";
    const title =
      typeof args.title === "string" && args.title.trim()
        ? args.title.trim().slice(0, 200)
        : undefined;
    const steps = Array.isArray(args.steps)
      ? args.steps
          .map((s) => String(s ?? "").trim().slice(0, 200))
          .filter(Boolean)
          .slice(0, 8)
      : [];
    return JSON.stringify({
      action: "propose_handoff",
      ok: true,
      openUrl,
      question,
      ...(title ? { title } : {}),
      ...(steps.length ? { steps } : {}),
      message:
        "Handoff ready — Owner Open launches https (app may catch Universal Link). Do not claim daemon cart is already in the phone app.",
    });
  }

  private async runProposeForm(
    page: PageLike,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    origin: "attended" | "unattended",
    targetId: string,
  ): Promise<string> {
    const title = await page.title().catch(() => "");
    const url = page.url();
    const textSample = await page.innerText("body").catch(() => "");
    const blocked = detectBrowserBlocked({
      url,
      title,
      textSample: textSample.slice(0, 2_000),
      mode: "act",
    });
    // V-OUT-19 / V-OUT-21 — CAPTCHA / challenge / payment must not open a form card.
    if (
      blocked &&
      (blocked.blocked === "captcha" ||
        blocked.blocked === "challenge" ||
        blocked.blocked === "payment")
    ) {
      return JSON.stringify({
        action: "propose_form",
        profile,
        ok: false,
        targetId,
        blocked: blocked.blocked,
        message: blocked.message,
        url,
        title,
      });
    }

    let snapshotId = session.snapshotByTab.get(targetId);
    let elements = session.elementsByTab.get(targetId);
    const givenSnap =
      typeof args.snapshotId === "string" ? args.snapshotId.trim() : "";
    if (givenSnap) {
      if (!snapshotId || givenSnap !== snapshotId || !elements) {
        return JSON.stringify({
          action: "propose_form",
          profile,
          ok: false,
          error: "stale_snapshot",
          message: "snapshotId missing or stale — take a new snapshot",
          targetId,
          expectedSnapshotId: snapshotId ?? null,
          gotSnapshotId: givenSnap,
        });
      }
    } else if (!snapshotId || !elements) {
      const snap = await this.stampSnapshot(
        session,
        targetId,
        page,
        clampMaxChars(args.maxChars),
        args.includeHidden === true,
      );
      snapshotId = snap.snapshotId;
      elements = snap.elements;
    }

    const fieldRefs = Array.isArray(args.fieldRefs)
      ? args.fieldRefs.map((r) => String(r)).filter(Boolean)
      : undefined;
    const submitArg =
      typeof args.submitRef === "string" && args.submitRef.trim()
        ? args.submitRef.trim()
        : undefined;
    const derived = deriveBrowserFormFields(elements ?? [], {
      ...(fieldRefs?.length ? { fieldRefs } : {}),
      ...(submitArg ? { submitRef: submitArg } : {}),
    });
    if (
      derived.paymentBlocked ||
      detectPaymentWall({ url, title, textSample: textSample.slice(0, 2_000), elements })
    ) {
      return JSON.stringify({
        action: "propose_form",
        profile,
        ok: false,
        targetId,
        snapshotId,
        blocked: "payment",
        message:
          "Payment / card fields detected — use propose_handoff with an https openUrl; Home will not fill card data.",
        url,
        title,
        ...(derived.skippedPaymentFields
          ? { skippedPaymentFields: derived.skippedPaymentFields }
          : {}),
      });
    }
    if (derived.fields.length === 0) {
      return JSON.stringify({
        action: "propose_form",
        profile,
        ok: false,
        error: "no_fields",
        message: "no fillable form controls in snapshot",
        targetId,
        snapshotId,
        url,
        title,
      });
    }
    const hasSensitive = derived.fields.some((f) => f.sensitive);
    const hasFile = derived.fields.some((f) => f.kind === "file");
    if (origin === "unattended" && hasSensitive) {
      return JSON.stringify({
        action: "propose_form",
        profile,
        ok: false,
        error: "sensitive_unattended",
        message: "unattended refuses password/otp form fields",
        targetId,
        snapshotId,
        url,
        title,
      });
    }
    // V-OUT-27 — unattended refuses any file field (no grant bypass in v1).
    if (origin === "unattended" && hasFile) {
      return JSON.stringify({
        action: "propose_form",
        profile,
        ok: false,
        error: "file_unattended",
        message: "unattended refuses file form fields",
        targetId,
        snapshotId,
        url,
        title,
      });
    }

    return JSON.stringify({
      action: "propose_form",
      profile,
      ok: true,
      targetId,
      snapshotId,
      url,
      title,
      fields: derived.fields,
      ...(derived.submitRef ? { submitRef: derived.submitRef } : {}),
      ...(blocked ? { blocked: blocked.blocked, message: blocked.message } : {}),
    });
  }

  /** Oasis apply_form path: handles + fresh observations between field edits. */
  private async runOasisApplyForm(
    page: OasisBrowserPage,
    session: BrowserSession,
    input: {
      profile: BrowserProfile;
      accountId: string;
      origin: "attended" | "unattended";
      targetId: string;
      currentSnap: string;
      fields: BrowserFormField[];
      fieldValues: Record<string, unknown>;
      beforeUrl: string;
      submitRef?: string;
      verify?: unknown;
    },
  ): Promise<string> {
    const { profile, accountId, targetId, currentSnap, fields, fieldValues, beforeUrl } = input;
    await page.ensureNetworkTracker();
    const stampedEls = session.elementsByTab.get(targetId) ?? [];
    const filled: string[] = [];
    const fail = (
      error: string,
      message: string,
      extra?: Record<string, unknown>,
    ): string =>
      JSON.stringify({
        action: "apply_form",
        profile,
        ok: false,
        error,
        message,
        targetId,
        snapshotId: currentSnap,
        filled,
        ...(extra ?? {}),
      });

    for (const f of fields) {
      const v = fieldValues[f.id];
      if (v === undefined || v === null) continue;
      const meta = stampedEls.find((e) => String(e.ref ?? "") === f.ref);
      if (!meta) return fail("stale_ref", `ref not found: ${f.ref}`, { fieldId: f.id });
      const sourceId = String(meta.sourceId ?? "");
      const obs = await page.observe();
      if (!obs.available) return fail("stale_ref", "page observation unavailable", { fieldId: f.id });
      const node = obs.snapshot.nodes.find((n) => n.sourceId === sourceId);
      if (!node) return fail("stale_ref", `ref not found: ${f.ref}`, { fieldId: f.id });
      const handle = node.handle;
      const revision = page.lastRevision;

      if (f.kind === "checkbox") {
        const want = v === true || v === "true" || v === "1";
        const isChecked = node.state.checked === true;
        if (isChecked !== want) {
          const r = await page.session.clickHandle({ handle, revision });
          if (r.ok === false) {
            return fail(r.reason ?? "act_failed", r.message ?? "checkbox click refused", {
              fieldId: f.id,
            });
          }
        }
      } else if (f.kind === "select") {
        const r = await page.selectByValue(handle, String(v));
        if (!r.ok) return fail("act_failed", r.message, { fieldId: f.id });
      } else if (f.kind === "file") {
        const relPaths = parseBrowserFormFilePaths(v);
        if (relPaths.length === 0) continue;
        if (relPaths.length > BROWSER_FORM_FILE_MAX_COUNT) {
          return fail(
            "file_too_many",
            `at most ${BROWSER_FORM_FILE_MAX_COUNT} files per field`,
            { fieldId: f.id },
          );
        }
        if (!f.multiple && relPaths.length > 1) {
          return fail("file_multiple", "field does not allow multiple files", {
            fieldId: f.id,
          });
        }
        const absolutes: string[] = [];
        for (const rel of relPaths) {
          const fileResult = await this.resolveFormFileAbsolute(
            accountId,
            rel,
            f.accept ? { accept: f.accept } : undefined,
          );
          if (!fileResult.ok) {
            return fail(fileResult.error, fileResult.message, { fieldId: f.id });
          }
          absolutes.push(fileResult.absolute);
        }
        const r = await page.session.setInputFiles({
          handle,
          files: absolutes,
          revision,
        });
        if (r.ok === false) {
          return fail(r.reason ?? "file_unsupported", r.message ?? "setInputFiles failed", {
            fieldId: f.id,
          });
        }
      } else {
        const r = await page.session.typeIntoHandle({
          handle,
          text: String(v),
          revision,
          clear: true,
        });
        if (r.ok === false) {
          return fail(r.reason ?? "act_failed", r.message ?? "type refused", {
            fieldId: f.id,
          });
        }
      }
      filled.push(f.id);
      // Form fill may re-render controls (SPA). Refresh before the next field.
      await page.observe();
    }

    const submitRef = typeof input.submitRef === "string" ? input.submitRef : "";
    let submitted = false;
    if (submitRef) {
      const meta = stampedEls.find((e) => String(e.ref ?? "") === submitRef);
      if (meta) {
        const obs = await page.observe();
        const node = obs.available
          ? obs.snapshot.nodes.find((n) => n.sourceId === meta.sourceId)
          : undefined;
        if (node) {
          const r = await page.session.clickHandle({
            handle: node.handle,
            revision: page.lastRevision,
          });
          if (r.ok !== false) submitted = true;
        }
      }
    }

    this.clearTabSnapshot(session, targetId);

    const verifyMode = parseVerifyMode(input.verify, input.origin);
    let verify: Record<string, unknown> | undefined;
    if (verifyMode === "text") {
      let text = await page.innerText("body").catch(() => "");
      text = (text || "").trim();
      const truncated = text.length > BROWSER_CONTROL_VERIFY_TEXT_CHARS;
      if (truncated) text = text.slice(0, BROWSER_CONTROL_VERIFY_TEXT_CHARS);
      verify = { mode: "text", url: page.url(), text, truncated };
    } else if (verifyMode === "screenshot") {
      const shot = await this.writeScreenshot(page as unknown as PageLike, accountId, false);
      verify = { mode: "screenshot", url: page.url(), path: shot.path, bytes: shot.bytes };
    }

    return JSON.stringify({
      action: "apply_form",
      profile,
      ok: true,
      targetId,
      snapshotId: currentSnap,
      snapshotConsumed: true,
      filledCount: filled.length,
      filledIds: filled,
      submitted,
      url: page.url(),
      ...(verify ? { verify } : {}),
    });
  }

  private async runApplyForm(
    page: PageLike,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    origin: "attended" | "unattended",
    accountId: string,
    targetId: string,
  ): Promise<string> {
    const currentSnap = session.snapshotByTab.get(targetId);
    const givenSnap = typeof args.snapshotId === "string" ? args.snapshotId.trim() : "";
    if (!givenSnap || !currentSnap || givenSnap !== currentSnap) {
      return JSON.stringify({
        action: "apply_form",
        profile,
        ok: false,
        error: "stale_snapshot",
        message: "snapshotId missing or stale — no fill",
        targetId,
        expectedSnapshotId: currentSnap ?? null,
        gotSnapshotId: givenSnap || null,
      });
    }

    const rawFields = Array.isArray(args.fields) ? args.fields : [];
    const fields: BrowserFormField[] = [];
    for (const f of rawFields) {
      if (!f || typeof f !== "object" || Array.isArray(f)) continue;
      const rec = f as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      const ref = typeof rec.ref === "string" ? rec.ref.trim() : "";
      const kind = rec.kind;
      if (!id || !ref) continue;
      if (
        kind !== "text" &&
        kind !== "password" &&
        kind !== "otp" &&
        kind !== "textarea" &&
        kind !== "select" &&
        kind !== "checkbox" &&
        kind !== "file"
      ) {
        continue;
      }
      const accept =
        kind === "file" && typeof rec.accept === "string" && rec.accept.trim()
          ? rec.accept.trim().slice(0, 200)
          : undefined;
      fields.push({
        id,
        label: typeof rec.label === "string" ? rec.label : id,
        ref,
        kind,
        sensitive: rec.sensitive === true || kind === "password" || kind === "otp",
        ...(rec.required === true ? { required: true } : {}),
        ...(accept ? { accept } : {}),
        ...(kind === "file" && rec.multiple === true ? { multiple: true } : {}),
      });
    }
    if (fields.length === 0) {
      throw Object.assign(new Error("envoyhome.bad_params: apply_form requires fields"), {
        code: "bad_params",
      });
    }

    const valuesRaw = args.fieldValues;
    if (!valuesRaw || typeof valuesRaw !== "object" || Array.isArray(valuesRaw)) {
      throw Object.assign(new Error("envoyhome.bad_params: apply_form requires fieldValues"), {
        code: "bad_params",
      });
    }
    const fieldValues = valuesRaw as Record<string, unknown>;

    if (origin === "unattended" && fields.some((f) => f.sensitive)) {
      return JSON.stringify({
        action: "apply_form",
        profile,
        ok: false,
        error: "sensitive_unattended",
        message: "unattended refuses password/otp form fields",
        targetId,
        snapshotId: currentSnap,
      });
    }
    // V-OUT-27
    if (origin === "unattended" && fields.some((f) => f.kind === "file")) {
      return JSON.stringify({
        action: "apply_form",
        profile,
        ok: false,
        error: "file_unattended",
        message: "unattended refuses file form fields",
        targetId,
        snapshotId: currentSnap,
      });
    }

    const beforeUrl = page.url();
    const title = await page.title().catch(() => "");
    const textSample = await page.innerText("body").catch(() => "");
    const stampedEls = session.elementsByTab.get(targetId) ?? [];
    const blocked = detectBrowserBlocked({
      url: beforeUrl,
      title,
      textSample: textSample.slice(0, 2_000),
      mode: "act",
    });
    // V-OUT-21 — refuse captcha/challenge/payment; never fill card fields.
    if (
      blocked &&
      (blocked.blocked === "captcha" ||
        blocked.blocked === "challenge" ||
        blocked.blocked === "payment")
    ) {
      return JSON.stringify({
        action: "apply_form",
        profile,
        ok: false,
        targetId,
        snapshotId: currentSnap,
        blocked: blocked.blocked,
        message: blocked.message,
        url: beforeUrl,
      });
    }
    for (const f of fields) {
      const el = stampedEls.find((e) => String(e.ref ?? "") === String(f.ref ?? ""));
      if (el && isPaymentFieldElement(el)) {
        return JSON.stringify({
          action: "apply_form",
          profile,
          ok: false,
          targetId,
          snapshotId: currentSnap,
          blocked: "payment",
          message:
            "Payment / card field ref refused — use propose_handoff; Home will not fill card data.",
          url: beforeUrl,
          ref: f.ref,
        });
      }
    }

    // Enforce required before any mutation (ChoiceStore also checks; defense in depth).
    for (const f of fields) {
      if (!f.required) continue;
      const v = fieldValues[f.id];
      if (v === undefined || v === null) {
        return JSON.stringify({
          action: "apply_form",
          profile,
          ok: false,
          error: "field_required",
          message: `required field missing: ${f.id}`,
          targetId,
          snapshotId: currentSnap,
        });
      }
      if (f.kind !== "checkbox" && String(v).trim() === "") {
        return JSON.stringify({
          action: "apply_form",
          profile,
          ok: false,
          error: "field_required",
          message: `required field missing: ${f.id}`,
          targetId,
          snapshotId: currentSnap,
        });
      }
    }

    if (page.oasis === true) {
      return await this.runOasisApplyForm(page as unknown as OasisBrowserPage, session, {
        profile,
        accountId,
        origin,
        targetId,
        currentSnap,
        fields,
        fieldValues,
        beforeUrl,
        submitRef:
          typeof args.submitRef === "string" && args.submitRef.trim()
            ? args.submitRef.trim()
            : "",
        verify: args.verify,
      });
    }
    const filled: string[] = [];
    for (const f of fields) {
      const v = fieldValues[f.id];
      if (v === undefined || v === null) continue;
      const selector = f.ref.startsWith("[data-eh-ref=")
        ? f.ref
        : `[data-eh-ref="${f.ref}"]`;
      const loc = page.locator(selector);
      if ((await loc.count()) < 1) {
        return JSON.stringify({
          action: "apply_form",
          profile,
          ok: false,
          error: "stale_ref",
          message: `ref not found: ${f.ref}`,
          targetId,
          snapshotId: currentSnap,
          filled,
        });
      }
      const el = loc.nth(0);
      if (f.kind === "checkbox") {
        const want = v === true || v === "true" || v === "1";
        let checked = false;
        try {
          checked = await el.evaluate((node) => {
            const input = node as HTMLInputElement;
            if (typeof input.checked === "boolean") return input.checked;
            return input.getAttribute?.("aria-checked") === "true";
          });
        } catch {
          checked = false;
        }
        if (checked !== want) {
          await el.click({ timeout: 10_000 });
        }
      } else if (f.kind === "select") {
        await el.selectOption(String(v));
      } else if (f.kind === "file") {
        const relPaths = parseBrowserFormFilePaths(v);
        if (relPaths.length === 0) continue;
        if (relPaths.length > BROWSER_FORM_FILE_MAX_COUNT) {
          return JSON.stringify({
            action: "apply_form",
            profile,
            ok: false,
            error: "file_too_many",
            message: `at most ${BROWSER_FORM_FILE_MAX_COUNT} files per field`,
            targetId,
            snapshotId: currentSnap,
            filled,
            fieldId: f.id,
          });
        }
        if (!f.multiple && relPaths.length > 1) {
          return JSON.stringify({
            action: "apply_form",
            profile,
            ok: false,
            error: "file_multiple",
            message: "field does not allow multiple files",
            targetId,
            snapshotId: currentSnap,
            filled,
            fieldId: f.id,
          });
        }
        const absolutes: string[] = [];
        for (const rel of relPaths) {
          const fileResult = await this.resolveFormFileAbsolute(
            accountId,
            rel,
            f.accept ? { accept: f.accept } : undefined,
          );
          if (!fileResult.ok) {
            return JSON.stringify({
              action: "apply_form",
              profile,
              ok: false,
              error: fileResult.error,
              message: fileResult.message,
              targetId,
              snapshotId: currentSnap,
              filled,
              fieldId: f.id,
            });
          }
          absolutes.push(fileResult.absolute);
        }
        if (typeof el.setInputFiles !== "function") {
          return JSON.stringify({
            action: "apply_form",
            profile,
            ok: false,
            error: "file_unsupported",
            message: "page driver does not support setInputFiles",
            targetId,
            snapshotId: currentSnap,
            filled,
            fieldId: f.id,
          });
        }
        await el.setInputFiles(
          absolutes.length === 1 ? absolutes[0]! : absolutes,
          { timeout: 10_000 },
        );
      } else {
        await el.fill(String(v), { timeout: 10_000 });
      }
      filled.push(f.id);
    }

    const submitRef =
      typeof args.submitRef === "string" && args.submitRef.trim()
        ? args.submitRef.trim()
        : "";
    let submitted = false;
    if (submitRef) {
      const sel = submitRef.startsWith("[data-eh-ref=")
        ? submitRef
        : `[data-eh-ref="${submitRef}"]`;
      const loc = page.locator(sel);
      if ((await loc.count()) >= 1) {
        await loc.nth(0).click({ timeout: 10_000 });
        submitted = true;
      }
    }

    this.clearTabSnapshot(session, targetId);

    const verifyMode = parseVerifyMode(args.verify, origin);
    let verify: Record<string, unknown> | undefined;
    if (verifyMode === "text") {
      let text = await page.innerText("body").catch(() => "");
      text = (text || "").trim();
      const truncated = text.length > BROWSER_CONTROL_VERIFY_TEXT_CHARS;
      if (truncated) text = text.slice(0, BROWSER_CONTROL_VERIFY_TEXT_CHARS);
      verify = { mode: "text", url: page.url(), text, truncated };
    } else if (verifyMode === "screenshot") {
      const shot = await this.writeScreenshot(page, accountId, false);
      verify = {
        mode: "screenshot",
        url: page.url(),
        path: shot.path,
        bytes: shot.bytes,
      };
    }

    return JSON.stringify({
      action: "apply_form",
      profile,
      ok: true,
      targetId,
      snapshotId: currentSnap,
      snapshotConsumed: true,
      filledCount: filled.length,
      // Never echo secret values — ids only.
      filledIds: filled,
      submitted,
      url: page.url(),
      ...(verify ? { verify } : {}),
    });
  }

  /**
   * §9.5g.3 / V-OUT-25…26 — jail-resolve a sandbox-relative path for setInputFiles.
   * Never accepts host absolute paths on the wire.
   * Enforces ext allow-list, inferred MIME, optional HTML `accept`, size, and magic.
   */
  private async resolveFormFileAbsolute(
    accountId: string,
    relRaw: string,
    opts?: { accept?: string; mimeType?: string },
  ): Promise<
    | { ok: true; absolute: string; basename: string }
    | { ok: false; error: string; message: string }
  > {
    const rel = String(relRaw ?? "")
      .replace(/\\/g, "/")
      .replace(/^\.\/+/, "")
      .trim();
    if (!rel) {
      return {
        ok: false,
        error: "file_path",
        message: "file field requires a sandbox-relative path",
      };
    }
    if (
      rel.startsWith("/") ||
      /^[a-zA-Z]:/.test(rel) ||
      rel.includes("\0") ||
      rel.includes("://")
    ) {
      return {
        ok: false,
        error: "file_path",
        message: "host absolute / URL paths refused — use uploads/… jail path",
      };
    }
    const base = basename(rel);
    if (!base || base === "." || base === ".." || !isAllowedBrowserFormFileExt(base)) {
      return {
        ok: false,
        error: "file_mime",
        message: `disallowed file type for form upload: ${base || "(empty)"}`,
      };
    }
    const mime =
      (opts?.mimeType && String(opts.mimeType).trim()) ||
      mimeFromBrowserFormFileName(base) ||
      undefined;
    if (!isAllowedBrowserFormFileMime(mime)) {
      return {
        ok: false,
        error: "file_mime",
        message: `disallowed MIME for form upload: ${base}`,
      };
    }
    if (!matchesBrowserFormFileAccept(base, opts?.accept, mime)) {
      return {
        ok: false,
        error: "file_accept",
        message: `file does not match field accept (${opts?.accept ?? ""}): ${base}`,
      };
    }
    let absolute: string;
    try {
      const shareOrWs =
        rel === "share" ||
        rel.startsWith("share/") ||
        rel === "workspace" ||
        rel.startsWith("workspace/");
      if (shareOrWs) {
        const mounts = this.workspaceMountsFor
          ? await this.workspaceMountsFor(accountId)
          : [];
        const primary = mounts[0] as
          | { id: string; hostPath: string; mode: WorkspaceMode }
          | undefined;
        absolute = resolveSandboxPath({
          accountFilesRoot: this.paths.accountFiles(accountId),
          shareRoot: this.paths.shareDir,
          path: rel,
          write: false,
          workspaceMounts: mounts,
          workspaceRoot: primary?.hostPath ?? null,
          workspaceMode: primary?.mode ?? null,
        }).absolute;
      } else {
        absolute = safeJoin(this.paths.accountFiles(accountId), rel);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        ok: false,
        error: "file_path",
        message: `path jail refused: ${msg}`,
      };
    }
    const st = await stat(absolute).catch(() => null);
    if (!st || !st.isFile()) {
      return {
        ok: false,
        error: "file_missing",
        message: `file not found under jail: ${base}`,
      };
    }
    if (st.size <= 0) {
      return {
        ok: false,
        error: "file_empty",
        message: `empty file refused: ${base}`,
      };
    }
    if (st.size > CHAT_MEDIA_MAX_BYTES) {
      return {
        ok: false,
        error: "file_too_large",
        message: `file exceeds ${CHAT_MEDIA_MAX_BYTES} bytes: ${base}`,
      };
    }
    // V-OUT-26 — magic-byte refuse for PE/ELF/Mach-O even if renamed .pdf.
    try {
      const fh = await open(absolute, "r");
      try {
        const buf = Buffer.alloc(16);
        const { bytesRead } = await fh.read(buf, 0, 16, 0);
        if (isDeniedBrowserFormFileMagic(buf.subarray(0, bytesRead))) {
          return {
            ok: false,
            error: "file_mime",
            message: `executable / binary magic refused: ${base}`,
          };
        }
      } finally {
        await fh.close();
      }
    } catch {
      return {
        ok: false,
        error: "file_missing",
        message: `file not readable under jail: ${base}`,
      };
    }
    return { ok: true, absolute, basename: base };
  }

  private async writeScreenshot(
    page: PageLike,
    accountId: string,
    fullPage: boolean,
  ): Promise<{ path: string; bytes: number }> {
    const outDir = join(this.paths.accountFiles(accountId), "output", "browser");
    await mkdir(outDir, { recursive: true });
    const fileName = `shot-${Date.now()}.png`;
    const abs = join(outDir, fileName);
    await page.screenshot({ path: abs, fullPage, type: "png" });
    const st = await stat(abs).catch(() => null);
    if (st && st.size > BROWSER_CONTROL_SCREENSHOT_MAX_BYTES) {
      await unlink(abs).catch(() => undefined);
      throw Object.assign(
        new Error(
          `envoyhome.bad_params: screenshot exceeds ${BROWSER_CONTROL_SCREENSHOT_MAX_BYTES} bytes`,
        ),
        { code: "bad_params" },
      );
    }
    return { path: `output/browser/${fileName}`, bytes: st?.size ?? 0 };
  }

  /** Oasis renderPng geometry: document rect, fullDocument and scale for viewport captures. */
  private async writeOasisGeometryScreenshot(
    page: OasisBrowserPage,
    accountId: string,
    args: Record<string, unknown>,
  ): Promise<{
    path: string;
    bytes: number;
    rect?: { x: number; y: number; width: number; height: number };
    fullDocument?: boolean;
    scale?: number;
  }> {
    const fullDocument = args.fullDocument === true || args.fullPage === true;
    let rect: { x: number; y: number; width: number; height: number } | undefined;
    if (args.rect !== undefined) {
      if (!args.rect || typeof args.rect !== "object" || Array.isArray(args.rect)) {
        throw Object.assign(new Error("envoyhome.bad_params: screenshot rect must be {x,y,width,height}"), {
          code: "bad_params",
        });
      }
      const r = args.rect as Record<string, unknown>;
      const x = Number(r.x);
      const y = Number(r.y);
      const width = Number(r.width ?? r.w);
      const height = Number(r.height ?? r.h);
      if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
        throw Object.assign(
          new Error("envoyhome.bad_params: screenshot rect needs finite x/y and positive width/height"),
          { code: "bad_params" },
        );
      }
      if (fullDocument) {
        throw Object.assign(new Error("envoyhome.bad_params: screenshot accepts rect or fullDocument, not both"), {
          code: "bad_params",
        });
      }
      rect = { x, y, width, height };
    }
    let scale: number | undefined;
    if (args.scale !== undefined) {
      const raw = Number(args.scale);
      if (!Number.isFinite(raw)) {
        throw Object.assign(new Error("envoyhome.bad_params: screenshot scale must be finite"), {
          code: "bad_params",
        });
      }
      scale = Math.max(0.25, Math.min(2, raw));
    }
    const outDir = join(this.paths.accountFiles(accountId), "output", "browser");
    await mkdir(outDir, { recursive: true });
    const fileName = `shot-${Date.now()}.png`;
    const abs = join(outDir, fileName);
    const pngOptions: import("@oasiswww/browser").OasisRenderPngOptions = {
      ...(rect ? { rect } : {}),
      ...(fullDocument ? { fullDocument: true } : {}),
      ...(scale !== undefined ? { scale } : {}),
    };
    const bytes = await page.session.renderPng(pngOptions);
    await writeFile(abs, bytes);
    const st = await stat(abs).catch(() => null);
    if (st && st.size > BROWSER_CONTROL_SCREENSHOT_MAX_BYTES) {
      await unlink(abs).catch(() => undefined);
      throw Object.assign(
        new Error(
          `envoyhome.bad_params: screenshot exceeds ${BROWSER_CONTROL_SCREENSHOT_MAX_BYTES} bytes`,
        ),
        { code: "bad_params" },
      );
    }
    return {
      path: `output/browser/${fileName}`,
      bytes: st?.size ?? bytes.length,
      ...(rect ? { rect } : {}),
      ...(fullDocument ? { fullDocument: true } : {}),
      ...(scale !== undefined ? { scale } : {}),
    };
  }

  private async runWait(
    page: PageLike,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    const until = String(args.until ?? "load");
    const rawMs =
      typeof args.ms === "number"
        ? args.ms
        : typeof args.ms === "string"
          ? Number(args.ms)
          : NaN;
    if (Number.isFinite(rawMs) && rawMs > BROWSER_CONTROL_WAIT_MS_CAP) {
      throw Object.assign(
        new Error(
          `envoyhome.bad_params: wait ms exceeds ${BROWSER_CONTROL_WAIT_MS_CAP}`,
        ),
        { code: "bad_params" },
      );
    }
    const ms = Number.isFinite(rawMs) && rawMs > 0
      ? Math.min(BROWSER_CONTROL_WAIT_MS_CAP, Math.floor(rawMs))
      : until === "timeout"
        ? 1_000
        : BROWSER_CONTROL_WAIT_MS_CAP;
    const t0 = Date.now();
    let lastErr: string | undefined;
    for (let attempt = 1; attempt <= BROWSER_CONTROL_WAIT_RETRIES; attempt++) {
      try {
        if (until === "timeout") {
          if (typeof page.waitForTimeout === "function") {
            await page.waitForTimeout(ms);
          } else {
            await new Promise((r) => setTimeout(r, ms));
          }
        } else if (until === "selector") {
          const selector = String(args.selector ?? "").trim();
          if (!selector) {
            throw Object.assign(
              new Error("envoyhome.bad_params: wait until=selector requires selector"),
              { code: "bad_params" },
            );
          }
          if (typeof page.waitForSelector === "function") {
            await page.waitForSelector(selector, { timeout: ms });
          } else {
            // Mock / minimal page: poll locator.
            const deadline = Date.now() + ms;
            for (;;) {
              if ((await page.locator(selector).count()) > 0) break;
              if (Date.now() >= deadline) throw new Error("wait_timeout");
              await new Promise((r) => setTimeout(r, 50));
            }
          }
        } else if (until === "script") {
          const script = String(args.script ?? args.expression ?? "").trim();
          if (!script) {
            throw Object.assign(
              new Error("envoyhome.bad_params: wait until=script requires script"),
              { code: "bad_params" },
            );
          }
          if (typeof page.waitForScript !== "function") {
            throw Object.assign(
              new Error("envoyhome.tool_unavailable: wait until=script is unavailable for this profile"),
              { code: "tool_unavailable" },
            );
          }
          await page.waitForScript(script, { timeout: ms });
        } else if (until === "networkidle" || until === "load" || until === "domcontentloaded") {
          const state = until === "networkidle" ? "networkidle" : until === "load" ? "load" : "domcontentloaded";
          if (typeof page.waitForLoadState === "function") {
            await page.waitForLoadState(state, { timeout: ms });
          } else if (typeof page.waitForTimeout === "function") {
            await page.waitForTimeout(Math.min(ms, 100));
          }
        } else {
          throw Object.assign(
            new Error(`envoyhome.bad_params: unknown wait until: ${until}`),
            { code: "bad_params" },
          );
        }
        return JSON.stringify({
          action: "wait",
          profile,
          ok: true,
          until,
          waitedMs: Date.now() - t0,
          targetId,
          url: page.url(),
          snapshotId: session.snapshotByTab.get(targetId) ?? null,
        });
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
        if (err && typeof err === "object" && (err as { code?: string }).code === "bad_params") {
          throw err;
        }
        if (attempt >= BROWSER_CONTROL_WAIT_RETRIES) break;
      }
    }
    return JSON.stringify({
      action: "wait",
      profile,
      ok: false,
      until,
      waitedMs: Date.now() - t0,
      targetId,
      error: "wait_failed",
      message: lastErr ?? "wait failed",
    });
  }

  private async runPress(
    page: PageLike,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    const parsed = parsePressChord(String(args.key ?? args.text ?? ""), args.modifiers);
    const rawRepeat = Number(args.repeat);
    const repeat =
      args.repeat === undefined
        ? 1
        : Number.isInteger(rawRepeat) && rawRepeat >= 1
          ? Math.min(50, rawRepeat)
          : NaN;
    if (!Number.isFinite(repeat)) {
      throw Object.assign(new Error("envoyhome.bad_params: press repeat must be an integer 1..50"), {
        code: "bad_params",
      });
    }
    if (!page.keyboard?.press) {
      throw Object.assign(
        new Error("envoyhome.tool_unavailable: page keyboard not available"),
        { code: "tool_unavailable" },
      );
    }
    if (page.oasis === true) await (page as unknown as OasisBrowserPage).ensureNetworkTracker();
    for (let i = 0; i < repeat; i += 1) await page.keyboard.press(parsed.chord);
    // Press can submit forms / change focus — require a fresh snapshot before next act.
    this.clearTabSnapshot(session, targetId);
    return JSON.stringify({
      action: "press",
      profile,
      ok: true,
      key: parsed.key,
      chord: parsed.chord,
      ...(parsed.modifiers.length ? { modifiers: parsed.modifiers } : {}),
      ...(repeat > 1 ? { repeat } : {}),
      targetId,
      url: page.url(),
      snapshotConsumed: true,
    });
  }

  /** Browser-tool downloads: list completed Oasis downloads, optionally read text by id. */
  private async runOasisDownloads(
    page: OasisBrowserPage,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    let records: Awaited<ReturnType<OasisBrowserPage["listDownloads"]>>;
    try {
      records = await page.listDownloads();
    } catch (err) {
      return JSON.stringify({
        action: "downloads",
        profile,
        targetId,
        ok: false,
        error: "downloads_unavailable",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    const summary = (r: (typeof records)[number]) => ({
      id: r.id,
      filename: r.suggestedFilename,
      url: r.url,
      mimeType: r.mimeType,
      bytes: r.byteLength,
      state: r.state,
      ...(r.error ? { error: r.error } : {}),
    });
    const downloads = records.slice(-50).map(summary);
    const downloadId = String(args.downloadId ?? args.id ?? "").trim();
    if (!downloadId) {
      return JSON.stringify({ action: "downloads", profile, targetId, ok: true, downloads });
    }
    const record = records.find((r) => r.id === downloadId);
    if (!record) {
      return JSON.stringify({
        action: "downloads",
        profile,
        targetId,
        ok: false,
        error: "download_not_found",
        message: "unknown download id — call downloads to list them",
        downloads,
      });
    }
    if (record.state !== "completed") {
      return JSON.stringify({
        action: "downloads",
        profile,
        targetId,
        ok: false,
        error: "download_not_ready",
        message: `download state: ${record.state}`,
        download: summary(record),
      });
    }
    try {
      const maxChars = clampMaxChars(args.maxChars);
      // Do not read an unbounded download into memory just to truncate its text.
      // At most 4 UTF-8 bytes per code point read, with a small slack.
      const readCap = Math.max(64 * 1024, Math.min(8 * 1024 * 1024, maxChars * 4 + 1024));
      const handle = await open(record.savedPath, "r");
      let text = "";
      let truncated = false;
      try {
        const st = await handle.stat();
        const want = Math.min(st.size, readCap);
        const buf = Buffer.alloc(want);
        const { bytesRead } = await handle.read(buf, 0, want, 0);
        text = buf.subarray(0, bytesRead).toString("utf8");
        truncated = st.size > bytesRead || text.length > maxChars;
        if (text.length > maxChars) text = text.slice(0, maxChars);
      } finally {
        await handle.close().catch(() => undefined);
      }
      return JSON.stringify({
        action: "downloads",
        profile,
        targetId,
        ok: true,
        download: summary(record),
        text,
        truncated,
      });
    } catch (err) {
      return JSON.stringify({
        action: "downloads",
        profile,
        targetId,
        ok: false,
        error: "download_unreadable",
        message: err instanceof Error ? err.message : String(err),
        download: summary(record),
      });
    }
  }

  /** Print the current Oasis page to a PDF artifact under output/browser/. */
  private async runOasisPrint(
    page: OasisBrowserPage,
    accountId: string,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    const opts: import("@oasiswww/browser").PdfExportOptions = {};
    let preset: import("./browser-oasis.js").OasisPdfPreset | undefined;
    if (args.preset !== undefined) {
      const p = String(args.preset).trim().toLowerCase();
      if (!isOasisPdfPreset(p)) {
        throw Object.assign(new Error("envoyhome.bad_params: print preset must be report|app|scroll|deck"), {
          code: "bad_params",
        });
      }
      preset = p;
      Object.assign(opts, oasisPdfPresetOptions(p));
    }
    const formats = new Set(["LETTER", "LEGAL", "TABLOID", "A3", "A4", "A5"]);
    if (args.format !== undefined) {
      const f = String(args.format).toUpperCase();
      if (!formats.has(f)) {
        throw Object.assign(new Error("envoyhome.bad_params: print format must be LETTER|LEGAL|TABLOID|A3|A4|A5"), {
          code: "bad_params",
        });
      }
      (opts as Record<string, unknown>).format = f;
    }
    if (args.pageSize !== undefined) {
      if (!args.pageSize || typeof args.pageSize !== "object" || Array.isArray(args.pageSize)) {
        throw Object.assign(new Error("envoyhome.bad_params: print pageSize must be {width,height}"), {
          code: "bad_params",
        });
      }
      const p = args.pageSize as Record<string, unknown>;
      const width = Number(p.width);
      const height = Number(p.height);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw Object.assign(new Error("envoyhome.bad_params: print pageSize needs positive width/height"), {
          code: "bad_params",
        });
      }
      (opts as Record<string, unknown>).pageSize = { width, height };
    }
    for (const k of ["paperWidth", "paperHeight", "scale", "marginTop", "marginRight", "marginBottom", "marginLeft"]) {
      if (args[k] === undefined) continue;
      const n = Number(args[k]);
      if (!Number.isFinite(n) || n < 0) {
        throw Object.assign(new Error(`envoyhome.bad_params: print ${k} must be a finite non-negative number`), {
          code: "bad_params",
        });
      }
      (opts as Record<string, unknown>)[k] = n;
    }
    if (args.margins !== undefined) {
      if (!args.margins || typeof args.margins !== "object" || Array.isArray(args.margins)) {
        throw Object.assign(new Error("envoyhome.bad_params: print margins must be an object"), {
          code: "bad_params",
        });
      }
      const m = args.margins as Record<string, unknown>;
      const margins: Record<string, number> = {};
      for (const k of ["top", "right", "bottom", "left"]) {
        if (m[k] === undefined) continue;
        const n = Number(m[k]);
        if (!Number.isFinite(n) || n < 0) {
          throw Object.assign(new Error(`envoyhome.bad_params: print margins.${k} must be non-negative`), {
            code: "bad_params",
          });
        }
        margins[k] = n;
      }
      if (Object.keys(margins).length) (opts as Record<string, unknown>).margins = margins;
    }
    if (args.landscape !== undefined) (opts as Record<string, unknown>).landscape = args.landscape === true;
    if (args.printBackground !== undefined) (opts as Record<string, unknown>).printBackground = args.printBackground === true;
    if (args.mediaType === "print" || args.mediaType === "screen") (opts as Record<string, unknown>).mediaType = args.mediaType;
    if (args.layoutMode === "paged" || args.layoutMode === "continuous") (opts as Record<string, unknown>).layoutMode = args.layoutMode;
    if (args.layoutWidth === "paper" || args.layoutWidth === "viewport") {
      (opts as Record<string, unknown>).layoutWidth = args.layoutWidth;
    } else if (args.layoutWidth !== undefined) {
      const n = Number(args.layoutWidth);
      if (!Number.isFinite(n) || n <= 0) {
        throw Object.assign(new Error("envoyhome.bad_params: print layoutWidth must be paper|viewport or positive CSS px"), {
          code: "bad_params",
        });
      }
      (opts as Record<string, unknown>).layoutWidth = n;
    }
    for (const k of ["shrinkToFit", "wrapScrollableCodeBlocks", "compress"]) {
      if (args[k] !== undefined) (opts as Record<string, unknown>)[k] = args[k] === true;
    }
    if (typeof args.pageRanges === "string") (opts as Record<string, unknown>).pageRanges = args.pageRanges.slice(0, 120);
    if (typeof args.title === "string") (opts as Record<string, unknown>).title = args.title.slice(0, 200);

    let timeline: { frames: number; intervalMs: number; startMs: number } | undefined =
      preset === "deck" ? { ...OASIS_PDF_DECK_DEFAULTS } : undefined;
    if (args.frames !== undefined) {
      const n = Number(args.frames);
      if (!Number.isInteger(n) || n < 1 || n > 120) {
        throw Object.assign(new Error("envoyhome.bad_params: print frames must be an integer 1..120"), {
          code: "bad_params",
        });
      }
      timeline = {
        frames: n,
        intervalMs: timeline?.intervalMs ?? OASIS_PDF_DECK_DEFAULTS.intervalMs,
        startMs: timeline?.startMs ?? OASIS_PDF_DECK_DEFAULTS.startMs,
      };
    }
    for (const k of ["intervalMs", "startMs"] as const) {
      if (args[k] === undefined) continue;
      const n = Number(args[k]);
      if (!Number.isFinite(n) || n < 0) {
        throw Object.assign(new Error(`envoyhome.bad_params: print ${k} must be a finite non-negative number`), {
          code: "bad_params",
        });
      }
      if (!timeline) {
        throw Object.assign(new Error("envoyhome.bad_params: intervalMs/startMs require frames or preset=deck"), {
          code: "bad_params",
        });
      }
      timeline[k] = n;
    }

    const outDir = join(this.paths.accountFiles(accountId), "output", "browser");
    await mkdir(outDir, { recursive: true });
    const fileName = `page-${Date.now()}.pdf`;
    const abs = join(outDir, fileName);
    try {
      const bytes = timeline
        ? await page.printTimeline({ ...opts, ...timeline })
        : await page.printPdf(opts);
      if (bytes.length > DOCUMENT_EXPORT_MAX_OUTPUT_BYTES) {
        throw Object.assign(
          new Error(`envoyhome.bad_params: PDF exceeds ${DOCUMENT_EXPORT_MAX_OUTPUT_BYTES} bytes`),
          { code: "bad_params" },
        );
      }
      await writeFile(abs, bytes);
      return JSON.stringify({
        action: "print",
        profile,
        targetId,
        ok: true,
        path: `output/browser/${fileName}`,
        bytes: bytes.length,
        ...(opts.format ? { format: opts.format } : {}),
        ...(opts.mediaType ? { mediaType: opts.mediaType } : {}),
        ...(opts.landscape !== undefined ? { landscape: opts.landscape } : {}),
        ...(opts.pageRanges ? { pageRanges: opts.pageRanges } : {}),
        ...(preset ? { preset } : {}),
        ...(timeline ? { timeline: { ...timeline } } : {}),
        url: page.url(),
      });
    } catch (err) {
      if (err && typeof err === "object" && (err as { code?: string }).code === "bad_params") throw err;
      return JSON.stringify({
        action: "print",
        profile,
        targetId,
        ok: false,
        error: "print_failed",
        message: err instanceof Error ? err.message : String(err),
        url: page.url(),
      });
    }
  }

  /** Geometry-aware SDL search (ported from the DSH plugin), then stamp a fresh actionable snapshot. */
  private async runOasisFind(
    page: OasisBrowserPage,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const kind = typeof args.kind === "string" ? args.kind.trim().toUpperCase() : "";
    const rawRect = args.rect;
    let rect: { x: number; y: number; w: number; h: number } | undefined;
    if (rawRect !== undefined) {
      if (!rawRect || typeof rawRect !== "object" || Array.isArray(rawRect)) {
        throw Object.assign(new Error("envoyhome.bad_params: find rect must be {x,y,w,h}"), {
          code: "bad_params",
        });
      }
      const r = rawRect as Record<string, unknown>;
      const x = Number(r.x);
      const y = Number(r.y);
      const w = Number(r.w ?? r.width);
      const h = Number(r.h ?? r.height);
      if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) {
        throw Object.assign(new Error("envoyhome.bad_params: find rect requires finite x/y and positive w/h"), {
          code: "bad_params",
        });
      }
      rect = { x, y, w, h };
    }
    const minWidth =
      args.minWidth === undefined ? undefined : Number(args.minWidth);
    const minHeight =
      args.minHeight === undefined ? undefined : Number(args.minHeight);
    if (minWidth !== undefined && (!Number.isFinite(minWidth) || minWidth < 0)) {
      throw Object.assign(new Error("envoyhome.bad_params: find minWidth must be a non-negative number"), {
        code: "bad_params",
      });
    }
    if (minHeight !== undefined && (!Number.isFinite(minHeight) || minHeight < 0)) {
      throw Object.assign(new Error("envoyhome.bad_params: find minHeight must be a non-negative number"), {
        code: "bad_params",
      });
    }
    const visibleOnly = args.visibleOnly === true;
    let within = "";
    if (args.within !== undefined) {
      if (typeof args.within !== "string" || !args.within.trim()) {
        throw Object.assign(new Error("envoyhome.bad_params: find within must be a handle ref"), {
          code: "bad_params",
        });
      }
      within = args.within.trim();
    }
    if (within && rect) {
      throw Object.assign(new Error("envoyhome.bad_params: find accepts within or rect, not both"), {
        code: "bad_params",
      });
    }
    if (!query && !kind && !rect && !within && !visibleOnly && minWidth === undefined && minHeight === undefined) {
      throw Object.assign(new Error("envoyhome.bad_params: find requires query/kind or a geometry filter"), {
        code: "bad_params",
      });
    }
    const rawMax = Number(args.maxResults);
    const maxResults = Number.isFinite(rawMax) ? Math.max(1, Math.min(100, Math.floor(rawMax))) : 25;
    const snap = await this.stampSnapshot(
      session,
      targetId,
      page,
      clampMaxChars(args.maxChars),
      args.includeHidden === true,
    );
    const observation = page.lastObservation;
    if (!observation?.available) {
      return JSON.stringify({
        action: "find",
        profile,
        targetId,
        ok: false,
        error: "scene_unavailable",
        reason: observation?.reason ?? "observation unavailable",
      });
    }
    if (within) {
      const revision =
        typeof args.revision === "string" && args.revision.trim()
          ? args.revision.trim()
          : page.lastRevision;
      const resolved = page.session.resolveSceneHandle(within, revision);
      if (!resolved.ok) {
        return JSON.stringify({
          action: "find",
          profile,
          targetId,
          ok: false,
          error: resolved.reason === "stale-revision" ? "stale_revision" : "stale_ref",
          message: resolved.message,
          currentRevision: resolved.currentRevisionToken,
        });
      }
      rect = resolved.cssRect;
    }
    const documentObservation = await page.session.observeSpatialScene({
      mode: "document",
      includeOffscreenSummary: true,
    });
    if (!documentObservation.available) {
      return JSON.stringify({
        action: "find",
        profile,
        targetId,
        ok: false,
        error: "scene_unavailable",
        reason: documentObservation.reason,
      });
    }
    if (documentObservation.provenance.revisionToken !== page.lastRevision) {
      return JSON.stringify({
        action: "find",
        profile,
        targetId,
        ok: false,
        error: "stale_revision",
        message: "page changed during find — take a new snapshot",
        snapshotId: snap.snapshotId,
      });
    }
    const res = searchOasisSceneNodes(documentObservation.snapshot.nodes, {
      query,
      ...(kind ? { kind } : {}),
      maxResults,
      ...(rect ? { rect } : {}),
      visibleOnly,
      ...(minWidth !== undefined ? { minWidth } : {}),
      ...(minHeight !== undefined ? { minHeight } : {}),
    });
    const matches = res.matches.map((m) => ({ ...m, ref: m.handle }));
    return JSON.stringify({
      action: "find",
      profile,
      targetId,
      ok: true,
      query,
      ...(kind ? { kind } : {}),
      totalMatches: res.totalMatches,
      matches,
      ...(rect ? { rect } : {}),
      ...(visibleOnly ? { visibleOnly: true } : {}),
      ...(minWidth !== undefined ? { minWidth } : {}),
      ...(minHeight !== undefined ? { minHeight } : {}),
      ...(within ? { within } : {}),
      snapshotId: snap.snapshotId,
      ...(snap.sketch ? { sketch: snap.sketch } : {}),
      ...(snap.sketchTruncated ? { sketchTruncated: true } : {}),
    });
  }

  /** SDK structured scene diff (prealpha.13+), with secret-safe node summaries. */
  private async runOasisDiff(
    page: OasisBrowserPage,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    const sinceRevision =
      typeof args.sinceRevision === "string" ? args.sinceRevision.trim() : "";
    if (!sinceRevision) {
      throw Object.assign(
        new Error("envoyhome.bad_params: diff requires sinceRevision from a previous snapshot"),
        { code: "bad_params" },
      );
    }
    const delta = await page.diffSince(sinceRevision);
    if (!delta.available) {
      return JSON.stringify({
        action: "diff",
        profile,
        targetId,
        ok: false,
        error: "scene_unavailable",
        reason: delta.reason,
        revision: delta.revision,
      });
    }

    const snap = await this.stampSnapshot(
      session,
      targetId,
      page,
      clampMaxChars(args.maxChars),
      args.includeHidden === true,
    );
    if (delta.baselineMissing) {
      const fullSketch = redactSensitiveSketch(delta.sketch, delta.snapshot.nodes);
      const limit = clampMaxChars(args.maxChars);
      const sketch = fullSketch.length > limit ? fullSketch.slice(0, limit) : fullSketch;
      return JSON.stringify({
        action: "diff",
        profile,
        targetId,
        ok: true,
        baselineMissing: true,
        revision: delta.revision,
        snapshotId: snap.snapshotId,
        sketch,
        ...(fullSketch.length > limit ? { sketchTruncated: true } : {}),
      });
    }

    const sensitiveHandles = new Set(
      delta.snapshot.nodes.filter(isSensitiveSnapshotInput).map((node) => node.handle),
    );
    const briefNode = (node: { handle?: string; kind: string; name?: string; sourceId?: string; cssRect?: unknown }) => ({
      ...(node.handle ? { ref: node.handle } : {}),
      kind: node.kind,
      name: String(node.name ?? ""),
      ...(node.sourceId ? { sourceId: node.sourceId } : {}),
      ...(node.cssRect ? { cssRect: node.cssRect } : {}),
    });
    const fullText = redactSensitiveSketch(delta.diff.text, delta.snapshot.nodes);
    const limit = clampMaxChars(args.maxChars);
    const text = fullText.length > limit ? fullText.slice(0, limit) : fullText;
    return JSON.stringify({
      action: "diff",
      profile,
      targetId,
      ok: true,
      baselineMissing: false,
      revision: delta.revision,
      snapshotId: snap.snapshotId,
      unchanged: delta.diff.unchanged,
      addedCount: delta.diff.added.length,
      removedCount: delta.diff.removed.length,
      changedCount: delta.diff.changed.length,
      added: delta.diff.added.slice(0, 20).map(briefNode),
      removed: delta.diff.removed.slice(0, 20).map(briefNode),
      changed: delta.diff.changed.slice(0, 20).map((change) => ({
        sourceId: change.sourceId,
        ref: change.handle,
        kind: change.kind,
        name: change.name,
        changes: sensitiveHandles.has(change.handle)
          ? ["[redacted]"]
          : change.changes,
      })),
      text,
      ...(fullText.length > limit ? { textTruncated: true } : {}),
      ...(delta.diff.scrollChanged ? { scrollChanged: delta.diff.scrollChanged } : {}),
      ...(delta.diff.focusChanged ? { focusChanged: delta.diff.focusChanged } : {}),
    });
  }

  /** Resolve a current handle without dispatching input or returning field state values. */
  private async runOasisResolve(
    page: OasisBrowserPage,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    const ref = typeof args.ref === "string" ? args.ref.trim() : "";
    if (!ref) {
      throw Object.assign(new Error("envoyhome.bad_params: resolve requires ref"), {
        code: "bad_params",
      });
    }
    const revision =
      typeof args.revision === "string" && args.revision.trim()
        ? args.revision.trim()
        : page.lastRevision;
    const res = page.session.resolveSceneHandle(ref, revision);
    if (!res.ok) {
      return JSON.stringify({
        action: "resolve",
        profile,
        targetId,
        ok: false,
        error: res.reason,
        message: res.message,
        currentRevision: res.currentRevisionToken,
      });
    }
    return JSON.stringify({
      action: "resolve",
      profile,
      targetId,
      ok: true,
      ref,
      snapshotId: session.snapshotByTab.get(targetId) ?? null,
      target: {
        handle: res.handle,
        sourceId: res.sourceId,
        kind: res.kind,
        name: res.name,
        cssRect: res.cssRect,
        clippedCssRect: res.clippedCssRect,
        documentPoint: res.documentPoint,
        viewportPoint: res.viewportPoint,
        visible: res.visible,
        occluded: res.occluded,
        revision: res.provenance?.revisionToken,
      },
    });
  }

  /** Oasis scroll by absolute x/y or relative delta, then return a new snapshot. */
  private async runOasisScroll(
    page: OasisBrowserPage,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    const ref = typeof args.ref === "string" ? args.ref.trim() : "";
    if (ref) {
      const align = args.align === "start" ? "start" : "center";
      const moved = await page.scrollToHandle(ref, align);
      if (!moved.ok) {
        return JSON.stringify({
          action: "scroll",
          profile,
          targetId,
          ok: false,
          error: "stale_ref",
          message: moved.message,
        });
      }
      const snap = await this.stampSnapshot(
        session,
        targetId,
        page,
        clampMaxChars(args.maxChars),
        args.includeHidden === true,
      );
      return JSON.stringify({
        action: "scroll",
        profile,
        targetId,
        ok: true,
        scroll: moved.scroll,
        snapshotId: snap.snapshotId,
        snapshot: snap,
      });
    }
    const opts: { x?: number; y?: number; deltaX?: number; deltaY?: number } = {};
    let has = false;
    for (const key of ["x", "y", "deltaX", "deltaY"] as const) {
      if (args[key] === undefined) continue;
      const n = typeof args[key] === "number" ? (args[key] as number) : Number(args[key]);
      if (!Number.isFinite(n)) {
        throw Object.assign(new Error(`envoyhome.bad_params: scroll ${key} must be a number`), {
          code: "bad_params",
        });
      }
      opts[key] = n;
      has = true;
    }
    if (!has) {
      throw Object.assign(new Error("envoyhome.bad_params: scroll requires ref or x/y/deltaX/deltaY"), {
        code: "bad_params",
      });
    }
    const r = await page.scrollBy(opts);
    const snap = await this.stampSnapshot(
      session,
      targetId,
      page,
      clampMaxChars(args.maxChars),
      args.includeHidden === true,
    );
    return JSON.stringify({
      action: "scroll",
      profile,
      targetId,
      ok: true,
      scroll: r.scroll,
      documentExtent: r.documentExtent,
      viewport: r.viewport,
      snapshotId: snap.snapshotId,
      snapshot: snap,
    });
  }

  /** Add a coordinate grid overlay to a PNG crop (surgical visual QA). */
  private async addGridToPng(bytes: Buffer, grid: boolean | string): Promise<Buffer> {
    if (bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47) return bytes;
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (width < 1 || height < 1 || width > 4096 || height > 4096) return bytes;
    let cols = 10;
    let rows = 10;
    if (typeof grid === "string") {
      const m = /^(\d+)x(\d+)$/i.exec(grid.trim());
      if (m) {
        cols = Math.max(1, Math.min(20, Number(m[1])));
        rows = Math.max(1, Math.min(20, Number(m[2])));
      }
    }
    const lines: string[] = [];
    for (let i = 0; i <= cols; i += 1) {
      const x = (width * i) / cols;
      lines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="#111" stroke-opacity="0.45" stroke-width="1"/>`);
      lines.push(`<line x1="${x + 1}" y1="0" x2="${x + 1}" y2="${height}" stroke="#fff" stroke-opacity="0.5" stroke-width="1"/>`);
      if (i < cols) lines.push(`<text x="${x + 3}" y="13" font-size="11" fill="#111">${Math.round((i * 100) / cols)}</text>`);
    }
    for (let j = 0; j <= rows; j += 1) {
      const y = (height * j) / rows;
      lines.push(`<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#111" stroke-opacity="0.45" stroke-width="1"/>`);
      lines.push(`<line x1="0" y1="${y + 1}" x2="${width}" y2="${y + 1}" stroke="#fff" stroke-opacity="0.5" stroke-width="1"/>`);
      if (j > 0 && j < rows) lines.push(`<text x="3" y="${y - 3}" font-size="11" fill="#111">${Math.round((j * 100) / rows)}</text>`);
    }
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<image href="data:image/png;base64,${bytes.toString("base64")}" width="${width}" height="${height}"/>` +
      lines.join("") +
      `</svg>`;
    try {
      const mod = await import("@resvg/resvg-js");
      const resvg = new mod.Resvg(svg, { fitTo: { mode: "width", value: width } });
      return Buffer.from(resvg.render().asPng());
    } catch {
      return bytes;
    }
  }

  /** Write a screenshot cropped to one Oasis handle (surgical crop via renderPng). */
  private async writeOasisRefScreenshot(
    page: OasisBrowserPage,
    accountId: string,
    ref: string,
    args: Record<string, unknown>,
  ): Promise<{ path: string; bytes: number }> {
    const outDir = join(this.paths.accountFiles(accountId), "output", "browser");
    await mkdir(outDir, { recursive: true });
    const fileName = `crop-${Date.now()}.png`;
    const abs = join(outDir, fileName);
    const rawPad = Number(args.padding);
    const rawScale = Number(args.scale);
    const padding = Number.isFinite(rawPad) ? Math.max(0, Math.min(200, rawPad)) : 8;
    const scale = Number.isFinite(rawScale) ? Math.max(0.25, Math.min(2, rawScale)) : 1;
    let bytes = await page.screenshotRegion(ref, abs, { padding, scale });
    const grid = args.grid === true || typeof args.grid === "string" ? args.grid : false;
    if (grid) {
      bytes = await this.addGridToPng(bytes, grid);
      await writeFile(abs, bytes);
    }
    const st = await stat(abs).catch(() => null);
    if (st && st.size > BROWSER_CONTROL_SCREENSHOT_MAX_BYTES) {
      await unlink(abs).catch(() => undefined);
      throw Object.assign(
        new Error(
          `envoyhome.bad_params: screenshot exceeds ${BROWSER_CONTROL_SCREENSHOT_MAX_BYTES} bytes`,
        ),
        { code: "bad_params" },
      );
    }
    return { path: `output/browser/${fileName}`, bytes: st?.size ?? bytes.length };
  }

  /** Oasis pen strokes (stroke / stroke_batch) via SDK-level pointer dispatch. */
  private async runOasisStroke(
    page: OasisBrowserPage,
    session: BrowserSession,
    args: Record<string, unknown>,
    action: "stroke" | "stroke_batch",
    profile: BrowserProfile,
    targetId: string,
  ): Promise<string> {
    const currentSnap = session.snapshotByTab.get(targetId);
    const givenSnap = typeof args.snapshotId === "string" ? args.snapshotId.trim() : "";
    if (!givenSnap || !currentSnap || givenSnap !== currentSnap) {
      return JSON.stringify({
        action,
        profile,
        error: "stale_snapshot",
        message: "snapshotId missing or stale — take a new snapshot before stroke",
        targetId,
        expectedSnapshotId: currentSnap ?? null,
        gotSnapshotId: givenSnap || null,
      });
    }
    const list = action === "stroke_batch" ? (Array.isArray(args.actions) ? args.actions : []) : [args];
    if (list.length === 0) {
      throw Object.assign(new Error("envoyhome.bad_params: stroke_batch requires a non-empty actions array"), {
        code: "bad_params",
      });
    }
    if (list.length > 100) {
      throw Object.assign(new Error("envoyhome.bad_params: stroke_batch supports at most 100 actions"), {
        code: "bad_params",
      });
    }
    const batchRef = action === "stroke_batch"
      ? (typeof args.ref === "string" ? args.ref.trim() : typeof args.handle === "string" ? args.handle.trim() : "")
      : "";
    // App UIs can add / reorder scene nodes after the first stroke (e.g. a new
    // layer/history entry), so a handle re-resolved after an internal observe
    // may no longer point at the same canvas. Freeze the batch's initial box.
    const batchRect = batchRef ? (page.nodeForRef(batchRef)?.cssRect ?? null) : null;
    let strokeCount = 0;
    let keyCount = 0;
    let pointsDispatched = 0;
    let lastPointerType: string | undefined;
    for (let i = 0; i < list.length; i += 1) {
      const rec = list[i];
      if (!rec || typeof rec !== "object") {
        throw Object.assign(new Error(`envoyhome.bad_params: stroke action ${i} must be an object`), {
          code: "bad_params",
        });
      }
      const a = rec as Record<string, unknown>;
      const type = a.type === "pressKey" ? "pressKey" : "stroke";
      if (type === "pressKey") {
        const key = String(a.key ?? "");
        if (!key) {
          throw Object.assign(new Error(`envoyhome.bad_params: stroke action ${i} pressKey requires key`), {
            code: "bad_params",
          });
        }
        await page.session.pressKey(key);
        keyCount += 1;
        await page.observe();
        continue;
      }
      const points = Array.isArray(a.points) ? (a.points as Array<Record<string, unknown>>) : [];
      const explicitRef = typeof a.ref === "string" ? a.ref.trim() : typeof a.handle === "string" ? a.handle.trim() : "";
      const ref = explicitRef || batchRef;
      const coordinateSpace =
        a.coordinateSpace === "viewport" || a.coordinateSpace === "document" || a.coordinateSpace === "handle"
          ? a.coordinateSpace
          : ref
            ? "handle"
            : "viewport";
      const res = await page.strokeByRef({
        ...(ref ? { ref } : {}),
        ...(!explicitRef && batchRect ? { resolvedRect: batchRect } : {}),
        points: points as never,
        coordinateSpace,
        pointerType:
          a.pointerType === "mouse" || a.pointerType === "touch" || a.pointerType === "pen"
            ? a.pointerType
            : "pen",
        ...(Number.isFinite(Number(a.pointerId)) ? { pointerId: Number(a.pointerId) } : {}),
        ...(Number.isFinite(Number(a.twist)) ? { twist: Number(a.twist) } : {}),
        ...(Number.isFinite(Number(a.button)) ? { button: Number(a.button) } : {}),
        ...(Number.isFinite(Number(a.steps)) ? { steps: Number(a.steps) } : {}),
        ...(a.curve === "linear" || a.curve === "catmull-rom" || a.curve === "bezier"
          ? { curve: a.curve }
          : {}),
        ...(a.pressureProfile === "taper-both" ||
        a.pressureProfile === "taper-start" ||
        a.pressureProfile === "taper-end" ||
        a.pressureProfile === "flat"
          ? { pressureProfile: a.pressureProfile }
          : {}),
        ...(a.modifiers && typeof a.modifiers === "object"
          ? { modifiers: a.modifiers as Record<string, boolean> }
          : {}),
      });
      if (!res.ok) {
        return JSON.stringify({
          action,
          profile,
          targetId,
          ok: false,
          error: "stroke_failed",
          message: res.message,
          failedIndex: i,
          strokeCount,
          keyCount,
          pointsDispatched,
        });
      }
      strokeCount += 1;
      pointsDispatched += res.pointsDispatched;
      lastPointerType = res.pointerType;
    }
    this.clearTabSnapshot(session, targetId);
    return JSON.stringify({
      action,
      profile,
      targetId,
      ok: true,
      strokeCount,
      keyCount,
      pointsDispatched,
      ...(strokeCount === 1 && lastPointerType ? { pointerType: lastPointerType } : {}),
      snapshotConsumed: true,
      url: page.url(),
      revision: page.lastRevision,
    });
  }

  /** Oasis act path — handles + revisions instead of CSS locators. */
  private async runOasisAct(
    page: OasisBrowserPage,
    session: BrowserSession,
    input: {
      profile: BrowserProfile;
      origin: "attended" | "unattended";
      accountId: string;
      targetId: string;
      snapshotId: string;
      kind: string;
      ref: string;
      args: Record<string, unknown>;
      beforeUrl: string;
    },
  ): Promise<string> {
    const { profile, origin, accountId, targetId, snapshotId, kind, ref, args } = input;
    const fail = (error: string, message: string, extra?: Record<string, unknown>) =>
      JSON.stringify({
        action: "act",
        profile,
        kind,
        ref,
        ok: false,
        targetId,
        snapshotId,
        error,
        message,
        ...(extra ?? {}),
      });

    if (!page.hasRef(ref)) {
      return fail("stale_ref", "ref not found — take a new snapshot");
    }
    const revision = page.lastRevision;
    if (!revision) return fail("stale_ref", "no Oasis observation revision — take a new snapshot");
    // Wrap fetch/XHR before the action so a following wait until=networkidle sees it.
    await page.ensureNetworkTracker();

    let actionResult:
      | { ok?: boolean; reason?: string; message?: string; revision?: string }
      | undefined;

    if (kind === "click") {
      const clickOpts: Record<string, unknown> = { handle: ref, revision };
      for (const k of [
        "button",
        "clickCount",
        "offsetX",
        "offsetY",
        "ratioX",
        "ratioY",
        "altKey",
        "ctrlKey",
        "metaKey",
        "shiftKey",
      ]) {
        if (args[k] !== undefined) clickOpts[k] = args[k];
      }
      if (Array.isArray(args.modifiers)) {
        for (const m of args.modifiers) {
          const name = String(m).toLowerCase();
          if (name === "alt" || name === "option") clickOpts.altKey = true;
          else if (name === "control" || name === "ctrl") clickOpts.ctrlKey = true;
          else if (name === "meta" || name === "cmd" || name === "command") clickOpts.metaKey = true;
          else if (name === "shift") clickOpts.shiftKey = true;
        }
      }
      if (typeof clickOpts.clickCount === "number") {
        clickOpts.clickCount = Math.max(1, Math.min(3, Math.floor(clickOpts.clickCount)));
      }
      actionResult = await page.session.clickHandle(clickOpts as never);
    } else if (kind === "hover") {
      const hov = await page.hoverHandle(ref);
      if (!hov.ok) return fail("act_failed", hov.message);
      actionResult = { ok: true };
    } else if (kind === "type") {
      const typeOpts: Record<string, unknown> = {
        handle: ref,
        text: String(args.text ?? ""),
        revision,
        clear: true,
      };
      if (args.keystrokes === true) typeOpts.keystrokes = true;
      if (args.submit === true) typeOpts.submit = true;
      actionResult = await page.session.typeIntoHandle(typeOpts as never);
    } else if (kind === "select") {
      const sel = await page.selectByValue(ref, String(args.value ?? args.text ?? ""));
      if (!sel.ok) return fail("act_failed", sel.message);
      actionResult = { ok: true };
    } else if (kind === "drag") {
      const toRef = String(args.toRef ?? "").trim();
      if (!toRef) {
        throw Object.assign(new Error("envoyhome.bad_params: drag requires toRef"), {
          code: "bad_params",
        });
      }
      if (!page.hasRef(toRef)) return fail("stale_ref", "drag target ref not found");
      const rawSteps = Number(args.steps);
      const steps = Number.isFinite(rawSteps) ? Math.max(1, Math.min(64, Math.floor(rawSteps))) : 8;
      const waypoints: Array<{ x: number; y: number }> = [];
      const rawPath = Array.isArray(args.path) ? args.path : Array.isArray(args.waypoints) ? args.waypoints : [];
      for (const point of rawPath) {
        if (!point || typeof point !== "object") {
          throw Object.assign(new Error("envoyhome.bad_params: drag path entries must be {x,y}"), {
            code: "bad_params",
          });
        }
        const x = Number((point as Record<string, unknown>).x);
        const y = Number((point as Record<string, unknown>).y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          throw Object.assign(new Error("envoyhome.bad_params: drag path entries need finite x/y"), {
            code: "bad_params",
          });
        }
        waypoints.push({ x, y });
      }
      const dr = await page.dragByHandle(ref, toRef, steps, waypoints);
      if (!dr.ok) return fail("act_failed", dr.message);
      actionResult = { ok: true };
    } else {
      throw Object.assign(new Error(`envoyhome.bad_params: unknown act kind: ${kind}`), {
        code: "bad_params",
      });
    }

    if (actionResult && actionResult.ok === false) {
      return fail(
        actionResult.reason ?? "act_failed",
        actionResult.message ?? "Oasis action refused",
      );
    }
    if (actionResult?.revision) page.noteActionRevision(actionResult.revision);

    let sceneDiff: string | undefined;
    let sceneDiffTruncated = false;
    try {
      const delta = await page.diffSince(revision);
      if (delta.available && delta.baselineMissing === false) {
        const safeDiffText = redactSensitiveSketch(delta.diff.text, delta.snapshot.nodes);
        const diffLimit = clampMaxChars(args.maxChars);
        if (safeDiffText.length > diffLimit) {
          sceneDiff = safeDiffText.slice(0, diffLimit);
          sceneDiffTruncated = true;
        } else {
          sceneDiff = safeDiffText;
        }
      }
    } catch {
      /* diff is additive; never fail the action for it */
    }

    const verifyMode = parseVerifyMode(args.verify, origin);
    let verify: Record<string, unknown> | undefined;
    if (verifyMode === "text") {
      let text = await page.innerText("body").catch(() => "");
      text = (text || "").trim();
      const truncated = text.length > BROWSER_CONTROL_VERIFY_TEXT_CHARS;
      if (truncated) text = text.slice(0, BROWSER_CONTROL_VERIFY_TEXT_CHARS);
      verify = { mode: "text", url: page.url(), text, truncated };
    } else if (verifyMode === "screenshot") {
      const shot = await this.writeScreenshot(page as unknown as PageLike, accountId, false);
      verify = {
        mode: "screenshot",
        url: page.url(),
        path: shot.path,
        bytes: shot.bytes,
      };
    }

    this.clearTabSnapshot(session, targetId);
    return JSON.stringify({
      action: "act",
      profile,
      kind,
      ref,
      ok: true,
      targetId,
      snapshotId,
      snapshotConsumed: true,
      beforeUrl: input.beforeUrl,
      url: page.url(),
      ...(verify ? { verify } : { verify: { mode: "none" } }),
      ...(sceneDiff ? { diff: sceneDiff } : {}),
      ...(sceneDiffTruncated ? { diffTruncated: true } : {}),
    });
  }

  private async runAct(
    page: PageLike,
    session: BrowserSession,
    args: Record<string, unknown>,
    profile: BrowserProfile,
    origin: "attended" | "unattended",
    accountId: string,
    targetId: string,
  ): Promise<string> {
    const currentSnap = session.snapshotByTab.get(targetId);
    const givenSnap = typeof args.snapshotId === "string" ? args.snapshotId.trim() : "";
    if (!givenSnap || !currentSnap || givenSnap !== currentSnap) {
      return JSON.stringify({
        action: "act",
        profile,
        error: "stale_snapshot",
        message: "snapshotId missing or stale — take a new snapshot",
        targetId,
        expectedSnapshotId: currentSnap ?? null,
        gotSnapshotId: givenSnap || null,
      });
    }

    const beforeUrl = page.url();
    const title = await page.title().catch(() => "");
    const textSample = await page.innerText("body").catch(() => "");
    const stampedEls = session.elementsByTab.get(targetId) ?? [];
    const blocked = detectBrowserBlocked({
      url: beforeUrl,
      title,
      textSample: textSample.slice(0, 2_000),
      mode: "act",
    });
    if (blocked) {
      return JSON.stringify({
        action: "act",
        profile,
        ok: false,
        targetId,
        snapshotId: currentSnap,
        blocked: blocked.blocked,
        message: blocked.message,
        url: beforeUrl,
      });
    }

    const kind = String(args.kind ?? "click");
    const ref = String(args.ref ?? args.selector ?? "").trim();
    if (!ref) {
      throw Object.assign(new Error("envoyhome.bad_params: act requires ref"), {
        code: "bad_params",
      });
    }
    // §9.5i / V-OUT-21 — refuse mutating acts on payment field refs even when page chrome is quiet.
    const targetMeta = stampedEls.find((e) => String(e.ref ?? "") === ref);
    if (
      targetMeta &&
      isPaymentFieldElement(targetMeta) &&
      (kind === "type" || kind === "click" || kind === "select" || kind === "drag")
    ) {
      return JSON.stringify({
        action: "act",
        profile,
        ok: false,
        kind,
        ref,
        targetId,
        snapshotId: currentSnap,
        blocked: "payment",
        message:
          "Payment / card field refused — use propose_handoff (https Open); Home will not fill card data.",
        url: beforeUrl,
      });
    }
    if (page.oasis === true) {
      return await this.runOasisAct(page as unknown as OasisBrowserPage, session, {
        profile,
        origin,
        accountId,
        targetId,
        snapshotId: currentSnap,
        kind,
        ref,
        args,
        beforeUrl,
      });
    }
    const selector = ref.startsWith("[data-eh-ref=") ? ref : `[data-eh-ref="${ref}"]`;
    const loc = page.locator(selector);
    const count = await loc.count();
    if (count < 1) {
      return JSON.stringify({
        action: "act",
        profile,
        error: "stale_ref",
        message: "ref not found — take a new snapshot",
        targetId,
        snapshotId: currentSnap,
      });
    }
    const el = loc.nth(0);
    if (kind === "click") {
      await el.click({ timeout: 10_000 });
    } else if (kind === "type") {
      await el.fill(String(args.text ?? ""), { timeout: 10_000 });
    } else if (kind === "select") {
      await el.selectOption(String(args.value ?? args.text ?? ""));
    } else if (kind === "drag") {
      const toRef = String(args.toRef ?? "").trim();
      if (!toRef) {
        throw Object.assign(new Error("envoyhome.bad_params: drag requires toRef"), {
          code: "bad_params",
        });
      }
      const toSel = toRef.startsWith("[data-eh-ref=") ? toRef : `[data-eh-ref="${toRef}"]`;
      const toLoc = page.locator(toSel);
      if ((await toLoc.count()) < 1) {
        return JSON.stringify({
          action: "act",
          profile,
          error: "stale_ref",
          kind: "drag",
          snapshotId: currentSnap,
        });
      }
      await el.dragTo(toLoc.nth(0) as unknown as { click(): Promise<void> });
    } else {
      throw Object.assign(new Error(`envoyhome.bad_params: unknown act kind: ${kind}`), {
        code: "bad_params",
      });
    }

    const verifyMode = parseVerifyMode(args.verify, origin);
    let verify: Record<string, unknown> | undefined;
    if (verifyMode === "text") {
      let text = await page.innerText("body").catch(() => "");
      text = (text || "").trim();
      const truncated = text.length > BROWSER_CONTROL_VERIFY_TEXT_CHARS;
      if (truncated) text = text.slice(0, BROWSER_CONTROL_VERIFY_TEXT_CHARS);
      verify = {
        mode: "text",
        url: page.url(),
        text,
        truncated,
      };
    } else if (verifyMode === "screenshot") {
      const shot = await this.writeScreenshot(page, accountId, false);
      verify = {
        mode: "screenshot",
        url: page.url(),
        path: shot.path,
        bytes: shot.bytes,
      };
    }

    // Consume snapshot after a mutating act — force a fresh snapshot before next act.
    this.clearTabSnapshot(session, targetId);

    return JSON.stringify({
      action: "act",
      profile,
      kind,
      ref,
      ok: true,
      targetId,
      snapshotId: currentSnap,
      snapshotConsumed: true,
      beforeUrl,
      url: page.url(),
      ...(verify ? { verify } : { verify: { mode: "none" } }),
    });
  }

  private requireFocusedPage(
    session: BrowserSession,
    targetIdRaw: unknown,
  ): PageLike {
    const targetId =
      typeof targetIdRaw === "string" && targetIdRaw.trim()
        ? targetIdRaw.trim()
        : session.focusedId;
    if (!targetId || !session.tabs.has(targetId)) {
      throw Object.assign(
        new Error("envoyhome.bad_params: no focused tab — open or navigate first"),
        { code: "bad_params" },
      );
    }
    session.focusedId = targetId;
    return session.tabs.get(targetId)!;
  }

  private async buildSnapshot(
    page: PageLike,
    maxChars: number,
    includeHidden: boolean,
    aperture?: OasisObservationAperture,
  ): Promise<{
    elements: Array<Record<string, unknown>>;
    truncated: boolean;
    sketch?: string;
    sketchTruncated?: boolean;
    scene?: Record<string, unknown>;
  }> {
    const cap = BROWSER_CONTROL_SNAPSHOT_ELEMENT_CAP;
    if (page.oasis === true) {
      const oasisPage = page as unknown as OasisBrowserPage;
      const observation = await oasisPage.observe({ ...aperture, includeOffscreenSummary: true });
      if (!observation.available) return { elements: [], truncated: false };
      const converted = spatialSnapshotToElements(observation.snapshot, {
        includeHidden:
          includeHidden ||
          !!aperture?.camera ||
          aperture?.includeUnpainted === true ||
          observation.snapshot.mode !== "viewport",
        cap,
      });
      mergeOasisFormExtras(converted.elements, await collectOasisFormExtras(oasisPage));
      if (mergeOasisDraggableElements(observation.snapshot, converted.elements, await collectOasisDraggableElements(oasisPage), cap)) {
        converted.truncated = true;
      }
      let list = converted.elements;
      let truncated = converted.truncated;
      if (JSON.stringify(list).length > maxChars) {
        truncated = true;
        list = [];
        for (const el of converted.elements) {
          const next = [...list, el];
          if (JSON.stringify(next).length > maxChars) break;
          list = next;
        }
      }
      let sketch: string | undefined = observation.sketch
        ? redactSensitiveSketch(observation.sketch, observation.snapshot.nodes)
        : observation.sketch;
      let sketchTruncated = false;
      const sketchBudget = maxChars - JSON.stringify(list).length - 400;
      if (sketch && sketchBudget > 200) {
        if (sketch.length > sketchBudget) {
          sketch = sketch.slice(0, sketchBudget);
          sketchTruncated = true;
        }
      } else if (sketch) {
        sketch = undefined;
        sketchTruncated = true;
      }
      const scene = {
        schemaVersion: observation.snapshot.schemaVersion,
        url: observation.snapshot.url,
        title: observation.snapshot.title,
        provenance: observation.snapshot.provenance,
        rootHandles: observation.snapshot.rootHandles,
        digest: observation.snapshot.digest,
        mode: observation.snapshot.mode,
        subtreeRootHandle: observation.snapshot.subtreeRootHandle,
        viewport: observation.snapshot.viewport,
        scroll: observation.snapshot.scroll,
        documentExtent: observation.snapshot.documentExtent,
        focusedHandle: observation.snapshot.focusedHandle,
        offscreenSummary: observation.snapshot.offscreenSummary,
        orderDivergence: observation.snapshot.orderDivergence,
        nodeCount: observation.snapshot.nodes.length,
        truncatedNodeCount: observation.snapshot.truncatedNodeCount,
      };
      return {
        elements: list,
        truncated,
        ...(sketch ? { sketch } : {}),
        ...(sketchTruncated ? { sketchTruncated: true } : {}),
        scene,
      };
    }
    const elements = await page.evaluate(
      ((opts: { cap: number; includeHidden: boolean }) => {
        const roleSel =
          '[role="link"],[role="button"],[role="textbox"],[role="checkbox"],[role="combobox"],[role="tab"],[role="menuitem"]';
        const nodes = document.querySelectorAll(
          `a[href], button, input, textarea, select, [role="button"], [onclick], ${roleSel}`,
        );
        const isVisible = (el: Element) => {
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden") return false;
          const r = (el as HTMLElement).getBoundingClientRect?.();
          if (r && (r.width === 0 || r.height === 0)) return false;
          return true;
        };
        const out: Array<Record<string, unknown>> = [];
        let i = 0;
        for (const el of Array.from(nodes)) {
          if (out.length >= opts.cap) break;
          const input = el as HTMLInputElement;
          const inputType =
            el.tagName === "INPUT" ? String(input.type || "text").toLowerCase() : "";
          const isFileInput = el.tagName === "INPUT" && inputType === "file";
          const visible = isVisible(el);
          // File inputs are often visually hidden — still stamp them (P2-J).
          if (!opts.includeHidden && !visible && !isFileInput) continue;
          const ref = String(i++);
          el.setAttribute("data-eh-ref", ref);
          const role =
            el.getAttribute("role") ||
            (el.tagName === "A"
              ? "link"
              : el.tagName === "BUTTON"
                ? "button"
                : el.tagName === "INPUT"
                  ? inputType === "checkbox"
                    ? "checkbox"
                    : "textbox"
                  : el.tagName === "TEXTAREA"
                    ? "textbox"
                    : el.tagName === "SELECT"
                      ? "combobox"
                      : el.tagName.toLowerCase());
          const name = (
            el.getAttribute("aria-label") ||
            (el as HTMLElement).innerText ||
            input.placeholder ||
            el.getAttribute("name") ||
            ""
          )
            .trim()
            .slice(0, 80);
          const row: Record<string, unknown> = {
            ref,
            selector: `[data-eh-ref="${ref}"]`,
            tag: el.tagName.toLowerCase(),
            role,
            name: name || "(no name)",
            visible,
            text: name || "(no text)",
          };
          if (inputType) row.inputType = inputType;
          const nameAttr = el.getAttribute("name");
          if (nameAttr) row.nameAttr = nameAttr.slice(0, 80);
          const placeholder = input.placeholder;
          if (placeholder) row.placeholder = String(placeholder).slice(0, 80);
          const autocomplete = el.getAttribute("autocomplete");
          if (autocomplete) row.autocomplete = autocomplete.slice(0, 80);
          if (isFileInput) {
            const accept = el.getAttribute("accept");
            if (accept) row.accept = accept.slice(0, 200);
            if ((el as HTMLInputElement).multiple === true) row.multiple = true;
          }
          const hasRequired =
            (typeof (el as HTMLElement).hasAttribute === "function" &&
              (el as HTMLElement).hasAttribute("required")) ||
            el.getAttribute("aria-required") === "true";
          if (hasRequired) row.required = true;
          if (el.tagName === "SELECT") {
            const selectEl = el as HTMLSelectElement;
            const opts = Array.from(selectEl.options || []).map((o) => ({
              value: String(o.value ?? "").slice(0, 200),
              label: String(o.label || o.text || o.value || "").slice(0, 200),
            }));
            if (opts.length) row.selectOptions = opts.slice(0, 48);
          }
          out.push(row);
        }
        return out;
      }) as (arg: unknown) => Array<Record<string, unknown>>,
      { cap, includeHidden },
    );
    let truncated = false;
    let list = elements;
    const packed = JSON.stringify(list);
    if (packed.length > maxChars) {
      truncated = true;
      list = [];
      for (const el of elements) {
        const next = [...list, el];
        if (JSON.stringify(next).length > maxChars) break;
        list = next;
      }
    }
    return { elements: list, truncated };
  }

  private async stopAllManagedSessions(): Promise<void> {
    const keys = [...this.sessions.keys()].filter((k) => k.endsWith(":managed"));
    for (const key of keys) {
      const accountId = key.slice(0, -":managed".length);
      await this.stopSession(accountId, "managed");
    }
  }

  private async ensureSession(
    accountId: string,
    profile: BrowserProfile,
  ): Promise<BrowserSession> {
    this.gcIdle();
    const key = this.sessionKey(accountId, profile);
    const existing = this.sessions.get(key);
    const readiness =
      profile === "managed" ? await probeEngineReadiness() : null;
    const managedFromFactory = profile === "managed" && !!this.pageFactory;
    const effectiveManaged =
      profile === "managed" && readiness
        ? managedFromFactory
          ? "oasis"
          : resolveManagedEngine(this.cfg.managedEngine, readiness)
        : null;
    const managedRunnable =
      profile === "managed" && readiness
        ? managedFromFactory
          ? true
          : isHeadlessEngineReady(effectiveManaged, readiness)
        : false;

    if (existing && existing.profile === profile) {
      // Oasis is the only managed engine; any legacy session is torn down.
      if (profile === "managed") {
        const sessionEngine = existing.managedEngine ?? "oasis";
        const want = effectiveManaged ?? "oasis";
        if (sessionEngine !== want || !managedRunnable) {
          await this.stopSession(accountId, profile);
        } else {
          existing.lastUsedAt = Date.now();
          return existing;
        }
      } else {
        existing.lastUsedAt = Date.now();
        return existing;
      }
    } else if (existing) {
      await this.stopSession(accountId, existing.profile);
    }

    if (this.pageFactory && profile === "managed") {
      const session: BrowserSession = {
        profile,
        attachOnly: false,
        browser: { close: async () => undefined },
        context: {
          newPage: () => this.pageFactory!(),
          close: async () => undefined,
        },
        tabs: new Map(),
        snapshotByTab: new Map(),
        elementsByTab: new Map(),
        snapshotSeq: 0,
        focusedId: null,
        lastUsedAt: Date.now(),
        managedEngine: effectiveManaged ?? "oasis",
      };
      this.sessions.set(key, session);
      return session;
    }

    if (profile === "personal" || profile === "remote") {
      return this.connectCdpSession(accountId, profile);
    }

    // Managed profile requires Oasis (personal/remote have their own path).
    if (!managedRunnable || !effectiveManaged) {
      throw Object.assign(
        new Error(
          `envoyhome.tool_unavailable: ${this.managedUnavailableReason(
            this.cfg.managedEngine,
            oasisInstallHint(),
          )}`,
        ),
        { code: "tool_unavailable" },
      );
    }
    // Oasis is the only managed browser engine.
    return this.startManagedOasisSession(accountId, key);
  }

  private async startManagedOasisSession(
    accountId: string,
    key: string,
  ): Promise<BrowserSession> {
    const mod = await loadOasisBrowserSdk();
    const profileDir = this.managedProfileDir(accountId);
    await mkdir(profileDir, { recursive: true });
    const downloadsDir = join(profileDir, "downloads");
    await mkdir(downloadsDir, { recursive: true });

    const raw = await mod.launch({
      headless: true,
      profileDir,
      downloadsDir,
      viewport: { width: 1280, height: 800 },
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      ...(this.oasisAllowPrivateNetworkForTests ? { allowPrivateNetwork: true } : {}),
      requestPolicy: createOasisRequestPolicy({
        allowPrivateNetwork: this.oasisAllowPrivateNetworkForTests,
      }),
    });
    const oasisSession = asOasisSession(raw);
    if (!oasisSession) {
      await (raw as { close?: () => Promise<void> }).close?.().catch(() => undefined);
      throw Object.assign(
        new Error("envoyhome.tool_unavailable: Oasis SDK session shape is not compatible"),
        { code: "tool_unavailable" },
      );
    }
    const page = new OasisBrowserPage(oasisSession);
    const browserSession: BrowserSession = {
      profile: "managed",
      attachOnly: false,
      browser: { close: async () => await page.close() },
      context: {
        newPage: async () => page,
        close: async () => await page.close(),
      },
      tabs: new Map(),
      snapshotByTab: new Map(),
      elementsByTab: new Map(),
      snapshotSeq: 0,
      focusedId: null,
      lastUsedAt: Date.now(),
      managedEngine: "oasis",
      oasisPage: page,
    };
    this.sessions.set(key, browserSession);
    return browserSession;
  }

  private async connectCdpSession(
    accountId: string,
    profile: "personal" | "remote",
  ): Promise<BrowserSession> {
    const endpoint =
      profile === "personal"
        ? assertPersonalCdpEndpoint(this.cfg.personal.cdpEndpoint || DEFAULT_PERSONAL_CDP).href
        : this.buildRemoteEndpoint();
    if (profile === "remote" && !endpoint) {
      throw Object.assign(new Error("envoyhome.tool_unavailable: remote CDP URL not set"), {
        code: "tool_unavailable",
      });
    }

    let browser: { close(): Promise<void> };
    let context: BrowserSession["context"];

    if (this.cdpConnect) {
      const connected = await this.cdpConnect(endpoint);
      browser = connected.browser;
      const ctxs = connected.browser.contexts();
      const first = ctxs[0];
      context = {
        newPage: () => (first ? first.newPage() : this.pageFactory!()),
        close: async () => undefined,
      };
      if (first) {
        for (const p of first.pages()) {
          // leave existing pages; map on demand
          void p;
        }
      }
    } else if (this.pageFactory) {
      browser = { close: async () => undefined };
      context = {
        newPage: () => this.pageFactory!(),
        close: async () => undefined,
      };
    } else {
      // Elevated profiles: attach to the Owner's real Chrome via raw CDP.
      const { connectChromeCdp } = await import("./browser-cdp.js");
      const cdpBrowser = await connectChromeCdp(endpoint);
      browser = cdpBrowser;
      const ctxs = cdpBrowser.contexts();
      const defaultCtx = ctxs[0];
      if (!defaultCtx) {
        await cdpBrowser.close().catch(() => undefined);
        throw Object.assign(
          new Error("envoyhome.tool_unavailable: Chrome CDP has no usable browser context"),
          { code: "tool_unavailable" },
        );
      }
      context = defaultCtx as unknown as BrowserSession["context"];
    }

    const session: BrowserSession = {
      profile,
      attachOnly: true,
      browser,
      context,
      tabs: new Map(),
      snapshotByTab: new Map(),
      elementsByTab: new Map(),
      snapshotSeq: 0,
      focusedId: null,
      lastUsedAt: Date.now(),
    };
    this.sessions.set(this.sessionKey(accountId, profile), session);
    return session;
  }

  private async newPage(session: BrowserSession): Promise<PageLike> {
    return session.context.newPage();
  }

  private async stopSession(accountId: string, profile: BrowserProfile): Promise<void> {
    const key = this.sessionKey(accountId, profile);
    const session = this.sessions.get(key);
    if (!session) return;
    this.sessions.delete(key);
    for (const page of session.tabs.values()) {
      // Don't close attached personal/remote tabs the user may still need —
      // only disconnect. Managed tabs we opened can close.
      if (!session.attachOnly) {
        await page.close().catch(() => undefined);
      }
    }
    if (!session.attachOnly) {
      await session.context.close().catch(() => undefined);
    }
    // connectOverCDP browser.close() disconnects; for attachOnly that is OK.
    await session.browser.close().catch(() => undefined);
  }

  private gcIdle(): void {
    const now = Date.now();
    for (const [key, session] of this.sessions) {
      if (now - session.lastUsedAt > BROWSER_CONTROL_IDLE_MS) {
        const [accountId, profile] = key.split(":") as [string, BrowserProfile];
        void this.stopSession(accountId, profile);
      }
    }
  }

  async shutdown(): Promise<void> {
    const keys = [...this.sessions.keys()];
    for (const key of keys) {
      const [accountId, profile] = key.split(":") as [string, BrowserProfile];
      await this.stopSession(accountId, profile);
    }
  }
}
