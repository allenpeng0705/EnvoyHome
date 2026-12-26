# Oasis SDK vs the Playwright driver — replacement parity

> **SSRF update 2026-12-24:** Oasis prealpha.8 ships `requestPolicy` and a default-deny `allowPrivateNetwork`. The SSRF blocker/“no interception hook” rows below are prealpha.7-era observations and are superseded by `docs/oasis-browser.md`. Other prealpha.7 evidence is retained as historical.

> Historical research snapshot. Engine names retired by the 2026-12-23 Oasis migration may appear; current behavior is defined by the Design and `docs/oasis-browser.md`.

**Status:** research snapshot 2026-12-23. **Non-normative.**
**Question:** if we drop Playwright entirely (and Chromium/Obscura along with it), can the Oasis
SDK + its `Oasis.*` CDP surface do the same jobs, or better?

**Framing correction:** Playwright is not a browser — it is the automation driver. The current
stack is browser (Chromium or Obscura) **plus** Playwright. Oasis is **one self-contained
headless browser** (engine + runtime + automation API/SDK + `Oasis.*` CDP). The real proposition
is therefore not "Oasis behind Playwright" but "**one headless browser replacing Chromium/Obscura
and Playwright together**". The Playwright-attach investigation in
`oasis-spatial-browser.md` §11 is only relevant as a migration shortcut; the gaps in this
document are EnvoyHome requirements, not Playwright-compatibility requirements.

**Tested:** Oasis `@oasiswww/browser@0.1.0-prealpha.7` (Node 24.11.1, macOS arm64),
Playwright 1.64.0 (the version EnvoyHome installs), against local HTTP pages only.
Probe scripts/outputs: `design_doc/analysis/oasis-probe/` (`probe-sdk-parity.mjs`,
`probe-extras.mjs`, `probe-open-timing.mjs`, `probe-cdp-select-drag.mjs` + `.out`).
Background on the observation model: `oasis-spatial-browser.md`.

---

## TL;DR

- **For the core browser-tool loop, yes — a lot of Playwright's role disappears.** We drove a
  page with the Oasis SDK alone: persistent profile + UA + viewport + colour scheme, `open` /
  `reload` / `back` / `forward`, `evaluate` (sync + async), `html()`, `waitForSelector` /
  `waitForScript`, `observeSpatialScene` / `findInScene`, `clickHandle` / `fillForm` / `pressKey` /
  `scroll`, `setInputFiles`, downloads (`listDownloads`), `renderPng` (viewport, per-handle crop,
  full document), tab-free navigation, and state persistence. Two Oasis instances ran
  concurrently in one Node process. Every one of those probes passed.
- **Some capabilities are better than Playwright**: revision-bound `@eN` handles whose
  geometry/identity are revalidated at dispatch, a visibility/occlusion-aware scene snapshot
  (9-state visibility, overlaps, paint order), compact SDL + sourceId diffs, atomic `fillForm`
  pre-validation, per-handle screenshot crops, directory-isolated profiles.
- **But it is not a drop-in; de-packaging Playwright is a driver rewrite.** The initial gap list
  was: no request interception / `Fetch` domain (our Normative §9.5g SSRF guard is
  `page.route("**/*", …)`), no multiple tabs/contexts, and changed waits/selectors
  (`waitForLoadState`/`networkidle`, CSS locators). **After the single-agent necessity audit
  (§5), only the SSRF gap is a real requirement**: tabs are an inherited convenience that can
  be dropped, and `networkidle` is an optional heuristic that should be replaced by
  selector/script/timeout waits. Oasis has its own wait helpers and `@eN` / `findInScene`
  observation handles.
- Also: some `act.kind` equivalents (`selectOption`, `drag`, `hoverHandle`,
  `captureViewportImage`) are **CDP-only, not SDK methods**; form-card/payment classification
  needs DOM attributes that the Oasis snapshot doesn't expose (`autocomplete`, `nameAttr`,
  `accept`, `multiple`).
- **Conclusion:** Oasis could credibly become the replacement driver for the core managed-browser
  loop and allow removing Playwright — but only after solving those gaps (or accepting Design
  changes). It is not a factual conclusion that “Oasis removes Playwright today”. A time-boxed
  parity spike + vendor questions is the right next step.

