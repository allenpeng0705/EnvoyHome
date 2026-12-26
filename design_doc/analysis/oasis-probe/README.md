# Oasis probe evidence (scratch)

One-off probes behind `../oasis-spatial-browser.md` (2026-12-23).
Install `@oasiswww/browser@0.1.0-prealpha.7` into this directory first
(`npm install`); the package is not vendored here.

- `probe1.mjs` — local form page: SDL, snapshot, resolve, click, diff (also shows the
  moved-button failure); stops at the abortive subtree probe.
- `probe2.mjs` — subtree / document / maxBytes, move + DOM replacement staleness, navigation.
- `probe3.mjs` — live example (may hit network limits).
- `probe4.mjs` — 80-button list, `maxBytes: 1024` truncation.
- `probe-cdp-methods.mjs` — starts `oasis serve --port=0` and probes standard CDP domains.
- `probe-cdp.mjs` — raw ws `Oasis.*` calls (needs a running `oasis serve`, writes `serve.err`).
- `pw-probe*.mjs` — Playwright `connectOverCDP` attempts (expected to fail).

`probe1.out`, `probe2.out`, `cdp-crop.png`, `serve.err` are captures from the run.

Follow-up 2026-12-23:
- `probe-cdp-surface.mjs` / `probe-surface.out` — exact Playwright-required CDP surface probes:
  HTTP `/json/version` vs `/json/version/`, Target/*, Runtime/*, Page/*, Network/*, Fetch/*.
  Starts and kills its own `oasis serve --port=0`.

SDK parity (2026-12-23, behind `../oasis-playwright-parity.md`):
- `probe-sdk-parity.mjs` / `parity.out` — OasisSession: launch/UA/viewport/profile, evaluate
  (sync+async), html, waitForSelector/Script, observe/find, setInputFiles, fillForm,
  clickHandle, scroll, pressKey, renderPng (viewport/handle/fullDocument), link navigation,
  back, download via click → listDownloads, profile localStorage (run with
  `node --experimental-vm-modules`; it starts its own local HTTP server).
- `probe-extras.mjs` / `extras.out` — cookie persistence with Max-Age, profile files,
  concurrent sessions.
- `probe-open-timing.mjs` / `open-timing.out` — open()/reload() settle timing on a slow script;
  confirms waitForLoadState/waitForNavigation/setViewportSize are undefined.
- `probe-cdp-select-drag.mjs` / `select-drag.out` — `Oasis.selectOption` and `Oasis.drag`
  (CDP-only, not on the Node session class) actually work.
Scripts use `/tmp/oasis-deep/...` working paths; edit before re-running elsewhere.
- `probe-type-evaluate.mjs` / `type-evaluate.out` — `typeIntoHandle({clear:true})` → value
  `abc`; `document.body.innerText` via evaluate → "Name \n\nHello world".
- `probe-sdk-select-keyboard.mjs` / `sdk-select-keyboard.out` — SDK-only select fallback:
  clickHandle(SELECT) → pressKey ArrowDown → pressKey Enter changes Red→Green; shows select can
  work without CDP on this simple case (Oasis.selectOption remains the precise route).
- `probe-proxy-env.mjs` / `proxy-env.out` — sets HTTP(S)_PROXY/ALL_PROXY to a local capturing
  proxy: Oasis still loads example.com directly; proxy saw nothing. No proxy CLI flag / launch
  option in the SDK. (Proxy-based SSRF control needs vendor support or OS-level routing.)
- `probe-obscura-route.mjs` / `obscura-route.out` — Playwright connectOverCDP to local Obscura
  `serve`: navigating to 127.0.0.1 is refused by Obscura's built-in SSRF guard ("Access to
  private/internal IP address ... not allowed").
- `probe-obscura-route-public.mjs` / `obscura-route-public.out` — Playwright `page.route` on
  Obscura intercepted both document and script requests (2 URL hits on example.com) → CDP
  Fetch interception works there. Obscura was started separately on port 9333 with
  `obscura serve --port 9333 --storage-dir /tmp/obscura-probe --allow-file-access`.
