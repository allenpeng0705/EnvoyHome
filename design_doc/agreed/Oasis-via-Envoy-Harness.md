# Oasis via Envoy Harness — maintenance contract

| Field | Value |
|-------|-------|
| **Status** | Accepted (implementation in progress) |
| **Owner** | Allen Peng |
| **Supersedes** | Per-repo `@oasiswww/*` pins on `@envoyhome/daemon` |
| **Peers** | [`envoy-harness`](../../envoy-harness) (Oasis owner), EnvoyCoder (reference packaging) |

## Goal

When Oasis ships a new prealpha, maintainers update **`envoy-harness` only**. EnvoyHome, EnvoyCoder, and other hosts **bump `scripts/envoy-harness.pin`** (full commit SHA), reinstall, and run host-specific integration gates — they do **not** edit `@oasiswww/browser` or `@oasiswww/playwright` in product `package.json` files.

## Ownership

| Concern | Owner |
|---------|--------|
| `@oasiswww/browser` / `@oasiswww/playwright` pins, native platform packages | `envoy-harness` |
| Runtime (`loadOasisRuntime`), SSRF `createOasisRequestPolicy`, session managers | `envoy-harness` |
| Agent tools: `oasis_native`, `oasis_*`, Playwright-compat `browser_*`, optional `mcp__oasis__*` | `envoy-harness` |
| Oasis / browser skills (e.g. `oasis-browser`) | `envoy-harness` (Home may keep **household-only** skill addenda) |
| Household §9.5g **`browser`** tool (observe/act/verify), form cards §9.5g.3, ApprovalSink | EnvoyHome |
| `web_search` / `web_extract` orchestration (ranking, citations, timing) | EnvoyHome |
| Settings / doctor readiness surfaced to Owner | EnvoyHome |

## EnvoyHome integration (in-process harness)

EnvoyHome embeds `@envoymesh/envoy-harness` as a **library** (parent `Agent`), not a separate subprocess (EnvoyCoder pattern). Oasis still comes from harness:

1. **Boot:** `initHarnessOasisEnv(stateDir)` sets `ENVOY_OASIS_AUTH_DIR` (under state dir), and calls `configureOasisTools()` from harness when browser is enabled.
2. **SDK load:** `loadOasisBrowserSdk()` resolves `@oasiswww/browser` via the **linked harness package** (pnpm transitive install), not a direct daemon dependency. `packages/daemon/tsconfig.json` maps `@oasiswww/browser` types to that harness install for `tsc` only.
3. **Packaging:** `build-daemon.mjs --package` materializes `@oasiswww/*` from harness’s dependency tree beside the bundle (same as EnvoyCoder staging).
4. **Upgrade:** `pnpm harness:update` (or `pnpm harness:update --latest`) writes `scripts/envoy-harness.pin`, checks out `../envoy-harness`, reinstalls, runs daemon build + Oasis integration tests.
5. **Desktop packaging (macOS / Windows):** `scripts/build-desktop.sh` / `build-desktop.ps1` default `ENVOYHOME_HARNESS_UPDATE=latest` before staging — newest `envoy-harness` `main`, Oasis from harness lockfile, `materializeHarnessOasisPackages` copies `@oasiswww/*` + platform native pkg, fail-closed `oasisRuntimeProblemInDaemonBundle`. Set `ENVOYHOME_HARNESS_UPDATE=0` to ship the committed pin only. `ENVOYHOME_OASIS_UPDATE` is removed (deprecated).

Env alignment with EnvoyCoder (when browser enabled):

- `ENVOY_OASIS_MCP=1` (Owner toggle can set `0`)
- `ENVOY_OASIS_MCP_DEFERRED=1` when MCP tools are on
- `ENVOY_OASIS_AUTH_DIR` under home state directory (`<stateDir>/oasis-auth`; EnvoyCoder uses `<stateDir>/agents/envoy-harness/oasis-auth` because harness runs as a child process)

EnvoyCoder launches **envoy-harness over ACP** — Oasis tools/skills live in that subprocess catalog. EnvoyHome **embeds** `@envoymesh/envoy-harness` in-process and re-exposes harness `oasis_*` / `browser_*` on the parent Agent wire after Home ApprovalSink; §9.5g **`browser`** + form cards stay household chokepoints.