---

## 1. What "Playwright" is doing for us, restated

Runtime imports are only two files (`browser-control.ts`, `web-search-browser.ts`) and 4 call
sites: managed Chromium `launchPersistentContext`, Obscura `connectOverCDP`, personal/remote
`connectOverCDP`, and the SERP `chromium.launch` leg. The rest is the high-level API behind
`PageLike`: navigation/waits, DOM snapshot `evaluate`, locator actions, screenshots, keyboard,
tabs, and the `page.route` SSRF guard. Full call-site list: `oasis-spatial-browser.md` §12.5.

Oasis's **public** session API we observed at runtime:

```
url, title, revision, html, evaluate, wait, waitForSelector, waitForScript,
observeSpatialScene, diffSpatialScene, findInScene, resolveSceneHandle,
clickHandle, typeIntoHandle, fillForm, pressKey, scroll, setInputFiles, listDownloads,
renderPdf, writeViewportPdf, renderPdfTimeline, writePdfTimeline, renderPng,
writeViewportPng, show, hide, close, back, forward, reload, open, loadHtml
```

CDP additionally has: `clickPoint`, `selectOption`, `hoverHandle`, `drag`, `stroke`,
`strokeBatch`, `scrollToHandle`, `captureViewportImage`, `setDownloadBehavior` — not on the
Node session class. (`session.page` / `session.browser` exist at runtime but are **not in the
`.d.ts`**; treating those internals as API is not a supported plan.)

---

## 2. Hands-on parity results (all passed unless marked)

Probe environment: Node 24.11.1, macOS arm64, Oasis prealpha.7. Pages were local HTTP (plus the
built-in html loader). No Playwright was involved in these Oasis runs.

### 2.1 Session, profile, navigation

| What we need | Oasis call used | Result |
|---|---|---|
| persistent per-account profile + downloads dir | `Oasis.launch({profileDir, downloadsDir})` | works |
| UA, viewport, colour scheme, headless | launch options | UA `EnvoyProbe/1.0`, `innerWidth x innerHeight = 1000x700`, `prefers-color-scheme: dark` true |
| open URL | `session.open(url)` | returns only after the page settles: a page whose 1.2 s-gated script flips text/title returned in **1,331 ms** with text loaded. `reload` 1,316 ms. plain page 83 ms. `loadHtml` also exists. |
| url/title after change | `session.url`, `session.title` | updated after click (`Clicked!`), after navigation (`Next page`), `back()` restores previous entry |
| history | `back`, `forward`, `reload` | `back` verified; others present |
| persistent state | reopen same `profileDir` | localStorage `kept`; cookie `oasis_persist=yes` survived **when set with `Max-Age=3600`**. (A no-expiry cookie was dropped across close — normal session-cookie behavior, not a bug.) Profile dir contained `cookies.json`, `local-storage.*`, `local-storage.sqlite`, `vfs/` |
| two sessions in one process | `Promise.all(launch, launch)` | both independent titles A/B worked |
| close | `session.close()` | works |

### 2.2 Page APIs

| Need | Oasis | Result |
|---|---|---|
| `evaluate` / DOM reads | `session.evaluate("expression")` | `1+1 → 2`; async IIFE returning Promise → `7`; `navigator.userAgent`, `document.cookie`, `innerWidth` all read |
| `content()` | `session.html()` | includes live DOM / form markup |
| wait for element | `waitForSelector('#late', {timeoutMs})` | element added at ~900 ms → resolved at **892 ms**; `waitForScript(...)` also OK |
| fixed wait | `session.wait(ms)` / JS sleep | present |
| `page.goto` semantics / `waitForLoadState` | **not present**; `open()` settles load, no state enum | `waitForLoadState`, `waitForNavigation`, `setViewportSize` are `undefined` |
| innerText | via `evaluate('…innerText…')` | supported (no helper) |
| evaluate with function arguments | **string expression only** (`evaluate<T>(expression: string)`) | inline JSON/args in the string; no callback API |

### 2.3 Snapshot + actions + capture

