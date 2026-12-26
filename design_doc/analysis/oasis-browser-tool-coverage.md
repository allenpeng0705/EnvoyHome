# Oasis managed browser tool — coverage audit (2026-12-23; SSRF update 2026-12-24)

Question: is the Oasis-backed `browser` tool enough for Design §9.5g, and do we have enough
tests?

## Verdict

Yes for the v1 managed-browser contract, with the single-instance (one page) simplification.
The formerly accepted SSRF gap is closed in Oasis prealpha.8 (see below). New live tests cover the action set end-to-end
through `BrowserControlService.runTool` on the real Oasis SDK.

## Live coverage added (`packages/daemon/test/browser-oasis.test.ts`)

1. Flow: status/readiness, navigate, snapshotId freshness (`stale_snapshot`), type, Enter press,
   select, wait load/selector/timeout/networkidle, text verify, act screenshot verify,
   screenshot action + file written, tabs/open reuse, focus, close, stop.
2. Fresh-page drag via role-bearing elements (`act.kind=drag`, `toRef`).
3. Form: `propose_form` → `apply_form` with text/select/checkbox/file + submit; verifies
   the submitted page text including the uploaded filename.
4. Downloads: Oasis SDK download saved in `downloadsDir` and `listDownloads` returns completed
   record (content read back).

Baseline unit tests remain: snapshot projection/filtering/cap, form extras merge, engine
choice, live type/select/checkbox, live drag, Oasis web_extract dispatch, probe gating.
Run with:
`pnpm --filter @envoyhome/daemon run test:browser-oasis` (adds `--experimental-vm-modules`).
Without the flag the live cases skip cleanly (6 pass / 7 skip).

## Resolved follow-ups (2026-12-23)

- **networkidle** now installs an in-page fetch/XHR tracker before actions and waits for zero
  in-flight + 500 ms quiet; PerformanceObserver resource entries also bump activity. Still
  top-page only (not workers/service workers), since Oasis exposes no network-level API.
- **Drag** now projects standard `draggable="true"` elements (using their Oasis text-node
  handle). Plain pointer-only divs without `draggable`/role remain unaddressable.
- **Downloads** now exposed via browser action `downloads` (list completed records; pass
  `downloadId` to read text up to maxChars). Oasis-managed profile only.
- **Select option values** now read from DOM (`selectOptions` real value/label) and set via
  DOM ordinal selectedIndex/change, so non-label `<option value>` works.

## Limits / follow-ups (not blockers for v1)

- ~~**SSRF per-request/redirect interception**~~: **resolved 2026-12-24** — Oasis prealpha.8
  `requestPolicy` + default-deny `allowPrivateNetwork`; EnvoyHome attaches
  `createOasisRequestPolicy` to managed browser, SERP, web-extract and Markdown-export launches.
- **Single page per Oasis instance**: `open` reuses the current tab; `tabs` returns one.
  Multi-tab is deliberately not part of v1 (see `oasis-playwright-parity.md` §5.4).
- **Drag refs**: pointer-only plain divs without `draggable`/role remain unaddressable.
- `browser` screenshot type is PNG only (same as before).
