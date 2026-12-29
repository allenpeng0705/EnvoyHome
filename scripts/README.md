# Packaging scripts

How to cut desktop installers. Run each desktop script **on that OS** from the
EnvoyHome checkout root after `pnpm install`.

## Desktop product version

Source of truth is the one-line root **`VERSION`** file (same idea as EnvoyCoder
and EnvoyMesh). Do **not** hand-edit `package.json` / Tauri / Cargo versions for
a release — bump `VERSION` and sync:

```bash
pnpm version:desktop -- 0.2.0    # writes VERSION, then syncs all desktop targets
pnpm version:desktop             # re-sync from the current VERSION file
pnpm version:desktop:check       # fail if anything drifted (also run by ./scripts/ci.sh)
```

`scripts/sync-desktop-version.mjs` writes the number into:

| File | Why |
|------|-----|
| `VERSION` | source of truth |
| `package.json` | release artifact names (`envoyhome-desktop-{ver}-…`) |
| `apps/desktop/package.json` | desktop package |
| `apps/desktop/src-tauri/tauri.conf.json` | Tauri / installer metadata |
| `apps/desktop/src-tauri/Cargo.toml` | Rust crate version |
| `apps/desktop/src-tauri/Cargo.lock` | `envoyhome` package entry |
| `packages/daemon/src/product-version.ts` | daemon `home.hello` / MCP clientInfo |

Mobile is separate: bump `apps/mobile/pubspec.yaml` on its own.

Locale catalogs (desktop `public/i18n/*.js` + mobile `lib/l10n/app_*.arb`) must
cover every English key — `pnpm i18n:check` (also run by `./scripts/ci.sh` and
GitHub Actions). Maintainer bulk apply: `node scripts/i18n-apply-translations.mjs`
(not CI — review the diff, then re-run `pnpm i18n:check`).

Installer builds call `sync-desktop-version.mjs` first so the DMG/EXE name and
the app metadata stay on the same number.

## Desktop installers

**Entry points only:** `./scripts/build-desktop.sh` (macOS/Linux) and
`.\scripts\build-desktop.ps1` (Windows). They call the other scripts for you:
peers (local first, then git) → stage → Tauri → publish (macOS also signs/notarizes).

Prefer sibling **`../EnvoyMesh`** + **`../envoy-harness`** beside EnvoyHome
(`link:` `@envoymesh/*` — not on npm). Missing peers are fetched automatically.

```bash
pnpm install   # R9: unset CI
./scripts/build-desktop.sh macos          # DMG
# Windows: .\scripts\build-desktop.ps1    # EXE
# Optional private clone base: ENVOYHOME_PEERS_GIT_BASE=git@github.com:YOUR_ORG
```

| OS | Command | Output (repo-root **`release/`**) |
|----|---------|-------------------------------------|
| macOS | `./scripts/build-desktop.sh macos` | `envoyhome-desktop-{ver}-macos-{arch}.dmg` + stable `envoyhome-desktop.dmg` |
| Linux | `./scripts/build-desktop.sh linux` | `.deb` + `.AppImage` |
| Windows | `.\scripts\build-desktop.ps1` | `envoyhome-desktop-{ver}-windows-{arch}-setup.exe` + stable `envoyhome-desktop.exe` |

Override the output folder with `OUT_DIR=…` (relative → under repo root, or absolute).

Manual peers (optional): `pnpm peers:fetch` / `pnpm peers:check`.

### Harness pin

Edit `scripts/envoy-harness.pin` (full 40-char sha) to bump the harness shipped
inside the daemon. Overrides: `ENVOY_HARNESS_DIR`, `ENVOY_HARNESS_COMMIT`,
`ENVOYHOME_HARNESS_FORCE_PIN=1` (re-sync `../envoy-harness` to the pin even when HEAD matches).

Packaging **updates `../envoy-harness` in place** (`git fetch` + `checkout -B main`) when
possible so your normal clone keeps `origin/main` tracking. The old **delete + `git init`**
path runs only when in-place sync fails, or when `ENVOYHOME_HARNESS_DESTROY_SIBLING=1`.
For day-to-day harness development beside EnvoyHome, use a separate tree via
`ENVOY_HARNESS_DIR` so desktop builds never touch your working branch.

Bump checklist (the pin is the *only* ship handle — `@envoymesh/envoy-harness`
is not on npm; package `version` is informational only):

