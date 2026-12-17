import { test } from "node:test";
import assert from "node:assert/strict";
import { mcpInputIssues, mcpOutputIssues } from "../dist/mcp-tool-contract.js";

const schema = {
  type: "object" as const,
  properties: {
    text: { type: "string" as const },
    limit: { type: "number" as const },
    note: { type: ["string", "null"] as ["string", "null"] },
  },
  required: ["text"],
};

test("optional null is accepted and a required null is named", () => {
  assert.equal(mcpInputIssues(schema, { text: "hi", limit: null }), undefined);
  assert.equal(mcpInputIssues(schema, { text: "hi", note: null }), undefined);
  const missing = mcpInputIssues(schema, { text: null, limit: 1 });
  assert.match(missing ?? "", /text/);

  const good = JSON.stringify({
    content: [{ type: "text", text: "ok" }],
    structuredContent: { text: "hi", limit: null, note: null },
  });
  assert.equal(mcpOutputIssues(schema, good), undefined);
  const bad = JSON.stringify({
    content: [{ type: "text", text: "ok" }],
    structuredContent: { text: null },
  });
  assert.match(mcpOutputIssues(schema, bad) ?? "", /text/);
});

test("oneOf still accepts null on the optional branch", () => {
  const schema = {
    oneOf: [
      {
        type: "object" as const,
        properties: { text: { type: "string" as const }, limit: { type: "number" as const } },
        required: ["text"],
      },
    ],
  };
  assert.equal(mcpInputIssues(schema, { text: "hi", limit: null }), undefined);
});

test("a schema that declares null keeps a required null", () => {
  const nullable = {
    type: "object" as const,
    properties: { note: { type: ["string", "null"] as ["string", "null"] } },
    required: ["note"],
  };
  assert.equal(mcpInputIssues(nullable, { note: null }), undefined);
});
