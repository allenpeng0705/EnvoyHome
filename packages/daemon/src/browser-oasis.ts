// Oasis managed browser engine — lies behind the builtin `browser` tool.
// Design §9.5g / stage: "Oasis managed engine" (2026-12-23).
//
// The Oasis SDK is loaded dynamically so the daemon can still boot on platforms
// where @oasiswww/browser (or its native optional dependency) is unavailable.
//
// SSRF: the managed launch in browser-control attaches createOasisRequestPolicy
// (host/credential checks + resolved-address checks) via Oasis prealpha.15's
// requestPolicy hook. Oasis also denies private networks by default; test
// fixtures opt in explicitly through BrowserControlService's test flag.

import { writeFile } from "node:fs/promises";

import type {
  OasisSession,
  PdfExportOptions,
  PdfTimelineOptions,
  SpatialSceneObservation,
  SpatialSceneSnapshot,
  SpatialSceneNode,
} from "@oasiswww/browser";

export type OasisPdfPreset = "report" | "app" | "scroll" | "deck";
export const OASIS_PDF_DECK_DEFAULTS = { frames: 8, intervalMs: 100, startMs: 0 } as const;

/** Mirror the Oasis CLI preset defaults (typed SDK has no preset field). */
export function oasisPdfPresetOptions(preset: OasisPdfPreset): Partial<PdfExportOptions> {
  switch (preset) {
    case "report":
      return { mediaType: "print", layoutMode: "paged", layoutWidth: "paper", shrinkToFit: true };
    case "app":
      return { mediaType: "screen", layoutMode: "paged", layoutWidth: "viewport", shrinkToFit: false };
    case "scroll":
      return { mediaType: "screen", layoutMode: "continuous", layoutWidth: "viewport", shrinkToFit: false };
    case "deck":
      return { mediaType: "screen", layoutMode: "paged", layoutWidth: "viewport", shrinkToFit: false };
  }
}

export function isOasisPdfPreset(value: unknown): value is OasisPdfPreset {
  return value === "report" || value === "app" || value === "scroll" || value === "deck";
}

export type OasisRuntimeStatus = {
  status: "ready" | "missing";
  installHint: string;
};

export function oasisInstallHint(): string {
  const platformSupported =
    (process.platform === "darwin" && process.arch === "arm64") ||
    (process.platform === "win32" && process.arch === "x64");
  if (!platformSupported) {
    return "Oasis pre-alpha supports macOS (Apple Silicon) and Windows (x64) only";
  }
  return "Install @oasiswww/browser and start the daemon with Node --experimental-vm-modules";
}

/**
 * Probe the Oasis runtime. Cheap and non-spawning:
 *  - package importable (optional native dependency present),
 *  - supported platform,
 *  - Node can create SourceTextModule (flag is on).
 */
export async function probeOasisRuntime(): Promise<OasisRuntimeStatus> {
  const platformSupported =
    (process.platform === "darwin" && process.arch === "arm64") ||
    (process.platform === "win32" && process.arch === "x64");
  if (!platformSupported) {
    return { status: "missing", installHint: oasisInstallHint() };
  }
  try {
    const vm = await import("node:vm");
    const sourceTextModule = (vm as unknown as { SourceTextModule?: unknown }).SourceTextModule;
    if (typeof sourceTextModule !== "function") {
      return {
        status: "missing",
        installHint:
          "Oasis needs Node --experimental-vm-modules (start the daemon with that flag)",
      };
    }
    await import("@oasiswww/browser");
    return { status: "ready", installHint: "" };
  } catch (err) {
    return {
      status: "missing",
      installHint: `Oasis runtime unavailable: ${
        err instanceof Error ? err.message : String(err)
      }. ${oasisInstallHint()}`,
    };
  }
}

const INTERACTIVE_KINDS = new Set([
  "LINK",
  "BUTTON",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "CHECKBOX",
  "RADIO",
  "SWITCH",
  "TAB",
  "MENUITEM",
]);

const KIND_ROLE: Record<string, string> = {
  LINK: "link",
  BUTTON: "button",
  INPUT: "textbox",
  TEXTAREA: "textbox",
  SELECT: "combobox",
  CHECKBOX: "checkbox",
  RADIO: "radio",
  SWITCH: "switch",
  TAB: "tab",
  MENUITEM: "menuitem",
};

function isVisible(v: string): boolean {
  return v === "visible" || v === "partially-clipped";
}

/**
 * Convert an Oasis spatial snapshot into the flat Elements projection used by
 * the builtin `browser` tool. All 38 SDL kinds are represented; `interactive`
 * marks the actionable subset and `ref` is the Oasis `@eN` handle.
 */
const SENSITIVE_SNAPSHOT_VALUE_RE =
  /\b(password|passwd|passcode|pin|otp|2fa|mfa|one[-\s]?time|verification\s*code|secret|token)\b|密码|验证码|校验码/i;

const HEADING_KINDS = new Set(["HEADING", "SECTION", "ARTICLE", "HEADER", "MAIN", "NAV", "FOOTER"]);

export function isSensitiveSnapshotInput(node: SpatialSceneNode): boolean {
  return (
    String(node.state.inputType ?? "").toLowerCase() === "password" ||
    SENSITIVE_SNAPSHOT_VALUE_RE.test(String(node.name ?? "")) ||
    SENSITIVE_SNAPSHOT_VALUE_RE.test(String(node.state.placeholder ?? ""))
  );
}

