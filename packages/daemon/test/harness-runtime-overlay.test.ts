import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { applyHarnessRuntimeOverlay } from "../dist/harness-runtime-overlay.js";

test("applyHarnessRuntimeOverlay copies harness dist and skills into bundle dir", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-overlay-"));
  const pack = join(root, "pack");
  const bundle = join(root, "bundle");
  await mkdir(join(pack, "dist"), { recursive: true });
  await mkdir(join(pack, "skills", "oasis-browser"), { recursive: true });
  await writeFile(join(pack, "package.json"), '{"name":"@envoymesh/envoy-harness"}\n');
  await writeFile(join(pack, "dist", "cli.js"), "export {};\n");
  await writeFile(join(pack, "skills", "oasis-browser", "SKILL.md"), "---\nname: t\n---\n");
  await mkdir(bundle, { recursive: true });

  applyHarnessRuntimeOverlay(bundle, pack);

  const harnessNm = join(bundle, "node_modules", "@envoymesh", "envoy-harness", "dist", "cli.js");
  assert.ok(existsSync(harnessNm));
  assert.ok(existsSync(join(bundle, "skills-harness", "oasis-browser", "SKILL.md")));
});