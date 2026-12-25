# Oasis adaptation plan — how to handle the parity/adaptation items

**Status:** proposal, 2026-12-23. Non-normative. **Update 2026-12-24:** Oasis prealpha.8
shipped `requestPolicy` and default-deny `allowPrivateNetwork`; EnvoyHome wires
`createOasisRequestPolicy` into every Oasis launch. The SSRF gap and vendor ask below are
resolved; historical plan text is retained. Companion to
`oasis-playwright-parity.md`, `oasis-spatial-browser.md`, `oasis-ssrf-feature-request.md`.

**Question answered:** *"can we adapt Oasis?"* — **Yes: adapt our driver to Oasis's public SDK
without touching Oasis itself. Only a small vendor list remains, and none of it needs a fork.**
The plan below separates (1) Design cleanups, (2) our adapter work, (3) small vendor asks, (4)
fallbacks if the vendor will not add them.

---

## 0. Recommended shape

```
browser-control.ts  (same browser action contract / approval / form logic)
        └─ BrowserSession services
             ├─ managed Chromium   (Playwright — existing)
             ├─ managed Obscura    (Playwright → CDP — existing)
             ├─ personal/remote    (Playwright → real Chrome CDP — existing, unchanged)
             └─ managed Oasis      (new: OasisBrowserSession — Oasis SDK, NO Playwright)
```

- New adapter file, e.g. `packages/daemon/src/browser-oasis.ts`; it implements only the
  methods `browser-control.ts` needs (not the full Playwright `PageLike` contract we use today).
- `managedEngine: "oasis"` is a **new opt-in engine value**; do not make it default until the
  parity corpus passes. Chromium (and Obscura) stay available as fallback during the trial.
- **Use the Oasis SDK** (not only CDP): it has `evaluate`, `waitForSelector`, `waitForScript`,
  `html`, `renderPng`, snapshot, etc. CDP-only would lose `Runtime.evaluate` and CSS waits, and
  creates new adaptation gaps. Some actions (select/drag) are CDP-only today — those become
  vendor asks or fallbacks (§3).
- Do **not** modify/vendor Oasis (evaluation-only licence). No fork.

---

## 1. Design cleanups first (no adaptation work)

These are things we should simply remove from the requirement, per the single-agent necessity
audit:

1. **Tabs** — remove `tabs`/`focus` (and per-tab `close` semantics) from the Design/skill; one
   active page per managed session. `open` = ensure session and load; `navigate` = load in the
   current page. If multi-page is ever needed, use separate `Oasis.launch` instances (verified
   concurrent); not required today.
2. **`wait.until=networkidle`** — remove from Design `wait` args and `browser-automation` skill
   example. Keep `selector`, `timeout`; `load` can be implemented over `evaluate`/events.
3. **SSRF** — **resolved in Oasis prealpha.8.** Managed launches attach
   `createOasisRequestPolicy` via the vendor `requestPolicy` hook (all requests/redirects/
   subresources/WebSockets) and keep Oasis's default-deny `allowPrivateNetwork`. The policy
   also checks resolved addresses. See `docs/oasis-browser.md`.
4. Wording: replace "managed Chromium tab" / Playwright-specific references in the tool
   description and skill with engine-neutral wording.

These are Design/changelog edits, not code risk.

---

## 2. The adapter items — how we handle each

### 2.1 Snapshot / refs / snapshotId

**Goal:** keep the existing `browser snapshot` response shape and the strict freshness model,
but source it from Oasis.

Steps:

1. Call `observeSpatialScene({ mode: "viewport" })` (SDK always returns `sketch` + `snapshot`).
2. Build our `elements` list from `snapshot.nodes`:
   - include interactive kinds: `LINK BUTTON INPUT TEXTAREA SELECT CHECKBOX RADIO SWITCH TAB
     MENUITEM` (optionally also actionable role nodes); apply the same 150-element cap;
   - `ref` = Oasis **`@eN` handle**; drop `data-eh-ref` tagging (and the `selector` field, or
     leave it only as a diagnostic); no DOM mutation any more;
   - `name` ← `node.name`, `text` ← `node.text`, `tag` ← `node.tag`, `role` ← `node.role`
     (fallback kind→role), `visible` ← `visibility === "visible" || "partially-clipped"`;
     also expose `visibility` and `occluded` (new, useful);
   - `inputType` ← `node.state.inputType`; `placeholder` ← state.placeholder; `required` ←
     state.required; `selectOptions` ← state.options; `checked` etc from state.
3. **`snapshotId` stays ours**: keep the per-tab monotonic counter. Store the Oasis
   `provenance.revisionToken` captured with that snapshot in a side map
   (`snapshotRevision`). Act must present the matching snapshotId (strict Design rule), then
   the adapter passes the stored revision + `@eN` to Oasis.
