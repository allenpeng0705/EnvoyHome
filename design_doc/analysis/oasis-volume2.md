# Oasis Volume II — deep dive and EnvoyHome adoption note (2026-12-24)

Sources read (all linked from Volume II: Spatial Observation):

- https://www.oasiswww.com/spatial/
- https://www.oasiswww.com/spatial/scene/
- https://www.oasiswww.com/spatial/order/
- https://www.oasiswww.com/spatial/language/
- https://www.oasiswww.com/spatial/apertures/
- https://www.oasiswww.com/spatial/identity/
- https://www.oasiswww.com/spatial/gesture/
- https://www.oasiswww.com/spatial/protocol/
- Supporting: /ontology/, /glossary/, /spatial/specimen/, /start/, /library/,
  /docs/, /spatial/photopea/, /whitepaper/

The site content is vendor documentation, not measurements by EnvoyHome. Our own live
tests remain the source of truth for what the shipped prealpha.7 SDK does.

## What Volume II says

1. **Dual-truth, visual-scene-first observation.** Oasis joins VMPrint's committed
   physical occurrences (documentRect, clippedDocumentRect, viewportRect, paintIndex,
   nine-state visibility, scrollport, topLayer, overlappedBy, painted text, visual cues)
   with Source Ledger semantics (kind/tag/role/name/href/live form state) under a frozen
   5-part revision. Multi-fragment nodes (wrapped links/headings) share one sourceId.
   Same-origin iframes are composited.
2. **Visibility and order.** `visible | partially-clipped | offscreen-* | clipped-out |
   unpainted | zero-area`; paint-index occlusion and `overlaps`; DOM-vs-visual reading-order
   divergence (`orderDivergence`). Offscreen landmarks can be summarized instead of dropped.
3. **SDL.** One-command text view. Header `SCENE 100x100 mode=... url=... title=...
   rev=... viewport=... scroll=... doc=...`; then indented node lines
   `<KIND> @eN [x,y wxh] cues "name/text" value=... href=...` for 38 kinds.
   Byte budgets: default 24 KB viewport / 32 KB document.
4. **Apertures and diff.** `viewport`, `document`, `subtree` (handle), `camera` (rect).
   `diffSpatialScene` matches by immutable sourceId; `+ ~ - SCROLL FOCUS UNCHANGED`.
   Baselines are isolated by `(revisionToken | apertureKey)`; evicted baseline returns
   `baselineMissing` + fresh sketch.
5. **Revision identity.** Handles bind (sourceId, revisionToken, aperture, pageGeneration);
   click/type/fill/setInputFiles revalidate revision, identity, renderability, occlusion
   before dispatch. Refusal reasons: stale-revision, unknown-handle, not-rendered,
   unavailable. `fillForm` pre-validates all fields (no partial fill).
6. **Pointer, keyboard, cropping.** Full W3C pointer sequences, hover, multi-segment drag
   (fromHandle/from → toHandle/to/path/steps), pressKey with chord/modifiers/repeat,
   typeIntoHandle with per-character keystrokes / submit, scroll & scrollToHandle,
   clickHandle offsets/ratios/button/clickCount. `captureViewportImage`/renderPng crops
   by handle + revision with padding/scale (optional coordinate grid, CDP only).
7. **Oasis.* CDP 1.3.** 22 methods: observe/diff/find/resolve/capture; clickHandle,
   clickPoint, selectOption, hoverHandle, drag, stroke/strokeBatch, pressKey,
   typeIntoHandle, fillForm, setInputFiles; scroll, scrollToHandle, back, forward,
   setDownloadBehavior, listDownloads. SDK exposes most but not all methods.

## What we now use in EnvoyHome