| Need | Oasis | Result |
|---|---|---|
| observation | `observeSpatialScene` | 877-byte SDL, 12 nodes on the probe page; full JSON snapshot |
| search | `findInScene` | finds "Late" button |
| file input | `setInputFiles({handle, files:[…], revision})` | accepted a host path; DOM `files[0].name` = `upload.txt` |
| bulk fields | `fillForm({revision, fields})` | set name + textarea → `Ada|hello` in DOM; returns field list |
| click | `clickHandle({handle, revision})` | click changed `document.title`; link click navigated to `/next` |
| keyboard | `pressKey('Tab')` | ok |
| scroll | `scroll({y: 600})` | scroll = `{x:0,y:600}`; documentExtent 2235; viewport 1000×700 |
| screenshots | `renderPng()`, `renderPng({handle, revision, padding})`, `renderPng({fullDocument:true})` | 22,532 / 1,055 / 54,258 bytes respectively |
| downloads | click download link → `listDownloads({waitForPending:true})` | completed; `suggestedFilename: sample.txt`, 13 B, saved into `downloadsDir`; file content `download body` |
| select (act.kind select) | **CDP-only** `Oasis.selectOption` | worked: selectedIndex 1, value `g`, next observation showed `Green` |
| drag (act.kind drag) | **CDP-only** `Oasis.drag` (coords) | worked: pointer down/up set drop text `dropped` |

### 2.4 What is missing / different

| Gap | Detail | Impact |
|---|---|---|
| **request interception** | `session.route` undefined; no Fetch domain in CDP (we enumerated all 46 methods in `oasis-spatial-browser.md` §11.4); Network.* has only cookie/enable methods | **cannot port `installBrowserSsrfGuard` or SERP resource-blocking** — SSRF is Normative |
| **tabs / contexts** | `session` = one page. No public `newPage`, no `pages()`, no `Target.createTarget` in CDP. Docs say one top-level World per instance. Separate `Oasis.launch` instances work concurrently | `open` as new tab, `tabs`, `focus`, `close` actions need a new model (e.g. one instance per tab, shared profile with unknown lock behavior) |
| **selectors / locator** | no CSS selector locator — `@eN` observation handle + `findInScene(query, kind)` + `evaluate` are the replacements | rework snapshot refs & all locator uses; update prompt docs |
| **waitForLoadState / networkidle** | absent; `open()` waits for load/settle, `waitForSelector` / `waitForScript` / `wait` exist | `wait` action semantics would change / be reimplemented by polling `document.readyState` etc. |
| **SDK/CDP split** | drag, selectOption, hoverHandle, captureViewportImage, stroke... only in CDP; SDK has the core action set | an adapter would use both layers (or run `oasis serve` and raw ws) — our select/drag probes did the latter and passed |
| **form snapshot attributes** | Oasis node `state` has inputType/options/placeholder/checked/required/readonly/value, but not **`autocomplete`, `name`, `accept`, `multiple`** | EnvoyHome's form-card field derivation + payment/OTP classification read these; needs DOM augment via evaluate or vendor field addition |
| **no direct page setters** | `setViewportSize` absent (CDP has `Emulation.setDeviceMetricsOverride`) | not currently required by browser tool, but a difference |
| **`evaluate` is a string expression** | no function/args overload | minor adapter work |

Also true but not tested here: no video/WebGL/WebRTC/DRM; vendor pre-alpha WPT 75.81% strict; no
Linux build; evaluation-only licence; Node `--experimental-vm-modules` needed for module pages
when using the SDK in-process (CLI sets it; daemon launch would need the flag or a child process).

### 2.5 Requirement traceability — EnvoyHome `browser` actions → Oasis

Legend: **✅** verified in this study · **◐** capability exists but needs adapter/rework ·
**❌** no Oasis path found (Design change or vendor feature needed) · **N/A** outside Oasis.

