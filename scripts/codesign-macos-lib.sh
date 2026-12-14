# Shared macOS codesign helpers (source from bash scripts — do not execute directly).
# Handles Apple timestamp server flakes with retry + optional --timestamp=none fallback.
# After the main pass, retries any no-timestamp signatures once Apple is reachable again.
#
# Adapted from ../EnvoyMesh/scripts/codesign-macos-lib.sh (EnvoyHome adds per-file entitlements).
# If nested Mach-O files are re-signed after the .app container, the container must be
# re-signed last — set CODESIGN_APP_BUNDLE (sign-macos-app-bundle.sh does this).

codesign_macos_init() {
  CODESIGN_IDENTITY="${APPLE_SIGNING_IDENTITY:-}"
  CODESIGN_SIGNED=0
  CODESIGN_FAILED=0
  CODESIGN_NO_TIMESTAMP=0
  CODESIGN_MAX_ATTEMPTS="${CODESIGN_TIMESTAMP_RETRIES:-8}"
  CODESIGN_RETRY_SLEEP_SEC="${CODESIGN_TIMESTAMP_RETRY_SLEEP:-4}"
  CODESIGN_ALLOW_NO_TIMESTAMP="${CODESIGN_ALLOW_NO_TIMESTAMP:-1}"
  CODESIGN_TIMESTAMP_URL="${CODESIGN_TIMESTAMP_URL:-http://timestamp.apple.com/ts01}"
  CODESIGN_NO_TIMESTAMP_FILES=()
}

# Explicit Apple TSA URL (bare --timestamp flakes more often than ts01).
codesign_macos_timestamp_args() {
  printf '%s' "--timestamp=${CODESIGN_TIMESTAMP_URL}"
}

codesign_macos_unlock_keychain() {
  security unlock-keychain -u login.keychain 2>/dev/null || true
}

codesign_macos_is_macho() {
  local f="$1"
  case "$(file -b "$f" 2>/dev/null || true)" in
    Mach-O*) return 0 ;;
    *) return 1 ;;
  esac
}

codesign_macos_is_timestamp_flake() {
  case "$1" in
    *"timestamp service is not available"*|*"timestamp server"*|*"unable to contact"*|*"timestamp was expected"*|*"A timestamp was expected"*)
      return 0
      ;;
  esac
  return 1
}

codesign_macos_remove_signature() {
  codesign --remove-signature "$1" 2>/dev/null || true
}

codesign_macos_has_secure_timestamp() {
  local f="$1"
  local info=""
  info="$(LC_ALL=C codesign -dvvv "$f" 2>&1)" || return 1
  grep -qE '^Timestamp=.' <<<"$info"
}

# codesign may return 0 before Timestamp= is visible; retry briefly after a successful sign.
codesign_macos_confirm_secure_timestamp() {
  local f="$1"
  local tries="${2:-5}"
  local n=1
  while [ "$n" -le "$tries" ]; do
    if codesign_macos_has_secure_timestamp "$f"; then
      return 0
    fi
    sleep 1
    n=$((n + 1))
  done
  return 1
}

# Enumerate Mach-O candidates (inner-first). Second arg: 1 = .app bundle rules.
codesign_macos_iterate_macho_candidates() {
  local root="$1"
  local in_app="${2:-0}"
  if [ "$in_app" -eq 1 ]; then
    find "$root" -depth -type f \( \
      -name '*.node' -o -name '*.dylib' -o -name 'spawn-helper' \
      -o -name 'node' -o -name 'obscura' -o -name 'obscura-worker' \
      -o -name 'envoyhome' \
      -o -path '*/MacOS/*' -o -path '*/Helpers/*' -o -path '*/Frameworks/*' \
      -o -path '*/bin/fd' -o -path '*/bin/rg' \
    \) 2>/dev/null
  else
    find "$root" -depth -type f \( \
      -name '*.node' -o -name '*.dylib' -o -name 'spawn-helper' \
      -o -name 'node' -o -name 'obscura' -o -name 'obscura-worker' \
      -o -path '*/bin/fd' -o -path '*/bin/rg' \
    \) 2>/dev/null
  fi
}

codesign_macos_apply_entitlements_for_file() {
  local f="$1"
  unset CODESIGN_FILE_ENTITLEMENTS
  if [ "$(basename "$f")" = "node" ] && [ -n "${CODESIGN_NODE_ENTITLEMENTS:-}" ] && [ -f "${CODESIGN_NODE_ENTITLEMENTS}" ]; then
    export CODESIGN_FILE_ENTITLEMENTS="${CODESIGN_NODE_ENTITLEMENTS}"
  fi
}

