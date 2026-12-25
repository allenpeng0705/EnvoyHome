---
name: web-app-playbooks
description: Common, snapshot-first recipes for Google-Docs/Notion-style editors, GitHub, and CRM/dashboard web apps using the builtin browser tool. Patterns, not hard-coded selectors; always inspect the current SDL.
capabilities:
  network: true
---

# Common web-app playbooks

Use with `browser-automation` and `oasis-browser`. These are reusable interaction patterns,
not verified selectors for every version of a third-party site. Always identify the
tenant/account, inspect the current SDL and re-snapshot after every mutation. Use
`propose_form` for human fields/files and `propose_handoff` at payment/commit boundaries.

## Google Docs / document editors

- Confirm the document URL and **title**; a `document/d/<id>/edit` URL identifies the file.
  Check the Owner's intended account/workspace before editing (see browser-automation).
- The body may be a real textarea, a rich editable surface, or a canvas-like editor. Use
  `snapshot` + `find` to identify the actual document title and body; never blindly click a
  textarea from stale results. If the body is not exposed as an addressable text control,
  say so instead of typing into arbitrary coordinates.
- Use toolbar controls by their accessible names (`Bold`, `Paragraph style`, etc.) and
  `act select` for real option values. For `act type`, use the text control's current ref +
  snapshotId. Wait for autosave and verify with `text`/a fresh snapshot (including a reload
  when persistence matters).
- Sharing is sensitive: inspect the dialog and the chosen role (Viewer/Commenter/Editor),
  confirm the email and scope, and don't make a document public or add a collaborator unless
  the Owner explicitly asked. Verify the resulting “shared with…” message.
- Do not use a document editor skill for sign-in/registration; handle those via
  browser-automation's Web Sessions/login playbook.

## GitHub

- Verify the repository from the URL/breadcrumb (owner/repo) and the account/org. Check the
  current branch before any edit; never assume `main` is the intended branch.
- Read issues/PRs/diffs from the snapshot `text`; use `find` for labels, checks, review
  state and comments. Long threads may need subtree/document snapshots or scrolling.
- Creating an issue or PR is a write. Confirm title, body/template, repo, branch, labels
  and assignee on the review step; submit only on explicit Owner instruction. After submit,
  verify the new number/URL rather than assuming success.
- Never merge, force-push, delete a repo/branch, alter branch protections, add deploy keys,
  or approve a payment/secret change by yourself. These are human/handoff boundaries even
  when the button is visible. Never place tokens/passwords in a field or log.
- Login uses the existing account or a Web Session; do not create a GitHub account.

## Notion / workspace document apps

- Identify the workspace and page title first; same-looking pages can exist in multiple
  workspaces. Check the breadcrumb and account before editing.
- Notion block editors often use rich editable surfaces. Use snapshot/find on the current
  block/paragraph labels, add rows/blocks with the visible `+`/menu, then wait and verify
  the new content. Prefer the page's explicit property/database controls for selects/dates.
- Do not trash/delete a page, change sharing/workspace access, or modify a database schema
  without explicit confirmation. Verify the correct page after an autosave/reload.

## CRM / dashboards / admin panels

- Use the list/filter to narrow, then open the exact record by a stable id/name. Before a
  write, re-read record id, tenant and changed fields; don't trust a generic "Edit" button.
- Never bulk-edit/delete or change permissions/billing on a screen without explicit
  confirmation. Prefer read-only reports and the app's export.
- Charts are visual evidence, not data. Use the table tab, CSV/JSON export or detail page
  (see `browser-data`) for exact numbers and compare snapshots by stable keys.
- For destructive/admin operations and any payment/commit wall, stop and hand off.

## When to split out a site-specific skill

Keep this shared playbook for patterns. Create a dedicated skill only after a specific
workflow (e.g. a particular GitHub review task or Google Docs workflow) is repeatedly used
and needs steps that the generic `browser-automation` + `oasis-browser` contract cannot
express. Any site-specific skill must still yield to the SSRF, approval, account-creation,
login and commit-wall rules.
