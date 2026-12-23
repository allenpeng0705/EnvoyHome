// Minimal raw Chrome DevTools Protocol page driver for EnvoyHome's elevated
// `personal` / `remote` browser profiles (real Chrome tabs attached by CDP).
// Attach-only. No browser launch, no
// Not the managed engine: just attach to an Owner-configured CDP endpoint.

import { writeFile } from "node:fs/promises";

type CdpError = { code?: number; message: string };

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CdpConnection {
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private closed = false;
  private onClose: (() => void) | null = null;

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener("message", (ev: MessageEvent) => {
      let msg: {
        id?: number;
        result?: unknown;
        error?: CdpError;
      };
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (typeof msg.id !== "number") return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        p.reject(
          new Error(
            `CDP error ${msg.error.code ?? ""}: ${msg.error.message ?? "unknown"}`.trim(),
          ),
        );
      } else {
        p.resolve(msg.result ?? {});
      }
    });
    ws.addEventListener("close", () => this.markClosed());
    ws.addEventListener("error", () => this.markClosed());
  }

  static async connect(url: string): Promise<CdpConnection> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error("CDP websocket open timeout")),
        15_000,
      );
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(t);
          resolve();
        },
        { once: true },
      );
      ws.addEventListener(
        "error",
        () => {
          clearTimeout(t);
          reject(new Error("CDP websocket connection failed"));
        },
        { once: true },
      );
    });
    return new CdpConnection(ws);
  }

  private markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) p.reject(new Error("CDP connection closed"));
    this.pending.clear();
    this.onClose?.();
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> {
    if (this.closed) return Promise.reject(new Error("CDP connection closed"));
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, 30_000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(t);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(t);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

function cdpQuery(selector: string, index = 0): string {
  return `document.querySelectorAll(${JSON.stringify(selector)})[${index}]`;
}

function quoteArg(arg: unknown): string {
  return JSON.stringify(arg ?? null);
}

class CdpPage {
  private currentUrl = "about:blank";
  private closed = false;

  constructor(
    private readonly conn: CdpConnection,
    private readonly targetId: string,
    private readonly sessionId: string,
    private readonly browser: CdpBrowser,
  ) {}

  async init(): Promise<void> {
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.refreshUrl();
  }

  private send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    return this.conn.send<T>(method, params, this.sessionId);
  }

  private async eval<T = unknown>(
    expression: string,
    opts?: { awaitPromise?: boolean },
  ): Promise<T> {
    const r = await this.send<{
      result?: { value?: T };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>("Runtime.evaluate", {
      expression,
      awaitPromise: opts?.awaitPromise !== false,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(
        `CDP evaluate: ${
          r.exceptionDetails.exception?.description ??
          r.exceptionDetails.text ??
          "exception"
        }`.slice(0, 500),
      );
    }
    return r.result?.value as T;
  }

  private async refreshUrl(): Promise<void> {
    try {
      const r = await this.send<{
        result?: { value?: string };
      }>("Runtime.evaluate", {
        expression: "location.href",
        returnByValue: true,
      });
      if (typeof r.result?.value === "string" && r.result.value) {
        this.currentUrl = r.result.value;
      }
    } catch {
      /* keep last */
    }
  }

  async goto(
    url: string,
    opts?: { waitUntil?: string; timeout?: number },
  ): Promise<unknown> {
    const r = await this.send<{ errorText?: string }>("Page.navigate", { url });
    if (r.errorText) throw new Error(`CDP navigate: ${r.errorText}`);
    await this.waitForLoadState("domcontentloaded", {
      timeout: opts?.timeout ?? 30_000,
    });
    await this.refreshUrl();
    return r;
  }

  url(): string {
    return this.currentUrl;
  }

  async title(): Promise<string> {
    try {
      return String(await this.eval("document.title ?? ''"));
    } catch {
      return "";
    }
  }

  async content(): Promise<string> {
    return String(await this.eval("document.documentElement?.outerHTML ?? ''"));
  }

  async innerText(selector: string): Promise<string> {
    try {
      return String(
        await this.eval(
          `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e ? (e.innerText || e.textContent || '') : ''; })()`,
        ),
      );
    } catch {
      return "";
    }
  }

  async evaluate<T>(
    fn: (() => T | Promise<T>) | ((arg: unknown) => T | Promise<T>),
    arg?: unknown,
  ): Promise<T> {
    const expr =
      arg === undefined
        ? `(${fn.toString()})()`
        : `(${fn.toString()})(${quoteArg(arg)})`;
    return await this.eval<T>(expr);
  }

  async screenshot(opts: {
    path: string;
    fullPage?: boolean;
    type?: string;
  }): Promise<Buffer> {
    let clip: Record<string, unknown> | undefined;
    if (opts.fullPage) {
      const m = await this.send<{
        cssContentSize?: { width: number; height: number };
      }>("Page.getLayoutMetrics");
      const s = m.cssContentSize;
      if (s) clip = { x: 0, y: 0, width: s.width, height: s.height, scale: 1 };
    }
    const r = await this.send<{ data?: string }>("Page.captureScreenshot", {
      format: "png",
      ...(clip ? { clip, captureBeyondViewport: true } : {}),
    });
    const buf = Buffer.from(r.data ?? "", "base64");
    await writeFile(opts.path, buf);
    return buf;
  }

  async waitForLoadState(
    state: string,
    opts?: { timeout?: number },
  ): Promise<void> {
    const deadline = Date.now() + (opts?.timeout ?? 30_000);
    const target =
      state === "load"
        ? "document.readyState === 'complete'"
        : "document.readyState !== 'loading'";
    if (state === "networkidle") {
      await this.waitForLoadState("load", opts);
      await waitMs(500);
      return;
    }
    for (;;) {
      let ok = false;
      try {
        ok = (await this.eval<boolean>(`Boolean(${target})`)) === true;
      } catch {
        ok = false;
      }
      if (ok) return;
      if (Date.now() > deadline) throw new Error(`waitForLoadState ${state} timeout`);
      await waitMs(50);
    }
  }

  async waitForSelector(
    selector: string,
    opts?: { timeout?: number },
  ): Promise<unknown> {
    const deadline = Date.now() + (opts?.timeout ?? 30_000);
    for (;;) {
      let ok = false;
      try {
        ok = (await this.eval<boolean>(
          `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
        )) === true;
      } catch {
        ok = false;
      }
      if (ok) return true;
      if (Date.now() > deadline) throw new Error(`waitForSelector ${selector} timeout`);
      await waitMs(50);
    }
  }

  async waitForTimeout(ms: number): Promise<void> {
    await waitMs(ms);
  }

  readonly keyboard = {
    press: async (key: string): Promise<void> => {
      const table: Record<string, { code: string; keyCode: number; text?: string }> =
        {
          Enter: { code: "Enter", keyCode: 13, text: "\r" },
          Tab: { code: "Tab", keyCode: 9 },
          Escape: { code: "Escape", keyCode: 27 },
          Backspace: { code: "Backspace", keyCode: 8 },
          Delete: { code: "Delete", keyCode: 46 },
          ArrowUp: { code: "ArrowUp", keyCode: 38 },
          ArrowDown: { code: "ArrowDown", keyCode: 40 },
          ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
          ArrowRight: { code: "ArrowRight", keyCode: 39 },
          Home: { code: "Home", keyCode: 36 },
          End: { code: "End", keyCode: 35 },
          PageUp: { code: "PageUp", keyCode: 33 },
          PageDown: { code: "PageDown", keyCode: 34 },
          " ": { code: "Space", keyCode: 32, text: " " },
        };
      const it = table[key];
      if (!it) throw new Error(`CDP keyboard: unsupported key ${key}`);
      await this.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key,
        code: it.code,
        windowsVirtualKeyCode: it.keyCode,
        ...(it.text ? { text: it.text } : {}),
      });
      await this.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key,
        code: it.code,
        windowsVirtualKeyCode: it.keyCode,
      });
    },
  };

  private async elementCenter(selector: string, index: number): Promise<{ x: number; y: number }> {
    const pos = await this.eval<{ x: number; y: number } | null>(
      `(() => { const e = ${cdpQuery(selector, index)}; if (!e) return null; e.scrollIntoView({block:'center', inline:'center'}); const r = e.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 }; })()`,
    );
    if (!pos) throw new Error("CDP element not found");
    return pos;
  }

  async clickCenter(selector: string, index: number): Promise<void> {
    const { x, y } = await this.elementCenter(selector, index);
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    // Let handlers/navigation settle a little.
    await waitMs(100);
    await this.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => undefined);
    await this.refreshUrl();
  }

  locator(selector: string) {
    const self = this;
    return {
      count: async (): Promise<number> => {
        return Number(
          await self.eval<number>(
            `document.querySelectorAll(${JSON.stringify(selector)}).length`,
          ),
        );
      },
      nth: (index: number) => ({
        async click(_opts?: { timeout?: number }): Promise<void> {
          await self.clickCenter(selector, index);
        },
        async fill(text: string, _opts?: { timeout?: number }): Promise<void> {
          await self.eval(
            `(() => { const e = ${cdpQuery(selector, index)}; if (!e) throw new Error('element not found'); const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; const set = Object.getOwnPropertyDescriptor(proto, 'value')?.set; if (set) set.call(e, ${JSON.stringify(text)}); else e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`,
          );
        },
        async selectOption(value: unknown): Promise<unknown> {
          const v = JSON.stringify(String(value));
          await self.eval(
            `(() => { const e = ${cdpQuery(selector, index)}; if (!e) throw new Error('element not found'); const want = ${v}; const opt = [...e.options].find(o => o.value === want || o.label === want || o.text === want); if (!opt) throw new Error('option not found: ' + want); e.value = opt.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`,
          );
          return true;
        },
        async setInputFiles(files: string | string[]): Promise<void> {
          const arr = Array.isArray(files) ? files : [files];
          const doc = await self.send<{ root: { nodeId: number } }>("DOM.getDocument", {
            depth: 0,
          });
          const node = await self.send<{ nodeId?: number }>("DOM.querySelector", {
            nodeId: doc.root.nodeId,
            selector,
          });
          if (!node.nodeId) throw new Error("CDP file input not found");
          await self.send("DOM.setFileInputFiles", { nodeId: node.nodeId, files: arr });
        },
        async dragTo(target: { _cdpSelector?: string; _cdpIndex?: number }): Promise<void> {
          const toSel = target._cdpSelector ?? selector;
          const toIdx = target._cdpIndex ?? index;
          const from = await self.elementCenter(selector, index);
          const to = await self.elementCenter(toSel, toIdx);
          await self.send("Input.dispatchMouseEvent", {
            type: "mouseMoved",
            x: from.x,
            y: from.y,
          });
          await self.send("Input.dispatchMouseEvent", {
            type: "mousePressed",
            x: from.x,
            y: from.y,
            button: "left",
            buttons: 1,
            clickCount: 1,
          });
          for (let i = 1; i <= 8; i++) {
            const t = i / 8;
            await self.send("Input.dispatchMouseEvent", {
              type: "mouseMoved",
              x: from.x + (to.x - from.x) * t,
              y: from.y + (to.y - from.y) * t,
              buttons: 1,
            });
          }
          await self.send("Input.dispatchMouseEvent", {
            type: "mouseReleased",
            x: to.x,
            y: to.y,
            button: "left",
            buttons: 0,
            clickCount: 1,
          });
        },
        async evaluate<T>(fn: (el: Element) => T): Promise<T> {
          return await self.eval<T>(
            `(() => { const e = ${cdpQuery(selector, index)}; if (!e) throw new Error('element not found'); return (${fn.toString()})(e); })()`,
          );
        },
        async screenshot(opts: { path: string; type?: string }): Promise<Buffer> {
          return await self.screenshot({ path: opts.path });
        },
        _cdpSelector: selector,
        _cdpIndex: index,
      }),
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.conn.send("Target.closeTarget", { targetId: this.targetId });
    } catch {
      /* target may already be gone */
    }
  }
}

class CdpBrowser {
  private contextObj: {
    pages(): CdpPage[];
    newPage(): Promise<CdpPage>;
    close(): Promise<void>;
  };

  constructor(private readonly conn: CdpConnection) {
    this.contextObj = {
      pages: () => [],
      newPage: async () => await this.newPage(),
      close: async () => undefined,
    };
  }

  contexts() {
    return [this.contextObj];
  }

  async newPage(): Promise<CdpPage> {
    const created = await this.conn.send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
    });
    const attached = await this.conn.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: created.targetId,
      flatten: true,
    });
    const page = new CdpPage(this.conn, created.targetId, attached.sessionId, this);
    await page.init();
    return page;
  }

  async close(): Promise<void> {
    await this.conn.close();
  }
}

async function resolveChromeWsEndpoint(endpoint: string): Promise<string> {
  let wsUrl = endpoint;
  if (!/^wss?:/i.test(wsUrl)) {
    const url = new URL(endpoint);
    if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;
    url.pathname = `${url.pathname}json/version`;
    const res = await fetch(url.href);
    if (!res.ok) throw new Error(`CDP version discovery failed: HTTP ${res.status}`);
    const json = (await res.json()) as { webSocketDebuggerUrl?: string };
    if (!json.webSocketDebuggerUrl) throw new Error("CDP version response has no webSocketDebuggerUrl");
    wsUrl = json.webSocketDebuggerUrl;
  }
  return wsUrl;
}

/**
 * Read all browser cookies from an existing Chrome CDP endpoint.
 * Chrome is only a cookie source here; the browser tool stays on Oasis.
 * Uses browser-level Storage.getCookies, with Network.getAllCookies fallback.
 */
export async function readChromeCookies(endpoint: string): Promise<Array<Record<string, unknown>>> {
  const conn = await CdpConnection.connect(await resolveChromeWsEndpoint(endpoint));
  try {
    let cookies: unknown;
    try {
      const res = await conn.send<{ cookies?: unknown }>("Storage.getCookies", {});
      cookies = res.cookies;
    } catch {
      const res = await conn.send<{ cookies?: unknown }>("Network.getAllCookies", {});
      cookies = res.cookies;
    }
    return Array.isArray(cookies) ? (cookies as Array<Record<string, unknown>>) : [];
  } finally {
    await conn.close().catch(() => undefined);
  }
}

/**
 * Connect to an existing Chrome CDP endpoint (http/https/ws/wss).
 * Returns an object with the small subset of the Browser API
 * that BrowserControlService needs: contexts()[0].pages/newPage + close().
 */
export async function connectChromeCdp(endpoint: string): Promise<{
  contexts(): Array<{
    pages(): CdpPage[];
    newPage(): Promise<CdpPage>;
    close(): Promise<void>;
  }>;
  close(): Promise<void>;
}> {
  const conn = await CdpConnection.connect(await resolveChromeWsEndpoint(endpoint));
  return new CdpBrowser(conn);
}
