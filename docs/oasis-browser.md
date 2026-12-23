# Oasis managed browser

EnvoyHome's builtin `browser` tool runs on **Oasis**, using the `@oasiswww/browser`
Node SDK. Chromium, Obscura and Playwright are no longer used as managed browser
engines.

## Requirements

| Requirement | Detail |
|---|---|
| Platform | **macOS Apple Silicon (arm64)** or **Windows x64** — the only platforms Oasis prealpha ships |
| Node | Node ≥ 22 with `--experimental-vm-modules` |
| Package | `@oasiswww/browser` — an exact dependency of `packages/daemon`; the current pin is in that package.json |
| Native runtime | pnpm installs the matching optional package (`browser-darwin-arm64` or `browser-win32-x64`) |

`pnpm run node:dev` and the Tauri desktop launcher already pass
`--experimental-vm-modules`. If you start the compiled daemon directly, add it yourself:

```bash
node --experimental-vm-modules packages/daemon/dist/bin/envoyhome-daemon.js
```

On unsupported platforms the daemon still starts; only the `browser` tool reports
Oasis missing. Linux is not supported by the Oasis runtime.

## Enable it

1. Run the daemon on the household host (the browser is never on a phone).
2. Open **Connections → Browser** and enable browser control.
3. Keep **Managed engine** on `Auto` or `Oasis` — Oasis is the only managed engine.
4. Check the status line shows **Oasis ready**.

The managed profile is isolated under the daemon state directory
(`stateDir/browser-profiles/<accountId>/managed-oasis`, including a separate
`downloads/` directory). Personal/remote elevated profiles are real-Chrome CDP
profiles and do not use Oasis or its `managedEngine` setting.

Config RPCs remain `home.getBrowserControlConfig` / `home.setBrowserControlConfig`.

Config RPCs remain `home.getBrowserControlConfig` / `home.setBrowserControlConfig`.

### Reuse existing login sessions via cookie import (Owner)

The managed Oasis profile is isolated, so it does not read Chrome's cookie store. To
reuse a logged-in session you can explicitly import a cookie file in
**Connections → Browser → Managed Oasis cookies**:

- **Import from Chrome** (primary; desktop and mobile Owner settings): uses the already-configured personal (or remote)
  Chrome CDP endpoint to read cookies via browser-level `Storage.getCookies`
  (fallback `Network.getAllCookies`), then converts them into the Oasis profile.
  Requires elevated risk acknowledged and the endpoint reachable. Chrome is only
  the cookie source — Oasis remains the browser engine.
- **Upload cookie file** (desktop advanced fallback): a JSON cookie export (array of
  `{name,value,domain,path,...}`) or a standard Netscape `cookies.txt`. Common fields
  `expirationDate`/`expires` (seconds) and `sameSite` values are accepted; session
  cookies (no expiry) are kept.
- Optional comma-separated **domain filter** limits either import to that domain and its subdomains. **Leave it empty to import every valid cookie from the source** (the UI warns about this).
- **Clear managed Oasis cookies** (desktop and mobile) removes the account's Oasis cookie state (including Oasis's cookie archive/companion files) and stops its live managed Oasis session.
- Import **merges** matching cookies by `(name, domain, path, partitionKey)` and
  preserves other managed cookies. The account's live Oasis session is stopped so
  the next browser action reloads the merged profile.
- Limits: 2 MiB text, 5000 records. Expired/invalid records are skipped.
- Cookie values are bearer credentials: they are stored only in the account's
  `managed-oasis/cookies.json` (0600), never returned by RPC, displayed, logged,
  or placed in a snapshot. Import is Owner-scope.
- API form: `home.setBrowserControlConfig { accountId, chromeCookies: true, cookieDomains? }` or `{ accountId, cookiesJson, cookieDomains? }`, or `{ accountId, clearManagedCookies: true }`;
  status via `home.getBrowserControlConfig { accountId }` →
  `managedCookieCount` / `managedCookieDomains`.

This is an explicit manual alternative to logging into the managed Oasis profile
once (whose persistent profile already retains its own session).

## Browser tool actions

`browser` is the same builtin tool as before. Oasis supports:

- `doctor`, `status`, `start`, `stop`, `tabs`, `open`, `focus`, `close`, `navigate`
- `snapshot`, `find`, `scroll`, `text`, `screenshot`, `print`, `act`, `stroke`, `stroke_batch`, `wait`, `press`
- `downloads` (managed Oasis only)
- `propose_form`, `apply_form`
- `propose_handoff`

