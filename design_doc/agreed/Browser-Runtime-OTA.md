# Browser runtime OTA (envoy-harness + Oasis)

| Field | Value |
|-------|-------|
| **Status** | Accepted — implementation epic **OTA-H** (EnvoyHome + EnvoyCoder); EnvoyMesh channel deferred |
| **Owner** | Allen Peng |
| **Supersedes** | Installer-only harness/Oasis updates for **optional** Owner-driven runtime overlay |
| **Peers** | [`Oasis-via-Envoy-Harness.md`](Oasis-via-Envoy-Harness.md), [`envoy-harness`](../../envoy-harness), EnvoyCoder, future EnvoyMesh update service |
| **Normative parent** | [`EnvoyHome-Design.md`](../EnvoyHome-Design.md) — this doc is **agreed** detail; Design wins on conflict |

## Goal

Ship **prebuilt runtime packs** on **GitHub Releases** for `envoy-harness`. Installed **EnvoyHome** and **EnvoyCoder** apps:

1. **Discover** when a newer pack exists (background check + **manual “Check for updates”**).
2. Let the **Owner** **download, verify, and apply** an overlay runtime **without** reinstalling the full desktop app when compatible.
3. **Fail closed** — keep the bundled baseline if verify, compatibility, or Oasis probe fails.

**Non-goals (v1 OTA):** agent-initiated upgrade; `git clone` / `pnpm install` on the Owner machine; OTA of unrelated app binaries; replacing §9.5h Owner MCP; auto-upgrade without Owner confirm.

## Ownership

| Concern | Owner |
|---------|--------|
| `manifest.json` schema, `build-runtime-pack.mjs`, release CI, per-platform tarballs | **envoy-harness** repo |
| Pack layout, Oasis smoke on pack | **envoy-harness** |
| Coder: stage dir, harness subprocess `ENVOY_HARNESS_DIR`, apply + restart | **EnvoyCoder** |
| Home: runtime dir, daemon load hook, `home.*` RPCs, Doctor/Connections UI | **EnvoyHome** |
| Unified signing / enterprise mirror / mesh-wide channels | **EnvoyMesh** (later — same manifest shape) |
| §9.5g `browser`, form cards, ApprovalSink | **EnvoyHome** (unchanged) |

## Runtime pack (artifact)

**Channel id:** `envoy-harness-runtime` (future Mesh channels reuse `{ channelId, manifest }`).

**Per platform** (v1 ship targets match Oasis): `darwin-arm64`, `win32-x64` (add `win32-arm64` when product ships).

**Archive:** `harness-runtime-<platform>-<arch>.tar.zst` (or `.tar.gz` if tooling constraint).

**Layout inside archive** (runtime API version **1**) — **same runnable tree as EnvoyCoder `packHarnessForInstaller`** (flat pack root, not a nested `harness/` folder):

```text
manifest.json          # per-artifact slice + channel metadata
package.json           # production deps only (registry + Oasis)
dist/                  # built @envoymesh/envoy-harness
skills/                # harness SKILL.md playbooks (Oasis + webdev)
bin/envoy-harness.mjs    # subprocess launcher
node_modules/
  @oasiswww/browser/
  @oasiswww/playwright/
  playwright-core/
  @oasiswww/browser-<platform>-<arch>/
  @envoymesh/envoy-process/   # vendored workspace dep
```

**Coder** sets `ENVOYDEV_BROWSER_RUNTIME_PACK` to the extracted pack root (`package.json` at root). **Home** sets `ENVOYHOME_BROWSER_RUNTIME_DIR` to the same shape so `harness-oasis-bridge` resolves `@oasiswww/*` from `packRoot` / `packRoot/node_modules`.

**Home variant** (target): daemon resolves Oasis + harness **from active runtime root** (`ENVOYHOME_BROWSER_RUNTIME_DIR` or `stateDir/browser-runtime/active` symlink). Until external load ships, **interim** OTA may update only `node_modules/@oasiswww/*` + `skills-harness/` beside bundled `main.mjs` when `runtimeApiVersion` and `minEnvoyHome` allow (**Oasis-only delta** — see phases).

## Manifest (release index)

Published at:

