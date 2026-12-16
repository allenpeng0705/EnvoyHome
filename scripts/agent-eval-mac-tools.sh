#!/usr/bin/env bash
# Mac / local-Strata tool smoke — deterministic (no approvals) then optional live LLM.
#
# Usage (repo root):
#   ./scripts/agent-eval-mac-tools.sh           # deterministic only (~1 min)
#   ./scripts/agent-eval-mac-tools.sh live      # + live mac pack (needs daemon + LLM)
#   ./scripts/agent-eval-mac-tools.sh live-all  # + all gen-live-web* (long)
#
# Live runs auto-allow sandbox approvals (write_file, etc.) via ENVOYHOME_AGENT_EVAL_AUTO_ALLOW.
# Reuses a running daemon when healthy (~/.envoyhome).

set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

MODE="${1:-}"

echo "== envoyhome mac tools: full deterministic catalogue =="
./scripts/agent-catalogue-ci.sh

if [[ "$MODE" != "live" && "$MODE" != "live-all" ]]; then
  echo ""
  echo "Done (deterministic). For live Strata + web_search grading:"
  echo "  STRATA_DEV_KEEP_DAEMON=1 pnpm desktop:dev   # or pnpm node:dev"
  echo "  ./scripts/agent-eval-mac-tools.sh live"
  exit 0
fi

export ENVOYHOME_AGENT_EVAL_AUTO_ALLOW=1
export ENVOYHOME_STATE_DIR="${ENVOYHOME_STATE_DIR:-$HOME/.envoyhome}"

if [[ "$MODE" == "live-all" ]]; then
  echo ""
  echo "== live: web + mac tool packs (long) =="
  ENVOYHOME_AGENT_EVAL_FILTER=gen-mac-live,gen-live-web ./scripts/agent-eval.sh
else
  echo ""
  echo "== live: mac tool pack only (gen-mac-live-*) =="
  ENVOYHOME_AGENT_EVAL_FILTER=gen-mac-live ./scripts/agent-eval.sh
fi