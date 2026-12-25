---
name: oasis-browser
description: Oasis SDL observation and browser action playbook adapted for EnvoyHome's builtin browser tool — snapshots, find, apertures, diffs, revision-bound refs, and surgical screenshots. Companion to browser-automation. Adapted from https://www.oasiswww.com/skills/oasis-browser/SKILL.md.
capabilities:
  network: true
---

# Oasis Spatial Description Language — EnvoyHome playbook

This is the EnvoyHome adaptation of Oasis's official `oasis-browser` skill. It tells you how to
use our builtin `browser` tool. Do **not** call the raw `Oasis.*` SDK/CDP methods, run `npx
@oasiswww/browser serve`, launch your own session, choose a profile directory, or enable
`allowPrivateNetwork`; EnvoyHome owns the browser runtime and its security gates.

Use this together with `browser-automation`. That skill is the entry contract (profiles,
forms, approvals, commit walls); this one is the SDL observation/action playbook.

## Native-first policy

Prefer an explicit Oasis action from EnvoyHome's builtin `browser` (`snapshot`, `find`,
`resolve`, `diff`, `act`, `scroll`, `wait`, `screenshot`, `print`, `stroke`) over
reconstructing the same operation with page JavaScript. `eval` is a diagnostic escape
hatch, not the action loop.

EnvoyHome does not expose a separate native `oasis serve`/CDP session: that path cannot
apply EnvoyHome's per-request SSRF policy to redirects and subresources. Native-first
therefore means using the existing in-process Oasis/SDK-backed `browser` actions. Do not
launch raw Oasis CDP or call SDK methods yourself.

## What SDL gives us

Oasis settles the visual world and returns a compact, deterministic `100×100` Spatial
Description Language scene. Do not start with screenshots or raw DOM scraping.

A snapshot sketch contains lines such as:

```text
SCENE 100x100 mode=viewport url="https://example.com" title="Example" rev=... viewport=1280x800 scroll=0,0 doc=1280x2400
HEADER @e2 [0,0 100x8] bg:#ff6600
  LINK @e3 [8,2 10x3] bold "Home" href="/"
MAIN @e5 [8,10 84x90] clipped
  TEXT @e6 [10,12 70x4] muted "Secondary text"
  INPUT @e8 [10,24 25x4] "Search" val="oasis" focused
MODAL @e20 [25,20 50x40] z:top-layer "Confirm?"
  overlaps: @e5, @e6, @e7
OFFSCREEN below: SECTION "Pricing", FOOTER
ORDER logical=HEADER(@e2)>MAIN(@e5)>NAV(@e12) visual-reading=HEADER(@e2)>NAV(@e12)>MAIN(@e5)
```

- `[x,y wxh]` are integer positions in the current aperture: `viewport`, `document`, or
  `subtree`. Coordinates are 0–100, not CSS pixels.
- `@eN` is a revision-bound handle. In our tool, `snapshot.sketch` carries the handles,
  `snapshotId` identifies the snapshot, and `act` must send that exact `snapshotId` and ref.
  On `stale_snapshot` / `stale_ref` / `snapshotConsumed`, call `snapshot` again.
- Visual flags are only present when meaningful: `bg:#rrggbb`, `border:#rrggbb`, `muted`,
  `color:#rrggbb`, `bold`, `size:Npx`.
- Truth flags help you understand the scene before acting: `z:top-layer` / `z:front`,
  `overlaps:`, `occluded`, `clipped`, `scrollable(y:cur/max)`, `focused`, `disabled`,
  `checked`/`unchecked`, `val="..."`, `options=[...]`, `href="..."`.
- `OFFSCREEN` summarizes landmarks/headings outside the viewport.
- `ORDER` appears only when DOM logical order differs from visual reading order.
- `snapshot.elements` exposes the same semantic scene structurally (37 SDK kinds) with
  `kind`, `interactive`, geometry, visibility/scroll/state, parent/child handles, and
  `overlaps`. Use it for precise conditions; use `sketch` for layout reasoning.

## Observation APIs (EnvoyHome actions)

