---
name: oasis-visual-qa
description: Visual and layout QA through EnvoyHome's browser tool — SDL visibility/occlusion/clipping checks, screenshots, and screenshot_diff pixel comparison. Use with oasis-browser. Adapted from DSH oasis-browser.
capabilities:
  network: true
---

# Oasis visual QA

Use this after `browser-automation` and `oasis-browser`. This skill validates what the user
actually sees; it does not replace the SDL-driven interaction loop.

## Define a state and baseline

Name each state (`home@default`, `dialog-open`, `empty-state`) and keep the same page state,
account, scroll position, and managed browser when comparing. The current managed Oasis
viewport is fixed at 1280×800, so do not claim responsive coverage without a supported
viewport change.

Capture a baseline after `wait` is settled:

```json
{"tool":"browser","args":{"action":"screenshot"}}
{"tool":"browser","args":{"action":"screenshot","fullPage":true}}
{"tool":"browser","args":{"action":"screenshot","ref":"@e12","padding":12,"scale":1}}
```

The response gives a `path` relative to the account files (normally under
`output/browser/`). Save that path in your notes. A `ref` crop is revision-bound — take a
fresh snapshot after any page change before using a new ref. `grid` is for coordinate
mapping, not for normal visual evidence.

## Check structure before pixels

- `snapshot` / `find` / `resolve` return `cssRect`, `clippedCssRect`, `visibility`,
  `visible`, `occluded`, `clipped`, `overlaps`, state flags, text, and `viewportPoint`.
  Use these to catch missing controls, clipping, overlap and occluded actions.
- `resolve {ref}` validates kind/name/geometry without dispatching input.
- After an action, use the returned snapshot/`snapshotId` or call `diff` with the prior
  `snapshot.scene.provenance.revisionToken` as `sinceRevision`. Use the structured
  added/removed/changed counts and redacted text to see what changed.
- SDL rectangles are normalized 0–100; use `cssRect`/`clippedCssRect` (CSS px) for
  layout assertions, never the normalized SDL numbers as pixel coordinates.

## Pixel diff

After the change, capture the same state and compare the two returned paths:

```json
{
  "tool":"browser",
  "args":{
    "action":"screenshot_diff",
    "baseline":"output/browser/shot-before.png",
    "current":"output/browser/shot-after.png",
    "diffPath":"output/browser/qa-diff.png",
    "threshold":0.1,
    "includeAA":false
  }
}
```

`screenshot_diff` returns `ok`, `width`, `height`, `changedPixels`, `totalPixels`,
`percent`, `identical`, `bounds`, and `threshold`. `bounds` is the changed pixel box.
`diffPath` is optional, must be under `output/browser/`, and writes a transparent-background
mask showing changed pixels. A dimension mismatch returns `ok:false` with both sizes.
Both input paths must be account-file-relative `.png` files (each ≤5 MiB).

Acceptance: `identical:true` or an intentionally small, explained change inside the
expected region. An unexpected diff bounding box covering unrelated regions is a failure
even if the percent is small.

## Verdict format

Record each state:

- URL, viewport, account/profile, and step sequence
- baseline/current PNG paths and `screenshot_diff` metrics or structural checks
- pass/fail, exact changed region, and any font/animation/rendering caveat
- if redacted or cropped evidence is needed, do not share raw sensitive screens

## Limits and cautions

- Oasis rendering is not Chrome pixel parity; fonts, anti-aliasing, animations, ads and
  async content can move pixels. `wait` and use a stable state before blaming a regression.
- Screenshots can contain sensitive data; review before sharing. Redaction of SDL values
  does not redact pixels.
- Prefer `browser screenshot` crops for the area under test. Use `screenshot_diff` rather
  than claiming "visually unchanged" from a tool's `ok` result alone.
- This skill never authorizes bypassing login, CAPTCHA, payment or consent walls.