/** Remove sensitive input values that Oasis still prints in its raw SDL sketch. */
export function redactSensitiveSketch(
  sketch: string,
  nodes: readonly SpatialSceneNode[],
): string {
  const handles = new Set(nodes.filter(isSensitiveSnapshotInput).map((n) => n.handle));
  if (handles.size === 0) return sketch;
  return sketch
    .split("\n")
    .map((line) => {
      const handle = /(?:^|\s)(@e[0-9]+)(?=\s|$)/.exec(line)?.[1];
      if (!handle || !handles.has(handle)) return line;
      return line
        .replace(/\b(val|href|placeholder)=("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g, '$1="[redacted]"')
        .replace(/\boptions=\[[^\]]*\]/g, 'options=["[redacted]"]');
    })
    .join("\n");
}

export function spatialSnapshotToElements(
  snapshot: SpatialSceneSnapshot,
  opts?: { includeHidden?: boolean; cap?: number },
): { elements: Array<Record<string, unknown>>; truncated: boolean } {
  const cap = opts?.cap ?? 150;
  const includeHidden = opts?.includeHidden === true;
  const elements: Array<Record<string, unknown>> = [];
  let truncated = false;

  for (const node of snapshot.nodes) {
    if (elements.length >= cap) {
      truncated = true;
      break;
    }
    const interactive = INTERACTIVE_KINDS.has(node.kind);
    const visible = isVisible(node.visibility);
    // File inputs are often visually hidden; keep them (old snapshot behavior).
    const isFileInput = node.state.inputType === "file";
    if (!visible && !includeHidden && !isFileInput) continue;

    const state = node.state;
    const name = node.name || "(no name)";
    const el: Record<string, unknown> = {
      ref: node.handle,
      interactive,
      kind: node.kind,
      tag: node.tag ?? node.kind.toLowerCase(),
      role: node.role ?? KIND_ROLE[node.kind] ?? node.kind.toLowerCase(),
      name,
      visible,
      text: node.text || name || "(no text)",
      // additive fields from Oasis's visual scene
      visibility: node.visibility,
      sourceId: node.sourceId,
      rect: node.rect,
      cssRect: node.cssRect,
      ...(node.clippedCssRect ? { clippedCssRect: node.clippedCssRect } : {}),
      logicalIndex: node.logicalIndex,
      paintIndex: node.paintIndex,
      ...(node.parentHandle ? { parentHandle: node.parentHandle } : {}),
      ...(node.visual ? { visual: node.visual } : {}),
      ...(node.overlaps?.length ? { overlaps: node.overlaps } : {}),
      ...(node.childrenHandles?.length ? { childrenHandles: node.childrenHandles } : {}),
      ...(node.nestedFrame ? { nestedFrame: node.nestedFrame } : {}),
    };
    if (node.state.occluded) el.occluded = true;
    if (node.state.topLayer) el.topLayer = true;
    if (state.inputType) el.inputType = state.inputType;
    if (state.placeholder) el.placeholder = state.placeholder;
    if (state.required) el.required = true;
    if (state.readonly) el.readonly = true;
    if (state.disabled) el.disabled = true;
    if (typeof state.checked === "boolean") el.checked = state.checked;
    if (state.expanded !== undefined) el.expanded = state.expanded;
    if (state.focused) el.focused = true;
    if (state.focusable) el.focusable = true;
    if (state.open !== undefined) el.open = state.open;
    if (state.current) el.current = state.current;
    if (state.alt) el.alt = state.alt;
    if (state.headingLevel !== undefined) el.headingLevel = state.headingLevel;
    if (state.scrollport) el.scrollport = state.scrollport;
    if (state.clipped) el.clipped = true;
    if (state.unpainted) el.unpainted = true;
    if (state.front) el.front = true;
    if (state.href) el.href = state.href;
    if (state.selected) el.selected = true;
    // Never copy password/OTP-like values into the model-facing snapshot.
    if (state.value !== undefined && !isSensitiveSnapshotInput(node)) el.value = state.value;
    if (Array.isArray(state.options)) {
      el.selectOptions = state.options.map((label) => ({
        value: String(label),
        label: String(label),
      }));
    }
    elements.push(el);
  }
  return { elements, truncated };
}

export type OasisSceneFilter = {
  query?: string;
  kind?: string;
  maxResults?: number;
  rect?: { x: number; y: number; w: number; h: number };
  visibleOnly?: boolean;
  minWidth?: number;
  minHeight?: number;
};

/**
 * Geometry-aware SDL search over an observed document. Ported from the DSH
 * Oasis plugin's searchSceneNodes. Raw state values are used only for matching,
 * never copied into a match.
 */
export function searchOasisSceneNodes(
  nodes: readonly SpatialSceneNode[],
  opt: OasisSceneFilter = {},
): { totalMatches: number; matches: Array<Record<string, unknown>> } {
  const needle = String(opt.query ?? "").trim().toLowerCase();
  const wantedKind = opt.kind ? String(opt.kind).toUpperCase() : undefined;
  const ranked: Array<{ node: SpatialSceneNode; index: number; score: number }> = [];
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    if (wantedKind && node.kind !== wantedKind) continue;
    if (opt.visibleOnly && node.visibility !== "visible" && node.visibility !== "partially-clipped") {
      continue;
    }
    if (opt.rect) {
      const box = node.cssRect;
      if (
        !box ||
        box.x < opt.rect.x ||
        box.y < opt.rect.y ||
        box.x + box.w > opt.rect.x + opt.rect.w ||
        box.y + box.h > opt.rect.y + opt.rect.h
      ) {
        continue;
      }
    }
    if (opt.minWidth !== undefined && !(node.cssRect?.w >= opt.minWidth)) continue;
    if (opt.minHeight !== undefined && !(node.cssRect?.h >= opt.minHeight)) continue;
    const haystack = [node.name, node.text, node.state?.value, node.state?.placeholder, node.state?.href]
      .filter((value): value is string => typeof value === "string")
      .join("\n")
      .toLowerCase();
    if (needle.length > 0 && !haystack.includes(needle)) continue;
    let score = 1;
    if (node.kind === "HEADING" || HEADING_KINDS.has(node.kind)) score = 10;
    if (node.kind === "LINK") score = 2;
    if (needle.length > 0 && String(node.name ?? "").toLowerCase() === needle) score += 5;
    ranked.push({ node, index, score });
  }
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  const limited = ranked.slice(0, Math.max(1, Math.min(100, Number(opt.maxResults) || 25)));
  return {
    totalMatches: ranked.length,
    matches: limited.map(({ node }) => ({
      handle: node.handle,
      kind: node.kind,
      name: node.name,
      text: node.text,
      ...(!isSensitiveSnapshotInput(node) && node.state?.href !== undefined
        ? { href: node.state.href }
        : {}),
      ...(node.sourceId === undefined ? {} : { sourceId: node.sourceId }),
      ...(node.clippedCssRect === undefined ? {} : { clippedCssRect: node.clippedCssRect }),
      ...(node.visibility === undefined ? {} : { visibility: node.visibility }),
      ...(node.visual === undefined ? {} : { visual: node.visual }),
      cssRect: node.cssRect,
      visibleInViewport:
        node.visibility === "visible" || node.visibility === "partially-clipped",
      scrollTargetY: Math.max(0, Math.round(node.cssRect.y - 80)),
    })),
  };
}

