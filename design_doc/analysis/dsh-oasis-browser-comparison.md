# DSH Oasis browser plugin — review and EnvoyHome adoption (2026-12-25)

Reviewed the local sibling checkout of `https://github.com/allenpeng0705/dsh-oasis-browser`
at commit `712bb02` (plugin version `0.1.0`, Oasis `0.1.0-prealpha.13`). The main source
files reviewed were `lib/browser.js`, `lib/native-oasis.js`, `lib/redact.js`,
`lib/print.js`, `print-worker.mjs`, `index.js`, plus `README.md`, `docs/USAGE.md` and
`docs/OASIS_RESEARCH.md`.

## What the DSH plugin does

- Uses `@oasiswww/browser` directly from a child process (with `--experimental-vm-modules`)
  and exposes a Playwright compatibility layer plus native Oasis surfaces.
- Keeps two session types separate: the Playwright bridge exposes only six `Oasis.*`
  methods, while a separate `oasis serve` child exposes the full 22-method Oasis CDP
  domain. It starts that child with `--port=0 --headless --ephemeral` (unless a profile
  is requested), parses `Oasis CDP page target: ws://...` from output, sends raw WebSocket
  CDP requests with timeouts, and terminates the child on close.
- Native path is where `clickPoint`, `stroke`/`strokeBatch`, grid captures, `drag`,
  `hoverHandle`, `selectOption`, `scrollToHandle`, and native `fillForm` live. Its
  handles/revisions are **not** interchangeable with the Playwright session.
- SDL is the main observation/act contract: observations/find use revision tokens,
  `find` supports geometry filters, `resolve` preflights a handle by sourceId/geometry,
  `diff` returns structured added/removed/changed plus text, and observations can be
  compact. `revisionPolicy: strict` is the default; an opt-in `recent` policy allows
  old revisions only after source element identity/text/geometry checks.
- VMPrint is used from the live page (`renderPdf`) and by a separate one-shot native SDK
  worker (`oasis_print`: pdf/png/sdl/sdl-json/html, timeline frames). A separate
  markdown → print-friendly HTML → vector PDF tool uses `markdown-it` with raw HTML disabled.
- Redaction is applied to snapshots, sketches and diffs: password/OTP-like nodes lose
  `state.value`, `val="..."`, and related sensitive attributes/options.
- Security boundary: SDK/Playwright launch attaches a request policy; **the native
  `oasis serve` path only checks blocked hostnames on launch/open URLs** and cannot use
  `Network.setBlockedURLs`. It still has Oasis's default private-network guard.
  New pages and download-path changes through Playwright/CDP are blocked; upload and
  output paths are workspace-guarded.

## Adopted in EnvoyHome now

- Upgraded the Oasis SDK pin `0.1.0-prealpha.8` → `0.1.0-prealpha.13` (the version the
  plugin verifies), then to the official newest `0.1.0-prealpha.15`. EnvoyHome stays on the
  in-process native SDK, not the Playwright bridge.
- Added SDK-backed `back`, `forward`, `reload`, each with the existing SSRF URL check and a
  fresh stamped snapshot.
- Added `diff {sinceRevision}`: uses `diffSpatialScene` (prealpha.13+), returns counts,
  bounded node summaries (no raw node state), a redacted text diff, optional scroll/focus
  changes, and a fresh snapshotId.
- Added `resolve {ref, revision?}`: preflights via `resolveSceneHandle` and returns
  kind/name/geometry/visibility/provenance without dispatching input or returning values.
- Added `wait {until:"script", script:"...", ms?}` using `waitForScript`.
- Adopted the plugin's broader redaction idea: sensitive SDL redaction now covers
  `val`, `href`, `placeholder`, and `options`; the `act` inline diff is now redacted too.
  This closes an OTP leak that existed even before the new `diff` action.

## Deliberately not adopted as default

- **Do not replace the managed path with `oasis serve`.** `NativeOasisSession` has only
  launch/open hostname checks and no per-request redirect/subresource policy. EnvoyHome's
  `createOasisRequestPolicy` is a stronger invariant; switching for `clickPoint` would
  trade safety. Revisit only if the vendor adds per-request policy to the native server or
  a separate native tool is explicitly designed with matching containment.
