---
name: oasis-print-publishing
description: VMPrint PDF publishing through EnvoyHome's browser print and export_document engine=oasis — paper/media/layout options, timeline decks, screenshots, and artifact verification. Adapted from DSH oasis-browser.
capabilities:
  network: true
---

# Oasis print and publishing

Use this after `browser-automation` and `oasis-browser`. EnvoyHome does not have a
standalone one-shot `oasis_print` tool; use the existing live `browser print` path or
Markdown `export_document` with `engine:"oasis"`.

## Pick the path

- **Live page → vector PDF:** navigate the page in the builtin `browser`, settle it, then
  call `{"action":"print"}`. The result returns `path` and `bytes` under
  `output/browser/page-*.pdf`.
- **Markdown → vector PDF:** call `export_document` with `format:"pdf"` and
  `engine:"oasis"`. This is the report/notes path. `pdfOptions` accepts the same Oasis PDF
  settings. Use `printLayout:false` for a screen-article column instead of the full-width
  print layout.
- **PNG screenshot:** use `browser screenshot` (viewport, `fullPage:true`, or a `ref`
  crop). This is a raster screenshot, not VMPrint.
- **SDL inspection:** read `snapshot.sketch`; there is no separate one-shot SDL file.

## Print options

`browser print` / `export_document`'s `pdfOptions` accepts:

- `format`: `LETTER`, `LEGAL`, `TABLOID`, `A3`, `A4`, `A5` (or the equivalent
  `paperFormat` in the Oasis surface).
- `mediaType`: `print` (print CSS + pagination) or `screen` (on-screen styling).
- `layoutMode`: `paged` or `continuous` (one tall sheet).
- `layoutWidth`: `paper`, `viewport`, or a CSS-pixel number.
- `scale` 0.1–2, `landscape`, margins / `marginTop|Right|Bottom|Left`,
  `pageRanges`, `printBackground`, `shrinkToFit`, `wrapScrollableCodeBlocks`,
  `title`, `compress`, `pageSize`/`paperWidth`/`paperHeight`.

Convenience presets: `report` (print/paged/paper/shrinkToFit), `app`
(screen/paged/viewport), `scroll` (screen/continuous/viewport), and `deck` (timeline).
Use `mediaType:"screen"` when the requirement is "what I see on screen". For a tall app
use `layoutMode:"continuous"` to avoid cutting it into pages.

### Timeline decks

Set `preset:"deck"` and `frames` 1–120 (default 8), plus optional `intervalMs` and
`startMs`; the timeline helper calls Oasis `renderPdfTimeline`. Headless animation time is
not real time, so choose explicit frame counts and inspect the deck.

## Markdown report example

```json
{
  "tool":"export_document",
  "args":{
    "format":"pdf",
    "engine":"oasis",
    "markdown":"# Review\n\n## Findings\n- ...",
    "title":"Review",
    "pdfOptions":{"format":"A4","mediaType":"print","layoutMode":"paged"}
  }
}
```

Use the existing HTML writer's Markdown rules; do not add raw HTML to the Markdown when
you need a predictable render. Check the returned path and place it in your account files
or reply.

## Verify before delivery

- Check the returned `path`, file exists, non-empty and byte size; a PDF should begin with
  `%PDF-` and a PNG with its PNG signature when you can inspect the file.
- Inspect at least the first and last pages for clipping, broken tables, missing images,
  bad page breaks, or missing links. `ok:true` and bytes alone are not visual acceptance.
- Confirm page settings (paper, orientation, margins, scale, background) and that source
  citations are present.
- Sensitive input values are redacted in SDL, but PDFs/screenshots can still show what
  is visibly on the page. Review or redact before sharing.
- Tools cap output and may truncate; use a more focused page/print for a smaller artifact.

## Limits

EnvoyHome currently has no one-shot fetch-and-print, no standalone SDL/HTML file output,
and no PDF header/footer templating, encryption, PDF/A, tagged accessibility, bookmarks or
signatures. Oasis/VMPrint is pre-alpha and not Chrome-identical: inspect the render. Do not
claim print fidelity from an `ok` flag alone.
