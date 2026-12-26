---
name: oasis-photopea
description: Complex canvas / desktop-class web-app recipes adapted for EnvoyHome's builtin browser tool — Photopea-style documents, menus, palettes, text, layers, export and pen painting. Companion to browser-automation and oasis-browser. Adapted from https://www.oasiswww.com/skills/oasis-photopea/SKILL.md.
capabilities:
  network: true
---

# Photopea-style canvas apps through EnvoyHome

This adapts Oasis's official `oasis-photopea` skill for EnvoyHome's builtin `browser` tool.
Use it when a web app is primarily canvas- or editor-shaped: image editors, signature pads,
diagramming tools, drawing apps, design tools.

Do not use raw Oasis SDK/CDP calls or launch `oasis serve` yourself. EnvoyHome owns the
managed Oasis runtime, profile, SSRF policy, and approvals. Use `browser-automation` for
the general contract and `oasis-browser` for SDL/observation details.

## What is different about these apps

- Most of the interface is painted into a `CANVAS`; controls may be icon-only buttons
  whose meaning is in `title`, `aria-label`, or `name`.
- SDL exposes controls as `BUTTON`/`SELECT`/`INPUT`/`TEXT`, and the canvas as `CANVAS`.
  Use `snapshot.sketch` first; use semantic refs for menus and panels.
- Do not try to click arbitrary canvas coordinates with CSS. Current EnvoyHome actions do
  not expose Oasis `clickPoint`; where a point inside a known handle is required, use
  `act kind:"click"` with the CANVAS ref and `ratioX`/`ratioY` (0–1).
- Use `screenshot {ref: canvasRef, grid:"10x10", padding:4, scale:...}` after a major pass
  as visual QA. The grid maps 1:1 to `stroke` handle coordinates.

## Recommended loop

1. `navigate` to the app, then read `snapshot.sketch` and `snapshot.elements`.
2. Use `find` for labels like "File", "New…", "Brush Tool", "Exposure", "Size:",
   "Save", "Export as", "Hide", "Confirm".
3. Prefer inline `diff` from every `act` over taking a full new snapshot. Use
   `snapshot` subtree for a dense modal/dialog and camera for a document region.
4. Before opening a menu, confirm the surface is visible and not occluded. On
   `occluded` or top-layer `MODAL`, dismiss/confirm it first.
5. After a major canvas pass, take one small gridded crop; do not screenshot-loop.
6. Use `downloads` after export and verify the returned path/bytes.

## Recipes

### A. New document (File → New…)

1. `act kind:"click"` on the BUTTON "File" with current `snapshotId`.
2. Use the returned diff to find and click "New…".
3. The dialog may be a DOM form. `propose_form` is appropriate when the Owner must supply
   values or files; for simple non-sensitive values use `act kind:"type"` on each field
   (Name, Width, Height), taking a fresh snapshot when needed. There is no exposed
   multi-field `Oasis.fillForm` one-call action.
4. `act kind:"select"` for the background/preset option if present.
5. Click BUTTON "Create"; confirm the new canvas/title via the diff.

### B. Fill background or layer (Edit → Fill…)

1. Click "Edit" → click "Fill…".
2. The Fill modal's `<select>` shows its `options` in SDL. Use
   `act kind:"select"` with a real option value.
3. Click the custom color swatch `BUTTON` (identify it from the diff, including its
   `bg:#rrggbb` cue).
4. In a color picker, avoid ambiguous labels like the three `B:` inputs. Target the
   Hex input by its `"#:"` label and set the color with `act kind:"type"`.
5. Confirm with Enter/OK via a clickable BUTTON (our `press` supports Enter); then
   confirm the Fill modal.

### C. Draw and recolor shapes

- Vendor Photopea recipe uses the `u` keyboard shortcut and a coordinate drag across the
  artboard. **Both are currently limitations here**: `press` accepts no arbitrary letters
  and `act drag` is ref-to-ref with optional viewport path, not coordinate from/to.
- If the toolbar exposes a "Rectangle Tool" BUTTON, click it by ref. Drag via two
  semantic handles only when the app actually exposes draggable handles.
- Recoloring a layer thumbnail may work by double-clicking its handle
  (`act kind:"click", clickCount:2`), choosing the Hex input, and confirming.
- Do not emit raw `Oasis.drag`/`Oasis.pressKey` calls; mark the recipe unavailable until
  the EnvoyHome wrapper exposes those primitives.

### D. Add and style text

- Vendor says set Size, alignment, and text color **before** clicking the canvas; changing
  them after clicking can blur Photopea's hidden text editor and lose input.
- Set Size with `act kind:"type"` on the Size field. Set color through a swatch → Hex
  input → Enter. Use `find`/`diff` for the resulting `TEXT`/`INPUT` handles.
- Our wrapper has no direct `clickPoint` or `Input.insertText`. You may click the CANVAS
  with `act kind:"click"` plus `ratioX`/`ratioY`; if the app exposes a text-editing
  `<textarea>`/INPUT in SDL, use `act kind:"type"` on it. Otherwise this recipe needs a
  wrapper improvement.
- Commit with the visible "Confirm" button or a supported key if the app handles it.

### E. Layer styles and filters

- Follow visible menus: click "Layer" → click "Layer Style" (a hover is not enough; click
  to open submenu) → click "Drop Shadow".
- Read added/changed handles from the inline diff, adjust fields, then click OK.
- Use `snapshot` subtree if the dialog is dense or truncated.

### F. Export and verify

1. Click "File" → click "Export as" → click "PNG" (click, not hover, for submenus).
2. Read the returned diff and click "Save" / the app's confirm button.
3. `downloads` lists completed files; pass `downloadId` to read text (binary preview is
   app-side). Verify the filename and bytes; don't claim an export that did not finish.

## Drawing and pen-pressure painting

The EnvoyHome wrapper supports Oasis's W3C pen kinematics through `stroke` and
`stroke_batch`: points are 0–100 inside a handle box; pressure, tilt, twist, pointerType,
curve (`linear|catmull-rom|bezier`), pressureProfile (`flat|taper-both|taper-start|taper-end`)
and `steps` are available. `stroke_batch` can mix supported pressed keys and strokes.

A typical pass:

```json
{
  "action": "stroke_batch",
  "snapshotId": "s12",
  "ref": "@eCanvas",
  "actions": [
    { "type": "stroke", "pointerType": "pen", "curve": "catmull-rom",
      "pressureProfile": "taper-both", "steps": 4,
      "points": [{ "x": 15, "y": 35 }, { "x": 50, "y": 28 }, { "x": 85, "y": 36 }] }
  ]
}
```

After a major pass, capture one gridded crop from the same CANVAS ref and inspect the
result. Then use the fresh snapshotId. The wrapper does **not** currently expose vendor
`jitter`, `spacingPx`, or batch `defaults`; do not send those fields.

## Guardrails

- A stale handle from an earlier snapshot is a fail-closed signal: re-observe with a
  fresh `snapshot` and retry only with the new refs/snapshotId.
- Use `snapshot` subtree when a dialog or dense toolbar is truncated.
- Hover does not open a menu reliably; click the menu row to open its submenu.
- Do not solve CAPTCHA/challenge or pay; use the normal approval/handoff rules.
- Do not launch another browser or run the Oasis CLI; stop the EnvoyHome session when
  the workflow is finished if needed.