# Block until codesign --timestamp succeeds (or timeout). Probes with a temp lib copy.
codesign_macos_wait_for_timestamp_service() {
  local max_sec="${1:-${CODESIGN_TIMESTAMP_WAIT_MAX:-240}}"
  local elapsed=0
  local step="${CODESIGN_TIMESTAMP_WAIT_STEP:-12}"
  local probe=""
  probe="$(mktemp -t eh-codesign-probe.XXXXXX)" || return 1
  if ! cp /usr/lib/libz.1.dylib "$probe" 2>/dev/null; then
    rm -f "$probe"
    return 0
  fi
  while [ "$elapsed" -lt "$max_sec" ]; do
    if codesign --force --sign "$CODESIGN_IDENTITY" --options runtime "$(codesign_macos_timestamp_args)" "$probe" 2>/dev/null; then
      codesign --remove-signature "$probe" 2>/dev/null || true
      rm -f "$probe"
      echo "  ✓ Apple secure timestamp service reachable" >&2
      return 0
    fi
    echo "  … waiting for Apple timestamp service (${elapsed}s / ${max_sec}s)" >&2
    sleep "$step"
    elapsed=$((elapsed + step))
  done
  rm -f "$probe"
  echo "  ⚠ timestamp service probe timed out after ${max_sec}s" >&2
  return 1
}

# Returns 0 when every candidate (and .app container when applicable) has Timestamp=.
codesign_macos_verify_tree_timestamps() {
  local root="$1"
  local in_app="${2:-0}"
  local missing=0
  local f
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    [ "$in_app" -eq 1 ] && [ "$f" = "$root" ] && continue
    codesign_macos_is_macho "$f" || continue
    if codesign_macos_has_secure_timestamp "$f"; then
      continue
    fi
    echo "  ✗ missing secure timestamp: ${f#"$root"/}" >&2
    missing=$((missing + 1))
  done < <(codesign_macos_iterate_macho_candidates "$root" "$in_app")
  if [ "$in_app" -eq 1 ] && ! codesign_macos_has_secure_timestamp "$root"; then
    echo "  ✗ missing secure timestamp: app bundle container" >&2
    missing=$((missing + 1))
  fi
  if [ "$missing" -gt 0 ]; then
    return 1
  fi
  return 0
}

# Re-sign any Mach-O missing Timestamp= (scan-based; survives partial flake passes).
codesign_macos_fixup_tree_timestamps() {
  local root="$1"
  local in_app="${2:-0}"
  local max_rounds="${CODESIGN_TIMESTAMP_FIXUP_ROUNDS:-6}"
  local round=1
  local ts_attempts="${CODESIGN_TIMESTAMP_RETRIES:-15}"

  if [ "$in_app" -eq 1 ]; then
    export CODESIGN_APP_BUNDLE="${CODESIGN_APP_BUNDLE:-$root}"
  fi

  if codesign_macos_verify_tree_timestamps "$root" "$in_app"; then
    echo "  ✓ All Mach-O signatures already have secure timestamps"
    return 0
  fi

  while [ "$round" -le "$max_rounds" ]; do
    echo "  Timestamp fixup round ${round}/${max_rounds}…" >&2
    codesign_macos_wait_for_timestamp_service "${CODESIGN_TIMESTAMP_WAIT_MAX:-240}" || true
    local nested_changed=0
    local f
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      [ "$in_app" -eq 1 ] && [ "$f" = "$root" ] && continue
      codesign_macos_is_macho "$f" || continue
      if codesign_macos_has_secure_timestamp "$f"; then
        continue
      fi
      codesign_macos_apply_entitlements_for_file "$f"
      echo "  ↻ re-sign with timestamp: $(basename "$f")" >&2
      if codesign_macos_sign_with_timestamp_only "$f" "$ts_attempts"; then
        nested_changed=1
      fi
    done < <(codesign_macos_iterate_macho_candidates "$root" "$in_app")

    if [ "$in_app" -eq 1 ]; then
      if [ "$nested_changed" -eq 1 ] || ! codesign_macos_has_secure_timestamp "$root"; then
        echo "  ↻ re-sign app bundle container with timestamp…" >&2
        codesign_macos_sign_with_timestamp_only "$root" "$ts_attempts" || true
      fi
    fi

    if codesign_macos_verify_tree_timestamps "$root" "$in_app"; then
      echo "  ✓ Timestamp fixup succeeded"
      return 0
    fi
    round=$((round + 1))
    sleep "${CODESIGN_TIMESTAMP_FIXUP_SLEEP:-20}"
  done

  echo "error: could not obtain secure timestamps on all Mach-O after ${max_rounds} round(s)" >&2
  return 1
}

