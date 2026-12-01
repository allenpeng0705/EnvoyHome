// B6 acceptance: V-HAR-* / V-LLM-* (daemon wiring) + sandbox isolation.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flushLoop, __resetActiveXForTests } from "@envoyhome/test-utils";
import { startDaemon, type RunningDaemon } from "../dist/index.js";
import { canonicalDigest } from "@envoyhome/harness-host";
import { PathJailError, safeJoin } from "../dist/index.js";

const daemons: RunningDaemon[] = [];

after(async () => {
  __resetActiveXForTests();
  for (const d of daemons.splice(0)) {
    await d.stop().catch(() => undefined);
  }
});

async function boot() {
  const stateDir = await mkdtemp(join(tmpdir(), "envoyhome-b6-"));
  const daemon = await startDaemon({
    config: { wsPort: 0, httpPort: 0, stateDir, hatchApiKey: "k" },
    packageVersion: "0.0.0-test",
  });
  daemons.push(daemon);
  return {
    daemon,
    stateDir,
    cleanup: async () => {
      await daemon.stop().catch(() => undefined);
      const idx = daemons.indexOf(daemon);
      if (idx >= 0) daemons.splice(idx, 1);
      // Memory/audit writers can still be flushing; retry ENOTEMPTY instead of
      // failing teardown (the turn itself already asserted).
      await rm(stateDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    },
  };
}

async function rpc(
  port: number,
  method: string,
  params: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const { WebSocket } = await import("ws");
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error("timeout"));
    }, 8_000);
    socket.on("message", (raw) => {
      const message = JSON.parse(String(raw)) as Record<string, unknown>;
      if (message["id"] !== 1) return;
      clearTimeout(timer);
      socket.close();
      resolve(message);
    });
    socket.on("open", () => socket.send(JSON.stringify({ id: 1, method, params })));
    socket.on("error", reject);
  });
}

/**
 * Poll until `ok(value)`, or the deadline passes (then return the last value so
 * the caller's assertion reports the real shape). `sendMessage` is fire-and-
 * forget, and a single `flushLoop()` is a race on a loaded machine. Reads may
 * briefly throw while the session is still being registered — retried too.
 */
