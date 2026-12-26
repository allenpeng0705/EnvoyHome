# EnvoyHome QuickStart

Get the daemon, desktop app, and (optionally) the mobile client running locally.

Overview and design links: [`README.md`](README.md) · [`README.zh-CN.md`](README.zh-CN.md).

## Table of contents

- [Requirements](#requirements)
- [1. Clone siblings](#1-clone-siblings)
- [2. Install](#2-install)
- [3. Build & verify](#3-build--verify)
- [4. Run the daemon](#4-run-the-daemon)
- [5. Run the desktop app](#5-run-the-desktop-app)
- [6. Pair the mobile app](#6-pair-the-mobile-app)
- [7. First actions in Settings](#7-first-actions-in-settings)
- [Useful commands](#useful-commands)
- [Troubleshooting](#troubleshooting)

## Requirements

- macOS or Linux (desktop Tauri path is exercised on macOS)
- **Node.js ≥ 22** and **pnpm** (`packageManager` in root `package.json`)
- **Browser tool (Oasis):** macOS Apple Silicon (arm64) or Windows x64, and Node with `--experimental-vm-modules` (the daemon `dev` script and Tauri launcher pass it automatically). No Chromium, Obscura or Playwright install is needed.
- **Package-time Oasis refresh (optional):** set `ENVOYHOME_OASIS_UPDATE=latest` (or an exact version) when running either build-desktop script to pin/build/test the newest Oasis; default packaging uses the committed pin.
- Sibling checkouts beside this repo (see below)
- Desktop: [Rust](https://rustup.rs/) + [Tauri CLI prerequisites](https://v2.tauri.app/start/prerequisites/) for `tauri:dev` / `tauri:build`
- Mobile (optional): [Flutter](https://docs.flutter.dev/get-started/install) stable, Xcode and/or Android SDK

## 1. Clone siblings

EnvoyHome links `@envoymesh/*` and harness packages with `link:` — they are **not** on npm.

```text
parent/
  EnvoyHome/
  EnvoyMesh/           # required (link: @envoymesh/*)
  envoy-harness/       # auto-cloned from scripts/envoy-harness.pin on desktop package if missing
  EnvoyCoder/          # optional; patterns only
```

Prefer local siblings beside EnvoyHome. Desktop builders call peers for you:

```bash
./scripts/build-desktop.sh macos       # DMG — fetch-peers → stage → sign → release/
# Windows: .\scripts\build-desktop.ps1 # EXE — same peer + stage flow
```

Manual peers (optional): `pnpm peers:fetch && pnpm peers:check`.
Optional private clone base: `ENVOYHOME_PEERS_GIT_BASE` (else `https://github.com/allenpeng0705`).
Default expected peer branch: `main` (`ENVOYHOME_PEER_BRANCH`).

## 2. Install

```bash
# R9: never run pnpm install with CI=true (pnpm strict-mode trap)
env -u CI pnpm install
```

## 3. Build & verify

```bash
pnpm -r build
pnpm -r test
# Full local CI sequence (docs-lint → peers → install → build → test → lint):
./scripts/ci.sh
```

## 4. Run the daemon

```bash
pnpm run node:dev
# equivalent: pnpm run dev:daemon
# equivalent: pnpm --filter @envoyhome/daemon run dev
```

Defaults (Design §2.4):

| Endpoint | URL |
|----------|-----|
| WebSocket | `ws://127.0.0.1:4780/ws` |
| Health | `http://127.0.0.1:4781/health` |

### Enable the browser tool (Oasis)

`@oasiswww/browser` is a normal dependency of the daemon, with a matching
optional native package installed by `pnpm install`. There is no Chromium,
Obscura, Playwright, or browser binary download.

1. Start the daemon with `pnpm run node:dev` (includes `--experimental-vm-modules`), or use the desktop app whose Tauri launcher adds the flag.
2. In the desktop app open **Connections → Browser** and enable browser control.
3. Keep the managed engine on **Auto** (or **Oasis**) and confirm the runtime line says **Oasis ready**.

The browser tool then supports navigate/open/snapshot/act (click, type, select, drag),
text, waits, press, screenshots, downloads, dynamic forms/file upload, and handoff.
Per-request SSRF interception is a known temporary gap (initial/final URL checks remain).
Supported Oasis platforms are macOS arm64 and Windows x64 only.

Full reference: [`docs/oasis-browser.md`](docs/oasis-browser.md).

## 5. Run the UI

Browser (Vite — family `social:dev`; run `node:dev` in another terminal first):

```bash
pnpm run social:dev               # http://127.0.0.1:6174
```

Full Tauri desktop (builds the daemon if needed, then starts Tauri):

```bash
pnpm desktop:dev                  # or: ./scripts/desktop-dev.sh
```

Tauri supervises the daemon when `packages/daemon/dist/bin/envoyhome-daemon.js` is present.

Or bundle UI only and open the shell:

```bash
pnpm --filter @envoyhome/desktop run frontend:bundle
# serve / open apps/desktop/ui-dist/ against a running daemon
```

Release build:

```bash
pnpm run desktop:tauri:build
# or: pnpm --filter @envoyhome/desktop tauri:build

# Desktop version + installers — see scripts/README.md
pnpm version:desktop -- 0.1.0             # bump VERSION (syncs Tauri / Cargo)
./scripts/build-desktop.sh macos          # → release/envoyhome-desktop-{ver}-macos-{arch}.dmg
# Linux: ./scripts/build-desktop.sh linux
# Windows: .\scripts\build-desktop.ps1

```

Icons / branding: `apps/branding/` — see [`apps/branding/store/README.md`](apps/branding/store/README.md).

## 6. Pair the mobile app

1. Desktop → **Pairing** → mint a pair URI / show QR (`envoy://pair?…&app=EnvoyHome`).
2. On the phone:

```bash
cd apps/mobile
flutter pub get
flutter run
```

3. Scan the QR, or use **direct** `host:port` + token, or **SSH hop** (Design §19.2).

Push (APNs / FCM): [`docs/mobile-ios-android-setup.md`](docs/mobile-ios-android-setup.md).

Tests:

```bash
pnpm run mobile:flutter
# or: cd apps/mobile && flutter test
```

## 7. First actions in Settings

Typical first path after connect:

1. **Profiles** — first launch asks for a display name (modal); later opens use your last-used profile  

2. **Models** — provider preset + key, or **Local** / Ollama  
3. **Chat** — loopback turn against the daemon  
4. **Pairing** — mint QR for the phone  
5. **Approvals** — confirm elevated tool calls when prompted  

**Smart home (HA / MQTT):** [`docs/smart-home.md`](docs/smart-home.md) — connect and bind on **Connections → Home Assistant** or **MQTT**, smoke-test with Workflows. Optional chat bots: **Connections → Channels**. Recommended demo today: Home Assistant REST (`docs/homeassistant-setup.md`). MQTT live broker I/O is still stubbed (`docs/mqtt-setup.md`).

Demo IM (Telegram, etc.) stays last — see [`docs/telegram-demo-setup.md`](docs/telegram-demo-setup.md).

## Useful commands

```bash
./scripts/peers-check.sh
./scripts/ci.sh
pnpm run smoke:rpc
pnpm run smoke:v1
pnpm run doctor:fresh
pnpm run docs:lint
pnpm --filter @envoyhome/desktop test
pnpm --filter @envoyhome/daemon run test:browser-oasis   # live Oasis tests (adds --experimental-vm-modules)
pnpm oasis:update <version>                         # bump pinned Oasis SDK (updates lockfile, builds, tests)
```

## Troubleshooting

| Symptom | Check |
|---------|--------|
| `peers-check` fails | Sibling missing, not a git checkout, or wrong branch |
| `pnpm install` weirdness under CI | `unset CI` / `env -u CI` (conventions R9) |
| Desktop “Connecting…” forever | Daemon up? `curl -s http://127.0.0.1:4781/health` |
| Browser says Oasis missing | Supported host (macOS arm64 / Windows x64)? Started with `--experimental-vm-modules`? `pnpm install` ran? See [`docs/oasis-browser.md`](docs/oasis-browser.md) |
| Oasis tests all skipped | Run them through `pnpm --filter @envoyhome/daemon run test:browser-oasis` (it passes the VM-modules flag) |
| Mobile cannot pair | Same LAN / correct host; URI has `app=EnvoyHome`; desktop mint not revoked |
| Icons stale after branding change | Rebuild Tauri / reinstall Flutter app; pack under `apps/branding/store/` |

More context: [`README.md`](README.md) · Design · Implementation Plan · [`AGENTS.md`](AGENTS.md).