| Volume II idea | Where implemented |
|---|---|
| SDL sketch makes the whole visual hierarchy/text readable | `buildSnapshot` now returns `snapshot.sketch`, capped within `maxChars` (sets `sketchTruncated`); added `scene` metadata: viewport, scroll, documentExtent, focusedHandle, offscreenSummary, orderDivergence, nodeCount, truncatedNodeCount |
| Search the scene instead of full snapshots | New browser action `find` (query + optional kind + maxResults ≤100) calls `findInScene`; returns refs, text, href, visibleInViewport, scrollTargetY + fresh snapshotId/sketch. |
| Scene diff after actions | Successful Oasis `act` returns `diff` from `diffSpatialScene` (capped 8 KB). |
| Offscreen landmarks | observation now requests `includeOffscreenSummary: true` and passes it through `scene.offscreenSummary`. |
| Surgical cropping | `screenshot { ref, padding?, scale? }` uses `renderPng({handle, revision, padding, scale})`, writes crop under output/browser/; stale handle returns ok:false. |
| Native page printing | New `print` browser action calls Oasis `renderPdf` and writes `output/browser/page-*.pdf` (format/pageSize/margins/scale/background/media/layout/pageRanges); live test checks PDF header/file size/options. |
| Cookie import | Owner-scope manual JSON/Netscape import (2 MiB/5000) + primary **Import from Chrome** via configured Chrome CDP: `Storage.getCookies` → Oasis cookies.json merge, 0600, session reload; values never returned. |
| SDL enrichment | `snapshot` passes `includeUnpainted`, `includeNestedFrames`, `pageIndex`, `maxBytes`; `scene` now exposes `schemaVersion`, url/title, full 5-part provenance, rootHandles, digest; elements expose all 37 SDK SDL kinds with interactive flag, normalized/CSS rects, clipped rects, logical/paint indices, parent/children handles, overlaps, visual cues, scrollport state and value; act diff uses maxChars budget with diffTruncated. |
| Markdown→PDF via VMPrint | `export_document` gains `engine:"oasis"` (PDF only): Markdown→existing HTML→ephemeral Oasis page→`renderPdf` vector artifact; `pdfOptions` passes page settings. Live test checks `%PDF-` + engine. |
| Scroll | New browser action `scroll` (x/y/deltaX/deltaY) calls Oasis scroll, returns scroll/extents + fresh snapshotId/snapshot. |
| Pointer/keyboard depth | Oasis `act kind=click` passes button/clickCount/offsetX/offsetY/ratioX/ratioY/modifier booleans or modifiers[]; `type` supports keystrokes/submit. |
| Fail-closed identity | Existing snapshotId gate + Oasis revision binding; stale snapshot/ref refusals remain. |

Tests added in `browser-oasis.test.ts`: snapshot sketch + scene metadata, find→act,
shift-modifier click, scroll→find→act, surgical screenshot crop, diff output. Live suite
17 pass with `--experimental-vm-modules`.

## Resolved after the first pass

- Apertures: `snapshot` accepts `mode:"document"`, `mode:"subtree"` + `ref`/`handle`, and
  `camera:{x,y,width,height}`; these include offscreen nodes and report `scene.mode`,
  `scene.subtreeRootHandle`.
- `act kind="hover"` resolves via `resolveSceneHandle` then dispatches the same pointer
  movement as Oasis's hover implementation; `act kind="drag"` accepts `steps` + `path`
  viewport waypoints.
- `scroll` accepts `ref` (scroll-to-handle, align center/start) or x/y/deltaX/deltaY.
- `screenshot` with `ref` supports `grid: true | "10x10" | "NxM"` via resvg overlay.
- `act kind="select"` uses DOM selectedIndex with real option values (equivalent
  semantics to CDP `Oasis.selectOption`).

## Still opportunities

- Pen `stroke` / `stroke_batch` are now browser actions implemented over the SDK's
  low-level pointer dispatchers with pressure/tilt/pointerType/steps/pressure profiles
  and `curve: linear|catmull-rom|bezier` resampling (live canvas test passes). Oasis's
  CDP handler adds its own closed-source curves and one-round-trip batching over CDP;
  our standard Catmull-Rom/Bézier sampler and one in-process tool call are equivalent
  in capability (not bit-identical point shapes).
- Add a first-class `diff` browser action/managed snapshot history (act currently
  includes an opportunistic diff; no explicit `sinceRevision` request yet).
- Expose `resolveSceneHandle` as a read-only preflight result, and `overlaps`/
  `paintIndex`/scrollport in projected elements.
- Capture grid now supported via our resvg overlay; Oasis's own CDP grid encoder remains
  CDP-only (visually equivalent local overlay).

## Boundaries

- SSRF per-request interception was closed in Oasis prealpha.8: `requestPolicy` runs before
  bytes are sent and `allowPrivateNetwork` defaults to false. EnvoyHome attaches
  `createOasisRequestPolicy` to all Oasis launches and keeps a test-only loopback opt-in.
- The vendor's SDL byte budgets/revision guarantees apply to the library's observed
  behaviour; EnvoyHome additionally imposes its own 40 000-char snapshot cap and element
  cap 150.
- Linux is not supported by this Oasis prealpha.
