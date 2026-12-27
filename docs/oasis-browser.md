# Oasis managed browser

EnvoyHome's builtin `browser` tool runs on **Oasis**, loaded through linked
**`@envoymesh/envoy-harness`** (the harness repo pins `@oasiswww/browser`). Chromium,
Obscura and Playwright are no longer used as managed browser engines.

## Native-first policy

Prefer an explicit Oasis action exposed by EnvoyHome (`snapshot`, `find`, `resolve`, `diff`,
`act`, `scroll`, `wait`, `screenshot`, `print`, `stroke`, …) over reconstructing the same
operation with page JavaScript. `eval` is a diagnostic escape hatch, not the preferred
interaction loop.

When browser control is enabled and Oasis is ready, parent turns also list **envoy-harness**
tools (`oasis_native`, `browser_*`, optional `mcp__oasis__*`). Prefer those for generic
managed browsing; keep Home **`browser`** for **form cards** (`propose_form` / `apply_form`),
handoff, and other §9.5g household actions. Task children may use read-only harness web
tools (`ENVOYHOME_CHILD_OASIS_RESEARCH=0` disables). Set `ENVOYHOME_HARNESS_BROWSER_PACK=0`
to hide harness names on the wire.

Home still routes harness execution through ApprovalSink and privacy gates; child
`oasis_native` observe/find/open only under restricted policy.

## Requirements

| Requirement | Detail |
|---|---|
| Platform | **macOS Apple Silicon (arm64)** or **Windows x64** — the only platforms Oasis prealpha ships |
| Node | Node ≥ 22 with `--experimental-vm-modules` |
| Harness pin | `scripts/envoy-harness.pin` — Oasis SDK version comes from that harness commit (`pnpm harness:update`) |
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

### Web Sessions tab (Connections → Web Sessions)

The desktop and mobile Owner UI now have a site-centric **Web Sessions** tab over the
same managed-Oasis cookie profile:

- Built-in presets: Google Docs (`google.com`, `googleusercontent.com`), GitHub,
  Microsoft 365, Notion. `connected` means matching cookies exist — it does not prove
  the site will accept the session.
- Per-site **Import from Chrome** / (desktop) **Import cookie file** uses the site's
  domain list as the cookie-domain filter, then clears the live Oasis session so the
  next action reloads.
- **Test session** navigates the managed Oasis profile to the site `probeUrl` and
  classifies the result as `likely_signed_in`, `login_wall`, `blocked`, `unavailable`,
  or `error`. This is a heuristic check, not a guarantee; the result is `webSessionTest`
  on the `setBrowserControlConfig {accountId, webSessionTestId}` response.
- `Add a custom site` persists `{ label, domains, probeUrl? }` per EnvoyHome account in
  `stateDir/browser-web-sessions.json`. Domains accept spaces/commas (or a URL; its
  host is extracted); subdomains match automatically.
- Custom sites can be **edited in place** via `webSessionEdit {id,label?,domains?,probeUrl?}`
  (empty probeUrl clears it) and removed from the tab; their cookies stay in the managed
  profile.
- `webSessions` appears in `home.getBrowserControlConfig {accountId}` with only
  `cookieCount`, `matchedDomains`, and `connected` summaries. Add via
  `home.setBrowserControlConfig {accountId, webSessionAdd:{label,domains,probeUrl?}}`.
- Both desktop and mobile Owner UI expose add/edit/test/remove and Chrome import;
  desktop also has cookie-file upload. The underlying RPC works for any Owner client.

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

- `doctor`, `status`, `start`, `stop`, `tabs`, `open`, `focus`, `close`, `navigate`, `back`, `forward`, `reload`
- `snapshot`, `find`, `diff`, `resolve`, `scroll`, `text`, `screenshot`, `screenshot_diff`, `print`, `act`, `fill`, `stroke`, `stroke_batch`, `wait`, `press`
- `eval`, `html` (managed Oasis diagnostics; see notes)
- `downloads` (managed Oasis only)
- `propose_form`, `apply_form`
- `propose_handoff`

Action notes:

- **History** — `back`, `forward`, and `reload` use Oasis prealpha.15's SDK navigation methods,
  re-check the resulting URL through the same SSRF guard as navigate, and return a fresh
  `snapshot` + `snapshotId`.