| # | `browser` action / requirement (Design §9.5g) | Oasis path used | Verdict |
|---|---|---|---|
| 1 | `start` / `stop` | `Oasis.launch` / `session.close` | ✅ |
| 2 | `navigate` (same tab) | `session.open(url)`, `url`, `title` | ✅ open/reload wait for load+settle (slow script measured 1.33 s); `back`/`forward` also exist |
| 3 | `snapshot` → snapshotId + elements/refs | `observeSpatialScene` (SDL + JSON snapshot); use revision as anchor | ◐ format/shape changes; capability is stronger (occlusion, visibility, exact rects) |
| 4 | `act kind=click` | `clickHandle(handle, revision)` | ✅ |
| 5 | `act kind=type` | `typeIntoHandle` (`clear:true` tested → value `abc`), `fillForm` | ✅ |
| 6 | `act kind=select` | CDP `Oasis.selectOption` | ✅ via CDP (not on SDK class) |
| 7 | `act kind=drag` | CDP `Oasis.drag` | ✅ via CDP (not on SDK class) |
| 8 | `act.verify` text / screenshot | `evaluate` innerText; `renderPng` | ✅ |
| 9 | `text` | `evaluate("document.body.innerText")` | ✅ (tested) |
| 10 | `wait until=selector` | `waitForSelector` | ✅ (892 ms on a late node) |
| 11 | `wait until=timeout` | `session.wait(ms)` | ✅ |
| 12 | `wait until=load` | `open()` settles load; **no `waitForLoadState`** | ◐ approximate (poll `readyState`) |
| 13 | `wait until=networkidle` | no API found | ❌ (polling heuristic / Design change) |
| 14 | `press` (named keys) | `pressKey` | ✅ |
| 15 | `screenshot` (full page → file path, ≤5 MiB) | `renderPng({fullDocument:true})` → write bytes | ✅ (54 KB in probe; cap stays ours) |
| 16 | `tabs` / `focus` / `close` (per-tab) / `open` (new tab) | no `newPage`, no `pages()`, no `Target.createTarget`; one top-level World per instance | ❌ needs new model (one instance per tab untested) |
| 17 | downloads result | click → `listDownloads({waitForPending:true})` | ✅ (13 B file saved + read back) |
| 18 | file upload | `setInputFiles({handle, files})` | ✅ (host path read; `files[0].name` verified) |
| 19 | form-card derivation + payment/OTP guard | snapshot state lacks `autocomplete`, `nameAttr`, `accept`, `multiple` | ◐ augment via `evaluate` / vendor field |
| 20 | persistent per-account profile | `profileDir`, `downloadsDir` | ✅ (cookie with Max-Age + localStorage survived; files present) |
| 21 | UA / viewport / colour-scheme / headless | launch options | ✅ (UA observed, 1000×700, dark true) |
| 22 | `page.evaluate` uses (snapshot build, text) | `session.evaluate` (string expression; async ok) | ✅ |
| 23 | **SSRF guard on every request/redirect** | no route/Fetch interception; no public API | ❌ **Normative blocker** |
| 24 | blocked/CAPTCHA detection inputs (url/title/text) | `session.url`/`title`, `evaluate` body text | ✅ (heuristics stay ours) |
| 25 | 30 s action timeout, 40k char cap, 5 MiB screenshots | our wrappers; Oasis byte caps are separate | ✅ implementable |
| 26 | household concurrency 1 | our gate; Oasis supports concurrent sessions | ✅ |
| 27 | `personal` / `remote` profiles (real Chrome CDP) | Oasis is not Chrome; not an Oasis target | N/A (raw-CDP driver needed to drop Playwright fully) |

Read this together with §2.1–2.4 for the raw evidence. The verdict is **not** “Oasis cannot do
it”: the interaction surface (rows 1–5, 9–15, 17–20, 21–26) is largely covered. The blockers are
row 23 (SSRF), row 16 (tabs) and row 13 (networkidle), with row 19 needing a small data extension.

### 2.6 Where Oasis is *better* than the Playwright path

- **Observation is perceptual, not DOM-shaped.** 9-state visibility, `occluded`/`overlaps`,
  paint order, scrollports, painted text, form state, and exact CSS-pixel rects in one snapshot
  frozen to a 5-part revision. Our Playwright `buildSnapshot` only checks
  `display/visibility` + a bounding box.
- **Actions are handle-bound and fail-closed.** Moving/replacing/navigating invalidates the
  handle; `clickHandle` validates identity, geometry and occlusion before input. Independent
  from a client-side `snapshotId` string.