/** Minimum shape of the Oasis SDK session we call. Keeps tests injectable. */
export type OasisSessionLike = Pick<
  OasisSession,
  | "url"
  | "title"
  | "html"
  | "evaluate"
  | "wait"
  | "waitForSelector"
  | "waitForScript"
  | "observeSpatialScene"
  | "findInScene"
  | "diffSpatialScene"
  | "resolveSceneHandle"
  | "clickHandle"
  | "typeIntoHandle"
  | "fillForm"
  | "pressKey"
  | "scroll"
  | "setInputFiles"
  | "listDownloads"
  | "renderPdf"
  | "renderPdfTimeline"
  | "renderPng"
  | "open"
  | "close"
  | "back"
  | "forward"
  | "reload"
>;

export function asOasisSession(s: unknown): OasisSessionLike | null {
  const x = s as Partial<OasisSessionLike> | null;
  if (!x || typeof x !== "object") return null;
  return typeof x.observeSpatialScene === "function" &&
    typeof x.clickHandle === "function" &&
    typeof x.evaluate === "function"
    ? (x as OasisSessionLike)
    : null;
}

export type OasisFormExtra = {
  tag: string;
  type: string;
  nameAttr?: string;
  autocomplete?: string;
  accept?: string;
  multiple?: boolean;
  placeholder?: string;
  selectOptions?: Array<{ value: string; label: string }>;
};

/**
 * Collect HTML form attributes the Oasis spatial state does not expose:
 * name/autocomplete/accept/multiple. Best-effort via the same session.evaluate.
 */
export async function collectOasisFormExtras(
  page: OasisBrowserPage,
): Promise<OasisFormExtra[]> {
  try {
    const expr = `JSON.stringify((() => {
      const out = [];
      const vis = (e) => {
        const s = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        if (s.display === 'none' || s.visibility === 'hidden') return false;
        return r.width > 0 && r.height > 0;
      };
      for (const e of document.querySelectorAll('input,select,textarea')) {
        const tag = e.tagName.toLowerCase();
        const type = String(e.type || '').toLowerCase();
        if (type === 'hidden') continue;
        if (!vis(e) && type !== 'file') continue;
        out.push({
          tag: e.tagName.toLowerCase(), type,
          nameAttr: e.getAttribute('name') || '',
          autocomplete: e.getAttribute('autocomplete') || '',
          accept: e.getAttribute('accept') || '',
          multiple: e.multiple === true,
          placeholder: e.getAttribute('placeholder') || '',
          selectOptions: tag === 'select' ? [...e.options].map(o => ({ value: String(o.value), label: String(o.label || o.textContent || '') })) : undefined
        });
      }
      return out;
    })())`;
    const raw = await page.session.evaluate(expr);
    if (typeof raw !== 'string') return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? (arr as OasisFormExtra[]) : [];
  } catch {
    return [];
  }
}

/**
 * Match extras to snapshot elements by tag + input type in DOM order
 * (Oasis snapshot order is logical/source order). Skip on uncertainty.
 */
export function mergeOasisFormExtras(
  elements: Array<Record<string, unknown>>,
  extras: OasisFormExtra[],
): void {
  let j = 0;
  for (const el of elements) {
    const tag = String(el.tag ?? '').toLowerCase();
    if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') continue;
    const inputType = String(el.inputType ?? '').toLowerCase();
    let k = j;
    while (
      k < extras.length &&
      (extras[k]!.tag !== tag || (tag === 'input' && inputType && extras[k]!.type !== inputType))
    ) {
      k += 1;
    }
    if (k >= extras.length) continue;
    const x = extras[k]!;
    if (x.nameAttr) el.nameAttr = x.nameAttr;
    if (x.autocomplete) el.autocomplete = x.autocomplete;
    if (x.accept) el.accept = x.accept;
    if (x.multiple === true) el.multiple = true;
    if (x.placeholder && !el.placeholder) el.placeholder = x.placeholder;
    if (tag === 'select' && Array.isArray(x.selectOptions) && x.selectOptions.length > 0) {
      el.selectOptions = x.selectOptions.map((o) => ({ value: String(o.value), label: String(o.label) }));
    }
    j = k + 1;
  }
}

/**
 * In-page network activity tracker. Oasis prealpha has no CDP Network event API,
 * so networkidle is based on wrapping fetch/XMLHttpRequest (installed before
 * actions) plus resource timing entries. It tracks top-page activity, not
 * workers/service workers.
 */
const NETWORK_TRACKER_EXPR = `(() => {
  if (window.__envoyhomeNetIdle) return true;
  const state = { inflight: 0, lastActivity: performance.now() };
  window.__envoyhomeNetIdle = state;
  const bump = () => { state.lastActivity = performance.now(); };
  try {
    const originalFetch = window.fetch;
    if (typeof originalFetch === 'function') {
      window.fetch = function (...args) {
        state.inflight += 1; bump();
        let result;
        try { result = originalFetch.apply(this, args); }
        catch (err) { state.inflight = Math.max(0, state.inflight - 1); throw err; }
        return Promise.resolve(result).finally(() => {
          state.inflight = Math.max(0, state.inflight - 1); bump();
        });
      };
    }
  } catch {}
  try {
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (...args) {
      state.inflight += 1; bump();
      this.addEventListener('loadend', () => {
        state.inflight = Math.max(0, state.inflight - 1); bump();
      }, { once: true });
      return originalSend.apply(this, args);
    };
  } catch {}
  try {
    if (typeof PerformanceObserver === 'function') {
      const observer = new PerformanceObserver((list) => {
        if (list.getEntries().length > 0) bump();
      });
      observer.observe({ type: 'resource', buffered: false });
      state.observer = observer;
    }
  } catch {}
  return true;
})()`;