- **Apertures** — `snapshot` accepts `mode:"document"` (whole page), `mode:"subtree"` with
  a `ref`/`handle` root, or `camera:{x,y,width,height}` for an explicit document rectangle.
  Document/subtree/camera snapshots include offscreen nodes (bounded by the normal
  maxChars/element caps); `snapshot.scene.mode` / `scene.subtreeRootHandle` report the
  aperture. Additional Oasis `SpatialSceneObservationOptions` are passed through:
  `includeUnpainted`, `includeNestedFrames`, `pageIndex`, and `maxBytes`.
  With `includeNestedFrames`, an IFRAME element may carry `nestedFrame` metadata
  (`url`, `title`, `sameOrigin`, `unavailableReason`, `sketch`). The nested sketch is
  informational only: inner-frame nodes are not merged into `snapshot.elements` and their
  handles are not safe `act` targets in the current wrapper. Use a control the wrapper
  exposes, open the frame URL as a page when allowed, or hand off.
  `find`, `scroll`, etc. still use the default viewport aperture.
- **Compact observations** — `snapshot` accepts `compact:true` and optional
  `compactMaxNodes` (default 200, max 1000; still bounded by the 150-element snapshot cap
  and `maxChars`). It returns `snapshot.compactNodes` with refs, kind/name/text, sourceId,
  `cssRect`/`viewportRect`/`clippedCssRect`, visibility, visual style and relevant state
  flags, and **omits** the full `elements`/`sketch`. `compactTotalNodeCount` is the scene
  node count; `compactReturnedNodeCount` is what was returned. The `snapshotId` and refs
  remain actionable exactly like a normal snapshot. Use this to scan dense layouts cheaply;
  take a normal snapshot when you need full state, custom geometry, or sketch context.
- **Geometry-aware find** — `find` accepts `visibleOnly:true`, `rect:{x,y,w,h}` (document
  CSS px; match box inside the rect), `within` (a handle ref; optional `revision`, the
  current revision by default), `minWidth`, and `minHeight`. `within` and `rect` are
  mutually exclusive. Results are searched across the whole document (not just viewport),
  `totalMatches` is the filtered total, and each match still carries `ref`, `cssRect`,
  `visibleInViewport`, `scrollTargetY`, `snapshotId` and `sketch` (within budget).
  A `within` ref that cannot resolve returns `stale_ref`/`stale_revision` with the Oasis
  message/current revision. Visible matches can be acted on directly; scroll an offscreen
  match and take a fresh snapshot before acting.
- **SDL + scene metadata** — Oasis snapshots include the full Oasis **Spatial Description
  Language** in `snapshot.sketch` and semantic metadata in `snapshot.scene`: schemaVersion,
  url/title, the five-part `provenance` + `revisionToken`, `rootHandles`, `digest`,
  viewport, scroll offset, document extent, focused handle, offscreen summaries,
  logical-vs-visual order divergence, node count, truncated-node count. The sketch gives
  hierarchy, painted text, roles, normalized coordinates, visual cues and `@eN` handles.
  It is byte-budgeted alongside `elements` by `maxChars` (`sketchTruncated: true` when cut).
  `snapshot.elements` now covers all SDL node kinds exposed by the pinned SDK (37:
  landmarks, text, media, tables, dialogs, canvas, etc.) with `interactive: true|false`; it carries `rect` (0..100
  normalized), `cssRect`, `clippedCssRect`, `logicalIndex`, `paintIndex`,
  parent/child handles, `overlaps`, `visual` cues, scrollport/state flags and `value`.
  Password inputs and OTP/password-like labels are **redacted** (the snapshot omits their
  `value`), and the accompanying SDL `sketch` replaces their sensitive `val="…"` text with
  `val="[redacted]"`. Secrets entered through a form card therefore cannot leak on a later
  snapshot.
- **Search the page** — `{ "action": "find", "query": "Sign in", "kind": "BUTTON",
  "maxResults": 25 }` searches the document scene across name/painted text/href/value/
  placeholder (kind optional; max 100). It returns `matches[]` with `ref` (the `@eN`
  handle), `kind`, `name`, `text`, `href` (never for sensitive fields), `sourceId`,
  `cssRect`, `visibleInViewport`, `scrollTargetY`, plus a fresh `snapshotId` and `sketch`.
  Combine with the geometry filters above. Visible matches can be acted on immediately
  with that `snapshotId`; for an offscreen match use `scroll {ref}` or `scrollTargetY`,
  then take a fresh snapshot before `act`.