- **`diffSpatialScene`** gives sourceId-matched transitions (+ ~ - SCROLL FOCUS) instead of
  re-reading a snapshot; per-aperture baselines.
- **`fillForm`** pre-validates every field before the first edit (returns `failedIndex`);
  Playwright form fills are a loop of independent locator actions.
- **Per-handle PNG crop** (`renderPng({handle})` / CDP `captureViewportImage`) formalises
  "pay pixels only where text is insufficient".
- **Directory-isolated profiles, no global profile lock**, concurrent instances in one process
  (verified); `vfs/` per instance.
- **No browser binary install / no Chromium download**: only the npm package; `npx
  playwright install chromium` disappears. (Measured here: Oasis package 14 MB + its platform
  package 5 MB; Playwright package 4.9 MB + playwright-core 13 MB. So the dependency is not
  “smaller” by itself — the win is no Chromium download / no Chrome-family binary.)
- Built-in downloads (`listDownloads`), file input, SDL, revision diff all in one product.

---

## 3. "De-package Playwright" — what would have to change

1. **Write an Oasis driver behind the existing `browser` action contract.** Replace the
   `PageLike`/`BrowserSession` implementation (not the action schema) with an adapter:
   `open → session.open`; snapshot ⟵ `observeSpatialScene` (SDL + JSON) → build the existing
   snapshot shape from Oasis nodes; `act` → `clickHandle` / `typeIntoHandle` / `fillForm` /
   CDP `selectOption` / CDP `drag`; `screenshot` → `renderPng`; `wait` → `waitForSelector` /
   `waitForScript` / polling `evaluate`; `press` → `pressKey`; `text` → `evaluate`;
   `tabs`/`focus`/`close` → new design (one instance per tab is the only candidate).
2. **Solve, don't silently drop, the two Normative gaps:**
   - SSRF: no route interception exists. Ask the vendor for a request-policy/interception hook;
     otherwise the `browser` tool cannot meet §9.5g as written. (An in-page JS monkeypatch is
     not a substitute: images/scripts/CSS/form posts bypass it.)
   - Tabs: one top-level World per instance. Either re-spec `open`/`tabs`/`focus` (possibly
     multiple Oasis instances per account), or drop those actions via Design change.
3. **Port the other Playwright call sites.** `web-search-browser.ts` (SERP):
   `page.content()` → `session.html()`; its `context.route` image blocking has no equivalent.
   `web_extract` Obscura `--dump markdown` → Oasis has no markdown dump; use HTML + existing
   extractor. `personal`/`remote` are real Chrome CDP: to drop Playwright entirely they need a
   raw CDP client too (or those profiles stay on Playwright and the dependency stays).
4. **Packaging / install/infra edits:**
   - `packages/daemon/package.json` (`playwright: ^1.51.0`), `apps/desktop/package.json`
   - `scripts/stage-desktop-bundle.mjs` asserts `node_modules/playwright/cli.js` is present
   - `web-search-browser.ts` install hints / `playwright cli.js` lookups
   - tests that `import("playwright")`: `web-search-browser-playwright.test.ts`,
     `agent-scenarios.test.ts`, `obscura-real.test.ts`
   - replace the `browser` engine readiness probes (`chromium`/`obscura`/`auto`), Settings and
     Design text; add an Oasis engine value + install/licence gate.
5. **Node flag.** Oasis module scripts need `--experimental-vm-modules` for the SDK in-process.
   A daemon child process (`oasis serve` via CDP) avoids changing the daemon's Node flags but
   then we must implement the action layer over raw CDP (and we already know the CDP surface is
   partial: no Runtime, some methods only Oasis.*). Both are doable; choose one.
6. **License / platform gates.** Evaluation-only licence, no redistribution (cannot bundle);
   macOS arm64 + Windows x64 only (no Linux). If either unacceptable, Oasis cannot be the sole
   driver.

---

## 4. Verdict and suggested next step

**Capability verdict:** Oasis's SDK covers the *core managed-browser driving loop* better than
Playwright's low-level base, and can plausibly replace Playwright for it. It does **not** cover
the SSRF guard without new work. The multi-tab context model and `networkidle` were assessed as
*non-requirements* for a single agent in §5 and should be dropped from the tool/Design. The value
is real — no Chromium binary, stronger observation and revisions — but “Oasis means we can
de-package Playwright today” is not yet supported until SSRF is solved.

