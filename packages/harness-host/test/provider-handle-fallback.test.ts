/**
 * V-LLM-12 — ProviderHandle mid-turn local→cloud soft-fallback.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  MemorySecretStore,
  MixRouter,
  createOpenAICompatProvider,
  type ModelProvider,
  type ProviderSlot,
} from "@envoyhome/providers";
import { ProviderHandle } from "../dist/provider-handle.js";

function provider(
  id: string,
  complete: ModelProvider["complete"],
): ModelProvider {
  const secrets = new MemorySecretStore();
  const base = createOpenAICompatProvider({
    id,
    label: id,
    baseUrl: "http://127.0.0.1:9",
    defaultModel: "m",
    secrets,
    fetchImpl: async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: id } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  });
  return {
    ...base,
    id,
    complete,
  };
}

test("V-LLM-12: Smart Routing local model 404 retries cloud once", async () => {
  let localCalls = 0;
  let cloudCalls = 0;
  const local = provider("local", async () => {
    localCalls += 1;
    throw new Error("provider local HTTP 404: model_not_found");
  });
  const cloud = provider("cloud", async () => {
    cloudCalls += 1;
    return { text: "from-cloud", model: "m" };
  });
  const router = new MixRouter();
  router.setPool([
    { provider: local, placement: "local", healthy: true },
    { provider: cloud, placement: "cloud", healthy: true },
  ]);
  const handle = new ProviderHandle({
    router,
    mode: "mix",
    placementFilter: "any",
    localCloudFallback: true,
    localProviderIds: ["local"],
    defaultProviderId: "local",
  });
  const out = await handle.complete({
    messages: [{ role: "user", content: "hi" }],
  });
  assert.equal(out.text, "from-cloud");
  assert.equal(localCalls, 1);
  assert.equal(cloudCalls, 1);
});

test("V-LLM-12: mid-turn failoverable local error retries cloud once", async () => {
  let localCalls = 0;
  let cloudCalls = 0;
  const local = provider("local", async () => {
    localCalls += 1;
    throw new Error("fetch failed ECONNREFUSED");
  });
  const cloud = provider("cloud", async () => {
    cloudCalls += 1;
    return { text: "from-cloud", model: "m" };
  });
  const router = new MixRouter();
  router.setPool([
    { provider: local, placement: "local", healthy: true } satisfies ProviderSlot,
    { provider: cloud, placement: "cloud", healthy: true } satisfies ProviderSlot,
  ]);
  const reasons: string[] = [];
  const handle = new ProviderHandle({
    router,
    mode: "local",
    placementFilter: "local",
    localCloudFallback: true,
    defaultProviderId: "cloud",
    onPicked: (d) => reasons.push(d.reason),
  });
  const out = await handle.complete({
    messages: [{ role: "user", content: "hi" }],
  });
  assert.equal(out.text, "from-cloud");
  assert.equal(out.providerId, "cloud");
  assert.equal(localCalls, 1);
  assert.equal(cloudCalls, 1);
  assert.ok(reasons.includes("local_fallback"));
});

test("V-LLM-12: non-failoverable local error does not retry cloud", async () => {
  const local = provider("local", async () => {
    throw new Error("401 unauthorized invalid api key");
  });
  const cloud = provider("cloud", async () => ({ text: "cloud", model: "m" }));
  const router = new MixRouter();
  router.setPool([
    { provider: local, placement: "local", healthy: true },
    { provider: cloud, placement: "cloud", healthy: true },
  ]);
  const handle = new ProviderHandle({
    router,
    mode: "local",
    placementFilter: "local",
    localCloudFallback: true,
    defaultProviderId: "cloud",
  });
  await assert.rejects(
    () => handle.complete({ messages: [{ role: "user", content: "hi" }] }),
    /401 unauthorized/,
  );
});

test("V-LLM-12: forceLocal mid-turn never retries cloud", async () => {
  const local = provider("local", async () => {
    throw new Error("connection refused");
  });
  const cloud = provider("cloud", async () => ({ text: "cloud", model: "m" }));
  const router = new MixRouter();
  router.setPool([
    { provider: local, placement: "local", healthy: true },
    { provider: cloud, placement: "cloud", healthy: true },
  ]);
  const handle = new ProviderHandle({
    router,
    mode: "local",
    placementFilter: "local",
    localCloudFallback: true,
    forceLocal: true,
    defaultProviderId: "cloud",
  });
  await assert.rejects(
    () => handle.complete({ messages: [{ role: "user", content: "hi" }] }),
    /connection refused/,
  );
});

test("V-LLM-12: after mid-turn fallback, later complete sticks to cloud (no re-hammer)", async () => {
  let localCalls = 0;
  let cloudCalls = 0;
  const local = provider("local", async () => {
    localCalls += 1;
    throw new Error("fetch failed ECONNREFUSED");
  });
  const cloud = provider("cloud", async () => {
    cloudCalls += 1;
    return { text: `cloud-${cloudCalls}`, model: "m" };
  });
  const router = new MixRouter();
  router.setPool([
    { provider: local, placement: "local", healthy: true },
    { provider: cloud, placement: "cloud", healthy: true },
  ]);
  const handle = new ProviderHandle({
    router,
    mode: "local",
    placementFilter: "local",
    localCloudFallback: true,
    defaultProviderId: "cloud",
  });
  const first = await handle.complete({
    messages: [{ role: "user", content: "hi" }],
  });
  assert.equal(first.providerId, "cloud");
  assert.equal(localCalls, 1);
  assert.equal(cloudCalls, 1);
  const second = await handle.complete({
    messages: [{ role: "user", content: "again" }],
  });
  assert.equal(second.providerId, "cloud");
  assert.equal(localCalls, 1);
  assert.equal(cloudCalls, 2);
});

test("V-LLM-12: 429 is not failoverable (stay-local-or-fail)", async () => {
  const local = provider("local", async () => {
    throw Object.assign(new Error("429 rate limit"), { status: 429 });
  });
  const cloud = provider("cloud", async () => ({ text: "cloud", model: "m" }));
  const router = new MixRouter();
  router.setPool([
    { provider: local, placement: "local", healthy: true },
    { provider: cloud, placement: "cloud", healthy: true },
  ]);
  const handle = new ProviderHandle({
    router,
    mode: "local",
    placementFilter: "local",
    localCloudFallback: true,
    defaultProviderId: "cloud",
  });
  await assert.rejects(
    () => handle.complete({ messages: [{ role: "user", content: "hi" }] }),
    /429/,
  );
});

test("V-LLM-12: mid-turn retry keeps requiresVision (skips non-vision cloud default)", async () => {
  let visionCalls = 0;
  const local = provider("local-vision", async () => {
    throw new Error("fetch failed ECONNREFUSED");
  });
  const cloudNoVision = provider("cloud-text", async () => ({
    text: "no-vision",
    model: "m",
  }));
  const cloudVision = provider("cloud-vision", async () => {
    visionCalls += 1;
    return { text: "from-vision-cloud", model: "m" };
  });
  const router = new MixRouter();
  router.setPool([
    {
      provider: local,
      placement: "local",
      healthy: true,
      profile: { placement: "local", supportsVision: true },
    } satisfies ProviderSlot,
    {
      provider: cloudNoVision,
      placement: "cloud",
      healthy: true,
      profile: { placement: "cloud", supportsVision: false, cloudKind: true },
    } satisfies ProviderSlot,
    {
      provider: cloudVision,
      placement: "cloud",
      healthy: true,
      profile: { placement: "cloud", supportsVision: true, cloudKind: true },
    } satisfies ProviderSlot,
  ]);
  const handle = new ProviderHandle({
    router,
    mode: "local",
    placementFilter: "local",
    localCloudFallback: true,
    requiresVision: true,
    defaultProviderId: "cloud-text",
  });
  const out = await handle.complete({
    messages: [{ role: "user", content: "describe" }],
  });
  assert.equal(out.text, "from-vision-cloud");
  assert.equal(out.providerId, "cloud-vision");
  assert.equal(visionCalls, 1);
});
