/**
 * V-OUT / Design §9.5f — turn-finished + transcript persistence of webGrounding.
 */

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flushLoop, __resetActiveXForTests } from "@envoyhome/test-utils";
import type { ModelProvider } from "@envoyhome/providers";
import { startDaemon, type RunningDaemon } from "../dist/index.js";
import { __setEngineReadinessForTests, __resetEngineReadinessForTests } from "../dist/engine-auto.js";

const daemons: RunningDaemon[] = [];

after(async () => {
  __resetEngineReadinessForTests();
  __resetActiveXForTests();
  for (const d of daemons.splice(0)) {
    await d.stop().catch(() => undefined);
  }
});

async function boot(): Promise<RunningDaemon> {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-wg-turn-"));
  const daemon = await startDaemon({
    config: { wsPort: 0, httpPort: 0, stateDir, hatchApiKey: "k-wg" },
    packageVersion: "0.0.0-test",
  });
  daemons.push(daemon);
  return daemon;
}

test("home:turn-finished and getTranscript carry webGrounding after web_search", async () => {
  __setEngineReadinessForTests({ obscuraReady: true, chromiumReady: false });
  const daemon = await boot();
  const stateDir = daemon.config.stateDir;

  await daemon.accounts.create({ accountId: "alice", displayName: "Alice" });
  const opened = await daemon.turns.openSession({ accountId: "alice" });
  const sessionId = String(opened.sessionId);

  daemon.webSearch.fetchImpl = (async (url) => {
    if (String(url).includes("duckduckgo.com")) {
      return new Response(
        `<a class="result__a" href="https://news.example/article">News</a>`,
        { status: 200 },
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;

  const finished: Array<Record<string, unknown>> = [];
  daemon.events.asNodeService().on("home:turn-finished", (data) => {
    finished.push(data as Record<string, unknown>);
  });

  const stub: ModelProvider = {
    id: "stub-wg",
    kind: "llama-cpp",
    label: "stub",
    async complete() {
      return {
        text: "Here is what I found.",
        model: "stub",
        usage: { promptTokens: 1, completionTokens: 1 },
      };
    },
    describe() {
      return { id: "stub-wg", kind: "llama-cpp", label: "stub", hasSecret: false };
    },
  };
  daemon.providers.getRouter().setLocal(stub);

  await daemon.turns.sendMessage({
    accountId: "alice",
    sessionId,
    text: "search news",
    callerKind: "loopback-owner",
    plannedTools: [{ tool: "web_search", args: { query: "today news" } }],
    completionText: "Here is what I found.",
  });

  const deadline = Date.now() + 12_000;
  while (finished.length === 0 && Date.now() < deadline) {
    await flushLoop(25);
  }
  assert.ok(finished.length >= 1, "expected home:turn-finished");
  const ev = finished[0]!;
  assert.equal(ev.status, "ok");
  const wg = ev.webGrounding as Record<string, unknown> | undefined;
  assert.ok(wg, "expected webGrounding on turn-finished");
  assert.equal(wg.source, "web_search");
  assert.equal(wg.ok, true);
  assert.ok((wg.hitCount as number) >= 1);

  await flushLoop(30);
  const rows = await daemon.turns.getTranscript("alice", sessionId);
  const assistant = rows.filter((r) => r.role === "assistant" && r.turnId === ev.turnId);
  assert.ok(assistant.length >= 1);
  const persisted = assistant[assistant.length - 1]!.webGrounding as Record<string, unknown>;
  assert.equal(persisted?.source, "web_search");
  assert.equal(persisted?.ok, true);

  await daemon.stop();
  await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
  const idx = daemons.indexOf(daemon);
  if (idx >= 0) daemons.splice(idx, 1);
});