- **Scroll** — `{ "action": "scroll", "deltaY": 600 }` (or `x`/`y`/`deltaX`) calls Oasis
  scroll, or `{ "action": "scroll", "ref": "@e7", "align": "center" }` scrolls that
  handle into view (SDK-level scroll-to-handle), then returns a fresh `snapshot` + `snapshotId`.
- **Scene diff after act** — successful `act` results include `diff`: Oasis
  `diffSpatialScene` text (`+`/`~`/`-`/`SCROLL`/`FOCUS`) showing what just changed.
  The diff text uses the caller's `maxChars` budget (default 40,000 chars) and sets
  `diffTruncated: true` when it is clipped. Sensitive input values are replaced with
  `[redacted]` before the text is returned.
- **Structured diff** — `{ "action": "diff", "sinceRevision": "<snapshot.scene.provenance.revisionToken>" }`
  runs Oasis's viewport `diffSpatialScene` and returns `addedCount` / `removedCount` /
  `changedCount`, bounded summaries (no raw field values), a redacted text diff, and a
  fresh `snapshotId`. If the baseline is missing it returns `baselineMissing: true` and a
  redacted sketch. Sensitive added nodes are summarized without `state`; sensitive
  `changed[].changes` become `["[redacted]"]`. The diff text is clipped by `maxChars`.
- **Resolve a handle (no input)** — `{ "action": "resolve", "ref": "@e7" }` calls
  `resolveSceneHandle` against the current revision and returns kind/name/sourceId,
  geometry, document/viewport points, visibility/occlusion, and provenance. It does not
  dispatch input and never returns field state or values. Stale/unknown handles return
  `ok:false` with the Oasis reason and current revision. Optional `revision` selects the
  lock to test.
- **Snapshot IDs / refs** — `snapshot` returns a monotonic `snapshotId`; `act` must send
  that exact id and a `ref` from the snapshot. Missing/stale values fail with
  `stale_snapshot` / `stale_ref`. Refs are Oasis `@eN` handles linked to the captured
  Oasis revision.
- **`act.kind`** — `click`, `type`, `select`, `drag`. `hover` is also supported.
- **Batched fill** — `{ "action":"fill", "snapshotId":"s1", "fields":[
  {"ref":"@e4","text":"Ada","clear":true}, {"ref":"@e5","text":"ada@example.test"}],
  "submit":false }` calls Oasis `fillForm` after checking every ref and blocking payment
  fields before any edit. It accepts 1–50 INPUT/TEXTAREA fields; each supports `clear` and
  `keystrokes`. It fills into Oasis in one call, returns `filledCount`, `fields`,
  `navigated`, `url`, and consumes the snapshot. On failure it returns `failedIndex` and
  the Oasis reason; edits before a later field failure cannot be rolled back.
- **select** — option values come from the real DOM (`<option value="g">Green` works),
  not only labels.
- **drag** — source/target refs must be in the snapshot. Elements with
  `draggable="true"` or a semantic role work; pointer-only divs that expose no
  `draggable` attribute/role are not discoverable. Optional `steps` and `path:
  [{x,y},…]` (viewport CSS px waypoints) create a multi-segment drag.
- **hover** — `act kind:"hover"` resolves the handle then moves the pointer over it,
  triggering CSS `:hover`/pointerenter handlers. It consumes the snapshot like other acts.
- **Screenshot diff** — `{ "action": "screenshot_diff", "baseline": "output/browser/a.png", "current": "output/browser/b.png", "diffPath": "output/browser/diff.png", "threshold": 0.1, "includeAA": false }`
  decodes two account-file PNGs with pngjs/pixelmatch and returns `ok`, `width`, `height`,
  `changedPixels`, `totalPixels`, `percent`, `identical`, `bounds`, and `threshold`.
  Optional `diffPath` (must be `output/browser/...`) writes a transparent pixel-mask PNG.
  Paths are account-file-relative (jail-checked), never host absolute paths; both inputs
  must be `.png` and each is limited to the 5 MiB screenshot cap. A dimension mismatch
  returns `ok:false`, `reason:"dimensions-mismatch"`, and both sizes.
