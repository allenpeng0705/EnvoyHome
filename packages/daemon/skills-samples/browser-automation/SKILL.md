---
name: browser-automation
description: Use EnvoyHome's builtin browser tool through Oasis SDL (snapshot/find/act/verify), form cards and file uploads, login/session handoff, downloads and print. Entry contract for the oasis-browser and oasis-photopea reference skills. Design §9.5g / §9.5i.
capabilities:
  network: true
---

# Browser automation (EnvoyHome builtin browser)

Use the builtin tool `browser` (Design §9.5g / §9.5g.1 / §9.5g.2 / §9.5g.3 / §9.5i).
Do **not** use `web_search` for free navigation. MCP is not the browser backend — but for
food/travel/shop/rides, **prefer Owner MCP tools when they exist** (see `outbound-daily`).

For the full Oasis observation/action playbook see the separate **`oasis-browser`** skill
(when installed). For Photopea-style canvas/editor recipes see **`oasis-photopea`**. Those
skills are adapted to this same `browser` tool; never call raw `Oasis.*` SDK/CDP methods or
launch `oasis serve` yourself.

For page/table data, web research and common app-specific flows see the separate
**`browser-data`**, **`web-research`**, and **`web-app-playbooks`** skills when installed.

## Profiles and login sessions

- Default: household `defaultProfile` (usually `managed` — isolated Oasis with a single
  active page; `open` reuses it).
- Pass `"profile":"personal"` when the Owner enabled personal CDP **and** you need their
  already-logged-in Chrome (bank, airline, shop session) — Owner account turns only; never
  unattended.
- Pass `"profile":"remote"` for the Owner’s remote CDP host.
- On `blocked: "login_wall"`: check whether the Owner has a **Connections → Web Sessions**
  session for this site. If not, tell them to connect that site (Import from Chrome) rather
  than retrying credentials. Prefer personal/remote when ready; otherwise offer a form card
  or handoff — do not thrash managed Oasis against SSO.
- Never invent a CDP URL — endpoints come from Settings only.

## Login / sign-in playbook

Sign-in means reusing an existing account, not creating one. It stays in this skill; no
separate login skill is needed.

1. If `navigate` returns `blocked: "login_wall"`, stop and check the session route first.
   Ask the Owner to connect the site in **Connections → Web Sessions** (Import from Chrome
   or the desktop cookie file), or use an Owner-enabled personal/remote profile when that
   is the intended account. Do not thrash SSO with repeated attempts.
2. Ask which account if more than one could be meant. Use the site's official sign-in page;
   do not use lookalike domains or pass credentials through `web_search`.
3. For an attended sign-in, snapshot the page, find the labelled fields, and
   `propose_form` with the current `snapshotId`. The Owner enters email/password in the
   form card; never put a password in tool arguments, chat text, memory, or logs, and never
   call `apply_form` yourself.
4. After Owner Submit, `wait` and take a fresh `snapshot`/`text`. Verify the expected
   signed-in page (URL/title/account name). If an error appears, report it once; do not
   loop credential attempts or infer the password.
5. 2FA/OTP: use a form card so the Owner supplies the code. Never guess, receive SMS, store,
   or reuse an OTP.
6. CAPTCHA/challenge or a suspicious-login challenge: stop and hand back to the Owner. Never
   solve or bypass it.
7. On a shared/elevated profile, log out when the task is done if appropriate. Do not claim
   a login succeeded until the post-submit snapshot confirms it.

### OAuth / "Sign in with Google/GitHub" and SSO

- Use the provider's official sign-in/consent page. Do not type a Google/GitHub password into
  another site's form and never copy an OAuth code or token.
- Before continuing, identify the account/workspace shown by the provider and confirm it is
  the Owner's intended identity. The account chooser may select the wrong browser session.
- Treat "Allow"/consent as a human decision. Stop and report the requested scopes if they
  include write, email, file or organization access the Owner did not ask for.
- OAuth may cross domains or replace the single Oasis page; wait, take a fresh snapshot and
  verify the final URL/title + visible account. Do not assume the original refs are valid.
- Passkeys, device-code flows, CAPTCHA, OTP and suspicious-login challenges are Owner steps.
  Never solve or bypass them.

### Multiple accounts and account switching

- Ask which account/workspace when more than one is possible. Verify the visible account
  name/email/tenant before a write; do not assume the last-used account.
- A Web Session belongs to one managed profile. Switching accounts may require signing out,
  a different Owner-managed profile, or a new Web Sessions entry; never change the account
  silently or mix cookies from two identities.
- On shared/elevated profiles, sign out or return to the intended account when the task is
  done. Report which account actually performed the action.

