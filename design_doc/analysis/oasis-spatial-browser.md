# Oasis — spatial observation & SDL (browser-control research)

> **SSRF update 2026-12-24:** Oasis prealpha.8 ships `requestPolicy` and a default-deny `allowPrivateNetwork`. The SSRF blocker/“no interception hook” rows below are prealpha.7-era observations and are superseded by `docs/oasis-browser.md`. Other prealpha.7 evidence is retained as historical.

> Historical research snapshot. Engine names retired by the 2026-12-23 Oasis migration may appear; current behavior is defined by the Design and `docs/oasis-browser.md`.

**Status:** research snapshot 2026-12-23. **Non-normative** — does not change Design / Plan.
**Scope:** what Oasis is, how its spatial observation and Spatial Description Language (SDL) work,
what we verified hands-on, and what it would take to use it to strengthen EnvoyHome's builtin
`browser` tool (§9.5g).
**Companion:** `oasis-playwright-parity.md` — SDK/CDP capability tests against the Playwright
driver and the de-packaging Playwright assessment.

**Inspected:** website [oasiswww.com](https://www.oasiswww.com/) (EN), the Spatial Observation →
protocol pages, the technical whitepaper PDF, and the shipped npm package
`@oasiswww/browser@0.1.0-prealpha.7` (installed 2026-12-23; Node 24.11.1; macOS arm64).
`npm view` reported 48 files, 14.26 MB unpacked. Site docs say `v0.1.0-prealpha.1`; the package is
`prealpha.7`. **Everything below labelled “vendor” is a self-published claim, not independently
benchmarked here.**

---

## TL;DR

- Oasis is a from-scratch browser engine written in JavaScript (VMPrint layout, no Blink/WebKit/Gecko),
  runnable in Node 22/24/26. It exposes a **spatial observation / actuation plane** natively:
  `Oasis.observeSpatialScene` returns **SDL text + a structured `SpatialSceneSnapshot`** frozen to a
  revision token; every node is an `@eN` handle; handle-addressed actions re-validate before input.
- **Dual-Truth** is the core idea: take **VMPrint's settled physical scene** (rects, paint order,
  visibility, occlusion, painted text, scrollports) and join it to the **Source Ledger** semantics
  (tag, ARIA role, name, form state) in one atomic pass. This is neither DOM-first nor AXTree-first.
  It is a genuinely stronger observation model than the DOM/evaluate snapshot in our current
  `browser-control.ts` (`buildSnapshot` = querySelectorAll + getComputedStyle + `data-eh-ref`).
- **SDL** is a compact, deterministic, byte-budgeted text form: `SCENE 100x100 ...` header +
  indented node lines `<KIND> @eN [x,y wxh] cues "name" attrs`; 0..100 normalized coords;
  visibility/occlusion/state cues; offscreen landmark hints; optional `ORDER`; strict byte budget.
  In our runs it was small and readable (e.g. example.com viewport = **1,851 B**).
- **Actuation is target-validated, not a one-shot nonce.** Moving a button, replacing its DOM node,
  or navigating makes the old handle fail (`stale-revision`). But an unrelated sibling text change
  did **not** invalidate our old revision when the BUTTON itself was stationary — matching the
  documented stationary-BUTTON/TEXT exemption.
- **Integration reality check:** the CDP server is not Playwright-compatible today. We confirmed
  Playwright 1.64 `chromium.connectOverCDP()` fails (`/json/version/` → 404; ws → missing
  `Target.setAutoAttach`). Many CDP methods we rely on are missing (no `Runtime.evaluate`,
  no `Fetch.enable`, no `Page.getLayoutMetrics`, no `Network.setExtraHTTPHeaders`). Oasis would be a
  **new adapter/engine**, not a drop-in backend behind the current Playwright code. There is also
  no visible request-interception hook for our §9.5g SSRF “every request/redirect” rule.
  **Follow-up deep dive (exact failure chain, full 46-method CDP inventory, replacement matrix):
  §11–§12.**
- **Adoption blockers to resolve first:** pre-alpha proprietary evaluation-only licence (no
  redistribution, revocable), macOS-arm64 + Windows-x64 only (Linux “next”), no video/WebGL/WebRTC,
  single top-level world per instance, young web-compat surface, and no route interception.
  Recommendation: **research spike / optional Owner-elected engine only; do not switch the default
  or depend on it.** Details and a suggested minimal pilot shape are in §8–§10.

---

## 1. What Oasis is (short)

- An independent browser engine in JavaScript: VMPrint layout simulation, own networking (OATP 2.0),
  DOM/Source Ledger, JS realms via Node `vm`, optional native GPU “Head”. CLI:
  `oasis fetch` (SDL / HTML), `oasis print` (vector PDF), `oasis serve` (loopback CDP 1.3 server +
  `Oasis.*` domain), interactive terminal, and the TS library `Oasis.launch()`.
- Vendor-reported status: 41,012 / 54,100 WPT strict passes (75.81% overall; 81.08% of
  pixel-reftests), Acid3 96/100; macOS arm64 + Windows x64; Node 22/24/26; Linux next.
  Limits: no video/audio codecs, WebGL, WebRTC, DRM; single top-level World per instance; no
  WebGPU; sites that block non-Chrome UA (Turnstile/Google anti-abuse) are out of scope.
- CLI quick facts we measured: `oasis fetch https://example.com --viewport=1280x800` returned a
  1,851-byte SDL sketch in ~1.8 s wall (cold process, including startup).