- **Diagnostics (`eval` / `html`)** — managed Oasis only. `{ "action": "eval", "expression":
  "document.title" }` runs a page-context expression and returns a JSON-string `value`
  (clipped by `maxChars`, with `truncated`); `{ "action": "html", "maxChars": 12000 }`
  returns the settled page HTML. `eval` failures return `ok:false`, `error:"eval_failed"`.
  These are debug escape hatches: page scripts can read cookies/credentials, so request
  only what is needed, never paste secrets into evidence, and do not use them to bypass
  authentication or consent. There is no pre-navigation init-script hook.
- **Wait** — `until` supports `load`, `networkidle`, `selector`, `script`, `timeout`
  (ms capped at 15 s; overall browser action ≤ 30 s). `script` takes a JavaScript
  expression via `script` (alias `expression`) and uses Oasis `waitForScript`; it waits
  for a truthy expression and returns the normal wait result. `networkidle` tracks top-page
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
  captures the viewport/full page as before. `screenshot` also supports `rect:{x,y,width,height}`
  in document CSS px, `fullDocument:true` (alias of `fullPage:true`), and `scale` 0.25–2
  for non-ref captures. `rect` and `fullDocument` are mutually exclusive; rect/scale are
  managed-Oasis only.
- **Pen strokes / drawing** — `stroke` takes `snapshotId` plus `ref` and `points:
  [{x,y,pressure?,tiltX?,tiltY?}, …]`. By default points are 0–100 inside the referenced
  element (`coordinateSpace:"handle"`); `"viewport"` and `"document"` are also accepted.
  Supports `pointerType: "pen"|"mouse"|"touch"`, `curve: catmull-rom|bezier|linear`
  (default catmull-rom), `steps` per curve segment, `pressureProfile:
  flat|taper-start|taper-end|taper-both`, twist and Oasis boolean modifiers.
  `stroke_batch` accepts `actions: [{type:"stroke", ref?, points, …}, {type:"pressKey", key}]`.
  A top-level `ref`/`handle` is inherited by each stroke when the action omits its own ref, and the batch
  freezes that handle's initial box so app re-renders/reindexing cannot move later strokes.
  Curves use our standard Catmull-Rom / midpoint-quadratic Bézier resampling over the
  same low-level pointer dispatchers Oasis's CDP stroke handler uses; it is not Oasis's
  closed-source implementation. `stroke_batch` runs the whole pass in one in-process
  browser-tool call (the SDK has no IPC round-trip to save). Strokes consume the snapshot.
- **Pointer/keyboard options** — `act kind=click` accepts Oasis `button`, `clickCount`
  (1–3), sub-target `offsetX`/`offsetY` or `ratioX`/`ratioY`, and modifier booleans or
  a `modifiers: ["Shift",…]` list; `act kind=type` accepts `keystrokes: true` for
  per-character events and `submit: true`. `act kind=select` uses DOM selectedIndex with
  real option values (equivalent semantics to CDP `Oasis.selectOption`). `press` accepts
  named keys, single printable characters, F1–F12 and chords such as `Control+a`,
  `Meta+z`, `Control+Shift+Enter`; add `modifiers:["Shift"]` and/or `repeat:1..50` for
  more cases (repeat defaults to 1).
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

## Request-level SSRF policy (Oasis prealpha.15)

Managed Oasis launches attach `createOasisRequestPolicy` through the SDK's
`requestPolicy` hook. It runs before any bytes are sent for documents, redirects,
subresources, fetch/XHR, iframes, workers and WebSockets. It applies EnvoyHome's
hostname/credential rules, rejects blocked resolved addresses (including IPv4-mapped IPv6),
and handles `ws`/`wss` with the same guards. Oasis's own `allowPrivateNetwork` default also
denies loopback/RFC1918/link-local/metadata addresses. The same policy is attached to the
Oasis SERP, web-extract and Markdown-export launches. Loopback is only allowed by the
test-only `BrowserControlService.oasisAllowPrivateNetworkForTests` opt-in.

## Agent skill samples

Ten complementary, EnvoyHome-adapted browser skills live under
`packages/daemon/skills-samples/`:

- [`browser-automation/SKILL.md`](../packages/daemon/skills-samples/browser-automation/SKILL.md) —
  the entry contract: builtin `browser` actions, profiles, form cards, login/session
  handling, commit walls, downloads and verify rules.