1. Build the target commit from a clean checkout: `pnpm install` then
   `node scripts/build-workspace.mjs --until @envoymesh/envoy-harness` at the harness
   root (full `pnpm run build` is for harness releases; desktop embed only needs the
   core package graph). `pnpm -r build` mis-orders packages on a clean checkout.
   Use a **plain** `pnpm install`, never `--frozen-lockfile`: pnpm 10 records the
   three `@envoymesh/*` sibling overrides in the harness lockfile as absolute
   `file:/…` paths, so frozen mode only passes on the machine that generated that
   lockfile (verified by regenerating it in a clean clone at another path).
2. `pnpm -C packages/daemon lint` plus `test/parent-agent.test.ts`,
   `test/harness-subagents.test.ts`, and `test/harness-contract.test.ts`.
   The contract test guards the two things that have broken silently: `Session`'s
   required methods, and Home's explicit tool surface. `Agent` registers into any
   registry it is given (`wait_inbox`, `todo_write`, and — with a mesh submitter —
   `workflow` plus the `spawn_agent` alias family), so Home snapshots its own
   tools before construction and keeps only `HARNESS_ALLOWED_AUTO_TOOLS`.
3. Look at upstream failures that touch the API Home uses. The sibling suite is
   not an EnvoyHome release gate, but a red area must be understood, not assumed.
4. Write the full 40-char sha into `scripts/envoy-harness.pin`. For a release
   build when `../envoy-harness` already exists at another commit, set
   `ENVOYHOME_HARNESS_FORCE_PIN=1` so stage replaces the sibling with the pin
   (otherwise stage warns and embeds whatever is on disk).

Pinned revision `aa649bd8` (**envoy-harness 0.3.0**, 2026-12-13 — bugfix /
credential-deny / resume-permissions): daemon typecheck + `harness-contract` /
`harness-subagents` / `parent-agent` green against the linked sibling. Win/mac
packagers unchanged — `build-desktop.sh` / `build-desktop.ps1` still fetch-peers
→ peers-check → `stage-desktop-bundle.mjs` (which reads this pin).

### Oasis browser runtime (via envoy-harness)

The managed `browser` tool and harness `oasis_*` / `browser_*` tools run on **Oasis**
(`@oasiswww/*` pins live in **`envoy-harness` only** — not in `@envoyhome/daemon`).
Chromium, Obscura, and Playwright are not part of the desktop package. Oasis supports
**macOS arm64** and **Windows x64 / arm64** (see `scripts/lib/oasis-runtime.mjs`).

- `pnpm install` links `@envoymesh/envoy-harness`; Oasis transitive deps resolve from that checkout.
- `apps/desktop/scripts/build-daemon.mjs --package` materializes `@oasiswww/*` beside the staged daemon and copies **`skills-harness/`** from the pinned harness tree (household **`skills-samples/`** from EnvoyHome git).
- `scripts/stage-desktop-bundle.mjs` checks out `scripts/envoy-harness.pin` (or `ENVOYHOME_HARNESS_UPDATE=latest`), runs `daemon:package`, then `checkStagedOasis()`, `checkStagedSkills()`, and `checkStagedHarnessSkills()` (manifest `harnessCommit` must match the packaging pin).
- The Tauri launcher passes `--experimental-vm-modules` and sets `ENVOYHOME_DAEMON_BUNDLE_DIR` so bundled skills resolve beside `main.mjs`.
- macOS signing scripts include `.node` and `oasis-*` native helpers.
- Linux desktop staging is not supported by the Oasis native runtime.

To bump Oasis **and** harness browser tools, run **`pnpm harness:update`** (or
`pnpm harness:update --latest` / a full SHA). Commit `scripts/envoy-harness.pin`, then rebuild
the desktop installer. **`pnpm oasis:update`** is deprecated (exits with instructions).

Release packaging defaults: **`ENVOYHOME_HARNESS_UPDATE=latest`** in `build-desktop.sh` /
`build-desktop.ps1` (use `=0` to ship the committed pin only). **`ENVOYHOME_OASIS_UPDATE`**
is removed — use `ENVOYHOME_HARNESS_UPDATE` instead.

See `design_doc/agreed/Oasis-via-Envoy-Harness.md` and `docs/oasis-browser.md`.

### Browser runtime OTA (planned — epic OTA-H)

