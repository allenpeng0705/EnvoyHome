#!/usr/bin/env node
// DEPRECATED — Oasis versions live in envoy-harness only. Use: pnpm harness:update
//
// This script exits with instructions. Former usage updated @envoyhome/daemon directly.

console.error(
  "oasis:update is deprecated.\n" +
    "  Oasis SDK pins live in envoy-harness — bump the harness commit instead:\n" +
    "    pnpm harness:update\n" +
    "  See design_doc/agreed/Oasis-via-Envoy-Harness.md and docs/oasis-browser.md",
);
process.exit(2);