- [`oasis-browser/SKILL.md`](../packages/daemon/skills-samples/oasis-browser/SKILL.md) —
  the Oasis SDL observation/action playbook: SDL notation, snapshot apertures, find,
  scroll, diffs, revision-bound refs, surgical screenshots and the action mapping.
- [`oasis-photopea/SKILL.md`](../packages/daemon/skills-samples/oasis-photopea/SKILL.md) —
  Photopea-style complex-canvas recipes: document/dialog flows, palettes, text, layers,
  export, pen pressure and explicit wrapper limitations.
- [`browser-data/SKILL.md`](../packages/daemon/skills-samples/browser-data/SKILL.md) —
  table/list extraction, pagination and virtual/infinite lists, stable row identity across
  snapshots, comparison, CSV/JSON export and verification.
- [`web-research/SKILL.md`](../packages/daemon/skills-samples/web-research/SKILL.md) —
  web_search/web_research and web_extract workflow, source comparison, citation rules and
  untrusted-page cautions.
- [`web-app-playbooks/SKILL.md`](../packages/daemon/skills-samples/web-app-playbooks/SKILL.md) —
  shared recipes and safety boundaries for Google-Docs-style editors, GitHub, Notion and
  CRM/dashboard apps.
- [`oasis-visual-qa/SKILL.md`](../packages/daemon/skills-samples/oasis-visual-qa/SKILL.md) —
  state-based visual QA: SDL visibility/occlusion checks, screenshots, and `screenshot_diff`.
- [`oasis-print-publishing/SKILL.md`](../packages/daemon/skills-samples/oasis-print-publishing/SKILL.md) —
  live-page and Markdown VMPrint PDF, presets, timeline decks, screenshots and verification.
- [`oasis-report-builder/SKILL.md`](../packages/daemon/skills-samples/oasis-report-builder/SKILL.md) —
  turn research and extracted data into a cited, verified PDF report.
- [`oasis-web-debug/SKILL.md`](../packages/daemon/skills-samples/oasis-web-debug/SKILL.md) —
  reproduce app bugs with `eval`/`html` instrumentation, SDL snapshots, diffs and evidence.

These reference skills are adapted to EnvoyHome's builtin `browser` tool, not the raw Oasis
SDK/CDP, and cite the vendor originals (`oasis-browser` / `oasis-photopea`). They are
samples (install/enable as Owner); the main `browser-automation` skill remains the entry
contract. `browser-automation` now also covers OAuth/SSO account choice, multiple-account
switching, repeatable form rows, long multi-step transaction recovery, and the Oasis
single-page/media limitations; `oasis-browser` adds the nested-frame recipe.

The packaged desktop daemon copies `skills-samples/` (household-adapted) and
`skills-harness/` (read-only sync from the pinned `envoy-harness` skill tree) beside the
bundle (`apps/desktop/scripts/build-daemon.mjs`). Staging fails closed if either tree is
missing `SKILL.md` entries (`scripts/stage-desktop-bundle.mjs`). Owners list packs with
`home.listBundledSkills` and install via `home.installSkill` `source: "bundled"` —
`home.verifySkill` still applies (V-SKILL-1).

## Photopea / complex-canvas e2e tests

The Oasis live suite has two Photopea-oriented tests in
`packages/daemon/test/browser-oasis.test.ts`:

- a deterministic local **Photopea-style** editor test (File → New Project dialog →
  type Name/Width/Height → Background select → Create → Brush → pen-pressure stroke →
  screenshot pixel change → Undo).
