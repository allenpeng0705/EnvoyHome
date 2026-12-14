import assert from "node:assert/strict";
import test from "node:test";
import { MemorySecretStore, createOpenAICompatProvider } from "@envoyhome/providers";
import { wrapHomeLocalChatProvider } from "../dist/local-engine/wire-model.js";
import { HOME_STRATA_PROVIDER_ID } from "../dist/local-engine/ports.js";

test("wrapHomeLocalChatProvider uses served id over stale provider row model", async () => {
  let postedModel = "";
  const secrets = new MemorySecretStore();
  secrets.set(HOME_STRATA_PROVIDER_ID, "key");
  const mockFetch: typeof fetch = async (url, init) => {
    const path = String(url);
    if (path.endsWith("/models")) {
      return new Response(
        JSON.stringify({ data: [{ id: "qwen3.8-flash-next-q2_0" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    postedModel = body.model ?? "";
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const inner = createOpenAICompatProvider({
    id: HOME_STRATA_PROVIDER_ID,
    label: "Strata",
    baseUrl: "http://mock.test/v1",
    defaultModel: "Inkling-2-Mini",
    secrets,
    fetchImpl: mockFetch,
  });
  const wrapped = wrapHomeLocalChatProvider(
    inner,
    {
      id: HOME_STRATA_PROVIDER_ID,
      baseUrl: "http://mock.test/v1",
      model: "Inkling-2-Mini",
    },
    () => secrets.get(HOME_STRATA_PROVIDER_ID),
    { fetchImpl: mockFetch },
  );
  await wrapped.complete({
    messages: [{ role: "user", content: "hi" }],
  });
  assert.equal(postedModel, "qwen3.8-flash-next-q2_0");
});