async function waitFor<T>(
  read: () => Promise<T>,
  ok: (value: T) => boolean,
  timeoutMs = 5_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const value = await read();
      if (ok(value) || Date.now() >= deadline) return value;
    } catch (err) {
      if (Date.now() >= deadline) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test("V-HAR-1: openSession + sendMessage turn under account A", async () => {
  const { daemon, cleanup } = await boot();
  await rpc(daemon.config.wsPort, "home.createAccount", {
    accountId: "alice",
    displayName: "Alice",
  });
  const opened = await rpc(daemon.config.wsPort, "home.openSession", { accountId: "alice" });
  assert.equal(opened["error"], undefined);
  const sessionId = (opened["result"] as { sessionId: string }).sessionId;

  await daemon.providers.setProvider({
    id: "local",
    kind: "local_openai_compat",
    baseUrl: "http://127.0.0.1:9",
    model: "m",
    enabled: true,
  });
  await daemon.providers.setMode("alice", "local");

  const sent = await daemon.turns.sendMessage({
    accountId: "alice",
    sessionId,
    text: "hello",
    callerKind: "loopback-owner",
    completionText: "hi from harness",
  });
  assert.equal(sent.status, "started");
  for (let i = 0; i < 50 && daemon.turns.activeTurnCount() > 0; i++) {
    await flushLoop(5);
  }
  const transcript = await daemon.turns.getTranscript("alice", sessionId);
  assert.ok(transcript.some((m) => m["text"] === "hi from harness"));
  await cleanup();
});

test("V-HAR-3: write outside sandbox_root fails", () => {
  const root = join(tmpdir(), "sandbox-a");
  assert.throws(() => safeJoin(root, "../../../etc/passwd"), PathJailError);
});

test("V-HAR-5: unknown / removed adapter cannot be set (confirm gate unit-tested in harness-host)", async () => {
  const { daemon, cleanup } = await boot();
  // Codex (ACP) removed from the v1 catalogue — even confirm must fail closed.
  const denied = await rpc(daemon.config.wsPort, "home.setHarness", {
    harnessId: "codex-adapter",
    confirm: true,
  });
  assert.ok(denied["error"]);
  const ok = await rpc(daemon.config.wsPort, "home.setHarness", {
    harnessId: "envoy-harness",
  });
  assert.equal(ok["error"], undefined);
  await cleanup();
});

test("V-HAR-6: harness sandbox_root scoped to account", async () => {
  const { daemon, cleanup } = await boot();
  assert.throws(
    () => daemon.turns.assertSandboxScope("alice", daemon.config.stateDir),
    /sandbox_root out of scope/,
  );
  await cleanup();
});

test("V-LLM-2/4: setProvider swap + secret not listed", async () => {
  const { daemon, cleanup } = await boot();
  await daemon.providers.setProvider({
    id: "cloud",
    kind: "cloud_openai_compat",
    baseUrl: "http://127.0.0.1:9",
    enabled: true,
  });
  await daemon.providers.setProviderSecret("cloud", "sk-test-secret");
  const listed = daemon.providers.listProviders("alice");
  assert.equal(JSON.stringify(listed).includes("sk-test-secret"), false);
  const cloud = listed.providers.find((p) => p.id === "cloud") as { hasSecret?: boolean };
  assert.equal(cloud?.hasSecret, true);
  // Replace key (edit path) — still write-only / never echoed.
  await daemon.providers.setProviderSecret("cloud", "  sk-rotated-secret  ");
  const listed2 = daemon.providers.listProviders("alice");
  assert.equal(JSON.stringify(listed2).includes("sk-rotated-secret"), false);
  assert.equal(
    (listed2.providers.find((p) => p.id === "cloud") as { hasSecret?: boolean })?.hasSecret,
    true,
  );
  await assert.rejects(
    () => daemon.providers.setProviderSecret("missing-provider", "sk-x"),
    /unknown provider/,
  );
  await assert.rejects(() => daemon.providers.setProviderSecret("cloud", "   "), /secret value required/);
  // Wire path (V-LLM-4): same rejects via home.setProviderSecret + mapStoreError.
  const missingRpc = await rpc(daemon.config.wsPort, "home.setProviderSecret", {
    id: "missing-provider",
    value: "sk-x",
  });
  assert.ok(missingRpc["error"]);
  assert.match(JSON.stringify(missingRpc["error"]), /unknown provider|bad_params/);
  const emptyRpc = await rpc(daemon.config.wsPort, "home.setProviderSecret", {
    id: "cloud",
    value: "   ",
  });
  assert.ok(emptyRpc["error"]);
  assert.match(JSON.stringify(emptyRpc["error"]), /secret value required|bad_params/);
  const okRpc = await rpc(daemon.config.wsPort, "home.setProviderSecret", {
    id: "cloud",
    field: "apiKey",
    value: "sk-via-rpc",
  });
  assert.equal(okRpc["error"], undefined);
  assert.equal(JSON.stringify(okRpc).includes("sk-via-rpc"), false);
  const tested = await daemon.providers.testProvider("cloud");
  assert.equal(tested.ok, false);
  assert.ok(tested.error);
  assert.equal(JSON.stringify(tested).includes("sk-via-rpc"), false);
  assert.equal(JSON.stringify(tested).includes("sk-rotated-secret"), false);
  await rpc(daemon.config.wsPort, "home.setModelMode", { accountId: "alice", mode: "cloud" });
  await cleanup();
});

test("V-LLM-5: default provider + auto-switch off", async () => {
  const { daemon, cleanup } = await boot();
  await daemon.providers.setProvider({
    id: "local-a",
    kind: "local_openai_compat",
    baseUrl: "http://127.0.0.1:9",
    enabled: true,
    paramCountB: 8,
  });
  await daemon.providers.setProvider({
    id: "cloud-b",
    kind: "cloud_openai_compat",
    baseUrl: "http://127.0.0.1:9",
    enabled: true,
  });
  // Cloud-only (safe default): uses cloud defaultProviderId; local is not a default pick.
  await daemon.providers.setPlacementFilter("alice", "cloud");
  await daemon.providers.setDefaultProvider("alice", "cloud-b");
  await daemon.providers.setAutoModelSwitch("alice", false);
  const listed = daemon.providers.listProviders("alice");
  assert.equal(listed.defaultProviderId, "cloud-b");
  assert.equal(listed.autoModelSwitch.enabled, false);
  assert.equal(listed.placementFilter, "cloud");
  assert.equal(listed.placementPreference, "cloud");
  const picked = daemon.providers.getRouter().pick({
    mode: listed.mode,
    placementFilter: listed.placementFilter,
    defaultProviderId: listed.defaultProviderId,
    autoModelSwitch: listed.autoModelSwitch.enabled,
  });
  assert.equal(picked.id, "cloud-b");
  await cleanup();
});

test("V-LLM-6: auto-switch emits home:route-decided with needClass", async () => {
  const { daemon, cleanup } = await boot();
  await daemon.providers.setProvider({
    id: "local-a",
    kind: "local_openai_compat",
    baseUrl: "http://127.0.0.1:9",
    enabled: true,
    paramCountB: 8,
    costRank: 0,
  });
  await daemon.providers.setProvider({
    id: "cloud-b",
    kind: "cloud_openai_compat",
    baseUrl: "http://127.0.0.1:9",
    enabled: true,
    paramCountB: 70,
    costRank: 100,
  });
  await daemon.providers.setPlacementFilter("alice", "any");
  await daemon.providers.setDefaultProvider("alice", "cloud-b");
  await daemon.providers.setAutoModelSwitch("alice", true);
  const events: Array<Record<string, unknown>> = [];
  daemon.events.asNodeService().on("home:route-decided", (data) => {
    events.push(data as Record<string, unknown>);
  });
  await rpc(daemon.config.wsPort, "home.createAccount", {
    accountId: "alice",
    displayName: "Alice",
  });
  const opened = await rpc(daemon.config.wsPort, "home.openSession", {
    accountId: "alice",
  });
  const sessionId = (opened["result"] as { sessionId: string }).sessionId;
  await daemon.turns.sendMessage({
    accountId: "alice",
    sessionId,
    text: "Please architect and implement a distributed lock",
    callerKind: "test",
    completionText: "ok",
  });
  await flushLoop(40);
  assert.ok(events.length >= 1, "expected home:route-decided");
  const last = events[events.length - 1]!;
  assert.equal(last["reason"], "auto_switch");
  assert.equal(last["needClass"], "hard");
  assert.equal(last["providerId"], "cloud-b");
  await cleanup();
});

test("setDefaultProvider refuses local (default is cloud-only)", async () => {
  const { daemon, cleanup } = await boot();
  await daemon.providers.setProvider({
    id: "local-a",
    kind: "local_openai_compat",
    baseUrl: "http://127.0.0.1:9",
    enabled: true,
  });
  await daemon.providers.setProvider({
    id: "cloud-b",
    kind: "cloud_openai_compat",
    baseUrl: "http://127.0.0.1:9",
    enabled: true,
  });
  await assert.rejects(
    () => daemon.providers.setDefaultProvider("alice", "local-a"),
    /must be a cloud provider/,
  );
  await cleanup();
});

test("V-SEC-8: grant permits unattended exec", async () => {
  const { daemon, cleanup } = await boot();
  await rpc(daemon.config.wsPort, "home.createAccount", { accountId: "alice", displayName: "Alice" });
  const opened = await rpc(daemon.config.wsPort, "home.openSession", { accountId: "alice" });
  const sessionId = (opened["result"] as { sessionId: string }).sessionId;
  const digest = canonicalDigest({ cmd: "echo ok" });
  await daemon.turns.approvals.writeGrant({
    accountId: "alice",
    tool: "exec",
    argsDigest: digest,
    risk: "exec",
    grantedBy: "loopback-owner",
    expiresAt: null,
  });
  await daemon.turns.sendMessage({
    accountId: "alice",
    sessionId,
    text: "run",
    callerKind: "loopback-owner",
    origin: "unattended",
    plannedTools: [{ tool: "exec", args: { cmd: "echo ok" } }],
    completionText: "done",
  });
  const transcript = await waitFor(
    () => daemon.turns.getTranscript("alice", sessionId),
    (rows) => rows.some((m) => m["kind"] === "tool_result" || m["text"] === "done"),
  );
  assert.ok(transcript.some((m) => m["kind"] === "tool_result" || m["text"] === "done"));
  await cleanup();
});