Key pages: [Spatial Observation](https://www.oasiswww.com/spatial/),
[SDL](https://www.oasiswww.com/spatial/language/),
[Protocol](https://www.oasiswww.com/spatial/protocol/),
[How to use](https://www.oasiswww.com/start/),
[Library API](https://www.oasiswww.com/library/),
[Whitepaper](https://www.oasiswww.com/whitepaper/).

---

## 2. Spatial observation = “Dual-Truth projection”

### 2.1 Two authorities, one atomic snapshot

| Authority | What it contributes |
|---|---|
| **VMPrint physical scene** (`PhysicalSceneOccurrence`) | `documentRect`, `clippedDocumentRect`, `viewportRect`, `paintIndex`, 9-state `visibility`, scrollport metrics, `topLayer`, `overlappedBy` coverage, lossless **painted** text, visual cues (`bg:`, `color:`, `muted`, `bold`, `size:Npx`) |
| **Source Ledger / DOM semantics** | tag, ARIA role, computed accessible name, `href`, live form state (`value`, `checked`, `selected`, `expanded`, `disabled`, `readonly`, `focused`), placeholder, `sourceId`, recursive same-origin iframe sketches |

Consequences (vendor): no unrendered ghost nodes by default; text comes from shaped/painted
fragments (so `text-transform`, `::before/after`, ellipsis, line breaks are already reflected);
multi-fragment links/headings aggregate bounds while keeping hit-test fragments; same-origin
iframes compose into the parent coordinate space.

### 2.2 Revision provenance (5 parts → one opaque token)

```
SpatialSceneProvenance {
  pageGeneration, acceptedSourceRevision, actorWorldRevision, sceneRevision, presentationRevision
}
revisionToken = hash(...)   // opaque to callers
```

Real tokens look like `browser-navigation-1:s76:w2:g2:p1:v0:f`. **Treat them as opaque strings.**
A `clickHandle` result may return a handle-qualified token (we saw a `:fhtml:button:47` suffix after
a click); use it opaquely and re-observe for a normal anchor. A navigation bumps `pageGeneration`;
old handles then fail.

### 2.3 Visibility is 9-state, not a boolean

`visible`, `partially-clipped`, `offscreen-above`, `offscreen-below`, `offscreen-left`,
`offscreen-right`, `clipped-out`, `unpainted`, `zero-area`.

Occlusion: every node carries `overlaps: string[]` (handles of covering/covered nodes, coverage
≥ ~10% or topLayer), plus `state.occluded` when coverage is high (≥0.5) or topLayer. SDL exposes
this as `occluded`, `z:front`, `z:top-layer`. In our probe, moving Submit over disabled Delete
produced:

```
BUTTON @e5 [22,4 70x3] bg:#efefef z:front "Submit"
  overlaps: @e6
BUTTON @e6 [60,4 5x3] bg:#efefef z:front disabled occluded "Delete"
  overlaps: @e5
```

`ORDER logical=... visual-reading=...` flags reading-order divergence — but in our flex
`row-reverse` probe **no ORDER line appeared** and nodes stayed in logical order (Alpha @e17 before
Beta @e20 although Beta is left). Vendor text says “whenever DOM order diverges materially”; the
shipped observer appears to compare only landmark blocks (HEADER/NAV/MAIN/ASIDE/FOOTER), which is
why reordered cards did not register. Do not rely on ORDER for arbitrary layout: **use the
coordinates**.

### 2.4 Apertures: viewport / document / subtree / camera

- `mode=viewport|document|subtree` (+ `camera` rect option; TS mode union has only the 3 strings).
- History, diff baselines and handle registries are keyed by `(revisionToken | apertureKey)` where
  apertureKey = `(mode, subtreeRoot, cameraRect)`. Peeking at `document`/`camera` must not displace
  the `viewport` diff baseline.
- **Coordinate basis is the aperture.** In subtree observation our FORM root became
  `FORM @e3 [0,0 100x100]` and its children were ~47 units tall (relative to the tiny form), while
  the same INPUT in viewport mode was ~3 units tall. Never mix numbers across apertures.
- The subtree header adds `root=@eN` (not shown in the site's grammar summary).

---

## 3. Spatial Description Language (SDL)

### 3.1 Real output (example.com, 1280×800)

```
SCENE 100x100 mode=viewport url="https://example.com/" title="Example Domain" rev=browser-navigation-1:s76:w2:g2:p1:v0:f viewport=1280x800 scroll=0,0 doc=1280x800
rect=[x,y wxh] 0..100 visual units; @eN=handle; muted/color/bg/bold=visual cues; z:front/z:top-layer=overlay
PAGE @e1 [31,0 38x99] "Example Domain"
  TEXT @e2 [34,27 33x10] "This domain is for use in documentation examples without needing permission. ..."
  ...
  LINK @e8 [47,93 6x2] color:#0000ee "Learn more" href="https://iana.org/help/example-domains"
```

Header fields: `SCENE 100x100`, `mode=`, `root=` (subtree only), `url=`, `title=` (≤80 chars),
`rev=`, `viewport=WxH`, `scroll=X,Y`, `doc=WxH`. The second line is a **legend line** (not mentioned
in the docs page — parse/skip it). Optional extra header lines: `FOCUS @eN`; an `ORDER ...` line;
`OFFSCREEN above: ... | below: ... | left: ... | right: ...` for viewport mode (default on).

### 3.2 Node grammar

```
<indent><KIND> @e<id> [x,y wxh] [cues...] ["name-or-painted-text"] [attrs...]
```

- Indentation = visual/semantic containment; **line order follows logical order** (see ORDER caveat
  in §2.3), so use the rect for “what is where”.
- After a node, zero or more sub-lines: `overlaps: @eN, ...`; for same-origin iframes, `| ...`
  nested sketch lines (≤24) or `frame: "url" (reason|cross-origin)`.
- **Kinds (37 in the shipped `SpatialSceneNodeKind` union; website says 38):**
  structure `PAGE HEADER NAV MAIN ASIDE FOOTER SEARCH REGION MODAL DIALOG SECTION ARTICLE FORM LIST
  ITEM TABLE ROW FIGURE DETAILS GROUP`; typography/media `HEADING TEXT IMG SVG CANVAS MEDIA IFRAME`;
  controls `LINK BUTTON INPUT TEXTAREA SELECT CHECKBOX RADIO SWITCH TAB MENUITEM`.
- `@eN` is per-observation (bound to sourceId + revision + aperture). Never parse N as an index or
  reuse it across revisions. The structured snapshot additionally exposes `sourceId` (e.g.
  `html:button:47`) — diffing matches on that.
- Name/text: SDL quotes painted text; may include a `·` separator when the accessible name and
  painted text differ. Text is clipped per node (~500 chars; subtree mode uncapped) and the whole
  sketch is byte-budgeted.

### 3.3 Cues and attrs (observed / from shipped formatter)

| Group | Tokens |
|---|---|
| typography/colour | `h1`..`h6`, `size:Npx`, `bold`, `muted`, `color:#hex`, `bg:#hex` |
| input/state | `type=<inputType>` (non-text INPUT), `checked`/`unchecked`, `selected`, `expanded`/`collapsed`, `open`, `focused`, `disabled`, `required`, `readonly`, `current=...` |
| visibility/z | `unpainted`, `occluded`, `clipped`, `z:top-layer`, `z:front` |
| scrolling | `scrollable(x:cur/max,y:cur/max)` (only scrollable axes) |
| attributes | `val="..."`, `placeholder="..."` (when ≠ name), `options=["Free","Pro","Team"]` (≤12 then `,+N`), `href="..."` (same-origin => path-only, ≤96 chars) |
| separate lines | `overlaps: @eN, @eM`; `OFFSCREEN below: HEADING "..."`; `ORDER logical=... visual-reading=...` |

Form control state is in the text itself: `val=` only when non-empty; `checked` when true
(`unchecked` when false); SELECT options inline. Password values are masked (vendor code) — still
treat form values as sensitive.

### 3.4 Coordinates

- `[x,y wxh]` are quantized 0..100 relative to the **aperture**, top-left origin. Half a grid unit
  at 1280×800 is 6.4 px horizontally / 4.0 px vertically — **quantization is for reasoning only**.
- Never multiply back to synthesize a click. Pass `(@eN, revision)` to `clickHandle`; Oasis resolves
  exact floating-point CSS-pixel geometry (`documentPoint` / `viewportPoint`) and validates.
  `resolveSceneHandle` shows the exact point (we got `{"x":632.25,"y":144.13}` for a button whose
  SDL rect was `[60,19 6x3]`).

### 3.5 Byte budgets & truncation (verified)

- Defaults: **24 KB** viewport, **32 KB** document; `maxBytes` effectively has a **1,024-byte floor**
  (asking for 200 gave the full 619-byte sketch). The node section is limited to about
  `maxBytes − 360`, with a 512-byte floor.
- Truncation is by **whole node**, not by line. The prefix stays; the tail gets
  `... (+N more nodes truncated; zoom with subtree handle or increase maxBytes)`.
  `snapshot.truncatedNodeCount = N` and the snapshots still hold the full node list (structured
  JSON). We tested an 80-button list: `maxBytes: 1024` → 739-byte sketch, footer `(+66 more nodes
  truncated ...)`, `truncatedNodeCount: 66`, `snapshot.nodes.length: 74`.
- `OFFSCREEN` is a directional landmark summary (it contained our offscreen `HEADING` but not a
  plain offscreen `TEXT`). `includeOffscreenSummary` defaults to on.
- `includeUnpainted` and `includeNestedFrames` also default on per shipped code.
- The JSON snapshot has the full per-node detail: `cssRect`, `clippedCssRect`, `visibility`,
  `paintIndex`, `logicalIndex`, `state` (scrollport, inputType, options…), `visual`, `overlaps`,
  `childrenHandles`, `nestedFrame`.

---

## 4. Diffing — sourceId-matched, aperture-isolated

`diffSpatialScene({ sinceRevision?, mode?, handle?, camera?, ... })` returns:

- `+` added node, `-` removed node, `~` changed (rect / name / text / value / state / visibility /
  overlaps), `SCROLL`, `FOCUS old -> new`, or `UNCHANGED`; plus `addedCount`, `removedCount`,
  `changedCount`, `scrollChanged`, `focusChanged`.
- Matched by immutable **sourceId**, not handle index or rectangle overlap.
- `sinceRevision` omitted → latest snapshot in the same aperture. If evicted:
  `baselineMissing: true` + fresh sketch/snapshot (re-anchor, don't guess).
- `text` is compact. Real example after clicking Submit (status text changed):

```
DIFF rev=<old>-><new> url=...
FOCUS none -> @e13
+ TEXT @e15 [2,23 19x2] "submitted undefined / free"
~ BUTTON @e13 "Submit" focused
- TEXT "idle"
```

Caveat: handle ids in diff lines are from the **new** snapshot. Re-anchor your per-observation
handle map if you use them.

---

## 5. Revision-bound fail-closed actuation

### 5.1 Handle binding

Every `@eN` maps to `{ handle, sourceId, revisionToken, apertureKey }`. Before dispatch, Oasis
checks revision, exact `sourceId` identity in the same pageGeneration, and renderability /
occlusion at the resolved point. Refusal reasons (structured, zero events dispatched):

| reason | trigger | caller action |
|---|---|---|
| `stale-revision` | scene mutated, control moved/resized, state changed, node replaced | re-observe or diff and re-anchor |
| `unknown-handle` | @eN not in that (revision, aperture) registry | re-observe in the active aperture |
| `not-rendered` | unpainted / clipped-out / zero-area | scroll, expand, dismiss cover |
| `unavailable` | navigated / realm evicted / observation unavailable | re-establish on the new pageGeneration |

`resolveSceneHandle(handle, revision)` is a read-only pre-check returning `ok`, `sourceId`, kind,
name, `cssRect`, `clippedCssRect`, `documentPoint`, `viewportPoint`, `visible`, `occluded` or
`ok:false + reason + currentRevisionToken`.

### 5.2 Nuance: target-level, not whole-page, immutability

The protocol page documents an exception: **stationary BUTTON and TEXT handles re-verify live
geometry and text content and survive unrelated background ticks**; moves >24 px, mutations,
occlusion, unmounts still fail. We reproduced it:

- After a sibling `#status` text changed (click #1), passing the **old** revision to click the
  Submit BUTTON again **succeeded** (revision in the reply had advanced internally).
- Moving the button 320 px → `ok:false, stale-revision, "Target ... moved or resized since revision ...; re-observe"`.
- Replacing the button node with an identical clone → `ok:false, stale-revision, "... is no longer rendered at revision ..."`.
- `loadHtml` a new page → old handle → `stale-revision`, message says it belongs to a different
  page generation.

So “revision-bound” means **identity+geometry revalidated at the target**, not “any token change
anywhere blocks”. Keep this in mind if we map `revisionToken` onto EnvoyHome's strict `snapshotId`
(§9.5g.2 says `act` MUST match the current id; our daemon would be stricter than Oasis unless the
Design changes).

### 5.3 Batch & gesture surface (vendor)

`fillForm` pre-validates **all** fields against one revision before editing the first; returns
`failedIndex` on refusal. `typeIntoHandle` has `clear`, `keystrokes` (per-key events for live
validation), `submit`. `pressKey`, `scroll`, `scrollToHandle`, `hoverHandle`, `selectOption`,
`clickPoint`, `drag` (waypoints/steps), `stroke`/`strokeBatch` (W3C pen pressure/tilt/twist,
Catmull-Rom resample), `setInputFiles`, `setDownloadBehavior`, `listDownloads`.
`captureViewportImage({handle, revision, padding, scale, grid})` crops a single @eN to a PNG
(grid `"10x10"` aligned 1:1 with `stroke` coords); `fullDocument` for full-document capture.

---

## 6. Protocol surface — what we could actually call

### 6.1 The 22 `Oasis.*` CDP 1.3 methods (confirmed present in the shipped bundle)

- **Observation (5):** `observeSpatialScene`, `diffSpatialScene`, `findInScene`,
  `resolveSceneHandle`, `captureViewportImage`
- **Actuation (11):** `clickHandle`, `clickPoint`, `selectOption`, `hoverHandle`, `drag`,
  `stroke`, `strokeBatch`, `pressKey`, `typeIntoHandle`, `fillForm`, `setInputFiles`
- **Navigation / transfers (6):** `scroll`, `scrollToHandle`, `back`, `forward`,
  `setDownloadBehavior`, `listDownloads`

`observeSpatialScene` CDP response keys (we saw): `available, revision, sketch, url, title,
viewport, scroll, documentExtent, nodeCount, truncatedNodeCount, digest, snapshot`.
(`includeSnapshot: true` supplied the `snapshot`.) CDP params include `settle` (default true),
`maxBytes`, `includeOffscreenSummary`, `includeUnpainted`, `includeNestedFrames`, `camera`, `handle`.

### 6.2 TypeScript SDK (`OasisSession`, shipped `dist/index.d.ts`)

The d.ts does **not** declare drag/selectOption/hover/stroke/clickPoint/scrollToHandle/
captureViewportImage/setDownloadBehavior. It declares: `observeSpatialScene`, `diffSpatialScene`,
`findInScene`, `resolveSceneHandle`; `clickHandle`, `typeIntoHandle`, `fillForm`, `pressKey`,
`scroll`, `setInputFiles`, `listDownloads`; `renderPng` (handle crop), `renderPdf`,
`writeViewportPng/Pdf`, `renderPdfTimeline`, `evaluate`, `html`, waits, `show/hide/close`.
So **full capability = CDP**, not the Node class. `Oasis.launch` needs
`node --experimental-vm-modules` (the CLI sets it; page `<script type=module>` graphs need it).
`SpatialSceneObservation` (SDK) always carries `sketch + snapshot` (no `includeSnapshot` option).

### 6.3 Interop probes (important for EnvoyHome)

| Probe | Result |
|---|---|
| Raw `ws` to page target + `Oasis.*` | works (observations, capture, resolve, click, diff) |
| Playwright 1.64 `chromium.connectOverCDP(http://127.0.0.1:port)` | **fails**: `/json/version/` (trailing slash) → 404 |
| Playwright over browser ws / page ws | **fails**: `Protocol error (Target.setAutoAttach): ... wasn't found` |
| CDP `Network.enable`, `Page.enable`, `Page.captureScreenshot`, `Target.getTargets`, `Emulation.setDeviceMetricsOverride` | OK (fields present) |
| CDP `Runtime.enable`, `Runtime.evaluate`, `Page.getLayoutMetrics`, `Page.addScriptToEvaluateOnNewDocument`, `Network.setExtraHTTPHeaders`, `Fetch.enable` | **`-32601 ... wasn't found`** |
| `oasis serve --port=0` | prints `DevTools listening on ws://127.0.0.1:<port>/devtools/browser/<id>` and a page target ws on **stderr**; `/json/version` & `/json/list` work; `--port=0` needs no URL (giving `about:blank` on CLI is rejected: “Only HTTP(S) URLs are supported.”) |

Take-aways: (a) our current Playwright-based browser-control code cannot just point at Oasis;
(b) CDP coverage is a subset and Oasis exposes `Oasis.*` as the reliable interface; (c) **no
`Fetch.enable`/request interception found** — the §9.5g rule requiring SSRF checks on “every
subsequent request/redirect (route guard + final-URL re-check)” has no visible hook. A pilot would
have to find another enforcement point or limit scope; we should not silently drop that rule.

---

## 7. Hands-on evidence log (all on one macOS arm64 host, prealpha.7)

| # | Check | Observed |
|---|---|---|
| 1 | CLI `oasis fetch https://example.com --viewport=1280x800` | 1,851 B SDL, PAGE @e1 [31,0 38x99], 1.8 s |
| 2 | Local form page: 23 nodes | INPUT `"Name" val="Ada"`, SELECT `val="Free" options=["Free","Pro","Team"]`, CHECKBOX `checked`, TEXTAREA, BUTTON `disabled`, `OFFSCREEN below: HEADING "Far below heading"` |
| 3 | Flex row-reverse cards | SDL order = logical (Alpha then Beta), **no ORDER line**; use coords |
| 4 | Subtree observation of the FORM | header `mode=subtree root=@e3`; root `[0,0 100x100]`; children rescaled → coords are aperture-relative |
| 5 | 80-button list, `maxBytes: 1024` | 739 B sketch, footer `(+66 more nodes truncated …)`, snapshot.truncatedNodeCount 66, snapshot nodes 74 |
| 6 | `clickHandle(@e13, rev)` then `diffSpatialScene(sinceRevision: rev)` | click ok; diff `FOCUS none -> @e13`, `+ TEXT`, `~ BUTTON ... focused`, `- TEXT "idle"` |
| 7 | Old rev + button moved 320 px | `ok:false reason:"stale-revision"` |
| 8 | Old rev + same-looking clone replacement | `ok:false reason:"stale-revision" ... "no longer rendered at revision ..."` |
| 9 | Old rev after sibling text change only (stationary button) | click **succeeds** (documented stationary-handle exception) |
| 10 | `loadHtml` new page, old handle | `stale-revision`, different pageGeneration message |
| 11 | `resolveSceneHandle` | ok; exact `documentPoint`/`viewportPoint`; sourceId `html:button:47` |
| 12 | CDP `Oasis.captureViewportImage` on "Learn more" | ok, 88×24, 1,404 B PNG, `data` base64 |
| 13 | CDP `Oasis.clickHandle` on link | ok; `navigated:true`; diff shows full new page with `+` lines |
| 14 | CDP method / Playwright interop | results table in §6.3 |

Probe scripts/logs: `design_doc/analysis/oasis-probe/` (`probe1.mjs`…`probe4.mjs`,
`probe-cdp.mjs`, `probe-cdp-methods.mjs`, `pw-probe*.mjs`, `*.out`, README). Scratch evidence,
not product code; the npm install is not vendored. Screenshot crop:
`design_doc/analysis/oasis-probe/cdp-crop.png`.

---

## 8. What this would mean for EnvoyHome's browser tool

**Current state (Design §9.5g, §9.5g.2, §9.5g.3; Plan P2-G/P2-H/P2-J):** one builtin `browser`
tool; Playwright managed `chromium`/`obscura`; `snapshot` stamps a monotonic per-tab `snapshotId`
and DOM `data-eh-ref` refs (visible-first elements with role/name/visible/tag/text); `act` requires
the matching `snapshotId`, supports click/type/select/drag, optional verify; `wait`/`press`;
dynamic form card for secrets/files; structured `blocked`; SSRF guard on every request/redirect;
managed profile dir per account; unattended gates; elevated personal/remote profiles.

**Where Oasis is genuinely better than our snapshot today**

- Observation starts from what is rendered: 9-state visibility, clipped/occluded flags, overlaps,
  paint order, scrollports — our `buildSnapshot`'s `isVisible` only checks `display/visibility` and
  a bounding box; it does not know occlusion/clipping/scroll.
- One atomic snapshot carries state + geometry under one token (no read-geometry-then-read-state
  race); handles are `(sourceId, revision)` bound so a shifted or replaced node is refused.
- Diff gives the page transition instead of a full re-read; per-aperture baselines avoid
  “peeked at document, then diffed viewport against it”.
- SDL is compact and model-readable; ~24 KB default vs up to 40k chars text snapshot, and a single
  `snapshot` can return a structured JSON + SDL pair.
- Per-handle PNG crops (`captureViewportImage` / `renderPng({handle})`) formalize “pay pixels only
  when pixel semantics matter”.
- `fillForm` all-or-nothing pre-validation; `setInputFiles`; downloads; `selectOption`; hover/drag.

**Where integration is not free**

1. **Engine adapter.** Playwright can't attach (§6.3). Need either a `serve` child process + raw
   WebSocket CDP client for `Oasis.*` (+ a small subset of standard CDP for screenshot/UI), or the
   in-process Node SDK (but then we still need `--experimental-vm-modules`, and the SDK lacks
   drag/select/hover/stroke/crop/scrollToHandle). Oasis CDP also lacks `Runtime.evaluate`,
   `Page.getLayoutMetrics`, `Fetch.enable` — code paths that rely on them need alternatives
   (`Oasis.*` equivalent or out of scope).
2. **SSRF rule.** No interception hook found; §9.5g's “every request/redirect” guard cannot be
   preserved with what we saw. Needs vendor answer or a different mechanism before adoption.
3. **Profiles.** Oasis `profileDir` (= per-directory cookies/localStorage/IDB + `./vfs/`) maps
   nicely to our per-account `stateDir/browser-profiles/<accountId>/managed`, but its process model
   is one top-level World per instance → one Oasis process per session; expect different resource
   and cleanup behaviour.
4. **Mapping.** `snapshotId` ↔ revision token; `ref` ↔ `@eN` (treat as opaque); `visible` ↔
   `visibility in {visible, partially-clipped}` + occluded; `inputType/options/value/checked` are
   in the snapshot; form-card fields can be derived from `state.inputType`/options. `fillForm`
   is a natural fit for the form apply path (all pre-validated).
   **Design conflict to settle:** §9.5g.2 makes `snapshotId` strict — Oasis allows a stationary
   target to survive a stale revision. Either keep daemon strict (safe, loses the benefit) or
   revise the Design with a changelog row (normative change, not a quick bolt-on).
5. **Trust/limits.** Keep the existing caps: action timeout ≤30 s, snapshot/text maxChars ≤40k,
   screenshot ≤5 MiB, concurrency 1 with SERP, no unattended elevated profiles, no payment fields,
   blocked/CAPTCHA honesty. Oasis gives no reason to relax any of these.
6. **Files/license.** Nothing of Oasis could be vendored/bundled under its evaluation licence.
   An Owner-installed opt-in engine (like the Obscura pattern: install hint, not bundled?) is the
   only sane shape for now; check whether even that fits the licence.

**Design-process note:** any adoption is a Design change (new `managedEngine` value, likely
“Oasis only managed profile, opt-in; never default/auto”), with a changelog row + new verification
IDs in Plan; this analysis is not that change.

---

## 9. Risks and open questions

- **Licence:** “Oasis Pre-Alpha Proprietary Evaluation & Binary License” — personal/internal
  evaluation only; no redistribution/sublicence; no derivative works; revocable at any time;
  patent licence **not** granted. **Do not ship/bundle** without a commercial agreement.
- **Platform:** macOS Apple Silicon + Windows x64 only; Linux “next”. EnvoyHome runs on daemon
  hosts beyond those. Node 22/24/26.
- **Maturity:** pre-alpha; docs/package drift (`prealpha.1` docs vs `.7` install; “38 kinds” vs 37;
  legend line, `root=`, FOCUS line, token suffix undocumented). API is likely to move.
- **Coverage:** vendor numbers (75.81% WPT strict) mean long-tail sites will fail in ways Chromium
  doesn't; no video, WebGL, WebRTC, DRM; one top-level World per instance; anti-bot/Chrome-only
  gates are out of scope. Re-test EnvoyHome's real scenario corpus before considering a switch.
- **Security:** new engine + new network appliance; no request interception surfaced; no
  independent security review found. Keep SSRF, approval and sandbox rules unchanged; per-account
  `profileDir` isolation is a plus but not a substitute for our guards.
- **Evidence quality:** WPT numbers, Photopea UI/pilot study and cost model are vendor-published
  (we did not reproduce). Our probes are small (single host, local HTML + example.com + one link
  navigation), so treat all numbers as directional.
- **Pricing / support / roadmap** unknown; ask before building on it.

**Questions for the vendor:** commercial/embed/licence terms for a distributed app; Linux
timeline; stability / API-change policy; can you intercept or block requests (SSRF, per-host
allow/deny) and run with a proxy; compatibility with Playwright CDP attach; multi-tab /
multi-window roadmap; cookie / storage-state import/export; accessibility snapshot coverage;
security review; how long will pre-alpha packages be available.

---

## 10. Recommendation / next step

1. **Do not change the default engine or the normative browser loop now.** Keep this as an
   analysis note; Oasis is research-grade for us.
2. **If we want to pursue it, do a time-boxed spike (not a product change):** Owner-elected
   `browser` engine value `oasis` (managed only; Owner opt-in; no elevated; no unattended at
   first); start `oasis serve --port=0 --profile-dir=<account sandbox>/browser-profiles/<acct>/oasis-managed`,
   speak raw CDP to the page target; implement only `snapshot` (SDL+JSON), `act` (click/type),
   `observe after act`, `capture` and `fillForm`, behind the same tool actions/result schema.
   Gate it on: our existing V-OUT-8…15 corpus passes; SSRF decision; licence; platform (only
   allow where supported). Then decide.
3. **Borrow the observation model as a test oracle:** even before any adoption, the notion of
   “visibility = clipped / occluded / scrollport / paint order” is a useful checklist for
   strengthening our own snapshot tests (e.g. a button covered by a cookie banner should be
   `occluded`, not merely “visible”).
4. **Do not copy code** — the licence is evaluation-only; keep any borrowing conceptual and have
   legal review before re-implementing anything from the docs.

---

## 11. Follow-up — why Playwright cannot attach (exact chain)

Probe environment: Playwright **1.64.0** (`playwright-core`, the version EnvoyHome installs) and
Oasis `0.1.0-prealpha.7`, same macOS arm64 host. The Playwright-side facts below come from
`playwright-core@1.64.0/lib/coreBundle.js`; the Oasis-side facts are from the shipped dispatcher
plus black-box CDP calls (`probe-cdp-surface.mjs`, kept in `oasis-probe/`).

### 11.1 What Playwright actually does on `connectOverCDP(endpoint)`

1. **HTTP discovery** (`urlToWSEndpoint`): if the endpoint starts with `ws`, use it as-is.
   Otherwise: if the URL path does not end in `/`, append `/`; then append **`json/version/`** and
   `GET` it; read `webSocketDebuggerUrl` from the JSON. Note both the auto-added trailing `/` and
   the trailing `/` after `version`.
2. Open a WebSocket to that URL and create a Playwright `CRConnection` (Chromium protocol).
3. `CRBrowser.connect()` → **`Browser.getVersion`** (works on Oasis). It then always sends:

   ```
   Target.setAutoAttach { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }
   ```

   In the persistent/CDP-connect path (the one `connectOverCDP` uses) it additionally calls
   `Target.getTargetInfo` and initializes the default browser context.
4. Playwright's whole page model is **event-driven**: it waits for `Target.attachedToTarget`
   events (with `targetInfo` + `sessionId` + `waitingForDebugger`), creates a child CDP session,
   and builds a `CRPage` from it. Page setup then calls `Page.enable`, `Runtime.enable`,
   `Page.setLifecycleEventsEnabled`, `Page.addScriptToEvaluateOnNewDocument`, Network setup, …;
   `evaluate()`/locators rely on `Runtime.evaluate`/`Runtime.callFunctionOn`. If any of that is
   missing the connection cannot complete — there is no “reduced mode”.

`connectOverCDP` is Chromium-specific in Playwright (other browser types throw “CDP connections
are only supported by Chromium”).

### 11.2 First failure — trailing-slash HTTP 404

```
browserType.connectOverCDP: Unexpected status 404 when connecting to
http://127.0.0.1:<port>/json/version/.
```

Oasis's HTTP listener serves **only** `/json/version` and `/json/list` without a trailing slash.

| request | Oasis response |
|---|---|
| `GET /json/version` | 200 — `{"Browser":"Oasis/0.0.1","Protocol-Version":"1.3","webSocketDebuggerUrl":"ws://…/devtools/browser/<id>"}` |
| `GET /json/version/` | **404** `{"error":"Not Found"}` |
| `GET /json/list` | 200 — one page target with a page `webSocketDebuggerUrl` |
| `GET /json/list/` | **404** |

This one is cosmetic: passing the `webSocketDebuggerUrl` directly bypasses it. We did that, and
got the next failure.

### 11.3 Second failure — `Target.setAutoAttach` is not implemented

With either the browser ws URL or the page ws URL:

```
browserType.connectOverCDP: Protocol error (Target.setAutoAttach):
'Target.setAutoAttach' wasn't found
```

`Browser.getVersion` succeeds first; the WebSocket is fine (we got
`{protocolVersion:"1.3", product:"Oasis/0.0.1", revision:"oasis-headquarters", userAgent:"Oasis/0.0.1"}`).
So this is not a host/port/permission problem.

### 11.4 What Oasis's CDP server actually contains

The shipped dispatcher (`dist/c/*.js`) exposes **46 method names: the 22 `Oasis.*` methods + 24
standard CDP methods**. This is the complete standard set:

| Domain | Methods implemented (and nothing else in that domain) |
|---|---|
| `Browser` | `getVersion`, `setDownloadBehavior` |
| `Emulation` | `setDeviceMetricsOverride` |
| `Input` | `dispatchKeyEvent`, `dispatchMouseEvent`, `insertText` |
| `Network` | `clearBrowserCookies`, `deleteCookies`, `disable`, `enable`, `getCookies`, `setCookie` |
| `Page` | `captureScreenshot`, `disable`, `enable`, `getFrameTree`, `navigate`, `printToPDF`, `reload` |
| `Target` | `attachToTarget`, `detachFromTarget`, `getBrowserContexts`, `getTargets`, `setDiscoverTargets` |

We probed both the present and the missing ones. Present: `Target.getTargets` returns one page
target (`type:"page"`, `browserContextId:"oasis-default-context"`, `attached:true`),
`Target.getBrowserContexts` → `["oasis-default-context"]`, `Target.attachToTarget` → a
`sessionId` (both `flatten:true` and `flatten:false` accepted), `Target.setDiscoverTargets` → `{}`,
`Page.enable`/`Page.getFrameTree`/`Page.navigate` OK, `Network.enable` OK,
`Page.captureScreenshot` OK, `Browser.getVersion` OK.

Missing (all answer `-32601 … wasn't found` in our probes):

- **Target:** `setAutoAttach`, `getTargetInfo`, `createTarget`, `createBrowserContext`
- **Runtime (entire domain):** `enable`, `evaluate`, `callFunctionOn`, …
- **Page:** `getLayoutMetrics`, `setLifecycleEventsEnabled`, `addScriptToEvaluateOnNewDocument`,
  `setBypassCSP`
- **Network:** `setExtraHTTPHeaders`, `setBypassServiceWorker`
- **Fetch** (request interception) — entire domain absent
- **Browser.close**
- plus whatever else not in the 24-method table above

Consequences beyond `setAutoAttach`:

* `Target.getTargetInfo` is missing, and there is **no `Target.createTarget`/`createBrowserContext`** —
  a direct-CDP client can attach to the one existing page but cannot create tabs/contexts.
  `Browser.close` is absent (kill the process instead).
* No **`Runtime`** domain at all → Playwright's execution contexts, `evaluate` and locator engine
  cannot work over CDP. Oasis's own `session.evaluate()` exists only in the Node SDK (not CDP).
* No **`Page.getLayoutMetrics`**, no lifecycle-event toggle, no `addScriptToEvaluateOnNewDocument`
  → Playwright's `CRPage` initialization fails even if attach events were fabricated.
* No **Fetch** / request interception → our SSRF route guard cannot be reproduced over Oasis CDP.

### 11.5 Is there a Playwright option that avoids this?

No. `connectOverCDP` unconditionally does the sequence in §11.1 for Chromium; `noDefaults`,
slowMo, etc. do not skip it. Passing a ws URL only skips §11.2. We tried the browser ws URL and
the page ws URL; both stop at `Target.setAutoAttach`. Using Playwright's private `CRConnection`
directly would still mean reimplementing the page/context/frame/execution-context model — not a
supported path. A “compatibility shim” that answers Playwright's Chromium CDP calls on top of
Oasis would be bigger and more brittle than using Oasis's own surface.

**Verdict:** it is a protocol-surface mismatch (a small, Chromium-shaped subset vs. the full
browser target/session + Runtime protocol Playwright relies on), not a configuration bug. Making
it attach is a vendor-side or adapter project, not a one-line fix.

### 11.6 If we did not use Playwright — what PageLike would have to become

EnvoyHome's Playwright-dependent surface is concentrated (two files import it:
`browser-control.ts`, `web-search-browser.ts`), but the managed browser's `PageLike` has ~30
members. Mapping to Oasis (SDK / CDP):

| Current use (Playwright) | Oasis replacement | Notes |
|---|---|---|
| `goto`, `waitForLoadState`, `waitForSelector`, `waitForTimeout` | `session.open`, `waitForSelector`, `waitForScript`, `wait`, or poll `observeSpatialScene` | Oasis SDK; CDP exposes only navigate/reload, not the wait helpers |
| `url()`, `title()` | `session.url` / `session.title` / observation header | ok |
| `content()`, `innerText()`, `evaluate()` (snapshot build, payment heuristics, text) | `session.html()`, `session.evaluate()`, SDL/structured snapshot | SDK only; **no CDP Runtime** |
| `page.route("*", …)` SSRF guard | **no equivalent found** | **normative blocker** |
| `locator(selector).click/fill/selectOption` | `clickHandle` / `typeIntoHandle` / `fillForm` / `selectOption` against an `@eN` from the current observation | no CSS selectors; refs become `@eN`; still `revision`-validated |
| `locator.setInputFiles` | `setInputFiles` | yes |
| `locator.screenshot`, `page.screenshot({path, fullPage})` | `renderPng({handle, padding})`, `captureViewportImage`, `renderPng()` | path/5 MiB jail logic stays ours |
| `locator.dragTo`, pointer move, hover | `drag`, `hoverHandle`, `clickPoint` | CDP only (not declared on the Node class) |
| `keyboard.press` | `pressKey` | includes chords |
| `context.newPage()` for tabs | **not available** — one top-level World per instance; no `Target.createTarget` | one Oasis process per tab, or a thin multi-instance shim |
| `page.close`, `context.close`, `browser.close` | `session.close` / kill the child process | `Browser.close` not implemented |
| download handling | `listDownloads` / `setDownloadBehavior` | yes |
| persistent profile per account | `profileDir: <stateDir>/browser-profiles/<accountId>/…` | fits; still a separate Oasis process per session |
| userAgent/locale/headless/colorScheme | `launch` options (`userAgent`, `colorScheme`, `headless`) + CLI `--locale`/`--timezone` | ok; per-launch |

So an Oasis backend means writing an **OasisPageAdapter** (or rewriting the browser-control
actions around observations), not reusing the Playwright-based `PageLike` code. The `profile`
split also matters: `personal` and `remote` are real Chrome CDP attachments and stay on
Playwright; dropping Chromium/Obscura would not drop Playwright anyway.

---

## 12. Could Oasis replace Chromium and Obscura? — current answer: not as a drop-in

### 12.1 Where Chromium and Obscura are used in EnvoyHome today

| Use | Chromium (`managedEngine: chromium` / SERP) | Obscura (`managedEngine: obscura`, SERP, extract) |
|---|---|---|
| Interactive `browser` tool (managed) | Playwright `launchPersistentContext`; full Playwright API | `obscura serve` + Playwright `connectOverCDP`; same Playwright API |
| SERP browser leg (§9.5f.1) | `chromium.launch` → context.route blocks images/fonts → goto → `page.content()` | `obscura fetch --dump html` |
| `web_extract` dig (§9.5f.2) | not used (plain fetch) | `obscura fetch --dump markdown` |
| personal / remote | real Chrome CDP (unrelated to the engine choice) | **ignored** by design |

Only the managed browser path would be a candidate for an Oasis engine value; personal/remote
are real Chrome attachments and are out of scope for a replacement.

### 12.2 Capability verdict for the managed browser

| Requirement | Oasis status | Verdict |
|---|---|---|
| persistent, per-account profile | `profileDir` exists; VFS/sandboxed per directory | ok |
| observe→act→verify loop | SDL + structured snapshot + handle actions + diff | **stronger than today**, but new adapter |
| refs (selectors) | no CSS selector engine; only `@eN` + `findInScene(query, kind)` | rework of all locator use + snapshot ref scheme |
| SSRF on every request/redirect (§9.5g, Normative) | no Fetch/route interception found | **blocker** |
| multiple tabs | one top-level World per instance; no `Target.createTarget` | needs process-per-tab or drop tabs |
| evaluate / DOM internals | SDK `evaluate` only; CDP `Runtime.*` absent | workable only if using the Node SDK |
| wait for selector/script/load | SDK `waitForSelector`, `waitForScript`, `wait`; no CDP wait helpers | possible via SDK/polling |
| keyboard, upload, download, select, drag, hover | exists (`selectOption`, `drag`, etc. CDP-only) | ok with adapter |
| screenshot/verify | `renderPng`, `captureViewportImage` | ok; our size/jail rules stay |
| page text for blocked/challenge heuristics | via `evaluate`/observation text; no `innerText` API | needs adapter code |
| SERP HTML (`page.content()` + resource blocking) | Oasis `html()`/`fetch --dump=html`; **no resource-blocking route**; real-SERP reliability untested | not equivalent yet |
| extract markdown | no `--dump markdown`; would use HTML + our extractor or a new pipeline | rework |
| site compatibility | pre-alpha; vendor 75.81% WPT strict; no WebGL/video/WebRTC | unknown for our corpus; adversarial sites likely fail |
| platform | macOS arm64 + Windows x64 only; Linux next | no Linux daemon hosts |
| licence/distribution | evaluation-only, revocable, no redistribution | cannot bundle; Owner install only |

### 12.3 Conclusion

- **Chromium:** no. Today Oasis cannot replace the managed Chromium engine without (a) a new
  non-Playwright adapter, (b) solving the SSRF-interception gap, (c) dropping or reworking
  multi-tab and selector-based code, and (d) platform/licence clearance. Its observation model is
  better than our DOM snapshot, but that is a re-architecture question, not an engine swap.
- **Obscura:** no. Its managed-browser role is the same Playwright-over-CDP path (so it hits the
  same attach wall); its CLI roles (`--dump html` for SERP, `--dump markdown` for extract) have no
  identical Oasis counterpart and would need a new pipeline.
- **The only realistic near-term shape** is a **third, Owner-elected managed engine “oasis”**
  with its own adapter and reduced scope (managed-only; no personal/remote/unattended at first;
  explicit SSRF answer; per-account profileDir). It would not “replace” Chromium or Obscura and
  would bring new maintenance, licence and platform constraints.

### 12.4 Evidence files

Additions to `design_doc/analysis/oasis-probe/`: `probe-cdp-surface.mjs` (HTTP trailing-slash
check, `Target.*`/`Runtime.*`/Page/Network presence probes), `probe-surface.out`. Playwright
source references: `playwright-core@1.64.0/lib/coreBundle.js` — `urlToWSEndpoint`,
`_connectOverCDPInternal`, `CRBrowser.connect`.

### 12.5 What is Playwright actually for in EnvoyHome? (is it mandatory?)

**No — it is not a product requirement; it is the current driver-layer dependency.** Runtime use
is confined to two source files (4 `import("playwright")` call sites):

| Call site | What it does | Why the API matters |
|---|---|---|
| `browser-control.ts:2484` | `chromium.launchPersistentContext(profileDir)` | managed Chromium; persistent per-account profile, headless, UA |
| `browser-control.ts:2530` | `chromium.connectOverCDP(obscuraServe.endpoint)` | Obscura managed engine via its CDP server |
| `browser-control.ts:2600` | `chromium.connectOverCDP(endpoint)` | `personal` / `remote` — Owner's real Chrome tabs |
| `web-search-browser.ts:583` | `chromium.launch` → `newContext` → `route` → `newPage` → `goto` → `content()` | the browser SERP leg |

It also locates the Chromium binary/CLI for install hints (`playwright/cli.js`,
`npx playwright install chromium`). `web-extract-obscura.ts` is the Obscura **CLI**
(`obscura fetch`), not Playwright.

Inside the `browser` action loop, Playwright is doing the actual page driving:

- navigation/waiting — `goto`, `waitForLoadState`, `waitForSelector`, `waitForTimeout`; `url()`,
  `title()`, `content()`, `innerText()`, `evaluate()`, `screenshot({fullPage})`
- locator actions — `locator(selector).nth(0).click / fill / selectOption / setInputFiles /
  dragTo / screenshot`, plus `keyboard.press`
- **request routing** — `page.route("**/*", …)` is how `installBrowserSsrfGuard()` enforces the
  Normative §9.5g SSRF rule on redirects/subresources
- context/tab lifecycle — `context.newPage`, `context.pages`, `contexts`, `close`
- CDP attach — `connectOverCDP` for Obscura / personal / remote

So Playwright is the **one abstraction that lets the same `PageLike` action code drive three very
different backends** (managed Chromium, Obscura CDP, Owner Chrome CDP) with a high-level API and
built-in waits/retries. It is a convenience/robustness layer, not a normative dependency.

**If we wanted to drop it:** Chromium exposes full CDP, so raw CDP (or another client) could
replace it — but we would have to reimplement navigation/wait primitives, selector/action logic,
screenshot handling, the context/tab model and **the SSRF route** (`Fetch` interception or a
proxy). Obscura and personal/remote are already CDP servers, so the same raw client would serve
them. That is a sizeable driver rewrite, not a prerequisite for trying Oasis: an Oasis backend
would simply use Oasis's own SDK / `Oasis.*` CDP instead of Playwright. **Keep Playwright for the
engines we have; add a separate Oasis adapter only if we decide to pilot Oasis.**
See `oasis-playwright-parity.md` for the hands-on comparison of Oasis SDK methods against the
Playwright `PageLike` surface (what works, what is missing, what is better).

---

## Sources

- [Oasis — Spatial Observation & Machine Control](https://www.oasiswww.com/spatial/)
- [I. Visual-Scene-First Dual-Truth Projection](https://www.oasiswww.com/spatial/scene/)
- [II. Paint Order, Visibility & Occlusion Geometry](https://www.oasiswww.com/spatial/order/)
- [III. Spatial Description Language (SDL)](https://www.oasiswww.com/spatial/language/)
- [IV. Aperture-Isolated Scene Diffing](https://www.oasiswww.com/spatial/apertures/)
- [V. Revision-Bound Fail-Closed Actuation](https://www.oasiswww.com/spatial/identity/)
- [VI. Pointer, Keyboard & Surgical Cropping](https://www.oasiswww.com/spatial/gesture/)
- [VII. Spatial Protocol Specification (Oasis.* CDP 1.3)](https://www.oasiswww.com/spatial/protocol/)
- [Shared Spatial Ontology](https://www.oasiswww.com/ontology/) · [Glossary](https://www.oasiswww.com/glossary/) · [Live SDL specimen](https://www.oasiswww.com/spatial/specimen/)
- [How to Use Oasis](https://www.oasiswww.com/start/) · [The Web as a TypeScript Library](https://www.oasiswww.com/library/) · [Spatial Observation spec index](https://www.oasiswww.com/docs/)
- [Photopea AI study](https://www.oasiswww.com/spatial/photopea/) · [Technical whitepaper PDF](https://www.oasiswww.com/assets/whitepaper/oasis-technical-whitepaper.pdf) (vendor)
- npm: `@oasiswww/browser@0.1.0-prealpha.7` — `package.json`, `LICENSE`, `dist/index.d.ts`, shipped `dist/` bundle; local probe outputs in `design_doc/analysis/oasis-probe/`
- EnvoyHome: `design_doc/EnvoyHome-Design.md` §9.5g / §9.5g.1 / §9.5g.2 / §9.5g.3; `design_doc/EnvoyHome-Implementation-Plan.md` P2-G / P2-H / P2-J; `packages/daemon/src/browser-control.ts` (`buildSnapshot`, `stampSnapshot`, `runAct`).