4. Handle mapping:
   - `click` → `clickHandle({handle, revision})`
   - `type` → `typeIntoHandle({handle, text, clear:true, revision})`
   - `select` → `selectOption` needs CDP (see §3) or fallback (§4)
   - `drag` → `Oasis.drag` needs CDP (see §3) or fallback (§4)
   - `screenshot` → `renderPng({handle, revision, padding})`; full page `renderPng({fullDocument:true})`
   - `press` → `pressKey`
   - `text` → `session.evaluate("document.body.innerText")` (or snapshot text)
5. Map Oasis refusal reasons back to our tool errors:
   `stale-revision`/`unknown-handle` → `stale_snapshot`/`stale_ref` style; `not-rendered` →
   own blocked/not-visible error; `unavailable` → stale (page changed). Keep our strict gate —
   do **not** rely on Oasis's stationary-BUTTON exception to bypass it.
6. Update `browser-automation` skill/prompt examples: `ref` is now an Oasis `@eN` handle; no
   CSS selectors; doc that the snapshot includes visibility/occlusion.

**Notes/gotchas:**
- Oasis `state.options` are label strings (not `{value,label}` pairs like our `selectOptions`).
  Form-card option values may need label-only mapping; check `selectOption({label})` usage.
- Oasis handles belong to one `(revision, aperture)`; never reuse a ref after a new snapshot
  without re-observing (our snapshotId gate already enforces this).
- We can optionally add `sketch` (SDL) to logs/result; don't send both snapshot JSON + SDL to the
  model by default (token cost). 

**Effort:** medium (one adapter + prompt/tests). No vendor prerequisite.

### 2.2 `wait.until=load`

- `session.open()` waits for load+settle (we measured 1.33 s on a page with a 1.2 s script).
- For explicit `wait until=load`: `session.waitForScript('document.readyState === "complete"',
  {timeoutMs})`.
- `wait until=selector`: `session.waitForSelector(selector, {timeoutMs})` (works via SDK; tested).
- `wait until=timeout`: `session.wait(ms)`.
- Remove networkidle (§1).
- No need for Playwright `waitForLoadState`.

**Effort:** small.

### 2.3 Form-card / payment metadata

Oasis node `state` has inputType/options/placeholder/checked/required/readonly/value but lacks
the HTML attributes our `deriveBrowserFormFields` / payment / OTP classification reads:
`autocomplete`, `nameAttr`, `accept`, `multiple`.

Handling (SDK path only — `evaluate` exists there):

```
const extra = await session.evaluate(`(() => [...document.querySelectorAll(
  'input,select,textarea'
)].map(e => ({name: e.getAttribute('name') ?? '', autocomplete: e.getAttribute('autocomplete') ?? '',
  accept: e.getAttribute('accept') ?? '', multiple: e.multiple === true, type: e.type})))()`);
```

Then merge by (tag, type, accessible name, document order) onto the Oasis snapshot elements.
Validate the merge on form-heavy pages. Re-run the payment/OTP guard tests after the change —
this is security-sensitive. If merge is unreliable or we later want all-CDP: ask vendor to add
those four fields to `SpatialSceneNodeState` (small, deterministic fix).

**Effort:** medium, security-sensitive. Fallback is acceptable for a pilot if the guard tests
show correct classification.

### 2.4 select / drag — SDK lacks them

- CDP has `Oasis.selectOption` and `Oasis.drag`; both verified working.
- SDK-only fallback for native `<select>`: click handle → `pressKey("ArrowDown")` → value
  `r→g` → `pressKey("Enter")` accepted (tested on a simple select). It is not as precise as
  selectOption (long lists/multi-select).
- No public SDK drag. Options: (a) ask vendor to expose the existing CDP implementations in
  `OasisSession` (small — they already exist); (b) for a pilot, drop `act.kind=drag` or use
  evaluate-dispatched pointer events (not authentic; test carefully); (c) use CDP-only but then
  no `evaluate` (§2.3) and no CSS waitForSelector.
- **Important architecture fact:** `Oasis.launch` (SDK) and `oasis serve` (CDP) are separate
  instances; we found no way to expose CDP for an SDK-launched session. So "SDK + CDP both at
  once for the same session" is not established. Until vendor adds SDK select/drag, the clean
  path is SDK-first with select-by-keyboard; defer drag.
- Also ask: if they add SDK `selectOption`/`drag`, they could just re-export their existing
  handlers and we're done.

**Vendor ask (small):** add `selectOption` and `drag` to `OasisSession` (existing CDP semantics),
or provide a way to obtain a CDP endpoint for an SDK session.

### 2.5 Minor items

- `evaluate` accepts a **string expression**; async Promise is awaited (tested). Build helper
  that JSON-escapes arguments; no function callbacks.
- `renderPng*` returns `Uint8Array` → write to `output/browser/...` ourselves; we already own
  the 5 MiB cap. `renderPng({handle, revision})`, `{fullDocument:true}` tested (bytes).