- **GitHub Release** asset: `manifest.json` (all platforms), plus per-platform archives.
- **Optional stable URL:** `https://github.com/<org>/envoy-harness/releases/latest/download/manifest.json` (redirects to latest).

Schema file: [`envoy-harness-runtime-manifest.schema.json`](envoy-harness-runtime-manifest.schema.json).

Required fields (summary):

| Field | Purpose |
|-------|---------|
| `schemaVersion` | Manifest wrapper version (`1`) |
| `channelId` | `envoy-harness-runtime` |
| `runtimeApiVersion` | Pack **layout** version (`1`) |
| `harnessCommit` | Full 40-char SHA (primary identity) |
| `harnessVersion` | Semver from harness `package.json` (display) |
| `releasedAt` | ISO-8601 |
| `oasis` | Map of `@oasiswww/*` versions in pack |
| `artifacts[]` | `{ platform, arch, fileName, sha256, sizeBytes, url? }` |
| `minEnvoyHome` | Min desktop app semver for **full** pack apply |
| `minEnvoyDev` | Min EnvoyCoder app semver |
| `minEnvoyMesh` | Optional; reserved |
| `notesUrl` | Release notes link |

Hosts compare **`harnessCommit`** (and semver gates) to **active** runtime metadata.

**Active metadata (installed):**

- **EnvoyHome:** `dist-daemon/harness-oasis-build-info.json` (bundled) + `stateDir/browser-runtime/active.json` after OTA (records `harnessCommit`, `runtimeApiVersion`, `appliedAt`, `previousCommit`, `packRoot` under `browser-runtime/active/pack`).
- **EnvoyCoder:** bundled `envoy-harness/build-info.json` + same pattern under application support.

## Discovery

| Trigger | Behavior |
|---------|----------|
| **Startup / daily** | Fetch latest manifest (HTTPS only); if `harnessCommit` ≠ active and semver OK → set `updateAvailable` (no download). |
| **Manual** | Settings → **Browser runtime** or Doctor → **Check for updates** → same fetch, show result immediately. |
| **Offline** | Skip fetch; bundled runtime remains active. |

Env vars (maintainers / QA):

- `ENVOYHOME_RUNTIME_OTA_URL` — override manifest URL.
- `ENVOYHOME_RUNTIME_OTA=0` — disable checks and apply.

## Apply (Owner confirm)

1. **Compatibility:** `minEnvoyHome` / `minEnvoyDev` ≤ app version; `runtimeApiVersion` supported by host.
2. **Download** artifact to `stateDir/browser-runtime/staging/<commit>/`.
3. **Verify** `sha256`; optional signature later (Mesh).
4. **Extract**; re-verify nested `manifest.json` matches top-level `harnessCommit`.
5. **Probe:** run Oasis smoke (open `about:blank` or harness `oasis-runtime` probe) **before** flip.
6. **Activate:** atomic rename / symlink `active` → staging; write `active.json`.
7. **Restart:** Coder → harness child; Home → daemon restart (Tauri + service).
8. **Rollback:** keep `browser-runtime/previous/`; Doctor **Revert to bundled / previous** if probe fails or Owner requests.

**Fail closed:** any step failure leaves **prior active** runtime; UI shows error + Doctor code.

## EnvoyHome-specific loading (normative target)

1. **`initHarnessOasisEnv`** resolves SDK path: `activeRuntime/node_modules/@oasiswww/browser` when OTA active, else bundled `dist-daemon/node_modules`.
2. **Harness tool implementation** stays in bundled `main.mjs` (stable on Windows installers). OTA overlay updates **Oasis `node_modules`**, optional harness `dist` beside the bundle, and **`skills-harness`** via `harness-runtime-overlay.ts` — full external harness load is deferred until Windows CI verifies `node_modules` materialization.
3. **`skills-harness`:** read from active runtime `skills/` when present (overlay → `skills-harness/`); else bundled `dist-daemon/skills-harness`.
4. **RPCs (additive, Owner-scope):**
   - `home.getBrowserRuntimeStatus` → `{ bundled, active, updateAvailable?, latest?, checkError? }`
   - `home.checkBrowserRuntimeUpdate` → force fetch
   - `home.applyBrowserRuntimeUpdate` → `{ commit }` → async job + `home.getBrowserRuntimeApplyProgress`
   - `home.revertBrowserRuntime` → previous or bundled