export type OasisObservationAperture = {
  mode?: "viewport" | "document" | "subtree";
  handle?: string;
  camera?: { x: number; y: number; width: number; height: number };
  /** SDL options from SpatialSceneObservationOptions. */
  includeUnpainted?: boolean;
  includeNestedFrames?: boolean;
  pageIndex?: number;
  maxBytes?: number;
};

export type OasisDraggableProbe = { name: string; x: number; y: number; w: number; h: number };

/** Native HTML draggable elements (draggable="true") missing from the semantic snapshot projection. */
export async function collectOasisDraggableElements(
  page: OasisBrowserPage,
): Promise<OasisDraggableProbe[]> {
  try {
    const raw = await page.session.evaluate(
      `JSON.stringify([...document.querySelectorAll('[draggable="true"]')].map(e => {` +
        `const r = e.getBoundingClientRect();` +
        `return { name: String(e.getAttribute('aria-label') || e.innerText || e.textContent || '').trim().slice(0, 80), x: r.x, y: r.y, w: r.width, h: r.height };` +
        `}))`,
    );
    if (typeof raw !== 'string') return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? (arr as OasisDraggableProbe[]) : [];
  } catch {
    return [];
  }
}

/**
 * Add a projected element for a draggable div/text whose underlying snapshot node is TEXT
 * (Oasis does not surface the containing div as a node). Uses the text node's handle so
 * dragByHandle can dispatch pointer events at its rect.
 */
export function mergeOasisDraggableElements(
  snapshot: SpatialSceneSnapshot,
  elements: Array<Record<string, unknown>>,
  drags: OasisDraggableProbe[],
  cap = 150,
): boolean {
  let appended = false;
  for (const d of drags) {
    if (elements.length >= cap) break;
    if (!d.name) continue;
    const candidate = snapshot.nodes.find((n) => {
      if (n.visibility !== "visible" && n.visibility !== "partially-clipped") return false;
      if (!(n.name === d.name || n.name.includes(d.name) || d.name.includes(n.name))) return false;
      const cx = n.cssRect.x + n.cssRect.w / 2;
      const cy = n.cssRect.y + n.cssRect.h / 2;
      return cx >= d.x && cx <= d.x + d.w && cy >= d.y && cy <= d.y + d.h;
    });
    if (!candidate) continue;
    const existing = elements.find((e) => e.ref === candidate.handle);
    if (existing) {
      existing.draggable = true;
      continue;
    }
    if (elements.some((e) => e.sourceId === candidate.sourceId)) continue;
    elements.push({
      ref: candidate.handle,
      tag: candidate.tag ?? "div",
      role: candidate.role ?? "button",
      name: candidate.name || d.name,
      visible: true,
      text: candidate.text || candidate.name || d.name,
      visibility: candidate.visibility,
      sourceId: candidate.sourceId,
      draggable: true,
    });
    appended = true;
  }
  return appended;
}

/**
 * A small PageLike-shaped facade over one Oasis SDK session.
 * The builtin browser tool keeps its existing action/snapshot code; for the
 * Oasis engine we replace the snapshot projection and handle-addressed acts.
 */
export class OasisBrowserPage {
  readonly oasis = true;
  lastObservation: SpatialSceneObservation | null = null;
  lastRevision = "";
  private closed = false;
  private sourceIdByRef = new Map<string, string>();

  constructor(readonly session: OasisSessionLike) {}

  // --- PageLike surface the generic browser-control code still uses ---------

  async goto(_url: string, _opts?: { waitUntil?: string; timeout?: number }): Promise<unknown> {
    // Oasis.open settles after load + JS quiescence (we measured this), which is
    // at least as strong as the standard domcontentloaded.
    const result = await this.session.open(_url);
    await this.ensureNetworkTracker();
    return result;
  }

  async goBack(): Promise<unknown> {
    const result = await this.session.back();
    await this.ensureNetworkTracker();
    return result;
  }

  async goForward(): Promise<unknown> {
    const result = await this.session.forward();
    await this.ensureNetworkTracker();
    return result;
  }

  async reload(): Promise<unknown> {
    const result = await this.session.reload();
    await this.ensureNetworkTracker();
    return result;
  }

  url(): string {
    return this.session.url;
  }

  async title(): Promise<string> {
    return this.session.title ?? "";
  }

  async content(): Promise<string> {
    return await this.session.html();
  }

  async innerText(selector: string): Promise<string> {
    const expr = `(() => { const e = document.querySelector(${JSON.stringify(
      selector,
    )}); return e ? (e.innerText || e.textContent || "") : ""; })()`;
    try {
      return String(await this.session.evaluate(expr));
    } catch {
      return "";
    }
  }

  async evaluate<T>(
    fn: (() => T | Promise<T>) | ((arg: unknown) => T | Promise<T>),
    arg?: unknown,
  ): Promise<T> {
    const body = fn.toString();
    const expr =
      arg === undefined ? `(${body})()` : `(${body})(${JSON.stringify(arg)})`;
    return (await this.session.evaluate(expr)) as T;
  }

  async screenshot(opts: {
    path: string;
    fullPage?: boolean;
    type?: string;
  }): Promise<Buffer> {
    const bytes = await this.session.renderPng({
      fullDocument: opts.fullPage === true,
    });
    await writeFile(opts.path, bytes);
    return Buffer.from(bytes);
  }

  /** Install/keep the in-page fetch/XHR tracker; call before actions that may start requests. */
  async ensureNetworkTracker(): Promise<boolean> {
    try {
      await this.session.evaluate(NETWORK_TRACKER_EXPR);
      return true;
    } catch {
      return false;
    }
  }

