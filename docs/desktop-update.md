# Desktop app updates

EnvoyHome checks `EnvoyHome/releases/latest/download/latest.json` on GitHub a few seconds after launch and from Settings → Check for updates. When that file has a signed package for the current platform, the app downloads it, verifies the signature, stops its daemon, installs the update and relaunches. If installing fails, the daemon is started again.

A running background service is stopped before the app is replaced and started again when the app relaunches.

When there is no signed package for the platform, or the app is a development build, the app offers the GitHub releases page instead.

Versions before 0.7.4 have no in-app installer. The first version that includes this has to be installed by hand once.

## Publish a release

1. Bump `VERSION`, then build each installer with the build scripts.
2. Copy every installer into `release/` on the Mac. Expected names:
   - `envoyhome-desktop-0.7.4-macos-arm64.dmg`
   - `envoyhome-desktop-0.7.4-windows-x64-setup.exe`
   - `envoyhome-android.apk`
   - optional: `envoyhome-desktop-0.7.4-linux-x64.AppImage` and `.deb`
3. Run `scripts/release.sh`. It checks the files, writes `.app.tar.gz` and `latest.json`, and lists what to upload.
4. Upload that list to a GitHub Release tagged exactly `0.7.4`, publish it and mark it Latest. `scripts/release.sh --upload` uploads with the `gh` CLI and creates a draft Release when needed.

Pass a different tag explicitly: `scripts/release.sh my-tag`. The tag has to match the Release, because `latest.json` links to the files under that tag. Do not upload the `.sig` files or the unversioned `envoyhome-desktop.dmg` / `.exe` mirrors.

The macOS and Linux build scripts prepare update files when the signing key is present. Set `ENVOYHOME_UPDATE_FILES=0` to skip that step, or `ENVOYHOME_RELEASE_TAG` to use another tag. `scripts/release.sh` should still be the last step.

## Signing key

The update key lives outside the repository:

- `~/.tauri/envoyhome.key`
- `~/.tauri/envoyhome.key.pub`
- `~/.tauri/envoyhome.key.password`

Its public half is `plugins.updater.pubkey` in `apps/desktop/src-tauri/tauri.conf.json`. Back up all three files. `scripts/generate-tauri-updater-keys.sh` only matters when creating or rotating a key; apps that trust a rotated-away key need a manual reinstall.