codesign_macos_sign_without_timestamp() {
  local f="$1"
  local err=""
  local ent_args=()
  if [[ "$f" == *.app ]] && [ -n "${CODESIGN_ENTITLEMENTS:-}" ] && [ -f "${CODESIGN_ENTITLEMENTS}" ]; then
    ent_args=(--entitlements "${CODESIGN_ENTITLEMENTS}")
  elif [ "$(basename "$f")" = "node" ] && [ -n "${CODESIGN_NODE_ENTITLEMENTS:-}" ] && [ -f "${CODESIGN_NODE_ENTITLEMENTS}" ]; then
    ent_args=(--entitlements "${CODESIGN_NODE_ENTITLEMENTS}")
  elif [ -n "${CODESIGN_FILE_ENTITLEMENTS:-}" ] && [ -f "${CODESIGN_FILE_ENTITLEMENTS}" ]; then
    ent_args=(--entitlements "${CODESIGN_FILE_ENTITLEMENTS}")
  fi
  codesign_macos_remove_signature "$f"
  if err=$(codesign --force --sign "$CODESIGN_IDENTITY" --options runtime --timestamp=none ${ent_args[@]+"${ent_args[@]}"} "$f" 2>&1); then
    return 0
  fi
  printf '%s\n' "$err" >&2
  return 1
}

# Sign with secure timestamp only (no --timestamp=none). Used by the final retry pass.
codesign_macos_sign_with_timestamp_only() {
  local f="$1"
  local max_attempts="${2:-${CODESIGN_MAX_ATTEMPTS}}"
  local attempt=1
  local err=""
  local ent_args=()
  if codesign_macos_has_secure_timestamp "$f"; then
    return 0
  fi
  while [ "$attempt" -le "$max_attempts" ]; do
    ent_args=()
    if [[ "$f" == *.app ]] && [ -n "${CODESIGN_ENTITLEMENTS:-}" ] && [ -f "${CODESIGN_ENTITLEMENTS}" ]; then
      ent_args=(--entitlements "${CODESIGN_ENTITLEMENTS}")
    elif [ "$(basename "$f")" = "node" ] && [ -n "${CODESIGN_NODE_ENTITLEMENTS:-}" ] && [ -f "${CODESIGN_NODE_ENTITLEMENTS}" ]; then
      ent_args=(--entitlements "${CODESIGN_NODE_ENTITLEMENTS}")
    elif [ -n "${CODESIGN_FILE_ENTITLEMENTS:-}" ] && [ -f "${CODESIGN_FILE_ENTITLEMENTS}" ]; then
      ent_args=(--entitlements "${CODESIGN_FILE_ENTITLEMENTS}")
    fi
    codesign_macos_remove_signature "$f"
    if err=$(codesign --force --sign "$CODESIGN_IDENTITY" --options runtime "$(codesign_macos_timestamp_args)" ${ent_args[@]+"${ent_args[@]}"} "$f" 2>&1); then
      return 0
    fi
    if codesign_macos_is_timestamp_flake "$err"; then
      echo "  ↻ timestamp retry (attempt ${attempt}/${max_attempts}): $(basename "$f")" >&2
      sleep $((CODESIGN_RETRY_SLEEP_SEC * attempt))
      attempt=$((attempt + 1))
      continue
    fi
    printf '%s\n' "$err" >&2
    return 1
  done
  if codesign_macos_has_secure_timestamp "$f"; then
    return 0
  fi
  return 1
}