  async waitForLoadState(state: string, opts?: { timeout?: number }): Promise<void> {
    const timeoutMs = opts?.timeout ?? 30_000;
    if (state === "domcontentloaded") {
      await this.session.waitForScript("document.readyState !== 'loading'", { timeoutMs });
      return;
    }
    if (state === "networkidle") {
      await this.session.waitForScript("document.readyState === 'complete'", { timeoutMs });
      const installed = await this.ensureNetworkTracker();
      if (installed) {
        await this.session.waitForScript(
          "(() => { const s = window.__envoyhomeNetIdle; return document.readyState === 'complete' && !!s && s.inflight === 0 && performance.now() - s.lastActivity >= 500; })()",
          { timeoutMs },
        );
      } else {
        await this.session.wait(500);
      }
      return;
    }
    await this.session.waitForScript("document.readyState === 'complete'", { timeoutMs });
  }

  async waitForSelector(selector: string, opts?: { timeout?: number }): Promise<unknown> {
    return await this.session.waitForSelector(selector, {
      timeoutMs: opts?.timeout ?? 30_000,
    });
  }

  async waitForScript(expression: string, opts?: { timeout?: number }): Promise<unknown> {
    return await this.session.waitForScript(expression, {
      timeoutMs: opts?.timeout ?? 30_000,
    });
  }

  async evaluateExpression(expression: string): Promise<unknown> {
    return await this.session.evaluate(expression);
  }

  async waitForTimeout(ms: number): Promise<void> {
    await this.session.wait(ms);
  }

  readonly keyboard = {
    press: async (key: string): Promise<void> => {
      await this.session.pressKey(key);
    },
  };

  /** Print the current settled page to a vector PDF with Oasis's typesetter. */
  async printPdf(options?: PdfExportOptions): Promise<Uint8Array> {
    return await this.session.renderPdf(options);
  }

  /** Render a deterministic multi-frame vector PDF deck (Oasis PDF timeline). */
  async printTimeline(options: PdfTimelineOptions): Promise<Uint8Array> {
    return await this.session.renderPdfTimeline(options);
  }

  /** List Oasis downloads (waits for in-flight downloads to finish). */
  async listDownloads() {
    return await this.session.listDownloads({ waitForPending: true });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.session.close().catch(() => undefined);
  }

  /** Unsupported: Oasis has no CSS selector locator API. Oasis paths use refs. */
  locator(_selector: string): never {
    throw new Error(
      "envoyhome.tool_unavailable: Oasis page locator() is not supported — act on refs from snapshot",
    );
  }

  // --- Oasis observation / ref helpers -------------------------------------

  async observe(
    opts?: OasisObservationAperture & { includeOffscreenSummary?: boolean },
  ): Promise<SpatialSceneObservation> {
    const obs = await this.session.observeSpatialScene({
      // A camera is its own aperture; do not force mode=viewport when it is present.
      ...(opts?.mode ? { mode: opts.mode } : !opts?.camera ? { mode: "viewport" as const } : {}),
      ...(opts?.handle ? { handle: opts.handle } : {}),
      ...(opts?.camera ? { camera: opts.camera } : {}),
      ...(opts?.includeOffscreenSummary ? { includeOffscreenSummary: true } : {}),
      ...(opts?.includeUnpainted !== undefined ? { includeUnpainted: opts.includeUnpainted } : {}),
      ...(opts?.includeNestedFrames !== undefined ? { includeNestedFrames: opts.includeNestedFrames } : {}),
      ...(opts?.pageIndex !== undefined ? { pageIndex: opts.pageIndex } : {}),
      ...(opts?.maxBytes !== undefined ? { maxBytes: opts.maxBytes } : {}),
    });
    this.lastObservation = obs;
    this.lastRevision = obs.available ? obs.provenance.revisionToken : "";
    const ids = new Map<string, string>();
    if (obs.available && obs.snapshot) {
      for (const n of obs.snapshot.nodes) ids.set(n.handle, n.sourceId);
    }
    this.sourceIdByRef = ids;
    return obs;
  }

  /** Oasis document-scope scene search. Handles are valid for `lastRevision`/current pane. */
  async findInScene(
    query: string,
    opts?: { kind?: string; maxResults?: number },
  ) {
    return await this.session.findInScene({
      ...(query ? { query } : {}),
      ...(opts?.kind ? { kind: opts.kind } : {}),
      ...(opts?.maxResults ? { maxResults: opts.maxResults } : {}),
    });
  }

  /** Compare the current viewport scene with a revision previously observed here. */
  async diffSince(revision: string) {
    return await this.session.diffSpatialScene({
      mode: "viewport",
      sinceRevision: revision,
    });
  }

  /** Scroll this page (absolute x/y or relative deltaX/deltaY). */
  async scrollBy(opts: { x?: number; y?: number; deltaX?: number; deltaY?: number }) {
    const r = await this.session.scroll(opts);
    this.noteActionRevision(r.revision);
    return r;
  }

  /** Surgical screenshot crop by Oasis handle/revision (not full page). */
  async screenshotRegion(
    ref: string,
    path: string,
    opts?: { padding?: number; scale?: number },
  ): Promise<Buffer> {
    const bytes = await this.session.renderPng({
      handle: ref,
      revision: this.lastRevision,
      ...(opts?.padding !== undefined ? { padding: opts.padding } : {}),
      ...(opts?.scale !== undefined ? { scale: opts.scale } : {}),
    });
    await writeFile(path, bytes);
    return Buffer.from(bytes);
  }

  snapshotNodes(): readonly SpatialSceneNode[] {
    const o = this.lastObservation;
    return o && o.available ? o.snapshot.nodes : [];
  }

  nodeForRef(ref: string): SpatialSceneNode | null {
    return this.snapshotNodes().find((n) => n.handle === ref) ?? null;
  }

  hasRef(ref: string): boolean {
    return this.nodeForRef(ref) !== null;
  }

