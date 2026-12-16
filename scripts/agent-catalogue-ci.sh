#!/usr/bin/env bash
# V-AGENT-SCENARIO-1 + web SERP fixtures — full deterministic agent catalogue (CI gate).
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "agent-catalogue-ci: V-AGENT-SCENARIO-1 (tool/compose/nl/stubTurn/turn catalogue)…"
pnpm agent:scenarios

echo "agent-catalogue-ci: web_search browser fixture tests…"
pnpm test:web-search-browser

echo "agent-catalogue-ci: OK"