- Do not add the Playwright bridge or arbitrary CDP actions. EnvoyHome uses the native
  in-process SDK and `eval`/`html` are limited diagnostic hooks for managed Oasis.

## Follow-up adoption: tools and skills

- Added `browser action:"screenshot_diff"` using pngjs + pixelmatch: account-file-relative
  baseline/current PNGs, changed pixel count/percent, bounds, identical, threshold/includeAA,
  optional transparent diff PNG under `output/browser/`.
- Added managed-Oasis `eval` and `html` diagnostic actions. `eval` returns a JSON-string
  `value` with a length cap; failures return `eval_failed`; `html` returns bounded page HTML.
  There is no pre-navigation init-script or console/CDP event API.
- Added four skill samples: `oasis-visual-qa`, `oasis-print-publishing`,
  `oasis-report-builder`, and `oasis-web-debug`.
- Added the **native-first policy** to `browser-automation`, `oasis-browser` and the docs:
  prefer explicit Oasis-backed builtin `browser` actions over page-JS workarounds; no raw
  Oasis SDK/CDP calls; native CDP is deferred until it has per-request policy.
- Kept `oasis-web-research`→`web-research`, `oasis-structured-data`→`browser-data`, and
  `oasis-playwright-testing` intentionally absent. `export_document engine:"oasis"`
  covers the plugin's separate markdown-PDF tool.

## Capability follow-up (implemented)

1. **Token-lean observation:** `snapshot` supports `compact:true` / `compactMaxNodes`,
   returning `snapshot.compactNodes` (geometry/labels/state) without full elements/sketch;
   the snapshotId remains actionable.
2. **Geometry-aware `find`:** `visibleOnly`, `rect`, `within` (+ optional revision),
   `minWidth`, `minHeight`; document-scope search and exact filtered `totalMatches`.
3. **Screenshot geometry:** non-ref `screenshot` supports document `rect`, `fullDocument`
   alias and `scale` 0.25–2; rect/fullDocument conflict is rejected.
4. **Batched fill:** top-level `fill` action backed by Oasis `fillForm`; preflights all
   refs and refuses payment fields before any edit; accepts `clear`, `keystrokes`, `submit`.
5. **Key chords/repeat:** `press` accepts printable chars, F1–F12, modifier chords and
   `modifiers`/`repeat`; existing named-key calls still work.

## Skill gap map after follow-up

| DSH plugin skill | EnvoyHome equivalent | Status |
| --- | --- | --- |
| `oasis-browser` | adapted `oasis-browser` | covered |
| `oasis-photopea` | adapted `oasis-photopea` | covered |
| `oasis-structured-data` | `browser-data` | covered |
| `oasis-web-research` | `web-research` | covered |
| `oasis-spatial-apps` | mainly `browser-automation` | partial; split later if entry grows |
| `oasis-print-publishing` | `oasis-print-publishing` (new) | covered for current actions |
| `oasis-visual-qa` | `oasis-visual-qa` (new) | covered with screenshot_diff |
| `oasis-report-builder` | `oasis-report-builder` (new) | covered with export_document |
| `oasis-web-debug` | `oasis-web-debug` (new) | covered with eval/html, no init-script/CDP events |
| `oasis-profile-sessions` | Web Sessions/cookie import + `browser-automation` | covered by product flow |
| `oasis-playwright-testing` | none (intentional) | do not add; SDK path is the driver |
| `oasis-native` | none (security-deferred) | do not add until per-request policy exists |

## Remaining candidates

1. One-shot VMPrint capture for non-interactive URL/HTML reports.
2. Optional `revisionPolicy:"recent"` (needs provenance/sourceId proof).
3. Per-action viewport/profile/launch options (architectural; Web Sessions is current).
4. Profile/spatial-app playbooks if the entry skill becomes too long.
5. `oasis-native` only after per-request policy; web-debug deeper APIs only with a risk design.