**Suggested spike (time-boxed, Owner-elected managed engine only):**
1. Ask vendor: (a) request interception / per-request allowlist API; (b) Linux roadmap;
   (c) commercial/redistribution licence; (d) whether Playwright could ever attach (optional,
   not required if we use their SDK).
2. Build an `OasisManagedSession` adapter behind the same `browser` actions; run the V-OUT
   corpus (click/type/select/drag/file/download/form/wait/verify) plus our SSRF fixtures.
3. Only if every gate passes, remove Playwright from *managed* paths; then decide whether to
   port personal/remote/SERP/extract and delete the dependency entirely.

**Do not** de-package Playwright before the SSRF question is answered; `page.route` is not an
implementation detail — it is part of the security contract. §5 re-audits the other two
"blockers" for the single-agent use case and shows tabs and networkidle are *not* required.

---

## 5. Necessity audit — single household agent, not an automation harness (follow-up)

The "three blockers" list in §4 conflated **EnvoyHome requirements** with **Playwright-era
convenience features**. Re-read against the actual use (one agent doing a sequential task) and
against the Design / skill text:

| Candidate "blocker" | Where it appears | Product need? |
|---|---|---|
| **Tabs** | Design §9.5g v1-actions list; inherited from OpenClaw/Playwright | **No** — convenience only (see 5.1) |
| **`networkidle` wait** | Design §9.5g.2 wait args; one example in `browser-automation/SKILL.md`; code path | **No** — optional heuristic; deterministic waits are better (5.2) |
| **SSRF every request/redirect** | Design §9.5g **Normative** security line; `installBrowserSsrfGuard` + `assertBrowserNavigateUrl`; also `web_search` uses fixed hosts | **Yes — keep** (5.3) |

### 5.1 Tabs — drop from the requirement; not a blocker

- EnvoyHome is a single agent doing one sequential task. It can navigate, go back or re-open a
  URL without parallel tabs. `tabs`/`focus`/`close` were lifted from OpenClaw's browser tool; the
  Design's only mention is the v1-actions list (no user story or security/verification ID
  depends on parallel pages).
- A repo scan finds **no agent scenario** that needs multiple tabs; the only test touching it is
  the Obscura real-flow smoke (`V-OUT-32`), not a product requirement.
- Redesign is simple: **one active page per managed session** (`open` = load in the current page /
  ensure session; remove `tabs` + `focus`; `close` = stop the session). If parallel pages are ever
  wanted, separate `Oasis.launch` instances worked concurrently in our probe — but nothing needs
  that now. This needs a Design/tool-list change, not a vendor feature.

**Verdict: not a blocker. Remove it from the Design and the skill.**

### 5.2 `networkidle` wait — drop; use deterministic waits

- `networkidle` is a Playwright heuristic ("no network for 500 ms") — exactly the kind of
  automation-test timing that a single agent should not depend on. The grep shows it is in
  Design's `wait.until` argument list and **one skill example**, but in no browser scenario or
  success criterion. The code path is just `page.waitForLoadState("networkidle")`.
- Oasis offers the better primitives: `open()` waits for load+settle (measured 1.33 s on a
  1.2 s-script page), `waitForSelector`, `waitForScript`, `session.wait`. An agent can wait for a
  concrete selector/condition; when it must, it can use a fixed timeout. Nothing is lost.
- If we keep `wait.until=load`, implement via `waitForScript("document.readyState === 'complete'")`
  (SDK) or the Page `loadEventFired` event (CDP). Removing `networkidle` needs a Design + skill
  wording change only.

**Verdict: not a blocker. Remove `networkidle` from the Design/skill (keep selector/timeout;
load is optional).**

### 5.3 SSRF — still necessary (the one real blocker)

This is not an automation-test feature. It is a **Normative** rule (§9.5g):
`open`/`navigate` MUST reject non-`http(s)`, link-local and metadata IPs on the **initial URL and
every subsequent request/redirect** (route guard + final-URL re-check). The threat is the same
for one agent:

- the managed browser can be pointed at model/user-supplied URLs, and a page's images, scripts,
  `fetch`, form posts and redirects are not under the agent's control;
