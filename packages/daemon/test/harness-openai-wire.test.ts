import { test } from "node:test";
import assert from "node:assert/strict";
import { prependOpenAISystem } from "../dist/harness-openai-wire.js";

test("prependOpenAISystem adds standing on native tool wire", () => {
  const wire = prependOpenAISystem([{ role: "user", content: "hi" }], "MEMORY: tea");
  assert.equal(wire[0]?.role, "system");
  assert.match(String(wire[0]?.content), /MEMORY: tea/);
  assert.equal(wire[1]?.role, "user");
});

test("prependOpenAISystem merges into existing system row", () => {
  const wire = prependOpenAISystem(
    [
      { role: "system", content: "harness prompt" },
      { role: "user", content: "go" },
    ],
    "standing",
  );
  assert.equal(wire.length, 2);
  assert.match(String(wire[0]?.content), /harness prompt/);
  assert.match(String(wire[0]?.content), /standing/);
});