- Start with `navigate` or `open`; the result includes `snapshotId` + `snapshot`.
- `snapshot` choices:
  - default: viewport (`mode:"viewport"`)
  - `mode:"document"` — seek the whole page (bounded by `maxChars` / element caps)
  - `mode:"subtree"` with `ref` / `handle` — zoom into a modal/card without truncation
  - `camera:{x,y,width,height}` — peek at a document rectangle without scrolling
  - pass `includeUnpainted`, `includeNestedFrames`, `pageIndex`, `maxBytes` when needed
  - `maxChars` bounds sketch + elements; `sketchTruncated:true` means the sketch was clipped.
  - `compact:true` with optional `compactMaxNodes` (default 200) returns
    `snapshot.compactNodes` with geometry/labels/state and omits `elements`/`sketch`;
    the `snapshotId` is still actionable. Use for cheap scanning.
- `find {query, kind?, maxResults?}` searches the document across name, painted text,
  href, value, placeholder. Geometry filters: `visibleOnly`, `rect:{x,y,w,h}` (document
  CSS px), `within` (a handle ref, optional `revision`), `minWidth`, `minHeight`.
  `within` and `rect` are mutually exclusive. It returns `matches[]` (including `ref`,
  `kind`, `name`, `text`, `cssRect`, `visibleInViewport`, `scrollTargetY`, sourceId and
  visibility where present) plus a fresh `snapshotId` + `sketch`. `totalMatches` is the
  filtered total. Use it for page-wide lookup instead of guessing CSS selectors.
- For a visible match, act immediately with that `snapshotId`; for an offscreen match,
  call `scroll {ref}` or scroll to its `scrollTargetY`, then use the fresh snapshot.
- `scroll` supports pixel deltas (`deltaY`, `deltaX`, and `x`/`y`) or handle alignment
  (`ref` + `align` such as `center`). It returns a fresh snapshot.
- `screenshot {ref, grid:"10x10", padding, scale}` is for visual QA and canvas mapping.
  `grid` labels map 1:1 to Oasis stroke handle coordinates. Without `ref`, screenshot
  accepts document `rect:{x,y,width,height}`, `fullDocument:true` (alias `fullPage:true`)
  and viewport `scale` 0.25–2; rect and fullDocument are mutually exclusive. Do not use
  screenshots for ordinary piloting.
- `text` gives readable page prose; `wait` supports `load`, `networkidle`, `selector`,
  `script`, `timeout`; use a fresh snapshot after waiting. `script` takes a JS expression
  via `script` (alias `expression`) and uses Oasis `waitForScript`.
- `snapshot.scene` adds provenance/revision metadata, viewport, scroll, document extent,
  focus, offscreen summaries, order divergence and truncation counts.
- `diff {sinceRevision}` uses `snapshot.scene.provenance.revisionToken` from an earlier
  snapshot and returns counts, bounded node summaries, a redacted text diff, and a fresh
  `snapshotId`. Sensitive `changed` fields become `[redacted]`; added-node state is not
  returned.
- `resolve {ref}` validates the handle at the current revision without dispatching input
  and returns kind/name/geometry/visibility (never field values). `back`, `forward`, and
  `reload` are available and each returns a fresh snapshot.

## Nested frames / iframes

- Request `snapshot` with `includeNestedFrames: true`. An `IFRAME` element can include a
  `nestedFrame` object with `url`, `title`, `sameOrigin`, `unavailableReason`, and `sketch`.
- In the current EnvoyHome wrapper this nested sketch is **informational only**: inner-frame
  nodes are not merged into `snapshot.elements`, so do not pass a handle printed by the
  nested sketch to `act` (it may collide with a parent `@eN`). Read it to understand what
  the frame contains, not as an action target.
- Re-snapshot after frame navigation; the parent page's refs may have changed. To act on a
  frame, use a control the wrapper actually exposes in the current snapshot, open the
  frame's URL as a normal page when allowed and safe, or ask the Owner/handoff. Do not
  guess coordinates or assume a same-origin sketch is actionable.
- If `sameOrigin` is false or `unavailableReason` is present, do not assume you can read or
  act inside it. Consider opening the frame URL in the browser (if allowed) or asking the
  Owner to open it manually; do not use lookalike URLs or bypass frame policy.