Action notes:

- **Apertures** — `snapshot` accepts `mode:"document"` (whole page), `mode:"subtree"` with
  a `ref`/`handle` root, or `camera:{x,y,width,height}` for an explicit document rectangle.
  Document/subtree/camera snapshots include offscreen nodes (bounded by the normal
  maxChars/element caps); `snapshot.scene.mode` / `scene.subtreeRootHandle` report the
  aperture. Additional Oasis `SpatialSceneObservationOptions` are passed through:
  `includeUnpainted`, `includeNestedFrames`, `pageIndex`, and `maxBytes`.
  `find`, `scroll`, etc. still use the default viewport aperture.
- **SDL + scene metadata** — Oasis snapshots include the full Oasis **Spatial Description
  Language** in `snapshot.sketch` and semantic metadata in `snapshot.scene`: schemaVersion,
  url/title, the five-part `provenance` + `revisionToken`, `rootHandles`, `digest`,
  viewport, scroll offset, document extent, focused handle, offscreen summaries,
  logical-vs-visual order divergence, node count, truncated-node count. The sketch gives
  hierarchy, painted text, roles, normalized coordinates, visual cues and `@eN` handles.
  It is byte-budgeted alongside `elements` by `maxChars` (`sketchTruncated: true` when cut).
  `snapshot.elements` now covers all 38 SDL kinds (landmarks, text, media, tables,
  dialogs, canvas, etc.) with `interactive: true|false`; it carries `rect` (0..100
  normalized), `cssRect`, `clippedCssRect`, `logicalIndex`, `paintIndex`,
  parent/child handles, `overlaps`, `visual` cues, scrollport/state flags and `value`
  (including password inputs when Oasis exposes state).
- **Search the page** — `{ "action": "find", "query": "Sign in", "kind": "BUTTON",
  "maxResults": 25 }` runs Oasis `findInScene` across name/painted text/href/value/
  placeholder (kind optional; max 100). It returns `matches[]` with `ref` (the `@eN`
  handle), `kind`, `name`, `text`, `href`, `visibleInViewport`, `scrollTargetY`, plus a
  fresh `snapshotId` and `sketch`. Visible matches can be acted on immediately with that
  `snapshotId`; for an offscreen match use `scroll {ref}` or `scrollTargetY`, then take a
  fresh snapshot before `act`.
- **Scroll** — `{ "action": "scroll", "deltaY": 600 }` (or `x`/`y`/`deltaX`) calls Oasis
  scroll, or `{ "action": "scroll", "ref": "@e7", "align": "center" }` scrolls that
  handle into view (SDK-level scroll-to-handle), then returns a fresh `snapshot` + `snapshotId`.
- **Scene diff after act** — successful `act` results include `diff`: Oasis
  `diffSpatialScene` text (`+`/`~`/`-`/`SCROLL`/`FOCUS`) showing what just changed.
  The diff text uses the caller's `maxChars` budget (default 40,000 chars) and sets
  `diffTruncated: true` when it is clipped.
- **Snapshot IDs / refs** — `snapshot` returns a monotonic `snapshotId`; `act` must send
  that exact id and a `ref` from the snapshot. Missing/stale values fail with
  `stale_snapshot` / `stale_ref`. Refs are Oasis `@eN` handles linked to the captured
  Oasis revision.
- **`act.kind`** — `click`, `type`, `select`, `drag`.
- **select** — option values come from the real DOM (`<option value="g">Green` works),
  not only labels.
- **drag** — source/target refs must be in the snapshot. Elements with
  `draggable="true"` or a semantic role work; pointer-only divs that expose no
  `draggable` attribute/role are not discoverable. Optional `steps` and `path:
  [{x,y},…]` (viewport CSS px waypoints) create a multi-segment drag.
- **hover** — `act kind:"hover"` resolves the handle then moves the pointer over it,
  triggering CSS `:hover`/pointerenter handlers. It consumes the snapshot like other acts.
- **Wait** — `until` supports `load`, `networkidle`, `selector`, `timeout`
  (ms capped at 15 s; overall browser action ≤ 30 s). `networkidle` tracks top-page
  `fetch`/`XMLHttpRequest` activity plus resource timing and waits for zero in-flight
  plus 500 ms quiet; worker/service-worker traffic is not tracked.
- **Verify** — `act.verify` is `none | text | screenshot`; attended default is `text`,
  unattended default is `none`.
