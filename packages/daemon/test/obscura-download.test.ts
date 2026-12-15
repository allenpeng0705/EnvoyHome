// V-OUT-33 — Obscura download resilience (Windows curl fallback + error text).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  formatObscuraNetworkError,
  shouldRetryObscuraDownloadWithCurl,
  downloadObscuraArchive,
} from "../dist/obscura-download.js";
import { OBSCURA_CATALOG } from "../dist/obscura-catalog.js";

const winEntry = OBSCURA_CATALOG.find((e) => e.id === "win32-x64");
assert.ok(winEntry);

test("formatObscuraNetworkError unwraps fetch failed cause", () => {
  const inner = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  const outer = new Error("fetch failed", { cause: inner });
  const text = formatObscuraNetworkError(outer);
  assert.match(text, /fetch failed/i);
  assert.match(text, /ECONNREFUSED|connect/i);
});

test("shouldRetryObscuraDownloadWithCurl on win32 only", () => {
  const err = new Error("fetch failed");
  if (process.platform === "win32") {
    assert.equal(shouldRetryObscuraDownloadWithCurl(err), true);
  } else {
    assert.equal(shouldRetryObscuraDownloadWithCurl(err), false);
  }
});

test("shouldRetryObscuraDownloadWithCurl on HTTP 5xx (win32)", () => {
  const err = new Error("envoyhome.obscura_download_failed: HTTP 503");
  if (process.platform === "win32") {
    assert.equal(shouldRetryObscuraDownloadWithCurl(err), true);
  } else {
    assert.equal(shouldRetryObscuraDownloadWithCurl(err), false);
  }
});

test("downloadObscuraArchive uses curl fallback when fetch fails on win32", async () => {
  if (process.platform !== "win32") return;
  const stateDir = await mkdtemp(join(tmpdir(), "eh-obscura-dl-"));
  const dest = join(stateDir, winEntry!.fileName);
  const payload = Buffer.from("obscura-curl-fallback-test");
  const sha = createHash("sha256").update(payload).digest("hex");
  try {
    let spawnCalls = 0;
    const mockSpawn = () => {
      spawnCalls += 1;
      const child = new EventEmitter() as ChildProcess & EventEmitter;
      (child as { stderr: EventEmitter }).stderr = new EventEmitter();
      (child as { kill: () => void }).kill = () => undefined;
      process.nextTick(async () => {
        await writeFile(`${dest}.partial`, payload);
        child.emit("close", 0);
      });
      return child;
    };

    await downloadObscuraArchive({
      url: winEntry!.url,
      destPath: dest,
      signal: new AbortController().signal,
      maxBytes: 100_000_000,
      expectedSha256: sha,
      onProgress: () => {},
      fetchImpl: async () => {
        throw new Error("fetch failed");
      },
      spawnImpl: mockSpawn as never,
    });
    assert.equal(spawnCalls, 1);
  } finally {
    await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
  }
});