- an opt-in **real Photopea** test (https://www.photopea.com): landing page → start editor →
  File → New… → set Name/Width/Height → Create → Brush → `stroke_batch` multi-shape
  flowchart (two boxes, arrows, a check mark, underline and a pen-pressure flourish) →
  compare before/after screenshots. It is skipped unless `ENVOYHOME_PHOTOPEA_E2E=1` because
  it depends on the public site and its network latency.

```bash
cd packages/daemon
ENVOYHOME_PHOTOPEA_E2E=1 node --experimental-vm-modules --test \
  --test-name-pattern='Photopea' test/browser-oasis.test.ts
```

The real-site test uses a temporary EnvoyHome state dir/browser profile and does not save
the new document; the site can change and the test is intentionally opt-in. The local test
is part of the normal live suite.

### Skill-coverage e2e tests

Additional deterministic local-browser tests cover the specialist skills:

- **browser-data** — a 6-order table: `TABLE`/cell extraction, status filter,
  pagination, business-key identity across page back-navigation, and CSV download
  verification through `downloads`.
- **OAuth/account switching** — an IDP account chooser, consent scope review, signed-in
  account confirmation, switch account and a second consent.
- **Repeatable rows / long transaction** — add a third member row, duplicate-email
  validation, required Owner role, billing terms, review summary, simulated service error
  on first submit, successful retry and an idempotent "already saved" third submit.
- **nested frames** — `includeNestedFrames` metadata with nested sketch, while confirming
  inner nodes are not merged into `snapshot.elements` as action targets.
- **web-app-playbooks** — a GitHub-like repo header + New issue form, validation error,
  title/description/labels, and verified Issue #42 creation (in addition to the existing
  Google-Docs-style editor flow).

`web-research` tool behavior is covered by the existing `web-extract-research` unit tests;
the existing Google-Docs-style e2e covers the common document-editor playbook.
New screenshots include `data-table-filtered.png`, `oauth-consent.png`,
`oauth-signed-in-grace.png`, `oauth-switched-ada.png`, `team-form-review.png`,
`team-form-retry-success.png`, `nested-frame.png`, and `github-like-issue.png`.

### Real-site smoke tests (opt-in)

`packages/daemon/test/browser-live-sites.test.ts` adds optional live web tests,
gated by `ENVOYHOME_REAL_SITES_E2E=1`:

- MDN JavaScript docs: navigate, `find` an `Array` LINK, scroll it into view, click it,
  verify the Array reference title, capture a screenshot.
- MDN HTML table-basics page: verify a real `TABLE` is exposed with children, scroll to it,
  capture a screenshot.
- MDN home: navigate/text/screenshot.
- GitHub public API: `https://api.github.com/repos/octocat/Hello-World` — verify the real JSON
  fields (`full_name`, `name`, `private`) through SDL text and capture a screenshot.
- GitHub HTML public repo page (read-only) — verify the repo title, README text, and a
  `find`/README match; skips when the HTML page is unreachable via Oasis.
- LinkedIn public login page (read-only) — verify title and exposed email/password/Sign in
  fields. No credentials are entered and no login is submitted.

```bash
cd packages/daemon
ENVOYHOME_REAL_SITES_E2E=1 \
ENVOYHOME_TEST_ARTIFACTS_DIR="$PWD/../../test-artifacts/oasis" \
pnpm run test:browser-real-sites
```

The live suite is deliberately separate from the deterministic tests and is not required
for CI. It uses no credentials and mutates nothing. Public-site content can change.
Artifacts include `live-mdn-array.png`, `live-mdn-table.png`, `live-mdn-home.png`,
`live-github-api.png`, `live-github-hello-world.png`, and `live-linkedin-login.png`. The GitHub HTML repo page was loadable but intermittent through
Oasis (HTTP timeout); the API endpoint is the stable live GitHub check for now. Wikipedia
still timed out from this host after enabling the VPN, so it is not included.
### VPN / proxy note for live-site tests

On macOS the VPN may expose only a system HTTP proxy (for example `127.0.0.1:7890`).
`curl -x` and a browser using the system proxy work, but Oasis direct routes (probed on prealpha.8)
did not use that proxy and its `proxy`/`useEnvProxy` launch options reached plain `http://`
pages yet failed HTTPS destinations with `HTTP exchange failed` in our probe (including with
the test-only `allowPrivateNetwork`). Google, Facebook and Wikipedia therefore remain
unverified through Oasis. To run those live tests, use a VPN mode that routes the host
globally (TUN/global route), or wait for Oasis's HTTPS CONNECT proxy support; the existing
MDN/GitHub/LinkedIn live tests still reach their sites directly.

A real MDN print attempt exposed an Oasis VMPrint limitation
(`positioned-inline-containing-fragment-outside-continuous-flow`), so print coverage stays
deterministic/local rather than forcing that CSS path.

### Saving visual evidence from tests

Screenshots normally go to the temporary account files and are removed with the test
fixture. Set `ENVOYHOME_TEST_ARTIFACTS_DIR` to an absolute path to copy named PNG evidence
out before cleanup:

```bash
cd packages/daemon
ENVOYHOME_TEST_ARTIFACTS_DIR="$PWD/../../test-artifacts/oasis" \
ENVOYHOME_PHOTOPEA_E2E=1 \
node --experimental-vm-modules --test test/browser-oasis.test.ts
```

### Complex form e2e

The live suite also covers a deterministic three-step application wizard:
conditional business fields (Country → State → Account type → Company/Company size),
empty-field and bad-email validation/retry, a plan select, a date text field, numeric
Team seats, a Notes textarea, checkboxes, a required file upload via
`propose_form`/`apply_form`, invalid-review validation (missing date, invalid seat count,
short notes), a corrected review summary, a confirmation checkbox, and final submit.

### Complex Photopea diagram

The real Photopea flow creates a 480×320 document and uses one `stroke_batch` to draw a
multi-shape flowchart: two top boxes, arrows/arrowheads, a bottom result box, a check
mark, an underline, and a curved pen-pressure flourish. `stroke_batch` now inherits a
top-level `ref`/`handle` for each action and freezes that handle's initial box so app
re-renders/reindexing cannot move later strokes (matching the vendor skill example), and
`act select` ignores hidden `<select>` elements left in earlier wizard steps when
resolving its DOM ordinal. `find` matches expose `cssRect` (not `rect`) for picking the
main CANVAS from several small swatch canvases.

The success path prints lines like:

```text
[oasis-e2e artifact] /abs/path/search-results.png
```

Artifact names include `search-results.png`, `search-opened.png`, `login-success.png`,
`form-success.png`, `form-wizard-success.png`, `paint-studio-grid.png`,
`google-docs-share-success.png`, `photostudio-before.png` / `photostudio-after.png`, and
(with the opt-in flag) `photopea-before.png` / `photopea-after.png`. The output folder is gitignored by default
when using the repository's `test-artifacts/` path.

## Current limits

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
- Only build on a supported host: macOS arm64 or Windows x64 / arm64 (see `oasis-runtime.mjs`).
- Staged build is validated with `node scripts/stage-desktop-bundle.mjs`.
- Staging checks out **`envoy-harness`** at `scripts/envoy-harness.pin`, materializes Oasis into `resources/daemon/node_modules`, and copies **`skills-harness/`** beside the bundle (see Phase D in `design_doc/agreed/Oasis-via-Envoy-Harness.md`).

By default **`build-desktop.sh` / `build-desktop.ps1` set `ENVOYHOME_HARNESS_UPDATE=latest`**
so packaging embeds the newest `envoy-harness` `main` (Oasis versions come from that harness
commit). Ship the committed pin only:

```bash
ENVOYHOME_HARNESS_UPDATE=0 ./scripts/build-desktop.sh macos
```

```powershell
$env:ENVOYHOME_HARNESS_UPDATE = "0"
.\scripts\build-desktop.ps1
```

`ENVOYHOME_OASIS_UPDATE` is **deprecated** — staging fails with a pointer to
`ENVOYHOME_HARNESS_UPDATE`.

## Updating Oasis (via envoy-harness)

Oasis SDK pins live in **`envoy-harness`**, not `@envoyhome/daemon`. Maintainers bump the
harness commit:

```bash
pnpm harness:update
# or resolve envoy-harness main without tests (packaging does this with --no-test):
pnpm harness:update --latest
# explicit SHA + restage desktop bundle:
pnpm harness:update <40-char-sha> --stage
pnpm harness:update --no-test
```

Commit `scripts/envoy-harness.pin`, then rebuild the desktop installer for the target host:

```bash
./scripts/build-desktop.sh macos        # macOS
.\scripts\build-desktop.ps1              # Windows
```

`pnpm oasis:update` is deprecated (exits with instructions). Packaging with
`ENVOYHOME_HARNESS_UPDATE=latest` updates the pin before staging when building installers.

```bash
./scripts/build-desktop.sh macos        # macOS
.\scripts\build-desktop.ps1              # Windows
```

If an Oasis release changes supported platforms or optional package names, update
`checkStagedOasis()` in `scripts/stage-desktop-bundle.mjs` and `oasisNativePackageName` in
`scripts/lib/oasis-runtime.mjs` (and harness if needed).

There is no separate Oasis auto-updater; installing a rebuilt EnvoyHome desktop
package replaces the bundled Oasis runtime.