codesign_macos_sign_one() {
  local f="$1"
  local attempt=1
  local err=""
  local ent_args=()
  if codesign_macos_has_secure_timestamp "$f"; then
    return 0
  fi
  while [ "$attempt" -le "$CODESIGN_MAX_ATTEMPTS" ]; do
    ent_args=()
    if [ -n "${CODESIGN_FILE_ENTITLEMENTS:-}" ] && [ -f "${CODESIGN_FILE_ENTITLEMENTS}" ]; then
      ent_args=(--entitlements "${CODESIGN_FILE_ENTITLEMENTS}")
    fi
    if err=$(codesign --force --sign "$CODESIGN_IDENTITY" --options runtime "$(codesign_macos_timestamp_args)" ${ent_args[@]+"${ent_args[@]}"} "$f" 2>&1); then
      return 0
    fi
    if codesign_macos_is_timestamp_flake "$err"; then
      case "$err" in
        *"timestamp service is not available"*|*"timestamp server"*|*"unable to contact"*|*"Timestamp= not present"*)
          if [ "$attempt" -eq 1 ] || [ "$attempt" -eq "$CODESIGN_MAX_ATTEMPTS" ]; then
            echo "  ↻ timestamp unavailable (attempt ${attempt}/${CODESIGN_MAX_ATTEMPTS}): $(basename "$f")" >&2
          fi
          sleep $((CODESIGN_RETRY_SLEEP_SEC * attempt))
          attempt=$((attempt + 1))
          ;;
        *)
          break
          ;;
      esac
    else
      printf '%s\n' "$err" >&2
      return 1
    fi
  done

  if [ "$CODESIGN_ALLOW_NO_TIMESTAMP" = "1" ]; then
    echo "  ⚠ signing without timestamp (will retry later): $(basename "$f")" >&2
    if codesign_macos_sign_without_timestamp "$f"; then
      CODESIGN_NO_TIMESTAMP=$((CODESIGN_NO_TIMESTAMP + 1))
      CODESIGN_NO_TIMESTAMP_FILES+=("$f")
      return 0
    fi
  elif [ -n "$err" ]; then
    printf '%s\n' "$err" >&2
  fi
  return 1
}

codesign_macos_sign_file() {
  local f="$1"
  if codesign_macos_sign_one "$f"; then
    CODESIGN_SIGNED=$((CODESIGN_SIGNED + 1))
    return 0
  fi
  CODESIGN_FAILED=$((CODESIGN_FAILED + 1))
  echo "  ✗ codesign failed: $f" >&2
  return 1
}

codesign_macos_sign_bundle_container() {
  local bundle="$1"
  local err=""
  local attempt=1
  local ent_args=()
  if [ -n "${CODESIGN_ENTITLEMENTS:-}" ] && [ -f "${CODESIGN_ENTITLEMENTS}" ]; then
    ent_args=(--entitlements "${CODESIGN_ENTITLEMENTS}")
  fi
  while [ "$attempt" -le "$CODESIGN_MAX_ATTEMPTS" ]; do
    if err=$(codesign --force --sign "$CODESIGN_IDENTITY" --options runtime "$(codesign_macos_timestamp_args)" ${ent_args[@]+"${ent_args[@]}"} "$bundle" 2>&1); then
      CODESIGN_SIGNED=$((CODESIGN_SIGNED + 1))
      return 0
    fi
    if codesign_macos_is_timestamp_flake "$err"; then
      case "$err" in
        *"timestamp service is not available"*|*"timestamp server"*|*"unable to contact"*)
          if [ "$attempt" -eq 1 ] || [ "$attempt" -eq "$CODESIGN_MAX_ATTEMPTS" ]; then
            echo "  ↻ timestamp unavailable (attempt ${attempt}/${CODESIGN_MAX_ATTEMPTS}): $(basename "$bundle")" >&2
          fi
          sleep $((CODESIGN_RETRY_SLEEP_SEC * attempt))
          attempt=$((attempt + 1))
          ;;
        *)
          break
          ;;
      esac
    else
      printf '%s\n' "$err" >&2
      CODESIGN_FAILED=$((CODESIGN_FAILED + 1))
      return 1
    fi
  done

  if [ "$CODESIGN_ALLOW_NO_TIMESTAMP" = "1" ]; then
    echo "  ⚠ signing bundle without timestamp (will retry later): $(basename "$bundle")" >&2
    codesign_macos_remove_signature "$bundle"
    if err=$(codesign --force --sign "$CODESIGN_IDENTITY" --options runtime --timestamp=none ${ent_args[@]+"${ent_args[@]}"} "$bundle" 2>&1); then
      CODESIGN_NO_TIMESTAMP=$((CODESIGN_NO_TIMESTAMP + 1))
      CODESIGN_NO_TIMESTAMP_FILES+=("$bundle")
      CODESIGN_SIGNED=$((CODESIGN_SIGNED + 1))
      return 0
    fi
    printf '%s\n' "$err" >&2
  elif [ -n "$err" ]; then
    printf '%s\n' "$err" >&2
  fi
  CODESIGN_FAILED=$((CODESIGN_FAILED + 1))
  return 1
}

