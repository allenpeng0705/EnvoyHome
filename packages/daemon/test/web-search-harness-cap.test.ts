import assert from "node:assert/strict";
import test from "node:test";
import { webSearchHarnessTimeoutMs } from "../dist/home-harness-bridge.js";

test("webSearchHarnessTimeoutMs defaults off (avoids ~2s harness grace false timeout)", () => {
  const prev = process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS;
  delete process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS;
  try {
    assert.equal(webSearchHarnessTimeoutMs(), 0);
  } finally {
    if (prev === undefined) delete process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS;
    else process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS = prev;
  }
});

test("webSearchHarnessTimeoutMs honors ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS", () => {
  const prev = process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS;
  process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS = "420000";
  try {
    assert.equal(webSearchHarnessTimeoutMs(), 420_000);
  } finally {
    if (prev === undefined) delete process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS;
    else process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS = prev;
  }
});

test("webSearchHarnessTimeoutMs treats explicit zero as off", () => {
  const prev = process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS;
  process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS = "0";
  try {
    assert.equal(webSearchHarnessTimeoutMs(), 0);
  } finally {
    if (prev === undefined) delete process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS;
    else process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS = prev;
  }
});