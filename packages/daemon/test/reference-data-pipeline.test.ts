// Reference sample workflow — samples/workflows/reference_data_pipeline.yml (V-DAG-3 tooling).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile, access, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { flushLoop, __resetActiveXForTests } from "@envoyhome/test-utils";
import { validateWorkflowYaml } from "@envoyhome/workflows";
import { startDaemon, type RunningDaemon, homePaths } from "../dist/index.js";
import { workflowToolNameSet } from "../dist/workflow-tools.js";

const daemons: RunningDaemon[] = [];
const repoSamples = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../samples/workflows",
);

after(async () => {
  __resetActiveXForTests();
  for (const d of daemons.splice(0)) {
    await d.stop().catch(() => undefined);
  }
});

async function boot() {
  const stateDir = await mkdtemp(join(tmpdir(), "envoyhome-ref-pipe-"));
  const daemon = await startDaemon({
    config: { wsPort: 0, httpPort: 0, stateDir, hatchApiKey: "k" },
    packageVersion: "0.0.0-test",
  });
  daemons.push(daemon);
  return {
    daemon,
    stateDir,
    cleanup: async () => {
      await daemon.turns.drainForTests().catch(() => undefined);
      await daemon.stop().catch(() => undefined);
      const idx = daemons.indexOf(daemon);
      if (idx >= 0) daemons.splice(idx, 1);
      await rm(stateDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    },
  };
}

test("reference_data_pipeline.yml validates", async () => {
  const yaml = await readFile(join(repoSamples, "reference_data_pipeline.yml"), "utf8");
  const v = validateWorkflowYaml(yaml);
  assert.equal(v.ok, true, v.error);
});

test("reference_data_pipeline_sql.yml validates (sql_* require DuckDB at runtime)", async () => {
  const yaml = await readFile(join(repoSamples, "reference_data_pipeline_sql.yml"), "utf8");
  const v = validateWorkflowYaml(yaml);
  assert.equal(v.ok, true, v.error);
});

test("reference data pipeline test-run produces chart + exports", async () => {
  const { daemon, stateDir, cleanup } = await boot();
  try {
    const accountId = "alice";
    await daemon.accounts.create({ accountId, displayName: "Alice" });
    const filesRoot = homePaths(stateDir).accountFiles(accountId);
    await mkdir(join(filesRoot, "documents"), { recursive: true });
    await writeFile(
      join(filesRoot, "documents", "sample-sales.csv"),
      "Region,Sales\nNorth,12\nSouth,9\nEast,15\nNorth,12\n",
      "utf8",
    );

    const yaml = await readFile(join(repoSamples, "reference_data_pipeline.yml"), "utf8");
    const known = await workflowToolNameSet({
      skills: daemon.skills,
      channels: daemon.channels,
    });
    await daemon.workflows.put(yaml, undefined, known);

    const { results } = await daemon.turns.runWorkflowTest({
      accountId,
      workflowId: "reference_data_pipeline",
    });
    assert.equal(results.length, 5);
    assert.ok(results.every((r) => r.ok), JSON.stringify(results, null, 2));

    for (const rel of [
      "output/charts/reference-data-pipeline.png",
      "output/exports/reference-data-pipeline-cleaned.xlsx",
      "output/exports/reference-data-pipeline-cleaned.csv",
      "output/reference-data-pipeline-manifest.txt",
    ]) {
      await access(join(filesRoot, rel));
    }
    await flushLoop();
  } finally {
    await cleanup();
  }
});