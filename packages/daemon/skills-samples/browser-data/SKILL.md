---
name: browser-data
description: Extract tables, lists and metrics from web pages through EnvoyHome's browser tool — TABLE/ROW SDL nodes, pagination, virtual/infinite lists, cross-snapshot identity, CSV/JSON export and verification. Companion to browser-automation and oasis-browser.
capabilities:
  network: true
---

# Browser data extraction

Use this with `browser-automation` (entry contract) and `oasis-browser` (SDL details).
Never use raw Oasis SDK calls. Prefer a site's own CSV/JSON export or an official API when
one exists; use browser extraction when the data is only on the page.

## 1. Read the table structurally

- `snapshot` first. Oasis exposes a HTML `<table>` as `TABLE`, but in the pinned SDK
  ordinary `<tr>`/`<td>` cells are usually flattened `TEXT` children — do **not** expect
  `ROW` or `CELL` elements. Use the TABLE's `childrenHandles` and text/layout order to
  reconstruct rows; verify the column headers first.
- Use `snapshot.elements` for values, state and geometry, or `snapshot.sketch` for the
  hierarchy. Use `find {kind:"TABLE"}` to locate a table in a large scene, then snapshot a
  subtree with the table's ref to cut the token budget and avoid the 150-element cap.
- For each row capture: a **business key** (order id, SKU, name…), visible cells and
  handles/refs. A ref is for acting. `sourceId` can help correlate a node with a recent
  snapshot, but dynamic/virtual tables may reuse sourceIds by cell position, so do not use
  `sourceId` or row index as the row's business identity. Compare by key + values.
- Verify headers against row values and watch for total/footer rows, colspan-equivalent
  repeated values, hidden rows, and `truncated`/`sketchTruncated` signals. Never invent
  missing cells from a partial snapshot.

## 2. Sort, filter and move between pages

- Prefer visible filter controls when the task asks for a subset. After every change take a
  fresh snapshot (and use the action diff as a hint, not as the final data).
- Write down the filter criteria and URL; verify the UI still shows them on later pages.
- **Pagination:** click Next / select a page, wait, snapshot. Accumulate rows in a local
  keyed set (business key + sourceId). Stop when: the total/next state says done, the same
  keys repeat, a control is disabled, or your page cap is reached. Do not rely on page
  numbers alone — sort order can change.
- **Virtual lists:** only the visible window exists in the scene. Use `scroll` in small
  steps, snapshot, collect unique business keys, and stop after no new keys. `find` can
  locate an offscreen item, but scrolling can recycle nodes. Do not assume `snapshot.elements`
  is the full dataset.
- **Infinite scroll:** scroll to the bottom (or last visible row) and wait for the loading
  indicator to disappear; take a fresh snapshot. Stop after two cycles with no new keys or
  at your explicit cap. Do not loop forever on a spinner.
- Guard every loop with a page/iteration cap and time budget. A site that repeats the same
  row because of a feed duplication must not cause runaway automation.

## 3. Compare rows across snapshots

- Key rows by a stable business key (order id, SKU, email), not by row index or `sourceId`
  alone. Compare key sets first (added/removed), then cell values for matching keys.
- Ignore volatile presentation differences (paint order, handle names, timestamps) unless
  they matter to the task. Record every field you compare.
- If the page renumbers rows or reuses virtualized nodes, re-fetch by key rather than
  assuming ordinal N is the same thing. For critical comparisons, open the detail page and
  confirm the id.
- Use the inline action `diff` for "what changed on screen"; use your keyed row data for
  the authoritative data diff. Report values you could not verify as unknown.

## 4. Export CSV / JSON and verify

- First look for the app's **Export CSV / Download / Copy JSON** action; use it and verify
  via `downloads` (text content via `downloadId`). Do not rebuild data if an official export
  is available and matches the requested filter.
- Otherwise create JSON/CSV with the exact visible rows. Preserve column order, headers,
  text whitespace and units. Escape quotes/comma/newlines; use UTF-8. For spreadsheet CSV,
  neutralize cells beginning with `=`, `+`, `-` or `@` (or prefer JSON).
- Write via an available sandbox file tool (or include the table in the answer when the
  Owner asked for the data inline). Include source URL, filter/date, row count and column
  names.
- Verify the written file: re-read it, parse rows, check header count, row count, a few
  spot values, and that no "undefined"/placeholder cell was introduced. If a row could not
  be read, say so explicitly rather than exporting a blank.

## 5. Common failure modes

- The table is a styled grid of `TEXT` nodes, not `TABLE`/`ROW`: use the visual hierarchy
  but keep a stable key.
- A cookie/consent dialog occludes rows: dismiss it first; if `occluded` or top-layer, do
  not read behind it.
- A chart-only dashboard: pixels are not data. Prefer a table tab, export or underlying
  detail page; screenshot only as visual evidence.
- Login wall/expired session: stop and use the `browser-automation` login/session playbook;
  do not retry credentials in a loop.
- The page asks for a DB/API token: use an Owner-provided API/tool instead; never put a
  secret in browser text or a file.