codesign_macos_retry_missing_timestamps() {
  if [ "${#CODESIGN_NO_TIMESTAMP_FILES[@]}" -eq 0 ]; then
    return 0
  fi

  local nested=()
  local app_pending=""
  local f
  local recovered=0
  local nested_changed=0
  local app_path="${CODESIGN_APP_BUNDLE:-}"

  for f in "${CODESIGN_NO_TIMESTAMP_FILES[@]}"; do
    if [[ "$f" == *.app ]]; then
      app_pending="$f"
      app_path="$f"
    else
      nested+=("$f")
    fi
  done

  echo "  Re-trying ${#CODESIGN_NO_TIMESTAMP_FILES[@]} file(s) for a secure timestamp…"
  codesign_macos_wait_for_timestamp_service "${CODESIGN_TIMESTAMP_WAIT_MAX:-120}" || true
  sleep "${CODESIGN_RETRY_SLEEP_SEC}"

  local still_missing=()
  if [ "${#nested[@]}" -gt 0 ]; then
    for f in "${nested[@]}"; do
      unset CODESIGN_FILE_ENTITLEMENTS
      if codesign_macos_sign_with_timestamp_only "$f" 8; then
        recovered=$((recovered + 1))
        CODESIGN_NO_TIMESTAMP=$((CODESIGN_NO_TIMESTAMP - 1))
        nested_changed=1
      else
        still_missing+=("$f")
        if [ "$CODESIGN_ALLOW_NO_TIMESTAMP" = "1" ]; then
          codesign_macos_sign_without_timestamp "$f" || true
        fi
      fi
    done
  fi

  if [ -n "$app_path" ] && { [ "$nested_changed" -eq 1 ] || [ -n "$app_pending" ]; }; then
    echo "  Re-signing app container after nested timestamp recovery…"
    if codesign_macos_sign_with_timestamp_only "$app_path" 8; then
      if [ -n "$app_pending" ]; then
        recovered=$((recovered + 1))
        CODESIGN_NO_TIMESTAMP=$((CODESIGN_NO_TIMESTAMP - 1))
      fi
    else
      if [ -n "$app_pending" ]; then
        still_missing+=("$app_path")
      fi
      if [ "$CODESIGN_ALLOW_NO_TIMESTAMP" = "1" ]; then
        codesign_macos_sign_without_timestamp "$app_path" || true
      fi
    fi
  elif [ -n "$app_pending" ]; then
    still_missing+=("$app_pending")
  fi

  CODESIGN_NO_TIMESTAMP_FILES=("${still_missing[@]+"${still_missing[@]}"}")
  CODESIGN_NO_TIMESTAMP=${#CODESIGN_NO_TIMESTAMP_FILES[@]}

  if [ "$recovered" -gt 0 ]; then
    echo "  ✓ Recovered secure timestamp on ${recovered} file(s)"
  fi
}

codesign_macos_verify_app_timestamps() {
  local app="$1"
  if codesign_macos_verify_tree_timestamps "$app" 1; then
    echo "  ✓ All signed Mach-O + app bundle have secure timestamps"
    return 0
  fi
  echo "error: one or more signatures lack a secure timestamp — notarization will be rejected" >&2
  echo "  Re-run: source scripts/sign-macos-release.env && bash scripts/sign-macos-app-bundle.sh \"$app\"" >&2
  return 1
}

codesign_macos_print_summary() {
  local label="${1:-files}"
  codesign_macos_retry_missing_timestamps
  echo "  ✓ Signed ${CODESIGN_SIGNED} ${label}"
  if [ "$CODESIGN_NO_TIMESTAMP" -gt 0 ]; then
    echo "  ⚠ ${CODESIGN_NO_TIMESTAMP} item(s) still signed with --timestamp=none (Apple timestamp service was down)." >&2
    echo "    Notarization will fail — retry signing when timestamp.apple.com is reachable." >&2
  fi
  if [ "$CODESIGN_FAILED" -gt 0 ]; then
    echo "error: ${CODESIGN_FAILED} codesign failure(s)" >&2
    return 1
  fi
  if [ "$CODESIGN_NO_TIMESTAMP" -gt 0 ] && [ "${CODESIGN_REQUIRE_SECURE_TIMESTAMP:-0}" = "1" ]; then
    return 1
  fi
  return 0
}