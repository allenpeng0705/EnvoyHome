import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { homePaths } from "../dist/home-paths.js";
import { evaluateLocalProviderHealthy } from "../dist/local-engine/local-health.js";
import {
  HOME_LOCAL_PROVIDER_ID,
  HOME_STRATA_PROVIDER_ID,
} from "../dist/local-engine/ports.js";

test("evaluateLocalProviderHealthy: Strata family mismatch → unhealthy", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-lhealth-"));
  const paths = homePaths(stateDir);
  await mkdir(paths.localEngineStrataDir, { recursive: true });
  await writeFile(
    paths.localEngineStrataConfigJson,
    JSON.stringify({ activeFamilyId: "inkling-2-mini" }),
    { mode: 0o600 },
  );
  const mockFetch: typeof fetch = async (url) => {
    if (String(url).endsWith("/models")) {
      return new Response(
        JSON.stringify({ data: [{ id: "qwen3.8-flash-next-q2_0" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("", { status: 404 });
  };
  const ok = await evaluateLocalProviderHealthy(
    {
      id: HOME_STRATA_PROVIDER_ID,
      kind: "local_openai_compat",
      enabled: true,
      baseUrl: "http://127.0.0.1:18794/v1",
    },
    { paths, fetchImpl: mockFetch },
  );
  assert.equal(ok, false);
});

test("evaluateLocalProviderHealthy: borrowed home local → unhealthy", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-lhealth-b-"));
  const paths = homePaths(stateDir);
  const ok = await evaluateLocalProviderHealthy(
    {
      id: HOME_LOCAL_PROVIDER_ID,
      kind: "local_llama_cpp",
      enabled: true,
      baseUrl: "http://127.0.0.1:18792/v1",
    },
    { paths, localEngineBorrowed: true },
  );
  assert.equal(ok, false);
});