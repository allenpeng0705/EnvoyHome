#!/usr/bin/env bash
# Package a signed EnvoyHome.app into a DMG, notarize, and staple.
#
# Why not `tauri bundle --bundles dmg` after deferred codesign?
# Tauri re-bundles EnvoyHome.app (unsigned / adhoc) before create-dmg, wiping
# Developer ID. We build the DMG ourselves from the already-signed .app, then
# notarize with notarytool.
#
# Usage:
#   APPLE_SIGNING_IDENTITY=… APPLE_ID=… APPLE_PASSWORD=… APPLE_TEAM_ID=…
#   bash scripts/package-macos-dmg.sh /path/to/EnvoyHome.app [out.dmg]
set -euo pipefail

APP="${1:-}"
OUT_DMG="${2:-}"
if [ -z "$APP" ] || [ ! -d "$APP" ]; then
  echo "usage: package-macos-dmg.sh /path/to/EnvoyHome.app [out.dmg]" >&2
  exit 1
fi
APP="$(cd "$APP" && pwd)"

if [ -z "${APPLE_ID:-}" ] || [ -z "${APPLE_PASSWORD:-}" ] || [ -z "${APPLE_TEAM_ID:-}" ]; then
  echo "error: APPLE_ID, APPLE_PASSWORD, and APPLE_TEAM_ID are required for notarization" >&2
  exit 1
fi

# Refuse to package an unsigned / adhoc app.
# codesign -dv often exits non-zero; don't let pipefail treat that as "unsigned".
codesign_info="$(codesign -dv --verbose=2 "$APP" 2>&1 || true)"
if ! printf '%s\n' "$codesign_info" | grep -q 'Authority=Developer ID Application'; then
  echo "error: $APP is not Developer ID–signed (refusing to package)" >&2
  printf '%s\n' "$codesign_info" | head -15 >&2 || true
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
# shellcheck source=codesign-macos-lib.sh
source "${SCRIPT_DIR}/codesign-macos-lib.sh"
codesign_macos_init
codesign_macos_verify_app_timestamps "$APP" || exit 1
VERSION="$(tr -d '[:space:]' < "$ROOT/VERSION" 2>/dev/null || echo 0.0.0)"
case "$(uname -m)" in
  arm64|aarch64) arch="aarch64"; pub_arch="arm64" ;;
  x86_64|amd64) arch="x64"; pub_arch="x64" ;;
  *) arch="unknown"; pub_arch="unknown" ;;
esac

if [ -z "$OUT_DMG" ]; then
  OUT_DMG="$ROOT/apps/desktop/src-tauri/target/release/bundle/dmg/EnvoyHome_${VERSION}_${arch}.dmg"
fi
mkdir -p "$(dirname "$OUT_DMG")"

# Prefer the repo volume over /tmp (APFS purgeable free can confuse -srcfolder sizing).
STAGE="$(mktemp -d "$ROOT/apps/desktop/src-tauri/target/release/bundle/dmg/.stage-XXXX")"
RW="$STAGE/rw.dmg"
MNT="$STAGE/mnt"
cleanup() {
  if [ -d "$MNT" ]; then
    hdiutil detach "$MNT" -force >/dev/null 2>&1 || true
  fi
  rm -rf "$STAGE"
}
trap cleanup EXIT

build_dmg_from_app() {
  echo "  Staging signed app for DMG…"
  mkdir -p "$MNT"
  APP_BYTES="$(du -sk "$APP" | awk '{print $1}')"
  SIZE_MB=$(( (APP_BYTES * 14 / 10 / 1024) + 100 ))
  if [ "$SIZE_MB" -lt 800 ]; then SIZE_MB=800; fi
  echo "  Creating ${SIZE_MB} MiB RW image…"
  rm -f "$OUT_DMG" "$RW"
  hdiutil create -size "${SIZE_MB}m" -fs HFS+ -volname "EnvoyHome" -ov "$RW" >/dev/null
  hdiutil attach "$RW" -mountpoint "$MNT" -nobrowse >/dev/null
  ditto "$APP" "$MNT/EnvoyHome.app"
  ln -s /Applications "$MNT/Applications"
  sync
  hdiutil detach "$MNT" >/dev/null
  echo "  Converting → $OUT_DMG"
  hdiutil convert "$RW" -format UDZO -imagekey zlib-level=9 -o "$OUT_DMG" >/dev/null
  rm -f "$RW"
}