- `renderPng` includes padding/scale; our existing screenshot paths stay.
- `--experimental-vm-modules`: required for SDK-in-process on module-script pages. Options:
  start daemon with the flag; or spawn an Oasis worker child process with the flag. Prefer not to
  change daemon startup until the pilot. The `oasis serve` CLI sets it automatically, but that's
  the CDP-only path.
- Node ≥22.12; Linux not supported yet (macOS arm64 + Windows x64 only); evaluation licence —
  cannot bundle.
- `browser` download/screenshot/file caps/timeout/concurrency gates remain in our code.
- `setViewportSize` absent — not used by the browser tool; no action needed.
- `waitForScript`/`waitForSelector` need SDK — one more reason to use SDK-first.

---

## 3. Vendor ask checklist (non-SSRF)

Please consider these small parity items with the SSRF ask
(`oasis-ssrf-feature-request.md`):

1. **Request-policy/SSRF hook** — the big one; default private-network deny + policy API.
2. **`OasisSession.selectOption` / `OasisSession.drag`** — already exist in the CDP handlers;
   expose them on the Node session class.
3. **`SpatialSceneNodeState`: add `nameAttr`, `autocomplete`, `accept`, `multiple`** (or say we
   should read them how?). Needed for form/payment classification without DOM evaluation.
4. Optional: `setViewportSize` (not needed now); `proxy` launch option (SSRF alternative);
   a way to expose CDP for an SDK session.

If they only do (1), we can still adapt with keyboard-select + evaluate metadata + drop drag
for the pilot. If they don't do (1), we cannot satisfy §9.5g until an OS-level egress solution
or a Design risk change is chosen.

---

## 4. Fallback decision table

| Vendor answer | Our response |
|---|---|
| SSRF hook/guard: yes | full pilot; port adapter; run V-OUT corpus |
| SSRF: no, but proxy option yes | use local policy proxy; same adapter |
| SSRF: no otherwise | keep Chromium for browsing, or Owner-accepted Design relaxation (not recommended); Oasis not sole engine |
| SDK select/drag: yes | use them; drop keyboard/synthetic fallbacks |
| SDK select/drag: no | keyboard select fallback; drag deferred/removed for pilot |
| state fields: yes | simpler form classification |
| state fields: no | evaluate augmentation, rerun security tests |
| separate CDP endpoint for SDK: yes | could combine; simplifies missing SDK methods |
| Linux not supported | warnings/engine readiness only on supported OS |

---

## 5. Suggested sequence / go-no-go gates

1. **Design edits:** drop tabs + networkidle; reframe SSRF to an egress-outcome requirement;
   add "one active page per managed session"; record changelog. (Owner review.)
2. **Vendor message:** combined SSRF request + small SDK/state asks. (Draft ready.)
3. **Build `OasisBrowserSession`** behind the existing browser actions; SDK-first; snapshot
   conversion; action mapping; preserve `snapshotId`/strictness; implement wait/press/etc.
4. **Gates:** V-OUT-11…15 browser loop; form/card tests; download/file; block detection; 30 s
   cap; concurrency gate; run on real sites; then decide default engine.
5. **Only after pass:** remove Playwright for managed browsing; personal/remote stay on
   Playwright until a raw-CDP driver (or drop them); then maybe remove the dependency.
   `web_search` SERP + `web_extract` Obscura paths are separate ports and not part of the
   first spike.

**Bottom line:** yes, we can adapt — expected work is one adapter + prompt/tests; the only
hard dependency is an Oasis request-level SSRF capability. The rest is small enough to handle
ourselves, with vendor asks that are natural parity fixes for Oasis rather than special cases.

---

## Implementation status — 2026-12-23 (started)

Implemented:

- `packages/daemon/src/browser-oasis.ts` — Oasis readiness probe, SDK Page facade
  (`OasisBrowserPage`), spatial snapshot → browser-tool elements projection.
- `packages/daemon/src/browser-control.ts` — `managedEngine: "oasis"`:
  - `startManagedOasisSession` (per-account `browser-profiles/<id>/managed-oasis`, downloads dir);
  - snapshot now comes from `observeSpatialScene` for Oasis (ref = `@eN`, `sourceId`,
    `visibility`, `occluded`, `checked`, `selectOptions`, `inputType`, placeholder, required…);
  - Oasis act path: clickHandle / typeIntoHandle / keyboard-fallback select / (drag pending vendor);
  - Oasis apply_form path with sourceId re-resolution between field edits;
  - waits/text/screenshot/operations via the Page facade (SDK `waitForSelector`,
    `waitForScript`, `evaluate`, `renderPng` + our file write).
- `engine-auto.ts` — `oasisReady` readiness, `managedEngine: "oasis"`; `auto` now prefers Oasis
  when ready, then old Obscura → Chromium.