## Asking the Owner mid-task

When the browser task is blocked on missing information or a choice, **use `ask_user`**
instead of guessing or ending the task. It creates a choice card and parks the current turn;
when the Owner answers, the agent resumes in the same turn with that answer.

- Use `ask_user` for non-sensitive ambiguity: which account/workspace, which of two
  listings, whether to use a displayed option, or a short text clarification. Give one
  clear question, a short `detail`, and `options` as `{id,label}` when choosing is possible
  (`selection:"one"|"many"|"text"`, `multiline:true` for a long note).
- Check the page/snapshot and prior context first. Do not ask the Owner for something you
  can read yourself.
- **Secrets and files never go through `ask_user` text**: use `propose_form` (password,
  OTP, file upload) or a dedicated approval. Do not echo credentials, OTPs or personal data
  in the question.
- Approval/permission for a high-risk action is separate from a clarification: use the
  approval gate for tool permission; use `ask_user` for missing intent/information.
- If answerChoice returns `envoyhome.choice_canceled` or `envoyhome.choice_expired`, treat
  it as no answer: stop or report, never assume consent. Do not loop the same question.
- Static/unattended workflows have no live chat; do not depend on `ask_user` there.

## Loop (observe → act → verify)

1. `{"tool":"browser","args":{"action":"navigate","url":"https://…"}}` — loads the page and
   returns `snapshotId` + `snapshot` (`snapshot.sketch` is Oasis SDL; `snapshot.elements` is
   the structured scene).
2. Read the SDL/sketch first. Use `snapshot` (default viewport) when you need a fresh
   observation. Aperture options: `mode:"document"`, `mode:"subtree"` with a handle/ref,
   or `camera:{x,y,width,height}` (document-area rectangle, not 0–100 SDL units). `maxChars` bounds sketch+elements;
   `sketchTruncated:true` means clipped. Use `find` for page-wide lookup — not CSS guesses.
3. Use `find {query,kind?,maxResults?}` for text/inputs/buttons; use a visible match
   directly with its fresh `snapshotId`, or scroll first for an offscreen match. Use
   `scroll {ref,align}` / `scroll {deltaY:600}` before another snapshot.
4. Act using the exact `snapshotId` and a ref from that snapshot:
   `{"action":"act","kind":"click","ref":"@e3","snapshotId":"s1"}`,
   `kind:"type"` (text, optional `keystrokes`, `submit`), `kind:"select"` (real option
   value), `kind:"hover"`, or `kind:"drag"` with `toRef`.
   Do not reuse a consumed/stale snapshot or ref. Successful `act` includes a compact
   `diff`; `verify` may be `text` (attended default), `screenshot`, or `none`.
5. For SPA changes: use `wait` (`until:"networkidle"|"load"|"selector"|"timeout"`, ≤15s),
   then a fresh snapshot. `snapshot` subtree zooms a dense dialog; camera peeks at a
   document rectangle without scrolling.
6. Use `screenshot {ref, grid:"10x10"}` only for visual QA (charts/photos/canvas), not as
   the pilot loop. `text` reads page prose.
7. For multi-step pages: `propose_form` → Owner Submit → `wait` → fresh snapshot.
8. For download/export: use the app’s export flow, then `downloads` (list; pass
   `downloadId` to read text) or `print` for a vector PDF.

## Human forms and file uploads

- Use `{"action":"propose_form","snapshotId":"s1"}` for human-supplied values and files
  (login, booking, settings). It derives a dynamic form card from the current snapshot,
  including `kind:"file"` for `input[type=file]`.
- Never call `apply_form` — it is daemon-internal only. Never invent host paths or put
  passwords into tool args. The Owner chooses a file via Choose file (jail `uploads/…`).
- Use `propose_form` for secrets/files and OTP cards; never Learn passwords/OTP/file bytes
  into standing memory.
- On a commit wall / `blocked: "payment"` or card/CVV/wallet fields — stop filling and
  use `propose_handoff` with an **https** `openUrl` and short steps. Never claim a cart is
  already in the native app. Payment/wallet/CAPTCHA is always a handoff boundary.

### Repeatable rows / field arrays

- When "Add row"/"Add another" creates fields, snapshot after each added row and give each
  row its own refs. Do not reuse the first row's refs for row 2.
- Prefer unique row labels/aria-labels ("Contact 2 name") or row containers; snapshot a
  subtree for a dense row. After a removal, row ordinals shift — re-snapshot before reuse.
- `propose_form` exposes all visible fields; if labels repeat, map by label + row order or
  narrow the scope to the row. Check at least one required role, duplicate emails and totals
  after all rows are filled.