- **Print to PDF** — `{ "action": "print", "format": "A4", "landscape": false,
  "printBackground": true, "mediaType": "print" }` calls Oasis `renderPdf` for the
  current settled page and writes `output/browser/page-<ts>.pdf` (≤ 8 MiB).
  Options: `format: LETTER|LEGAL|TABLOID|A3|A4|A5`, `pageSize:{width,height}` (pt),
  `paperWidth`/`paperHeight` (in), `margins` or `marginTop/Right/Bottom/Left`,
  `scale`, `printBackground`, `mediaType: print|screen`, `layoutMode: paged|continuous`,
  `layoutWidth: paper|viewport|<px>`, `shrinkToFit`, `wrapScrollableCodeBlocks`,
  `pageRanges`, `compress`, `title`. CLI-equivalent presets are available: `preset:"report"`
  (print/paged/paper/shrinkToFit), `"app"` (screen/paged/viewport), `"scroll"`
  (screen/continuous/viewport), `"deck"` (timeline deck). Timeline: `frames` 1–120
  (default 8 with deck), `intervalMs` default 100, `startMs` default 0; setting
  `frames` without a preset also selects timeline rendering. PDF is vector/selectable
  text from Oasis's VMPrint typesetter — not a screenshot. Managed Oasis profile only. Navigate/open the
  page first; run `print` on that page. `pageRanges` e.g. "1-3, 5".
- **Markdown → PDF with VMPrint** — use the `export_document` workflow tool with
  `engine: "oasis"` (PDF only). Markdown is rendered by the existing HTML writer, loaded
  into an ephemeral Oasis page, and printed through VMPrint `renderPdf` as a vector PDF
  under `output/exports/`. Optional `pdfOptions` accepts the same page settings as
  `browser print` (`format`, `margins`, `printBackground`, `scale`, `pageRanges`, …), plus
  `printLayout: false` to keep the screen article column instead of the full-width print layout.
  Example: `{ "tool": "export_document", "args": { "format": "pdf", "sourcePath":
  "notes/report.md", "engine": "oasis", "pdfOptions": { "format": "A4" } } }`. `auto`
  retains the JS/LibreOffice path; pass `engine: "oasis"` explicitly. `pdfOptions.preset`
  accepts `report|app|scroll` (deck is timeline-only). Resolved sandbox images referenced
  by Markdown (`![alt](images/chart.png)`) are embedded as data URLs; missing images
  keep the existing text placeholder. Markdown links render as `<a href>` anchors
  (http/https/mailto only). A generated PDF artifact now previews inline in the account
  Files / chat artifact viewer. NOTE: the pinned Oasis prealpha.7 `renderPdf` did not
  emit clickable `/URI` annotations for an observed LINK in our probe; the anchors
  are semantically correct HTML but PDF link annotation remains a vendor gap.
- **Screenshots** — written under the account files at `output/browser/`, capped at 5 MiB.
  Pass `ref` to `screenshot` to call Oasis `renderPng({handle, revision, padding, scale})`
  and capture only that element (surgical crop); optional `padding` 0–200 px (default 8),
  `scale` 0.25–2 (default 1). Add `grid: true | "10x10" | "NxM"` to overlay a labelled
  0–100 coordinate grid on the crop (rasterized with resvg, so max 20×20). Omitting `ref`
  captures the viewport/full page as before.
- **Pen strokes / drawing** — `stroke` takes `snapshotId` plus `ref` and `points:
  [{x,y,pressure?,tiltX?,tiltY?}, …]`. By default points are 0–100 inside the referenced
  element (`coordinateSpace:"handle"`); `"viewport"` and `"document"` are also accepted.
  Supports `pointerType: "pen"|"mouse"|"touch"`, `curve: catmull-rom|bezier|linear`
  (default catmull-rom), `steps` per curve segment, `pressureProfile:
  flat|taper-start|taper-end|taper-both`, twist and Oasis boolean modifiers.
  `stroke_batch` accepts `actions: [{type:"stroke", ref?, points, …}, {type:"pressKey", key}]`.
  Curves use our standard Catmull-Rom / midpoint-quadratic Bézier resampling over the
  same low-level pointer dispatchers Oasis's CDP stroke handler uses; it is not Oasis's
  closed-source implementation. `stroke_batch` runs the whole pass in one in-process
  browser-tool call (the SDK has no IPC round-trip to save). Strokes consume the snapshot.
