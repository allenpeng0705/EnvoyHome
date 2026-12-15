// V-P2-AGENT-9/10 — daemon wiring: parent Agent (default) vs runTurn fallback both get per-turn catalogue.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flushLoop, __resetActiveXForTests } from "@envoyhome/test-utils";
import type { CompletionRequest, ModelProvider } from "@envoyhome/providers";
import { startDaemon, type RunningDaemon } from "../dist/index.js";

const daemons: RunningDaemon[] = [];

after(async () => {
  __resetActiveXForTests();
  for (const d of daemons.splice(0)) {
    await d.stop().catch(() => undefined);
  }
});

async function boot() {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-parent-catalog-"));
  const daemon = await startDaemon({
    config: { wsPort: 0, httpPort: 0, stateDir, hatchApiKey: "k-pcat" },
    packageVersion: "0.0.0-test",
  });
  daemons.push(daemon);
  return {
    daemon,
    cleanup: async () => {
      await daemon.stop().catch(() => undefined);
      const idx = daemons.indexOf(daemon);
      if (idx >= 0) daemons.splice(idx, 1);
      await rm(stateDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    },
  };
}

function stubProvider(
  onComplete: (req: CompletionRequest) => ReturnType<ModelProvider["complete"]>,
): ModelProvider {
  return {
    id: "stub-catalog",
    kind: "llama-cpp",
    label: "stub",
    async complete(req) {
      return onComplete(req);
    },
    describe() {
      return {
        id: "stub-catalog",
        kind: "llama-cpp",
        label: "stub",
        hasSecret: false,
        supportsTools: true,
      };
    },
  };
}

async function drainTurns(daemon: RunningDaemon): Promise<void> {
  for (let i = 0; i < 80 && daemon.turns.activeTurnCount() > 0; i++) {
    await flushLoop(5);
  }
  assert.equal(daemon.turns.activeTurnCount(), 0, "turn did not finish");
}

async function runCatalogTurn(opts: {
  parentAgentEnv: "default-on" | "off";
}): Promise<{ toolNames: string[][]; nativeStyles: string[] }> {
  const prev = process.env.ENVOYHOME_PARENT_AGENT;
  try {
    if (opts.parentAgentEnv === "off") {
      process.env.ENVOYHOME_PARENT_AGENT = "0";
    } else {
      delete process.env.ENVOYHOME_PARENT_AGENT;
    }

    const { daemon, cleanup } = await boot();
    const toolSnapshots: string[][] = [];
    const nativeStyles: string[] = [];
    daemon.events.asNodeService().on("home:turn-delta", (data) => {
      const d = data as { kind?: string; toolInvokeStyle?: string };
      if (d.kind === "tool_call" && d.toolInvokeStyle) {
        nativeStyles.push(d.toolInvokeStyle);
      }
    });

    let round = 0;
    const stub = stubProvider(async (req) => {
      if (req.tools?.length) {
        toolSnapshots.push(req.tools.map((t) => t.name).sort());
        round += 1;
        if (round === 1) {
          return {
            text: "",
            model: "stub",
            providerId: "stub-catalog",
            toolCalls: [
              {
                id: "c1",
                name: "read_file",
                args: { path: "notes.txt" },
              },
            ],
            usage: { promptTokens: 1, completionTokens: 1 },
          };
        }
      }
      return {
        text: "Read complete.",
        model: "stub",
        providerId: "stub-catalog",
        usage: { promptTokens: 1, completionTokens: 1 },
      };
    });
    daemon.providers.getRouter().setLocal(stub);

    await daemon.accounts.create({ accountId: "alice", displayName: "Alice" });
    const opened = await daemon.turns.openSession({ accountId: "alice", purpose: "general" });
    const sessionId = String(opened.sessionId);

    await daemon.turns.sendMessage({
      accountId: "alice",
      sessionId,
      text: "Read notes.txt in my sandbox",
      callerKind: "loopback-owner",
      origin: "attended",
    });
    await drainTurns(daemon);
    await cleanup();
    return { toolNames: toolSnapshots, nativeStyles };
  } finally {
    if (prev === undefined) delete process.env.ENVOYHOME_PARENT_AGENT;
    else process.env.ENVOYHOME_PARENT_AGENT = prev;
  }
}

test("V-P2-AGENT-10: default parent Agent passes per-turn native catalogue", async () => {
  const { toolNames, nativeStyles } = await runCatalogTurn({ parentAgentEnv: "default-on" });
  assert.ok(toolNames.length >= 1, "expected model complete with tools");
  const wire = toolNames[0]!;
  assert.ok(wire.includes("read_file"), `missing read_file: ${wire.join(",")}`);
  assert.equal(
    wire.includes("ha_call_service"),
    false,
    "general turn must not include ha actuation on wire",
  );
  assert.ok(
    wire.some((n) => n === "write_file" || n === "memory_search" || n === "web_search"),
    "agent core tools expected on wire",
  );
  assert.ok(nativeStyles.includes("native"), `toolInvokeStyle native expected; got ${nativeStyles}`);
});

test("V-P2-AGENT-9: ENVOYHOME_PARENT_AGENT=0 runTurn still passes native catalogue", async () => {
  const { toolNames, nativeStyles } = await runCatalogTurn({ parentAgentEnv: "off" });
  assert.ok(toolNames.length >= 1, "expected runTurn native tools on wire");
  const wire = toolNames[0]!;
  assert.ok(wire.includes("read_file"));
  assert.equal(wire.includes("ha_call_service"), false);
  assert.ok(nativeStyles.includes("native"), `toolInvokeStyle native expected; got ${nativeStyles}`);
});