## Phases

### Phase A — Maintenance contract (this slice)

- Remove direct `@oasiswww/browser` from `@envoyhome/daemon`.
- Bridge module + daemon init + packaged Oasis copy from harness.
- Replace `pnpm oasis:update` with **`pnpm harness:update`**.
- Keep normative wire tool name **`browser`**; implementation loads SDK through harness resolution.

### Phase B — Tool catalog (shipped)

- When browser is enabled and Oasis is ready, parent turns expose harness `oasis_*` / `browser_*` (+ optional `mcp__oasis__*`) on the native catalog.
- Execution: `runHarnessBrowserTool` after Home ApprovalSink / privacy; same `dispatchTool` path as other workflow tools.
- Home `browser` remains for form cards (`propose_form`) and legacy §9.5g actions. Set `ENVOYHOME_HARNESS_BROWSER_PACK=0` to hide harness names on the wire.

### Phase D — Harness skills beside the daemon (shipped)

- At `build-daemon.mjs --package`, copy `envoy-harness/packages/envoy-harness/skills/` → `dist-daemon/skills-harness/` (read-only; `manifest.json` records harness commit).
- Household-adapted samples remain `skills-samples/` in EnvoyHome git.
- Owners discover packs via `home.listBundledSkills`; install with `home.installSkill` `source: "bundled"` and `ref` `sample:<id>` or `harness:<id>`. Desktop Settings → Skills and mobile Skills screen call these RPCs. **Verify** still required (V-SKILL-1); no auto-enable.

### Phase C — Shrink daemon browser stack (shipped)

- **`browser-home-surface.ts`** — `HOME_BROWSER_ONLY_ACTIONS` (`propose_form`, `apply_form`, `propose_handoff`); child read-only harness tool allow-list.
- Parent standing inject + shortened Home **`browser`** catalogue blurb when harness pack is on; generic browsing steered to `oasis_native` / `browser_*`.
- **`task` / `spawn_helper` children** inherit read-only harness web tools when pack is on (`ENVOYHOME_CHILD_OASIS_RESEARCH`, default on); child `oasis_native` actions limited to observe/find/open/status/launch under `restricted` policy.
- Home **`browser-control.ts`** remains for §9.5g household surface (forms, SSRF, approvals); live Oasis e2e regression stays on integration gates; generic Playwright-compat execution is harness-owned.

## Verification

| ID | Scope |
|----|--------|
| V-OASIS-H-1 | Daemon has no direct `@oasiswww/*` dependency; SDK resolves via harness |
| V-OASIS-H-2 | Packaged desktop bundle includes `@oasiswww/browser` + platform native package |
| V-OASIS-H-3 | `pnpm harness:update` bumps pin only; docs point maintainers to harness for Oasis versions |
| V-OASIS-H-4 | Parent catalog includes harness `oasis_native` / `browser_*` when browser+Oasis ready; `runHarnessBrowserTool` after ApprovalSink |
| V-OASIS-H-5 | Task children get read-only harness web allow-list when pack on; Home `browser` and form actions stay parent-only |
| V-OASIS-H-6 | Packaged daemon ships `skills-harness/` synced from pinned harness; `home.listBundledSkills` + `installSkill` `bundled` (verify gate unchanged) |
| V-OUT-11…27 | Unchanged — Home-owned `browser` + form cards |

### Phase E — Browser runtime OTA (shipped — verify on first `runtime-v*` tag)

Optional **Owner-driven** overlay: GitHub Release packs (harness + Oasis) discovered and applied without full app reinstall when compatible. **OTA-H2** external harness load + Home/EnvoyDev RPC/UI; see [`Browser-Runtime-OTA.md`](Browser-Runtime-OTA.md) and **V-OASIS-OTA-1…9** (Home integration tests green; GitHub E2E after first release).

## References

- EnvoyCoder: `docs/upgrading.md`, `apps/desktop/src/daemon/launch.ts`, `scripts/lib/harness-pin.mjs`
- Harness: `registerDomainBuiltinTools`, `loadOasisRuntime`, `configureOasisTools`
- Design §9.5g (browser), §9.5g.3 (form cards)