- Protocol schema — `managedEngine` / `effectiveManagedEngine` enums include `oasis`, added
  optional `oasisRuntime` / `oasisInstallHint` fields.
- Desktop UI — "Oasis" option in the managed engine dropdown; mobile dropdown also.
- Daemon launch — Tauri spawn and daemon `dev` script pass `--experimental-vm-modules`.
- Tests — `packages/daemon/test/browser-oasis.test.ts` (snapshot projection unit tests + live
  SDK test + live browser-tool navigate→snapshot→act test), `test:browser-oasis` script.

Verified manually (local test page):
- navigate → snapshot (4 elements) → click → snapshot/title update → screenshot 31,878 B → stop;
- type (input value Ada) → select Red→Green → checkbox checked → propose_form fields
  (text/select/checkbox) → apply_form filled 1 field → wait selector → text.

Pending / not done yet:
- ~~SSRF per-request guard~~ — **resolved 2026-12-24** with Oasis prealpha.8 `requestPolicy`;
  Design §9.5g now says managed launches attach `createOasisRequestPolicy` and retain the
  final-URL re-check.
- drag (no Oasis SDK method; `Oasis.drag` is CDP-only), form metadata augmentation
  (autocomplete/nameAttr/accept/multiple) — Oasis state lacks these; propose_form still works
  from accessible name/placeholder;
- remove Chromium/Obscura/Playwright (web_search SERP leg + web_extract Obscura backend still use
  old engines; packaging still expects playwright driver);
- Node-flag docs for every daemon launch path (Tauri + package dev script done); design changelog
  + verification IDs; wipe legacy engine tests/UX strings.

Notes:
- `probeOasisRuntime` requires `vm.SourceTextModule` (flag) and a supported platform
  (mac arm64 / win x64). Without flag `oasisReady` is false so auto falls back to old engines.
- Tests without the flag skip the live Oasis cases; run `pnpm --filter @envoyhome/daemon
  run test:browser-oasis` for the live suite.

### Round 2 status addendum

- Oasis now also backs the `web_search` **SERP browser leg**: `SerpBrowserEngine`/choice
  unions include `oasis`; `resolveSerpBrowserEngine` prefers oasis when ready; new
  `defaultOasisFetchHtml` (launch → open → short settle → html → close, timeout raced).
- `web_search.ts` fallback when no serp engine resolved now uses `"oasis"` as the nominal
  default (soft-fails if its probe is missing); protocol `serpBrowserEngine` /
  `effectiveSerpBrowserEngine` enums include oasis.
- Targeted test run: engine-auto + web-search-browser + playwright-serb + workflows + probe
  → 56 pass / 2 skip / 0 fail (without --experimental-vm-modules, so old readiness paths still
  pass).
- Remaining: Oasis `web_extract` backend, remove Obscura/Chromium/Playwright runtime,
  package staging/UI/i18n/UX strings, Design changelog/verification IDs.

### Round 3 status addendum (2026-12-23)

- Added `oasis` as a `web_extract` backend: `ExtractBackendChoice`/`EffectiveExtractBackend`
  include oasis; `auto` now prefers Oasis → Obscura → fetch. New `runOasisExtract` path in
  `web-extract.ts` (Oasis launch → open → html → htmlToReadableMarkdown; blocked/empty/timeout
  handling; `oasis_missing` soft-fail + auto→fetch fallback in research dig). Protocol
  `extractBackend`/`effectiveExtractBackend` enums updated.
- `dragByHandle` implemented in browser-oasis: uses the SDK session's internal page pointer
  dispatchers (the same primitives as CDP `Oasis.drag`). Verified on a drag/drop page:
  out text changed to `dropped`. `act kind=drag` uses it instead of `drag_unavailable`.
- Form metadata augmentation: `collectOasisFormExtras` (session.evaluate reading
  name/autocomplete/accept/multiple/placeholder) + `mergeOasisFormExtras` tag/type-ordered merge
  into snapshot elements. Verified: email + cc-number fields got nameAttr/autocomplete; hidden
  file input (display:none) now still appears (kept like old buildSnapshot behaviour).
- Tests: 81 pass / 2 skip / 0 fail for engine-auto + web-search-browser + playwright-serb +
  browser-control + browser-form; browser-oasis suite passes.
- Next: remove Chromium/Obscura/Playwright code paths, dependencies, UI/installers and legacy
  tests; Design changelog + verification IDs; clean old UX strings.

### Round 3 goal-round addendum (2026-12-23)

- Added regression coverage in `browser-oasis.test.ts`:
  - engine preference: auto resolves managed/SERP/extract to oasis when `oasisReady`;
  - web_extract dispatches `backend:"oasis"` via injected runner;
  - form extras merge (`nameAttr`/`autocomplete`/`accept`/`multiple`);
  - live SDK drag (pointer dispatch → drop handler fires).