notary_submit_and_wait() {
  local log last_kind
  log="$(mktemp)"
  local s3_flag=(--s3-acceleration)
  if [ "${NOTARY_S3_ACCELERATION:-1}" = "0" ]; then
    s3_flag=(--no-s3-acceleration)
  fi
  local wait_timeout="${NOTARY_WAIT_TIMEOUT:-2h}"
  set +e
  xcrun notarytool submit "$OUT_DMG" \
    --apple-id "$APPLE_ID" \
    --password "$APPLE_PASSWORD" \
    --team-id "$APPLE_TEAM_ID" \
    --wait \
    --timeout "$wait_timeout" \
    "${s3_flag[@]}" \
    2>&1 | tee "$log"
  local rc=${PIPESTATUS[0]}
  set -e
  if [ "$rc" -eq 0 ]; then
    rm -f "$log"
    NOTARY_LAST_FAIL_KIND=""
    return 0
  fi
  local sid
  sid="$(grep -E '^[[:space:]]*id:' "$log" | tail -1 | sed 's/^[[:space:]]*id:[[:space:]]*//')"
  if grep -qiE 'connectTimeout|deadlineExceeded|abortedUpload|HTTPClientError' "$log"; then
    last_kind="upload"
    NOTARY_LAST_FAIL_KIND="upload"
    echo "error: notarization upload failed (Apple S3 timeout — signing is OK; retry or fix network)" >&2
  else
    last_kind="reject"
    NOTARY_LAST_FAIL_KIND="reject"
    echo "error: notarization failed (status not Accepted)" >&2
  fi
  if [ -n "$sid" ]; then
    echo "  Submission id: $sid" >&2
    if [ "$last_kind" = "reject" ]; then
      set +e
      xcrun notarytool log "$sid" \
        --apple-id "$APPLE_ID" \
        --password "$APPLE_PASSWORD" \
        --team-id "$APPLE_TEAM_ID" >&2
      set -e
    else
      echo "  (Log not ready until upload completes — retry submit or check App Store Connect later)" >&2
    fi
  else
    tail -20 "$log" >&2 || true
  fi
  rm -f "$log"
  return 1
}

build_dmg_from_app

NOTARY_LAST_FAIL_KIND=""
notary_ok=0
attempt=1
notary_max="${NOTARY_SUBMIT_RETRIES:-5}"
while [ "$attempt" -le "$notary_max" ]; do
  if [ -f "$OUT_DMG" ]; then
    dmg_mb="$(du -m "$OUT_DMG" | awk '{print $1}')"
    echo "  Submitting DMG for notarization (~${dmg_mb} MiB, attempt ${attempt}/${notary_max})…"
  else
    echo "  Submitting DMG for notarization (attempt ${attempt}/${notary_max})…"
  fi
  if notary_submit_and_wait; then
    notary_ok=1
    break
  fi
  if [ "$attempt" -lt "$notary_max" ]; then
    if [ "${NOTARY_LAST_FAIL_KIND:-}" = "upload" ]; then
      echo "  Upload flake — keeping signed .app/DMG (no re-sign)…" >&2
      if [ ! -f "$OUT_DMG" ]; then
        build_dmg_from_app
      fi
      if [ "$attempt" -eq 2 ] && [ "${NOTARY_S3_ACCELERATION:-1}" != "0" ]; then
        echo "  Tip: retry with NOTARY_S3_ACCELERATION=0 if uploads keep timing out." >&2
      fi
    elif [ -n "${APPLE_SIGNING_IDENTITY:-}" ]; then
      echo "  Re-signing .app (timestamp fixup) before notarization retry…" >&2
      codesign_macos_unlock_keychain
      bash "${SCRIPT_DIR}/sign-macos-app-bundle.sh" "$APP" || true
      codesign_macos_verify_app_timestamps "$APP" || true
      build_dmg_from_app
    fi
    echo "  Waiting ${NOTARY_RETRY_SLEEP:-120}s before next notarization attempt…" >&2
    sleep "${NOTARY_RETRY_SLEEP:-120}"
  fi
  attempt=$((attempt + 1))
done
if [ "$notary_ok" -ne 1 ]; then
  exit 1
fi

echo "  Stapling notarization ticket…"
if ! xcrun stapler staple "$OUT_DMG"; then
  echo "error: stapler failed — notarization ticket missing (submit may have been Invalid)" >&2
  exit 1
fi
xcrun stapler validate "$OUT_DMG"

echo "  ✓ Packaged + notarized: $OUT_DMG"
echo "PACKAGE_DMG=$OUT_DMG"
echo "PACKAGE_PUB_ARCH=$pub_arch"
echo "PACKAGE_VERSION=$VERSION"