- the daemon host can reach loopback (EnvoyHome's own HTTP API), LAN devices and cloud metadata.
  A single request can change state or leak data; clipboard/no-Playwright does not change that.
- `web_search` fixed hosts are not affected, but the interactive `browser` tool accepts arbitrary
  http(s) URLs and is `attendedAllow` once enabled (and can run unattended with a grant).

**Can Oasis do it another way?** We found no public request hook (`session.route` undefined; no
Fetch domain; 24 standard CDP methods only). Options, in order:

1. **Vendor adds a per-request allow/deny hook** (e.g. an `Oasis.route`/intercept callback) — the
   clean fix. Ask them explicitly: "block a request before it leaves, inspect URL/DNS result,
   cover redirects/subresources".
2. **Egress proxy / network sandbox** around the whole Oasis instance. Oasis `launch` exposes no
   proxy option; macOS URLSession may honour system proxies but this is unverified and not
   cross-platform. A separate firewall/VM is heavy for a desktop daemon.
3. **Weaken the Design** to initial-URL check + final-URL re-check only. This leaves redirect and
   subresource SSRF open (the very thing the rule prevents). Not recommended; would need
   explicit Owner acceptance.

We probed the proxy route too: setting `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` to a local
capturing proxy had no effect — `session.open("http://example.com/")` loaded directly and the
proxy saw zero requests. The CLI has no proxy flag and `Oasis.launch` has no proxy option (we
also found no public request-policy hook in the types/docs). A system proxy or an OS-level
network sandbox could still work, but is not per-instance and not cross-platform.

Worth knowing: our current guard validates the URL hostname only (`assertBrowserNavigateUrl` →
`isBlockedHostname`; no DNS resolution), so it blocks literal loopback/link-local/metadata
hosts but not a public hostname that resolves to a private IP. A vendor-side policy that checks
the **resolved IP at connection time** would be *stronger* than today's `page.route` URL check,
not merely parity (OWASP also recommends connection-time/network-layer controls over pure URL
filtering).

Policy checks after-the-fact (e.g. watching `Page.frameNavigated` or killing the session) are too
late: the request has already reached the internal target.

**Verdict: a real requirement. This is the only capability blocker Oasis must solve.**

### 5.4 Revised conclusion

After this audit, the concrete gap list is:

1. **SSRF request interception** — real, security/Normative, currently unsolved by Oasis's public
   API. Everything else is adaptation or deletion of non-requirements.
2. **Tabs** — delete from requirements (single-agent sequential browsing).
3. **networkidle** — delete from requirements; use selector/script/timeout waits.
4. platform (Linux), licence, and browser-compat coverage remain adoption gates, not features.

That makes an **Oasis-only managed browser materially more plausible than §4 suggested**.

### 5.5 Review of the adaptation items — what each really costs

Checked against the actual `browser-control.ts` call sites (only 3 `page.evaluate` uses; 1
`page.route`; 4 Playwright import sites):

| Adaptation | Careful review | Required action |
|---|---|---|
| **snapshot shape, refs, snapshotId** | Keep our existing response envelope, but fill `elements` from `observeSpatialScene().snapshot.nodes`; `ref` becomes the Oasis `@eN`, drop `data-eh-ref` and the `selector` field. `visible` ← Oasis 9-state visibility (+ `occluded`); filter interactive kinds (LINK/BUTTON/INPUT/TEXTAREA/SELECT/CHECKBOX/RADIO/SWITCH/TAB/MENUITEM). Keep our **monotonic `snapshotId`** and store the Oasis `revision` captured with that snapshot; pass it to handle actions. Do **not** replace snapshotId with revision (the design wants a monotonic per-tab id). Do not rely on the old "stationary handle still allowed" exception to bypass our strict snapshot check — keep our gate. | medium adapter work + prompt/skill text + V-OUT tests |
| **`wait.until=load`** | `session.open()` waits for load+settle (1.33 s measured); use `waitForScript("document.readyState === 'complete'")` for an explicit load wait (or Page `loadEventFired` in CDP). No need for Playwright's wait-state API. | small |
| **form-card metadata** (`autocomplete`, `nameAttr`, `accept`, `multiple`) | Not in Oasis `state`. `deriveBrowserFormFields` relies on `autocomplete`/`nameAttr` for payment/OTP classification; file cards use `accept`/`multiple`. Oasis has accessible name (`name`), `text`, placeholder, inputType, required/readonly/value/checked/options. **Use `session.evaluate` to collect the missing attrs (if SDK route) or ask vendor to add them to `state` (needed for a pure CDP route).** Re-test the payment/OTP guard with the new source. | medium, security-sensitive |
| **select / drag (SDK lacks)** | CDP `Oasis.selectOption` and `Oasis.drag` were verified over ws. **SDK-only fallback:** click the select then `pressKey("ArrowDown")` → value moved `r→g`, `Enter` accepted on our page — usable but less exact than selectOption. No public SDK drag. Beware: `Oasis.launch` (SDK) and `oasis serve` (CDP) are **separate instances**; we did not find an SDK option to expose CDP, so "use both at once" is not established. A CDP-only adapter would lose `Runtime.evaluate` (we found exactly 3 evaluate uses; text/snapshot/checked can come from Oasis observation) and still lacks form metadata. | architecture choice: all-CDP, all-SDK (drop drag/ask vendor), or accept SDK private `.page` methods (not in `.d.ts`, not recommended) |
| **`evaluate`** | `session.evaluate(expression: string)` supports sync + async; no function/args overload — inline JSON into the expression. `document.body.innerText` tested. In CDP-only mode there is no Runtime.evaluate; replace those 3 uses with observation/snapshot text. | small |
| **waitForSelector/Script, downloads, file input, screenshot** | all directly supported; screenshot via bytes (`renderPng`) must be written by us (we already control the path/cap). | small |
| **`__experimental-vm-modules` / Node** | SDK-in-process needs the flag for module scripts; CLI/serve sets it itself. Choose in-process SDK with flag, or `oasis serve` child. | infra choice, not a functional blocker |

**Net:** after the necessity audit, Oasis covers the single-agent managed-browser loop. The
engineering conversation should focus on (a) getting an SSRF request hook, (b) one snapshot/
action adapter, (c) form-field metadata, and (d) choosing SDK vs CDP (they are not the same
session surface).

### 5.6 Precedent — how Chromium and Obscura handle this

We checked the two engines EnvoyHome already uses:

- **Chromium** — the CDP **`Fetch` domain** is the hook (`Fetch.enable` → paused request →
  `continueRequest`/`failRequest`/`fulfillRequest`). Playwright's `page.route()` /
  `context.route()` is built on it; that is what `installBrowserSsrfGuard` uses today. Chromium
  does not block private-network requests for us on its own; the exported interception API is
  the support we rely on.
- **Obscura 0.2.9** — has **SSRF protection built in and on by default**. The deny-set covers
  loopback/unspecified, RFC1918, CGNAT/Tailscale, link-local incl. `169.254.169.254`, IPv6 ULA,
  multicast/broadcast and more; the guard validates at DNS-resolution time (so a public name
  that resolves to a private address is refused) and has an explicit opt-out
  `--allow-private-network` / `OBSCURA_ALLOW_PRIVATE_NETWORK=1`. We observed the refusal:
  navigating to `127.0.0.1` → `Request blocked: Access to private/internal IP address 127.0.0.1
  is not allowed`. Obscura **also supports CDP `Fetch` interception**: in a Playwright
  `connectOverCDP` session, `page.route` saw both the document and a script request on
  example.com (2 hits). It has a `--proxy` flag too.
  (Source: Obscura's `serve --help`; [Obscura environment-variable docs](https://github.com/h4ckf0r0day/obscura/blob/main/docs/Environment-variables.md);
  Obscura v0.2.9 binary in `vendor/obscura/darwin-arm64/obscura`; probes
  `probe-obscura-route*.mjs` in `oasis-probe/`.)

**Oasis has neither**: no public request hook, no Fetch domain, no default private-network
deny, no proxy option. The suggested request to its developers (built-in private-address guard
by default, or a request policy / Fetch-compatible interception API, plus proxy) is drafted in
`oasis-ssrf-feature-request.md`, with acceptance checks.