- Avoid clicking cross-origin frame content through guessed coordinates. The same rule
  applies to nested embedded editors and payment/consent iframes.

## Recommended loop

1. `navigate` (or `open`).
2. Read the returned SDL/sketch and elements. Keep the `snapshotId`.
3. For a dense or tall page: `find`, `snapshot` subtree/camera, or `scroll` to a match.
4. Act with `act` using the current snapshot id and a ref from that snapshot.
   Successful actions return a compact `diff` (`+`, `~`, `-`, `SCROLL`, `FOCUS`) plus,
   depending on `verify`, text or a screenshot proof.
5. If you need another action after an act, take a fresh `snapshot` or use the next
   returned snapshot id; never reuse consumed ids or old refs.
6. Cropped screenshots are a final visual QA step, not the navigation loop.

## Available action mapping

| Oasis concept / vendor call | EnvoyHome builtin `browser` action |
| --- | --- |
| `observeSpatialScene` | `snapshot` |
| `diffSpatialScene` | inline `diff` on `act`, or `diff {sinceRevision}` |
| `resolveSceneHandle` | `resolve {ref,revision?}` (no input dispatch) |
| `back` / `forward` / `reload` | `back` / `forward` / `reload` |
| `findInScene` | `find` |
| `scroll` / `scrollToHandle` | `scroll` (deltas or `ref` + `align`) |
| `clickHandle` / `hoverHandle` | `act kind:"click"` / `act kind:"hover"` |
| `typeIntoHandle` | `act kind:"type"` (supports `text`, `clear`, `keystrokes`, `submit`) |
| `fillForm` batch | `fill {snapshotId,fields:[{ref,text,clear?,keystrokes?}],submit?}` |
| `selectOption` | `act kind:"select"` (real option value) |
| `drag` ref-to-ref | `act kind:"drag"` (`ref` + `toRef`, optional `steps`, `path` waypoints) |
| `setInputFiles` | form flow via `propose_form` (Owner chooses the file), never invent host paths |
| downloads / listDownloads | `downloads` (list; `downloadId` to read text) |
| `captureViewportImage` crop | `screenshot {ref, grid}` |
| PNG visual comparison | `screenshot_diff {baseline,current,diffPath?}` (account-file-relative) |
| page diagnostics | `eval {expression}`, `html` (managed Oasis only; bounded results) |
| `pressKey` | `press` — named keys, printable chars, F1–F12, chords (`Meta+z`), `modifiers`, `repeat` |
| print / PDF | `print` (and `export_document` with `engine:"oasis"`) |
| pen stroke / strokeBatch | `stroke` / `stroke_batch` |

Important gaps in the current wrapper (do not emit as if they exist):

- No direct coordinate `clickPoint`. Use a semantic handle; for a canvas you may use
  `act kind:"click"` with the CANVAS ref plus `ratioX`/`ratioY` when a point inside that
  handle is needed. Coordinate drag from→to is not exposed.
- `fill` (top-level action) accepts 1–50 INPUT/TEXTAREA fields `{ref,text,clear?,
  keystrokes?}` with `snapshotId` and optional `submit`; all refs are preflighted and
  payment fields refused before editing. It consumes the snapshot.
- `press` supports named keys, single printable characters, F1–F12 and chords such as
  `Meta+z` / `Control+Shift+Enter`, plus `modifiers` and `repeat`.
- Stroke `jitter` / `spacingPx` batch defaults are not exposed; the wrapper does support
  pressure, tilt/twist, pressureProfile, curve, steps and modifiers.
If a task requires one of those missing primitives, say so or use a semantic alternative;
never pretend the raw Oasis call is available through the `browser` tool.

## Guardrails

- Always use the current `snapshotId`; refs are revision-bound and fail closed.
- Do not solve CAPTCHA/challenge walls, pay, or bypass approval/payment guards.
- On a login wall, do not thrash credentials: ask the Owner to connect the site through
  Connections → Web Sessions (or use an Owner-approved personal/remote profile).
- Managed Oasis SSRF policy is enforced before requests; never try to navigate to
  loopback, LAN, link-local, metadata, or private addresses.
- Shut down/stop the session only when finished; do not launch another browser yourself.