  /** True if an observation is available and a current revision is known. */
  requireRevision(): string {
    return this.lastRevision;
  }

  /** Remember a revision returned by an action (some Oasis actions return one). */
  noteActionRevision(revision: string | undefined): void {
    if (typeof revision === "string" && revision.length > 0) this.lastRevision = revision;
  }


  /** Hover a resolved handle: use Oasis's handle resolution then pointer movement. */
  async hoverHandle(
    handle: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!this.hasRef(handle)) return { ok: false, message: "hover ref not found — take a new snapshot" };
    let res: ReturnType<OasisSessionLike["resolveSceneHandle"]>;
    try {
      res = this.session.resolveSceneHandle(handle, this.lastRevision);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    if (!res.ok) return { ok: false, message: res.message || res.reason };
    if (res.occluded) return { ok: false, message: "hover target is occluded" };
    const page = (this.session as unknown as {
      page?: { dispatchCoordinatePointerMove?: (o: unknown) => Promise<unknown> };
    }).page;
    if (!page?.dispatchCoordinatePointerMove) {
      return { ok: false, message: "Oasis pointer dispatch API is not available in this build" };
    }
    await page.dispatchCoordinatePointerMove({
      x: res.viewportPoint.x,
      y: res.viewportPoint.y,
      buttons: 0,
    });
    await this.session.wait(30);
    await this.observe();
    return { ok: true };
  }