- For validation errors, read the visible error text, correct only the offending row, and
  re-snapshot. Do not remove/readd rows to hide an error.

### Long multi-step transactions

- Track the step name/number and the decisions made so far (e.g. selection, amount, record
  id). Re-read the page after every transition; the URL may stay the same in an SPA.
- Validate before advancing, then verify the review screen against the facts you collected.
- On an error: distinguish validation, session expiry/login_wall, and server/network failure.
  Correct and retry a small number of times only when the action is clearly idempotent.
- Never double-submit after an ambiguous response. Reconcile via order id, record id, URL or
  a fresh status page before retrying; otherwise stop and ask the Owner.
- If interrupted, return to the saved step/route and check whether the site preserved a
  draft; do not restart or create a duplicate transaction. Stop at payment/commit boundaries
  and use `propose_handoff`.

## Useful Oasis actions

- `snapshot`, `find`, `scroll`, `text`, `wait`, `screenshot`, `print`, `downloads`
- `act`: click, type, select, hover, drag via current refs + snapshotId
- `stroke` / `stroke_batch`: W3C pen-pressure canvas strokes (0–100 in the handle box;
  pressure, tilt/twist, curve, pressureProfile, steps). `stroke_batch` mixes strokes and
  supported pressed keys.
- `propose_form` / `propose_handoff`; file upload flows through `propose_form`.

Current wrapper limitations: no coordinate `clickPoint`, no arbitrary-key/modifier chords
(`Meta+z`, `Meta+Enter`, `[`/`]`), no coordinate drag from→to, no multi-field
`Oasis.fillForm` batch, and no `back`/`forward`. Use a semantic ref where possible; do not
pretend missing raw SDK calls are available.

## Account-creation boundary

A simple user request such as **"register one GitHub account"** is not a browser action
you complete end-to-end. GitHub requires a human account owner; Google/Gmail signup adds
human/phone/CAPTCHA verification. Browser-automated account creation is also against these
services' terms.

Handle it like this:

1. Do **not** navigate to a signup form and submit it automatically. Do not invent an email,
   username, password, phone number, or identity; do not use temporary-email services, mass
   signup, CAPTCHA bypasses, or repeated anti-abuse retries.
2. Explain the boundary: GitHub/Gmail account creation needs the human Owner. Offer to
   prepare the signup page and form; the human performs the final Create/Sign-in step.
3. If the Owner accepts the supervised route: navigate/open the official signup page,
   snapshot it, report the fields/requirements, and use `propose_form` for Owner-entered
   identity fields (password/OTP only through the form card — never put them in tool args).
   Stop before the final "Create account"/submit, CAPTCHA, phone, or email verification.
4. Prefer an official provisioning path when one exists: e.g. an Owner-owned organization
   invite, GitHub App/SCIM or Google Workspace Admin API. Never use a browser form to bypass
   that path.
5. If a custom site explicitly permits automated signup via its own invitation/API and the
   Owner is authorised, follow that documented flow instead. Local/mock signup e2e tests are
   fine; a public GitHub/Gmail account is not a test fixture.

If the service asks for things only the human Owner can supply, say exactly what is needed
and hand it back. Do not busy-retry signup or "help" by inventing data.

## Known platform limits

- Oasis has **one active top-level page per session**; `open` reuses that page. There is no
  multi-tab workflow — use a fresh browser session/task when context must be isolated.
- Oasis pre-alpha does not decode compressed audio/video; browsers may expose a poster or
  controls but media playback/capture is not reliable. Do not promise a media workflow.
- Cross-origin iframe contents may be unavailable; see `oasis-browser` for the nested-frame
  recipe and fall back to the frame URL or handoff when the SDK cannot expose the content.

## Rules

- Only `http`/`https` page URLs; private/link-local hosts are refused by the managed Oasis
  requestPolicy/SSRF policy. Handoff `openUrl` is **https-only**.
- Prefer `navigate` + `snapshot` + `act(snapshotId)` over guessing CSS selectors.
- On `blocked` (`captcha`|`login_wall`|`challenge`|`payment`) — stop; never solve
  CAPTCHAs; never open a form card on captcha/challenge/payment; never fill card/CVV/
  wallet fields even attended.
- OTP: only via form card when the Owner types the code — never invent or receive SMS.
- On `stale_snapshot` / `stale_ref` / `snapshotConsumed`: snapshot again and retry with the
  new `snapshotId` and refs; never reuse old refs.
- `snapshot` and `act` output/diff is budgeted by `maxChars`; when truncated, use subtree/
  camera/find instead of assuming missing content.
- `close`/`stop` when finished as appropriate; do not launch another browser or Oasis CLI.