- **Pointer/keyboard options** — `act kind=click` accepts Oasis `button`, `clickCount`
  (1–3), sub-target `offsetX`/`offsetY` or `ratioX`/`ratioY`, and modifier booleans or
  a `modifiers: ["Shift",…]` list; `act kind=type` accepts `keystrokes: true` for
  per-character events and `submit: true`. `act kind=select` uses DOM selectedIndex with
  real option values (equivalent semantics to CDP `Oasis.selectOption`).
- **Forms/files** — `propose_form` derives fields from the current snapshot (including
  `kind:file` and real select values). `apply_form` is daemon-internal (Owner Submit
  answer path), resolves files through the jail, and consumes the snapshot. Hidden
  `input[type=file]` is supported through Oasis `setInputFiles`.
- **In-process downloads** — clicking a download link saves it in the managed profile's
  `downloads/` directory. Browse/read them with:
  - `{ "action": "downloads" }` — list completed downloads (id, filename, url, mimeType,
    bytes, state; last 50)
  - `{ "action": "downloads", "downloadId": "<id>" }` — read that file's text, capped by
    `maxChars`

## Current limits

- **SSRF request interception is intentionally deferred** pending an Oasis vendor hook.
  Initial URL and final redirect URL checks remain, but per-request/subresource/redirect
  interception is not implemented on the Oasis path.
- **One page per Oasis instance** — `open` reuses the current tab; `tabs` returns one.
  Multi-tab is not part of the v1 design.
- **`networkidle` is in-page instrumentation**, not a transport-level signal (see above).
- **Downloads read** returns UTF-8 text only; there is no binary/media decoder.
- No CAPTCHA solving, payment-card autofill, or bypass of approval/payment guards.

## Packaging (macOS / Windows)

`./scripts/build-desktop.sh` and `.\scripts\build-desktop.ps1` both call
`scripts/stage-desktop-bundle.mjs`. That staging step verifies the packaged daemon has
`@oasiswww/browser` and the host native package; it fails for unsupported host
platform/arch. Tauri bundle resources include the staged daemon (and its Oasis
`node_modules`).

- macOS signing scripts sign `.node` and `oasis-*` native helpers.
- The Tauri shell spawns the daemon with `--experimental-vm-modules`.
- Only build on a supported host: macOS arm64 or Windows x64.
- Staged build is validated with `node scripts/stage-desktop-bundle.mjs`.

To pin the newest Oasis **as part of packaging** without changing the default
reproducible behaviour:

```bash
ENVOYHOME_OASIS_UPDATE=latest ./scripts/build-desktop.sh macos
# or pin a particular version:
ENVOYHOME_OASIS_UPDATE=0.1.0-prealpha.8 ./scripts/build-desktop.sh macos
```

```powershell
$env:ENVOYHOME_OASIS_UPDATE = "latest"
.\scripts\build-desktop.ps1
```

The value `latest` (or `1`) resolves the current registry version; an exact version
pins that one. The build script runs `scripts/update-oasis.mjs` before staging, so
the new package.json pin + pnpm-lock are what get built. Then commit the resulting
`packages/daemon/package.json` and `pnpm-lock.yaml`. Without that variable, packaging
uses the committed pin.

## Updating Oasis

Use the repo update script (cross-platform) — it pins the exact version, updates the
lockfile, builds the daemon and runs the live Oasis tests:

```bash
pnpm oasis:update 0.1.0-prealpha.8
# or find the registry version first:
pnpm oasis:update --latest
# also restage the desktop daemon bundle:
pnpm oasis:update 0.1.0-prealpha.8 --stage
# skip tests (not recommended) / preview without changing files:
pnpm oasis:update 0.1.0-prealpha.8 --no-test
pnpm oasis:update 0.1.0-prealpha.8 --dry-run
```

The script runs `pnpm --filter @envoyhome/daemon add --save-exact
@oasiswww/browser@<version>`, so commit `packages/daemon/package.json` and
`pnpm-lock.yaml` with the bump. Or let packaging do it with
`ENVOYHOME_OASIS_UPDATE=latest` (see the Packaging section above). Then rebuild the
desktop installer for the target host:

```bash
./scripts/build-desktop.sh macos        # macOS
.\scripts\build-desktop.ps1              # Windows
```

If an Oasis release changes supported platforms or optional package names, update
`checkStagedOasis()` in `scripts/stage-desktop-bundle.mjs` and the platform check in
`packages/daemon/src/browser-oasis.ts`.

There is no separate Oasis auto-updater; installing a rebuilt EnvoyHome desktop
package replaces the bundled Oasis runtime.