  /** Scroll an observed handle toward the center (or start) of the viewport. */
  async scrollToHandle(
    handle: string,
    align: "center" | "start" = "center",
  ): Promise<{ ok: true; scroll: { x: number; y: number } } | { ok: false; message: string }> {
    const obs = this.lastObservation;
    if (!obs || !obs.available) return { ok: false, message: "page observation unavailable" };
    let res: ReturnType<OasisSessionLike["resolveSceneHandle"]>;
    try {
      res = this.session.resolveSceneHandle(handle, this.lastRevision);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    if (!res.ok) return { ok: false, message: res.message || res.reason };
    const vh = obs.snapshot.viewport.height;
    const docH = obs.snapshot.documentExtent.height;
    const wanted = obs.snapshot.scroll.y + res.viewportPoint.y - (align === "start" ? 0 : vh / 2);
    const y = Math.max(0, Math.round(Math.min(Math.max(0, docH - vh), wanted)));
    const result = await this.session.scroll({ y });
    this.noteActionRevision(result.revision);
    await this.observe();
    return { ok: true, scroll: { x: result.scroll.x, y: result.scroll.y } };
  }

  /** Oasis SDK prealpha.7 has no drag(); use the same pointer dispatchers the CDP Oasis.drag handler uses. */
  async dragByHandle(
    fromRef: string,
    toRef: string,
    steps = 8,
    waypoints: Array<{ x: number; y: number }> = [],
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    const from = this.nodeForRef(fromRef);
    const to = this.nodeForRef(toRef);
    if (!from) return { ok: false, message: "from ref not found — take a new snapshot" };
    if (!to) return { ok: false, message: "to ref not found — take a new snapshot" };
    const page = (this.session as unknown as {
      page?: {
        dispatchCoordinatePointerMove?: (o: unknown) => Promise<unknown>;
        dispatchCoordinateMouseDown?: (o: unknown) => Promise<unknown>;
        dispatchCoordinateMouseUp?: (o: unknown) => Promise<unknown>;
      };
    }).page;
    if (
      !page?.dispatchCoordinatePointerMove ||
      !page.dispatchCoordinateMouseDown ||
      !page.dispatchCoordinateMouseUp
    ) {
      return { ok: false, message: "Oasis pointer dispatch API is not available in this build" };
    }
    const fr = from.cssRect;
    const tr = to.cssRect;
    const start = { x: Math.round((fr.x + fr.w / 2) * 100) / 100, y: Math.round((fr.y + fr.h / 2) * 100) / 100 };
    const end = { x: Math.round((tr.x + tr.w / 2) * 100) / 100, y: Math.round((tr.y + tr.h / 2) * 100) / 100 };
    const n = Math.max(1, Math.min(64, Math.round(steps)));
    const path = [start, ...waypoints.slice(0, 40), end];
    await page.dispatchCoordinatePointerMove({ x: start.x, y: start.y, buttons: 0 });
    await page.dispatchCoordinateMouseDown({ x: start.x, y: start.y, button: 0, buttons: 1 });
    for (let seg = 1; seg < path.length; seg += 1) {
      const a = path[seg - 1]!;
      const b = path[seg]!;
      for (let i = 1; i <= n; i += 1) {
        const t = i / n;
        await page.dispatchCoordinatePointerMove({
          x: Math.round((a.x + (b.x - a.x) * t) * 100) / 100,
          y: Math.round((a.y + (b.y - a.y) * t) * 100) / 100,
          buttons: 1,
        });
      }
    }
    await page.dispatchCoordinateMouseUp({ x: end.x, y: end.y, button: 0, buttons: 0 });
    await this.observe();
    return { ok: true };
  }

  /**
   * SDK-level W3C pointer pen stroke. Oasis's CDP `Oasis.stroke` is not on the
   * session class, but its low-level pointer dispatchers are the same ones the
   * CDP handler calls. Points are 0..100 of the handle box by default.
   */
  async strokeByRef(input: {
    ref?: string;
    /** Frozen handle box for a stroke_batch (handles reindex after mutations). */
    resolvedRect?: { x: number; y: number; w: number; h: number };
    points: Array<{ x: number; y: number; pressure?: number; tiltX?: number; tiltY?: number }>;
    coordinateSpace?: "handle" | "viewport" | "document";
    pointerType?: "pen" | "mouse" | "touch";
    pointerId?: number;
    twist?: number;
    button?: number;
    steps?: number;
    curve?: "linear" | "catmull-rom" | "bezier";
    pressureProfile?: "flat" | "taper-both" | "taper-start" | "taper-end";
    modifiers?: Record<string, boolean>;
  }): Promise<
    | { ok: true; pointsDispatched: number; pointerType: string }
    | { ok: false; message: string }
  > {
    const points = input.points;
    if (!Array.isArray(points) || points.length === 0) {
      return { ok: false, message: "stroke requires a non-empty points array" };
    }
    const space = input.coordinateSpace ?? (input.ref ? "handle" : "viewport");
    let rect: { x: number; y: number; w: number; h: number } | null = null;
    if (space === "handle") {
      if (!input.ref) return { ok: false, message: "coordinateSpace=handle requires ref" };
      if (input.resolvedRect) {
        rect = input.resolvedRect;
      } else {
        let res: ReturnType<OasisSessionLike["resolveSceneHandle"]>;
        try {
          res = this.session.resolveSceneHandle(input.ref, this.lastRevision);
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
        if (!res.ok) return { ok: false, message: res.message || res.reason };
        rect = res.cssRect;
      }
    }
    const scroll = { x: 0, y: 0 };
    if (space === "viewport" && this.lastObservation?.available) {
      scroll.x = this.lastObservation.snapshot.scroll.x;
      scroll.y = this.lastObservation.snapshot.scroll.y;
    }
    const convert = (p: (typeof points)[number]): { x: number; y: number } | null => {
      const x = Number(p.x);
      const y = Number(p.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      if (space === "handle" && rect) {
        return { x: rect.x + (x / 100) * rect.w, y: rect.y + (y / 100) * rect.h };
      }
      if (space === "viewport") return { x: x + scroll.x, y: y + scroll.y };
      return { x, y };
    };
    const raw: Array<{ x: number; y: number; pressure?: number | undefined; tiltX?: number | undefined; tiltY?: number | undefined; sx: number; sy: number }> = [];
    for (const p of points) {
      const c = convert(p);
      if (!c) return { ok: false, message: "stroke points require finite x/y" };
      raw.push({ ...c, sx: Number(p.x), sy: Number(p.y), pressure: p.pressure, tiltX: p.tiltX, tiltY: p.tiltY });
    }
    const profile = input.pressureProfile ?? "flat";
    const smooth = (v: number) => {
      const c = Math.max(0, Math.min(1, v));
      return c * c * (3 - 2 * c);
    };
    const pressureAt = (i: number, n: number): number => {
      const given = raw[i]!.pressure;
      if (typeof given === "number" && Number.isFinite(given)) return Math.max(0, Math.min(1, given));
      const t = n <= 1 ? 0.5 : i / (n - 1);
      if (profile === "taper-both") return Math.min(smooth(t / 0.22), smooth((1 - t) / 0.22));
      if (profile === "taper-start") return smooth((1 - t) / 0.25);
      if (profile === "taper-end") return smooth(t / 0.25);
      return 0.5;
    };
    // Optional linear steps per segment; pressure follows the source endpoint values.
    const curve = input.curve ?? "catmull-rom";
    const requestedSteps = Number(input.steps);
    const defaultSteps = curve === "linear" ? 1 : 12;
    const steps = Math.max(
      1,
      Math.min(64, Number.isFinite(requestedSteps) ? Math.floor(requestedSteps) : defaultSteps),
    );
    type Sample = { x: number; y: number; pressure: number; tiltX?: number | undefined; tiltY?: number | undefined };
    const base: Sample[] = raw.map((p, i) => ({
      x: p.x,
      y: p.y,
      pressure: pressureAt(i, raw.length),
      ...(p.tiltX !== undefined ? { tiltX: p.tiltX } : {}),
      ...(p.tiltY !== undefined ? { tiltY: p.tiltY } : {}),
    }));
    const mix = (a: Sample, b: Sample, t: number): Sample => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      pressure: a.pressure + (b.pressure - a.pressure) * t,
      tiltX: a.tiltX !== undefined || b.tiltX !== undefined ? (a.tiltX ?? 0) + ((b.tiltX ?? 0) - (a.tiltX ?? 0)) * t : undefined,
      tiltY: a.tiltY !== undefined || b.tiltY !== undefined ? (a.tiltY ?? 0) + ((b.tiltY ?? 0) - (a.tiltY ?? 0)) * t : undefined,
    });
    const pts: Sample[] = [];
    if (curve === "catmull-rom" && base.length >= 2) {
      for (let i = 0; i < base.length - 1; i += 1) {
        const p0 = base[Math.max(0, i - 1)]!;
        const p1 = base[i]!;
        const p2 = base[i + 1]!;
        const p3 = base[Math.min(base.length - 1, i + 2)]!;
        for (let k = 0; k < steps; k += 1) {
          const t = k / steps;
          const t2 = t * t;
          const t3 = t2 * t;
          pts.push({
            x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
            y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
            pressure: p1.pressure + (p2.pressure - p1.pressure) * t,
            ...(p1.tiltX !== undefined || p2.tiltX !== undefined ? { tiltX: (p1.tiltX ?? 0) + ((p2.tiltX ?? 0) - (p1.tiltX ?? 0)) * t } : {}),
            ...(p1.tiltY !== undefined || p2.tiltY !== undefined ? { tiltY: (p1.tiltY ?? 0) + ((p2.tiltY ?? 0) - (p1.tiltY ?? 0)) * t } : {}),
          });
        }
      }
      pts.push(base[base.length - 1]!);
    } else if (curve === "bezier" && base.length >= 3) {
      // Midpoint quadratic-Bezier smoothing through the supplied points.
      let startPt = base[0]!;
      for (let i = 1; i < base.length - 1; i += 1) {
        const control = base[i]!;
        const next = base[i + 1]!;
        const endPt: Sample = mix(control, next, 0.5);
        for (let k = 0; k < steps; k += 1) {
          const t = k / steps;
          const a = (1 - t) * (1 - t);
          const b = 2 * (1 - t) * t;
          const c = t * t;
          pts.push({
            x: a * startPt.x + b * control.x + c * endPt.x,
            y: a * startPt.y + b * control.y + c * endPt.y,
            pressure: a * startPt.pressure + b * control.pressure + c * endPt.pressure,
            ...(startPt.tiltX !== undefined || control.tiltX !== undefined || endPt.tiltX !== undefined
              ? { tiltX: a * (startPt.tiltX ?? 0) + b * (control.tiltX ?? 0) + c * (endPt.tiltX ?? 0) }
              : {}),
            ...(startPt.tiltY !== undefined || control.tiltY !== undefined || endPt.tiltY !== undefined
              ? { tiltY: a * (startPt.tiltY ?? 0) + b * (control.tiltY ?? 0) + c * (endPt.tiltY ?? 0) }
              : {}),
          });
        }
        startPt = endPt;
      }
      pts.push(base[base.length - 1]!);
    } else {
      for (let i = 0; i < base.length; i += 1) {
        if (i > 0 && steps > 1) {
          const prev = base[i - 1]!;
          const cur = base[i]!;
          for (let k = 1; k < steps; k += 1) pts.push(mix(prev, cur, k / steps));
        }
        pts.push(base[i]!);
      }
    }
    const pointerType = input.pointerType ?? "pen";
    const pointerId = Number.isFinite(input.pointerId) ? Math.trunc(input.pointerId!) : 1;
    const twist = Number.isFinite(input.twist) ? Math.trunc(input.twist!) : 0;
    const button = Number.isFinite(input.button) ? Math.trunc(input.button!) : 0;
    const mask = button === 0 ? 1 : button === 1 ? 4 : 2;
    const mods = input.modifiers ?? {};
    const page = (this.session as unknown as {
      page?: {
        dispatchCoordinatePointerMove?: (o: unknown) => Promise<unknown>;
        dispatchCoordinateMouseDown?: (o: unknown) => Promise<unknown>;
        dispatchCoordinateMouseUp?: (o: unknown) => Promise<unknown>;
      };
    }).page;
    if (
      !page?.dispatchCoordinatePointerMove ||
      !page.dispatchCoordinateMouseDown ||
      !page.dispatchCoordinateMouseUp
    ) {
      return { ok: false, message: "Oasis pointer dispatch API is not available in this build" };
    }
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    await page.dispatchCoordinatePointerMove({ x: first.x, y: first.y, buttons: 0, pointerId, pointerType, pressure: 0, twist, ...mods });
    await page.dispatchCoordinateMouseDown({
      x: first.x, y: first.y, button, buttons: mask, pointerId, pointerType,
      pressure: first.pressure, ...(first.tiltX !== undefined ? { tiltX: first.tiltX } : {}),
      ...(first.tiltY !== undefined ? { tiltY: first.tiltY } : {}), twist, ...mods,
    });
    for (let i = 1; i < pts.length; i += 1) {
      const p = pts[i]!;
      await page.dispatchCoordinatePointerMove({
        x: p.x, y: p.y, buttons: mask, pointerId, pointerType, pressure: p.pressure,
        ...(p.tiltX !== undefined ? { tiltX: p.tiltX } : {}),
        ...(p.tiltY !== undefined ? { tiltY: p.tiltY } : {}), twist, ...mods,
      });
    }
    await page.dispatchCoordinateMouseUp({
      x: last.x, y: last.y, button, buttons: 0, pointerId, pointerType, pressure: 0,
      ...(last.tiltX !== undefined ? { tiltX: last.tiltX } : {}),
      ...(last.tiltY !== undefined ? { tiltY: last.tiltY } : {}), twist, ...mods,
    });
    await this.observe();
    return { ok: true, pointsDispatched: pts.length, pointerType };
  }

  /**
   * Oasis SDK prealpha.7 has no selectOption API and its state exposes only
   * option labels (`value: "Red"`), not HTML option values. Use DOM selection
   * at the select's DOM ordinal so both real option values and labels work.
   */
  async selectByValue(
    handle: string,
    value: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    const node = this.nodeForRef(handle);
    if (!node) return { ok: false, message: "ref not found — take a new snapshot" };
    if (node.kind !== "SELECT") {
      return { ok: false, message: `ref ${handle} is a ${node.kind}, not a select` };
    }
    const selects = this.snapshotNodes().filter((n) => n.kind === "SELECT");
    const ordinal = selects.findIndex((n) => n.handle === handle);
    if (ordinal < 0) return { ok: false, message: "select not found in current observation" };
    const wanted = JSON.stringify(String(value));
    let raw: unknown;
    try {
      raw = await this.session.evaluate(
        `JSON.stringify((() => {
          const selectEls = [...document.querySelectorAll('select')].filter((el) =>
            el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden',
          );
          const e = selectEls[${ordinal}];
          if (!e) return { ok: false, message: 'select not found' };
          const wanted = ${wanted};
          const opts = [...e.options];
          const i = opts.findIndex((o) => o.value === wanted || o.label === wanted || (o.textContent || '').trim() === wanted);
          if (i < 0) return { ok: false, message: 'option not found: ' + wanted };
          e.selectedIndex = i;
          e.dispatchEvent(new Event('input', { bubbles: true }));
          e.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true, value: e.value, label: (opts[i].label || opts[i].textContent || '').trim() };
        })())`,
      );
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    let parsed: { ok?: boolean; message?: string; value?: string; label?: string };
    try {
      parsed = JSON.parse(String(raw)) as typeof parsed;
    } catch {
      return { ok: false, message: "select fallback returned an invalid response" };
    }
    if (!parsed.ok) return { ok: false, message: parsed.message ?? "option not found" };
    if (parsed.value !== String(value) && parsed.label !== String(value)) {
      return { ok: false, message: `select did not reach option ${value}` };
    }
    // Refresh and make sure the Oasis observation (state.value is the label).
    const obs = await this.observe();
    const after = obs.available
      ? obs.snapshot.nodes.find((n) => n.kind === "SELECT" && n.sourceId === node.sourceId)
      : undefined;
    if (after && String(after.state.value ?? "") !== String(parsed.label ?? "")) {
      return {
        ok: false,
        message: `select fallback did not reach option ${value} (now ${String(after.state.value ?? "")})`,
      };
    }
    return { ok: true };
  }
}