No `protocolApiVersion` bump until wire ships; UI may call HTTP hatch endpoints first if needed for desktop shell.

## EnvoyCoder-specific loading

1. Packaged app records bundled `harnessCommit` in `build-info.json`.
2. Launcher prefers `Application Support/EnvoyDev/browser-runtime/active/harness` when `active.json` exists and probe OK.
3. Settings → Agents or Safety: **Browser runtime** card (parity with Home).
4. Same manifest / verify / apply / rollback semantics.

## envoy-harness release pipeline

**Script:** `scripts/build-runtime-pack.mjs` (harness repo).

**CI:** on tag `runtime-v*` or manual `workflow_dispatch`:

- matrix: `macos-14` (arm64), `windows-latest` (x64)
- `pnpm install` → `pnpm run build` → stage layout → hash → upload assets + `manifest.json`

**Human:** edit release notes; link from manifest `notesUrl`.

## EnvoyMesh (future)

- Replace raw GitHub URL with `mesh.update.check({ channelId })` returning the **same manifest JSON**.
- Code signing + enterprise mirror; hosts keep local verify/apply/rollback.
- **Do not** fork manifest shape — add `signature` / `mirrorUrl` fields in `schemaVersion` 2.

## Phases (implementation)

| Phase | ID | Scope | Host |
|-------|-----|--------|------|
| **A** | OTA-H0 | Manifest schema + `build-runtime-pack.mjs` + GitHub Release workflow + smoke | harness |
| **B** | OTA-H1 | Shared `scripts/lib/browser-runtime-ota.mjs` (fetch, compare, verify sha); Coder download/apply/restart + UI + manual check | Coder + Home lib |
| **C** | OTA-H2 | Home external runtime resolution (harness dist + oasis from active dir); daemon restart; RPCs | EnvoyHome |
| **D** | OTA-H3 | Home desktop/mobile UI; Doctor issues; background check | EnvoyHome |
| **E** | OTA-H4 | Interim **Oasis-only delta** OTA (optional): update `@oasiswww/*` + natives when embedded harness unchanged | EnvoyHome |
| **F** | OTA-M1 | EnvoyMesh update channel (defer) | Mesh |

Ship order: **A → B (Coder first) → C → D**; **E** only if needed before C completes.

## Verification

| ID | Scope |
|----|--------|
| V-OASIS-OTA-1 | Harness CI produces manifest + artifact; sha256 matches; Oasis probe passes on pack |
| V-OASIS-OTA-2 | Coder: check detects newer commit; apply + restart; harness subprocess uses active dir |
| V-OASIS-OTA-3 | Coder: verify failure / wrong sha → no activate; bundled still works |
| V-OASIS-OTA-4 | Coder: manual check RPC/UI matches background check |
| V-OASIS-OTA-5 | Home: `getBrowserRuntimeStatus` reports bundled vs active |
| V-OASIS-OTA-6 | Home: apply + daemon restart; Oasis ready; browser tool smoke |
| V-OASIS-OTA-7 | Home: revert to bundled/previous; Doctor shows active commit |
| V-OASIS-OTA-8 | Privacy / offline: OTA disabled or fetch fail does not break browser |
| V-OASIS-OTA-9 | Owner-only apply; agent cannot call apply RPC |

## Security

- HTTPS only for manifest and artifacts; pin GitHub release URLs or allow Owner override URL (enterprise).
- Remote manifest SSRF rules same family as `http_fetch` if URL is Owner-configurable.
- stdio MCP unchanged; runtime OTA is **not** MCP.
- Agent **must not** invoke apply; Owner scope only.

## References

- Home packaging: `apps/desktop/scripts/build-daemon.mjs`, `scripts/stage-desktop-bundle.mjs` (`harness-oasis-build-info.json`)
- Shared lib: `scripts/lib/browser-runtime-ota.mjs`
- Coder: `docs/upgrading.md`, `scripts/stage-desktop-bundle.mjs`, `apps/desktop/src/daemon/launch.ts`
- Harness: `scripts/build-runtime-pack.mjs`