Owner-driven overlay updates from **GitHub Releases** of prebuilt harness + Oasis packs (no `git clone` on the Owner machine). Spec: `design_doc/agreed/Browser-Runtime-OTA.md`. Shared fetch/compare: `scripts/lib/browser-runtime-ota.mjs` (`node --test scripts/test/browser-runtime-ota.test.mjs`). Harness builds packs: `../envoy-harness/scripts/build-runtime-pack.mjs`. **Ship order:** harness CI → EnvoyCoder apply → EnvoyHome external runtime + `home.*` RPCs.

Smoke (optional network): `node scripts/smoke-browser-runtime-github.mjs` (exits 0 when no GitHub release yet).

### Push credentials (optional for packaging)

Put `push-config.json`, `AuthKey_*.p8`, and `serviceAccountKey.json` at the
**repo root** (or `~/.envoyhome`) before packaging. They are staged into
`resources/push/`. Default `REQUIRE_PUSH_CREDENTIALS=1` fails if a config is
present but secrets are missing; set `REQUIRE_PUSH_CREDENTIALS=0` to package
without push. No config → packages without push.

### macOS signing / notarization (required for DMG)

Release DMGs are always Developer ID–signed and notarized (Gatekeeper on more
Macs). Same pipeline as **../EnvoyMesh** and **../EnvoyCoder** (EnvoyDev):

1. Copy `sign-macos-release.env.example` → `sign-macos-release.env` (gitignored).
2. Fill the four Apple exports (reuse Mesh/Coder values when the same team).
3. `./scripts/build-desktop.sh macos` — signs nested Mach-O inside
   `EnvoyHome.app` (pre-Tauri staged sign is off by default), packages the DMG,
   notarizes when Apple accepts the ticket.

Operator guide: [`../EnvoyMesh/docs/macos-mirror-signing.md`](../../EnvoyMesh/docs/macos-mirror-signing.md).
Missing credentials abort the build; unsigned release DMGs are not supported.

After deferred codesign, packaging uses `scripts/package-macos-dmg.sh` (not
`tauri bundle --bundles dmg`) so Developer ID is preserved, then `notarytool`
+ staple. `sign-macos-app-bundle.sh` follows the EnvoyMesh pattern (timestamp
retry + optional `--timestamp=none`, then a second pass for secure timestamps),
uses explicit `timestamp.apple.com/ts01`, and verifies the whole tree before
DMG/notarize; `build-desktop.sh` retries sign/notarize
(see optional vars in `sign-macos-release.env.example`). Notarization logs print
automatically on **Apple reject** failures. If `notarytool` dies with
`connectTimeout` / `deadlineExceeded` / `abortedUpload`, signing is usually fine —
the DMG upload to Apple’s S3 timed out (large DMG, VPN, or flaky route). Retry:
`NOTARY_S3_ACCELERATION=0`, longer `NOTARY_RETRY_SLEEP=180`, wired network, or
`bash scripts/package-macos-dmg.sh` on the existing signed `.app` without a full rebuild.
To re-sign an existing `.app` only: `source
scripts/sign-macos-release.env` then `bash scripts/sign-macos-app-bundle.sh
apps/desktop/…/EnvoyHome.app` and `bash scripts/package-macos-dmg.sh` that path.
Windows: `build-desktop.ps1` retries peers-check and Tauri build once on flake.
Windows EXE must be built on a Windows host with
`.\scripts\build-desktop.ps1`.

## Agent scenario tests

Prompt catalogue under [`tests/agent-scenarios/`](../tests/agent-scenarios/) (Schedule + General packs).

| Gate | Command |
|------|---------|
| **V-AGENT-SCENARIO-1** (CI) | `pnpm agent:scenarios` |
| **V-AGENT-SCENARIO-2** (optional live LLM) | `pnpm agent:eval` — real model via **`~/.envoyhome`** (starts daemon if needed; reuses desktop if up) |

Live eval is **not** part of `./scripts/ci.sh`. New LLM-direct pack: `pnpm agent:eval:live-direct` (filter `live-llm`). Against an already-running WS only: `pnpm agent:eval:ws`. Related: `scripts/schedule-chat-corpus.mjs`.

## Related docs

- Agent scenarios: [`tests/agent-scenarios/README.md`](../tests/agent-scenarios/README.md)
- Desktop app notes: [`apps/desktop/README.md`](../apps/desktop/README.md)
- Quick start: [`QuickStart.md`](../QuickStart.md)
- Peer layout: [`AGENTS.md`](../AGENTS.md)

## Release and in-app updates

Put every installer in `release/` on the Mac and run `scripts/release.sh`. It checks the files,
prepares the in-app update files and lists what to upload. See `docs/desktop-update.md`.