- browser-oasis suite now 9/9 pass under `--experimental-vm-modules`.
- Legacy engine removal not started yet: `playwright` dynamic imports remain in
  browser-control (managed chromium/obscura + personal/remote) and web-search-browser (SERP
  chromium fallback); Obscura install/RPC/UI surfaces are untouched. Next round should
  remove the Chromium + Playwright fallback paths first (engine-auto simplification,
  browser-control managed branches, web-search-browser).

### Round 4 goal-round addendum (2026-12-23)

- **Managed browser is now Oasis-only**: `ManagedEngineChoice = auto|oasis`,
  `EffectiveManagedEngine = oasis`. `resolveManagedEngine` returns oasis when `oasisReady`,
  else null. Removed `startManagedObscuraSession`, the managed Chromium launch fallback,
  `stopObscura`, and old managed engine tags. `engine-auto.test.ts` + `browser-control.test.ts`
  + `obscura-stage-bc.test.ts` updated to Oasis-only expectations.
- `workflow-tools.ts` browser catalogue readiness now uses `browserPub.oasisRuntime === "ready"`
  (was `browserRuntime` Chromium).
- Desktop/mobile settings managed-engine dropdown now only offers Auto / Oasis; saving rejects
  old values (daemon setConfig already did).
- pageFactory test seam treats Oasis as ready (tests don't depend on real runtime).
- Targeted tests: engine-auto + browser-control + obscura-stage-bc + web-search-browser +
  web-search-workflows + web-search → 85 pass / 0 fail.
- Still legacy: SERP Chromium fallback + Obscura fallback, extract Obscura backend, playwright
  import for personal/remote, Obscura install/RPC UI, `browserRuntime`/`obscuraRuntime` public
  config fields, docs paragraphs, some tests.

### Round 5 goal-round addendum (2026-12-23)

- **SERP is now Oasis-only**: `SerpBrowserEngineChoice = auto|oasis`,
  `EffectiveSerpBrowserEngine = oasis`, `SerpBrowserEngine = oasis`. Removed the
  Chromium fetch implementation and Obscura branch from `web-search-browser.ts`;
  `resolveSerpBrowserEngine` returns oasis only when `oasisReady`.
- `web_search` readiness now probes Oasis (`oasisRuntime` / `oasisInstallHint` fields in
  its public config); `serpUnavailableReason`, doctor's SERP warning and browser-SERP probe
  default are Oasis-only.
- Desktop web_search settings: SERP dropdown offers Auto/Oasis only; extract dropdown gains
  Oasis; save mapping updated.
- engine-auto / web-search-browser / workflows / obscura-stage-bc / web-search tests were
  rewritten for the Oasis-only SERP semantics (old readiness overrides now set oasisReady
  where they mean "headless ready"). `needsChromiumInstallHint` now always false;
  `needsObscuraInstallHint` true only for the still-existing Obscura extract backend.
- Targeted tests: engine-auto + browser-control + web-search(+browser/workflows/probe) +
  obscura-stage-bc → 84 pass / 2 skip / 0 fail. (Older suites that assert old engine
  semantics remain to be deleted/updated.)
- Still legacy: extract Obscura backend, Playwright import for personal/remote, Obscura
  install/doctor/RPC/UI, residual browserRuntime/obscuraRuntime public config fields,
  docs/UX strings, Design changelog.

### Round 6 goal-round addendum (2026-12-23)

- **Removed Obscura from `web_extract`**: `ExtractBackendChoice = auto|fetch|oasis`,
  `EffectiveExtractBackend = fetch|oasis`, `WebExtractBackend = fetch|oasis`.
  `resolveExtractBackend` auto → oasis if ready else fetch. Removed the Obscura branch,
  `WebExtractObscuraRunner`/`obscuraRunner`/`obscuraExecFile`/`softFailMissingObscura`
  options, and Obscura-specific dig fallback. `runResearch` now accepts `oasisRunner`
  (tests) and only auto-falls-back on `oasis_missing`.
- Protocol extractBackend enums are now auto|fetch|oasis and fetch|oasis.
- Desktop/mobile settings: extract dropdown offers Auto/Oasis/Fetch (no Obscura); SERP
  dropdown only Auto/Oasis; load/save normalization rejects old values.
- Tests rewritten to Oasis extract (`web-extract-research.test.ts`), engine-auto extract
  expectation updates. Target run: 96 pass / 0 fail.
- Still legacy: Obscura install/doctor/RPC/UI, `obscuraRuntime`/`browserRuntime` public
  config fields, Playwright import for personal/remote, docs strings, Design changelog.

### Round 7 goal-round addendum (2026-12-23)

- Removed the last Playwright import from `web-search-browser.ts`: `probeBrowserRuntime` no
  longer imports Playwright; with Chromium no longer a SERP/managed engine it returns
  `{status:"missing", installHint}`. Legacy `browserInstallHint` / `resolveLocalPlaywrightCli`
  helpers remain (text-level cleanup later).
- Only remaining `import("playwright")` in src: `browser-control.ts` `connectCdpSession`
  (personal/remote real-Chrome profiles). That is the elevated-profile dependency still to
  address (needs a decision: raw-CDP port or dropping/keeping feature).
- Tests: browser-control + engine-auto + web-search + web-search-browser(+playwright) +
  workflows → 81 pass / 5 skip / 0 fail; daemon build passes.

### Round 8 goal-round addendum (2026-12-23)

- Removed the obsolete Obscura diagnostics from `web-search-probe.ts`
  (`obscuraBinary`, `obscuraHelpMs`, `obscuraHelpError`, the `--help` probe and
  `probeObscuraRuntime` import) — Obscura no longer participates in SERP or extract.
- daemon build passes.
- Remaining main blocker to deleting Playwright is the elevated `personal`/`remote`
  profiles (real-Chrome CDP via `connectOverCDP` in `browser-control.ts`). Options are a
  small raw-CDP page facade or a Design decision to retire those profiles. Not changed yet.

### Round 9 goal-round addendum (2026-12-23)

- Added `packages/daemon/src/browser-cdp.ts`: minimal raw Chrome DevTools Protocol driver for
  elevated personal/remote profiles (Node global WebSocket + fetch; Target.createTarget /
  attachToTarget flatten sessions; Page.navigate/screenshot; Runtime.evaluate; DOM.setFileInputFiles;
  locator click/fill/selectOption/dragTo; waits; keyboard). Replaces
  `pw.chromium.connectOverCDP` in browser-control. No Playwright runtime import remains in
  `packages/daemon/src`.
- Verified raw-CDP against real headless Chrome: new page → goto → title/innerText → fill →
  click → out text → evaluate → PNG screenshot.
  (`/tmp/cdp-raw-test.mjs` manual probe; not committed)
- Moved daemon `playwright` from dependencies → devDependencies (test-only). Removed the
  staging check requiring the Playwright driver in the packaged daemon, and `names.add("playwright")`
  in build-daemon staging.
- Target tests: 73 pass / 5 skip / 0 fail (browser-control, web-search-browser(+playwright),
  engine-auto, web-search); daemon build passes.
- Remaining: Playwright text references/install hints in web-search-browser/UI/docs,
  Obscura install/RPC/UI surfaces, browserRuntime/obscuraRuntime fields, Design changelog,
  remove Playwright devDependency after test rewrite if desired.

### Round 10 goal-round addendum (2026-12-23)

- Removed Playwright install-hint helpers from `web-search-browser.ts`:
  `resolveLocalPlaywrightCli`, shellQuote, FALLBACK_BROWSER_INSTALL_HINT and their path
  imports. `browserInstallHint()` now returns an Oasis hint; `probeBrowserRuntime` still
  returns missing (legacy config field).
- Deleted the obsolete `web-search-browser-playwright.test.ts`; `test:web-search-browser`
  script no longer runs it. Updated hint assertions in `web-search-browser.test.ts`.
- Targeted tests: 79 pass / 0 fail.
- Playwright is devDependency-only now; two test harnesses (`agent-scenarios.test.ts`,
  `obscura-real.test.ts`) still import it; they need rewrite/deletion before dropping the
  devDependency. Obscura install/RPC/UI + config fields remain.

### Round 11 goal-round addendum (2026-12-23)

- Removed the last managed-test Playwright use: retired the `useChromium:true` agent scenario
  (catalogue now uses the HTML fixture) and removed `chromiumFetchLocal` from
  `agent-scenarios.test.ts`.
- Removed Playwright from **daemon devDependencies** and **desktop devDependencies**.
  No package.json references Playwright now (pnpm-lock updated). Only leftover is two
  dynamic imports inside env-gated `packages/daemon/test/obscura-real.test.ts` (Obscura real
  tests, obsolete — delete with Obscura cleanup; they currently skip).
- Targeted tests after removal: 85 pass / 0 fail (browser-control, engine-auto,
  web-search-browser, web-search, workflows, obscura-stage-bc); builds pass.
- Remaining: delete/rewrite obscura-real.test + package script, Obscura install/RPC/UI
  surfaces, residual browserRuntime/obscuraRuntime public config fields, docs/UX strings,
  Design changelog.

### Round 12 goal-round addendum (2026-12-23)

- Deleted obsolete Obscura-only tests/helpers: obscura-real, obscura-browser-flow-real,
  obscura-stage-bc, obscura-parity-gate(+test), obscura-install, obscura-download tests and
  obscura-parity-gate.ts/obscura-test-helpers.ts.
- Removed `test:obscura-real` scripts (daemon + root); removed OBSCURA_PARITY_GATE import
  and assertions from engine-auto.test.ts.
- engine-auto tests pass after cleanup (20/20).
- Obscura source modules remain to delete: obscura-install/catalog/download/
  web-extract-obscura; daemon wiring, router RPCs, homePaths fields, web-search/browser-
  control public config fields, index exports, desktop/mobile UI panels.

### Round 13 goal-round addendum (2026-12-23)

- Removed Obscura probe wiring from `engine-auto` (`probeEngineReadiness` no longer calls
  `probeObscuraRuntime`; status is missing unless a test probe injects).
- `browser-control`: removed Obscura probe imports/fields (obscuraRuntime is missing, no
  install hint); removed `web-extract-obscura` dynamic imports in error paths.
- `web-search`: removed `probeObscuraRuntime` import, the install-status getter /
  `wireObscuraInstallStatus`, install wait loop and install-download error branch; public
  `obscuraRuntime` is "missing" / hint says Obscura is no longer used.
- `daemon.ts`: removed ObscuraInstallService startup, schedule warmup, shutdown cancel and
  returned field.
- Updated/deleted tests relying on `wireObscuraInstallStatus` and obscuraRuntime "ready".
- Targeted tests: 77 pass / 0 fail.
- Still to delete: modules `obscura-install.ts`, `obscura-catalog.ts`, `obscura-download.ts`,
  `web-extract-obscura.ts` (now only router RPCs, index exports, homePaths, protocol/UI
  strings reference them); remove router Obscura RPC cases + protocol methods + desktop/mobile
  panels; clean `browserRuntime`/`obscuraRuntime` fields and docs.

### Round 14 goal-round addendum (2026-12-23)

- Deleted the four Obscura source modules: `obscura-install.ts`, `obscura-catalog.ts`,
  `obscura-download.ts`, `web-extract-obscura.ts`.
- Removed Obscura install RPC cases from `router.ts`, Obscura exports from `index.ts`,
  and Obscura path fields from `home-paths.ts`.
- Fixed a stale readiness assertion in browser-oasis.test (`resolveManagedEngine("oasis", …)`
  returns null when oasisReady is false).
- Targeted tests: 83 pass / 3 skip / 0 fail; daemon build passes.
- Residual: protocol still declares Obscura install methods/config fields
  (getObscuraInstallStatus/installObscura/cancelObscuraInstall/setObscuraInstallPreference,
  obscuraRuntime fields + probe result fields), desktop/mobile Obscura UI panels, and
  browserRuntime/obscuraRuntime public config fields. Next: protocol + UI cleanup.

### Round 15 goal-round addendum (2026-12-23)

- Removed the four Obscura install RPC method schemas from `packages/protocol/src/methods.ts`
  (`home.getObscuraInstallStatus`, `home.installObscura`, `home.cancelObscuraInstall`,
  `home.setObscuraInstallPreference`) and the removed probe diagnostics fields
  (`obscuraBinary`, `obscuraHelpMs`, `obscuraHelpError`).
- Updated browser-control / web-search protocol enums to Oasis-only:
  managedEngine auto|oasis, effectiveManagedEngine oasis, serpBrowserEngine auto|oasis,
  effectiveSerpBrowserEngine oasis.
- Protocol + daemon builds pass.
- Still referencing removed RPCs: desktop `app.js` and mobile connections screen +
  mobile-client wrappers; Obscura UI panels remain. Also optional obscuraRuntime fields,
  browserRuntime legacy fields, docs/Design changelog.

### Round 16 goal-round addendum — completion check

- Confirmed: zero `playwright` imports in daemon src/test; zero playwright package.json deps;
  no Obscura source modules; no chromium/obscura browser launches in src (only a comment
  mentioning connectOverCDP left in browser-control).
- Builds pass (protocol + daemon); verification run: 86 tests, 83 pass, 0 fail, 3 skipped
  (browser-oasis, engine-auto, browser-control, web-search-browser, web-search, workflows).
- Remaining non-runtime cleanup before calling the whole objective finished: desktop
  `public/app.js` / `ui-dist` and mobile `connections_screen.dart` / mobile-client still
  call removed Obscura RPCs and render Obscura install UI; scripts/docs/i18n still mention
  Obscura/Chromium/Playwright; Design changelog not written.
- Goal left active for final UI/docs cleanup rather than claiming completion.

### Round 17 goal-round addendum (2026-12-23)

- Desktop web-search settings no longer call removed Obscura RPCs:
  `home.getObscuraInstallStatus` call removed; the Obscura install card is hidden
  (display:none); the install/cancel/not-now handlers are dead no-ops.
- Mobile: removed `getObscuraInstallStatus` polling call + install/cancel/preference
  calls; collapsed the three Obscura-install helper functions to no-op stubs; removed
  Obscura install-status methods from `mobile-client` HomeSession.
- Still left: desktop built `ui-dist/app.js` is stale, mobile may render now-disabled
  Obscura buttons (hidden via no-op handlers), docs/i18n strings, Design changelog,
  optional obscuraRuntime/browserRuntime fields.

### Post-completion cleanup + Windows/macOS packaging audit (2026-12-23)

- Removed remaining Obscura/Chromium/Playwright fields, strings, helpers and UI:
  EngineReadiness is `{oasisReady?}`; public configs no longer expose browserRuntime/
  obscuraRuntime; web-search/desktop/mobile i18n cleaned; mobile l10n regenerated.
- Deleted Obscura vendor/staging binaries and ignore paths; removed Obscura install RPC
  method declarations, router cases, protocol fields and UI.
- Packaging:
  - stage-desktop-bundle no longer stages Obscura; added Oasis presence checks for
    `@oasiswww/browser` + platform native package (macOS arm64 / Windows x64 only).
  - Tauri bundle resources no longer include resources/obscura; lib.rs no longer sets
    ENVOYHOME_OBSCURA_BUNDLE.
  - macOS signing scripts now match `oasis-*` native helpers (indexededb appliance,
    attachable head viewer, native-http helper) — previously only matched Obscura names.
  - Removed Playwright packaging/deps, desktop test:ux and fetch-obscura scripts.
  - Ran staging successfully: Oasis package + @oasiswww/browser-darwin-arm64 present.
- Verification: protocol/daemon build pass; desktop frontend bundle rebuilt; focused tests
  453 pass / 3 skip / 0 fail; live browser-oasis suite with --experimental-vm-modules 9/9.
- Residual: design_doc historical changelog/analysis paragraphs still mention old engines;
  bundled envoy-harness dependency still contains its own unused Playwright browser tools
  in dist-daemon/main.mjs (third-party, not loaded by EnvoyHome); mobile generated build
  artifacts etc contain third-party Chromium license mentions. No app/source/package or
  packaging dependency on Playwright/Chromium/Obscura remains.

### Oasis browser-tool coverage audit (2026-12-23)

- Added 4 live Oasis browser-tool tests in `browser-oasis.test.ts`: full interaction flow
  (status, freshness, type/press/select, waits, verify text+screenshot, screenshot, tabs/open/
  focus/close/stop), fresh-page drag, propose_form→apply_form with text/select/checkbox/file,
  and SDK download to downloadsDir.
- Live suite: 13 pass / 0 fail with --experimental-vm-modules; without flag 6 pass / 7 skip.
- Assessment + limitations recorded in `design_doc/analysis/oasis-browser-tool-coverage.md`.

### Oasis browser-tool hardening (2026-12-24)

- networkidle: in-page fetch/XHR + PerformanceObserver tracker, installed before act/press/
  apply_form; wait requires zero in-flight + 500 ms quiet (timeout still fails closed).
- Drag: standard draggable="true" elements are projected via their Oasis TEXT-node handle.
- Downloads: new browser action `downloads` (list; `downloadId` → capped text read; Oasis
  managed only); added to BrowserControlAction/BROWSER_ACTION_CHOICES.
- Select: DOM option value/label projected; selectByValue sets DOM selectedIndex by real
  value and dispatches input/change.
- Live Oasis suite 16 pass; affected non-live suite 79 pass / 10 skip; workflow-tools test
  10/10. Design §9.5g v1 actions + changelog updated.

### Oasis documentation pass (2026-12-24)

- New `docs/oasis-browser.md`: requirements, enablement, action reference (incl. downloads),
  limits (SSRF/single-page/networkidle/drag), packaging, Oasis upgrade checklist.
- Added Oasis sections + links to README.md and README.zh-CN.md, QuickStart.md,
  apps/desktop/README.md, scripts/README.md. QuickStart includes troubleshooting + Oasis
  test command. `pnpm run docs:lint` remains at its 184 pre-existing findings; none point
  at the new Oasis files.

### Volume II deep-dive + advanced feature adoption (2026-12-24)

- Read Volume II chapters scene/order/language/apertures/identity/gesture/protocol + support docs; recorded in `oasis-volume2.md`.
- Snapshot returns SDL sketch + scene metadata; new `find` and `scroll` actions; act includes Oasis diff text; screenshot ref uses surgical handle crop; click/type advanced options pass through.
- Live Oasis suite 17 pass; affected non-live tests 50 pass.

### Oasis apertures + pointer depth (2026-12-24)

- Snapshot exposes document/subtree/camera apertures (offscreen included for non-viewport); parse & validate mode/ref/camera.
- Added act kind=hover via resolveSceneHandle + pointer move; drag path/steps; scroll ref scroll-to-handle.
- Surgical screenshot crop supports grid overlay via resvg; click modifiers/button/ratio/offset + type keystrokes/submit already passed through.
- Live suite 19 pass; affected non-live 50 pass. Remaining CDP-only: W3C pen stroke/strokeBatch + Oasis's own grid encoder; selectOption semantics covered by DOM selectedIndex.
