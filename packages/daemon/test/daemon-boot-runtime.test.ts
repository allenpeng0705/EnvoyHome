/**
 * Daemon must bind WS even when browser-runtime overlay is stale or overlay throws.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, after } from "node:test";

import { startDaemon } from "../dist/daemon.js";
import { RUNTIME_DIR } from "../dist/browser-runtime-ota.js";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      if (!addr || typeof addr === "string") {
        s.close(() => reject(new Error("no port")));
        return;
      }
      const port = addr.port;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

let daemons: Awaited<ReturnType<typeof startDaemon>>[] = [];

after(async () => {
  for (const d of daemons) {
    await d.stop().catch(() => undefined);
  }
});

test("startDaemon succeeds with cross-platform stale browser-runtime active.json", async () => {
  const stateDir = join(tmpdir(), `eh-boot-${Date.now()}`);
  const pack = join(stateDir, RUNTIME_DIR, "bad-pack");
  await mkdir(pack, { recursive: true });
  await writeFile(join(pack, "package.json"), "{}\n");
  await writeFile(
    join(pack, "manifest.json"),
    `${JSON.stringify({
      harnessCommit: "e".repeat(40),
      platform: process.platform === "win32" ? "darwin" : "win32",
      arch: "arm64",
    })}\n`,
  );
  await writeFile(
    join(stateDir, RUNTIME_DIR, "active.json"),
    `${JSON.stringify({
      harnessCommit: "e".repeat(40),
      runtimeApiVersion: 1,
      appliedAt: new Date().toISOString(),
      packRoot: pack,
    })}\n`,
  );

  const wsPort = await freePort();
  const httpPort = await freePort();
  const daemon = await startDaemon({
    config: { stateDir, wsPort, httpPort, meshHostingEnabled: false },
    packageVersion: "0.7.4",
    managedBy: "app",
  });
  daemons.push(daemon);
  assert.ok(existsSync(join(stateDir, "daemon.claim.json")));
  assert.equal(existsSync(join(stateDir, RUNTIME_DIR, "active.json")), false);
  await daemon.stop();
  daemons = daemons.filter((d) => d !== daemon);
  await rm(stateDir, { recursive: true, force: true });
});