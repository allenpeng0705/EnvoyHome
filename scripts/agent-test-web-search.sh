#!/usr/bin/env bash
# Deterministic web_search / web_extract / web_research / browser-fallback catalogue + unit tests.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "agent-test-web-search: V-OUT-7 unit fixtures…"
pnpm test:web-search-browser

echo "agent-test-web-search: catalogue scenarios (web packs)…"
pnpm --filter @envoyhome/daemon exec sh -c '
  tsc -p tsconfig.json && node --test --test-name-pattern="web-search|web-extract|web-research|browser-fallback|web-browser-fallback|gen-matrix-web|gen-matrix-cross-web|gen-privacy-web|compose-web-search|compose-web-research|compose-web-clip|seq-web|tool-web-search|tool-web-extract|tool-web-research" test/agent-scenarios.test.ts
'

echo "agent-test-web-search: OK"