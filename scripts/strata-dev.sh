#!/usr/bin/env bash
# Strata loopback smoke against ~/.envoyhome (Design §8.5.2).
#
# Reuses an existing daemon (desktop:dev / node:dev) or starts one briefly.
#
# Usage (repo root):
#   ./scripts/strata-dev.sh              # status + providers + curl :18794
#   ./scripts/strata-dev.sh start        # home.startStrata (long; loads pack)
#   ./scripts/strata-dev.sh chat "ping"  # one chat turn (needs account + Strata selected)
#
# Env:
#   ENVOYHOME_STATE_DIR   default ~/.envoyhome
#   ENVOYHOME_WS_URL      default ws://127.0.0.1:4780/ws
#   ENVOYHOME_HTTP_PORT   default 4781
#   STRATA_DEV_ACCOUNT    optional accountId for chat
#   STRATA_RPC_TIMEOUT_MS default 600000 for start

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

export ENVOYHOME_STATE_DIR="${ENVOYHOME_STATE_DIR:-$HOME/.envoyhome}"
WS_URL="${ENVOYHOME_WS_URL:-ws://127.0.0.1:4780/ws}"
HTTP_PORT="${ENVOYHOME_HTTP_PORT:-4781}"
WS_HOST="${WS_URL#ws://}"
WS_HOST="${WS_HOST#wss://}"
WS_HOST="${WS_HOST%%/*}"
WS_HOSTNAME="${WS_HOST%%:*}"
HEALTH_URL="${ENVOYHOME_HEALTH_URL:-http://${WS_HOSTNAME}:${HTTP_PORT}/health}"
ACTION="${1:-status}"
CHAT_TEXT="${2:-Say hello in one short sentence.}"
RPC_TIMEOUT="${STRATA_RPC_TIMEOUT_MS:-600000}"

DAEMON_JS="$REPO_ROOT/packages/daemon/dist/bin/envoyhome-daemon.js"
STARTED_PID=""

cleanup() {
  if [ "${STRATA_DEV_KEEP_DAEMON:-0}" = "1" ]; then
    return 0
  elif [ -n "${STARTED_PID}" ] && kill -0 "$STARTED_PID" 2>/dev/null; then
    echo "strata-dev: stopping daemon we started (pid=$STARTED_PID)…"
    echo "  (set STRATA_DEV_KEEP_DAEMON=1 to leave it running for desktop/chat tests)"
    kill "$STARTED_PID" 2>/dev/null || true
    wait "$STARTED_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

daemon_up() {
  curl -sf --max-time 2 "$HEALTH_URL" >/dev/null 2>&1
}

if ! daemon_up; then
  if [ ! -f "$DAEMON_JS" ]; then
    echo "strata-dev: building @envoyhome/daemon…"
    pnpm --filter @envoyhome/daemon build
  fi
  echo "strata-dev: starting daemon (stateDir=$ENVOYHOME_STATE_DIR)…"
  node "$DAEMON_JS" &
  STARTED_PID=$!
  for _ in $(seq 1 40); do
    if daemon_up; then
      echo "strata-dev: daemon ready."
      break
    fi
    if ! kill -0 "$STARTED_PID" 2>/dev/null; then
      echo "strata-dev: daemon exited before health came up."
      exit 1
    fi
    sleep 0.25
  done
  if ! daemon_up; then
    echo "strata-dev: timed out waiting for $HEALTH_URL"
    exit 1
  fi
else
  echo "strata-dev: reusing running daemon ($HEALTH_URL)."
fi

export STRATA_DEV_ACTION="$ACTION"
export STRATA_DEV_CHAT_TEXT="$CHAT_TEXT"
export STRATA_DEV_WS_URL="$WS_URL"
export STRATA_DEV_RPC_TIMEOUT="$RPC_TIMEOUT"
export STRATA_DEV_ACCOUNT="${STRATA_DEV_ACCOUNT:-}"

node --input-type=module <<'EOF'
import WebSocket from "ws";

const wsUrl = process.env.STRATA_DEV_WS_URL;
const action = process.env.STRATA_DEV_ACTION ?? "status";
const chatText = process.env.STRATA_DEV_CHAT_TEXT ?? "ping";
const timeoutDefault = Number(process.env.STRATA_DEV_RPC_TIMEOUT) || 600_000;
const accountHint = (process.env.STRATA_DEV_ACCOUNT ?? "").trim();

function rpc(method, params = {}, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error(`timeout ${method} after ${timeoutMs}ms`));
    }, timeoutMs);
    const id = Math.floor(Math.random() * 1e9);
    socket.on("open", () => socket.send(JSON.stringify({ id, method, params })));
    socket.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.id !== id) return;
      clearTimeout(timer);
      socket.close();
      resolve(msg);
    });
    socket.on("error", reject);
  });
}

function die(msg, err) {
  console.error(msg, err ?? "");
  process.exit(1);
}

const st = await rpc("home.getStrataStatus");
if (st.error) die("home.getStrataStatus failed:", st.error);
console.log("--- home.getStrataStatus ---");
console.log(JSON.stringify(st.result, null, 2));

const prov = await rpc("home.listProviders", {});
if (!prov.error) {
  const locals = (prov.result?.providers ?? []).filter((p) =>
    ["envoyhome-strata", "envoyhome-local", "ollama"].includes(p.id),
  );
  console.log("--- local providers ---");
  console.log(JSON.stringify(locals, null, 2));
}

try {
  const curl = await fetch("http://127.0.0.1:18794/v1/models", {
    signal: AbortSignal.timeout(3000),
  });
  console.log("--- curl :18794/v1/models ---");
  console.log("HTTP", curl.status, (await curl.text()).slice(0, 200));
} catch (e) {
  console.log("--- curl :18794/v1/models ---");
  console.log("not reachable:", e.message);
}

if (action === "status") {
  process.exit(0);
}

if (action === "start") {
  console.log("--- home.startStrata (may take several minutes on first load) ---");
  const started = await rpc("home.startStrata", {}, timeoutDefault);
  if (started.error) die("home.startStrata failed:", started.error);
  console.log(JSON.stringify(started.result, null, 2));
  const st2 = await rpc("home.getStrataStatus");
  console.log("--- status after start ---");
  console.log(JSON.stringify(st2.result, null, 2));
  process.exit(0);
}

if (action === "chat") {
  const accounts = await rpc("home.listAccounts", {});
  if (accounts.error) die("home.listAccounts failed:", accounts.error);
  const list = accounts.result?.accounts ?? [];
  const accountId =
    accountHint ||
    list.find((a) => a.accountId)?.accountId ||
  "";
  if (!accountId) die("no account — create one in desktop Chat first");
  const sess = await rpc("home.openSession", { accountId });
  if (sess.error) die("home.openSession failed:", sess.error);
  const sessionId = sess.result?.sessionId;
  console.log(`--- home.sendMessage account=${accountId} ---`);
  const turn = await rpc(
    "home.sendMessage",
    { accountId, sessionId, text: chatText },
    timeoutDefault,
  );
  if (turn.error) die("home.sendMessage failed:", turn.error);
  console.log(JSON.stringify(turn.result, null, 2));
  process.exit(0);
}

die(`unknown action: ${action} (use status | start | chat)`);
EOF