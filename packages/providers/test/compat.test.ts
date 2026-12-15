import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MemorySecretStore,
  createOpenAICompatProvider,
  createAnthropicCompatProvider,
  isOpenAIToolsWireRejection,
  joinProviderUrl,
  __anthropicBodyForTests,
} from "../dist/index.js";

test("isOpenAIToolsWireRejection ignores unrelated 400s", () => {
  assert.equal(isOpenAIToolsWireRejection(400, "invalid model name"), false);
  assert.equal(isOpenAIToolsWireRejection(400, "tools not supported"), true);
});

test("joinProviderUrl: /v1 base + chat completions", () => {
  assert.equal(
    joinProviderUrl("https://api.openai.com/v1", "/v1/chat/completions"),
    "https://api.openai.com/v1/chat/completions",
  );
  assert.equal(
    joinProviderUrl("http://127.0.0.1:11434/v1/", "/v1/chat/completions"),
    "http://127.0.0.1:11434/v1/chat/completions",
  );
  assert.equal(
    joinProviderUrl("https://api.anthropic.com", "/v1/messages"),
    "https://api.anthropic.com/v1/messages",
  );
  // Gemini OpenAI-compat (ai.google.dev/gemini-api/docs/openai).
  assert.equal(
    joinProviderUrl(
      "https://generativelanguage.googleapis.com/v1beta/openai",
      "/v1/chat/completions",
    ),
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  );
  assert.equal(
    joinProviderUrl(
      "https://generativelanguage.googleapis.com/v1beta/openai/",
      "/v1/chat/completions",
    ),
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  );
});

test("OpenAI-compat complete uses chat/completions + Bearer", async () => {
  const secrets = new MemorySecretStore();
  secrets.set("oai", "sk-test");
  let seenUrl = "";
  let seenAuth = "";
  const p = createOpenAICompatProvider({
    id: "oai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    secrets,
    fetchImpl: async (input, init) => {
      seenUrl = String(input);
      seenAuth = String((init?.headers as Record<string, string>)?.authorization ?? "");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "hi" } }],
          usage: { prompt_tokens: 1, completion_tokens: 2 },
        }),
        { status: 200 },
      );
    },
  });
  const result = await p.complete({ messages: [{ role: "user", content: "ping" }] });
  assert.equal(result.text, "hi");
  assert.match(seenUrl, /\/v1\/chat\/completions$/);
  assert.equal(seenAuth, "Bearer sk-test");
  assert.equal(p.describe().hasSecret, true);
});

test("OpenAI-compat sends tools + parses tool_calls", async () => {
  const secrets = new MemorySecretStore();
  let seenBody: Record<string, unknown> = {};
  const p = createOpenAICompatProvider({
    id: "local",
    label: "Local",
    baseUrl: "http://127.0.0.1:18794/v1",
    defaultModel: "inkling",
    secrets,
    fetchImpl: async (_input, init) => {
      seenBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: null,
                tool_calls: [
                  {
                    id: "c1",
                    type: "function",
                    function: {
                      name: "read_file",
                      arguments: '{"path":"a.txt"}',
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    },
  });
  const result = await p.complete({
    messages: [{ role: "user", content: "read a" }],
    tools: [{ name: "read_file", description: "read" }],
  });
  assert.ok(Array.isArray(seenBody.tools));
  assert.equal(result.toolCalls?.length, 1);
  assert.equal(result.toolCalls?.[0]?.name, "read_file");
  assert.deepEqual(result.toolCalls?.[0]?.args, { path: "a.txt" });
});

test("OpenAI-compat retries without tools when server rejects tool wire", async () => {
  let attempts = 0;
  const p = createOpenAICompatProvider({
    id: "local",
    label: "Local",
    baseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen",
    secrets: new MemorySecretStore(),
    fetchImpl: async (_input, init) => {
      attempts += 1;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (attempts === 1) {
        assert.ok(Array.isArray(body.tools));
        return new Response("tools not supported on this model", { status: 400 });
      }
      assert.equal(body.tools, undefined);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "ok without tools" } }],
        }),
        { status: 200 },
      );
    },
  });
  const result = await p.complete({
    messages: [{ role: "user", content: "hi" }],
    tools: [{ name: "web_search", description: "search" }],
  });
  assert.equal(attempts, 2);
  assert.equal(result.text, "ok without tools");
});

test("Anthropic-compat complete uses Messages + x-api-key", async () => {
  const secrets = new MemorySecretStore();
  secrets.set("ant", "sk-ant-test");
  let seenUrl = "";
  let seenKey = "";
  let seenBody: Record<string, unknown> = {};
  const p = createAnthropicCompatProvider({
    id: "ant",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-20250514",
    secrets,
    fetchImpl: async (input, init) => {
      seenUrl = String(input);
      const headers = init?.headers as Record<string, string>;
      seenKey = headers["x-api-key"] ?? "";
      seenBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          content: [{ type: "text", text: "hello" }],
          usage: { input_tokens: 3, output_tokens: 4 },
        }),
        { status: 200 },
      );
    },
  });
  const result = await p.complete({
    messages: [
      { role: "system", content: "be brief" },
      { role: "user", content: "hi" },
    ],
  });
  assert.equal(result.text, "hello");
  assert.match(seenUrl, /\/v1\/messages$/);
  assert.equal(seenKey, "sk-ant-test");
  assert.equal(seenBody.system, "be brief");
  assert.equal(result.usage?.promptTokens, 3);
});

test("Anthropic-compat sends tools and parses tool_use", async () => {
  const secrets = new MemorySecretStore();
  secrets.set("ant", "sk-ant-test");
  let seenTools: unknown;
  const p = createAnthropicCompatProvider({
    id: "ant",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-20250514",
    secrets,
    fetchImpl: async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seenTools = body.tools;
      return new Response(
        JSON.stringify({
          content: [
            {
              type: "tool_use",
              id: "tu_1",
              name: "web_search",
              input: { query: "weather" },
            },
          ],
        }),
        { status: 200 },
      );
    },
  });
  const result = await p.complete({
    messages: [{ role: "user", content: "search" }],
    tools: [
      {
        name: "web_search",
        description: "Search the web",
        parameters: { type: "object", properties: { query: { type: "string" } } },
      },
    ],
  });
  assert.ok(Array.isArray(seenTools));
  assert.equal(result.toolCalls?.[0]?.name, "web_search");
  assert.deepEqual(result.toolCalls?.[0]?.args, { query: "weather" });
});

test("Anthropic body extracts system and normalizes roles", () => {
  const body = __anthropicBodyForTests([
    { role: "system", content: "sys" },
    { role: "user", content: "a" },
    { role: "user", content: "b" },
    { role: "assistant", content: "c" },
  ]);
  assert.equal(body.system, "sys");
  const messages = body.messages as Array<{ role: string; content: string }>;
  assert.equal(messages[0]?.role, "user");
  assert.match(messages[0]?.content ?? "", /a/);
  assert.match(messages[0]?.content ?? "", /b/);
});
