import { test } from "node:test";
import assert from "node:assert/strict";
import { createOasisRequestPolicy } from "../dist/browser-request-policy.js";

function ctx(overrides: Record<string, unknown> = {}) {
  return {
    url: "https://example.com/",
    method: "GET",
    resourceType: "fetch" as const,
    frameUrl: null,
    isRedirect: false,
    resolvedAddresses: ["93.184.216.34"],
    ...overrides,
  };
}

test("Oasis request policy allows public http(s), data, and public wss", () => {
  const policy = createOasisRequestPolicy();
  assert.equal(policy(ctx()), "allow");
  assert.equal(policy(ctx({ url: "data:text/html,hi" })), "allow");
  assert.equal(policy(ctx({ url: "https://example.com/app.js", resourceType: "script" })), "allow");
  assert.equal(policy(ctx({ url: "wss://example.com/socket", resourceType: "websocket" })), "allow");
});

test("Oasis request policy denies private hosts, credentials, and unsafe resolved addresses", () => {
  const policy = createOasisRequestPolicy();
  for (const url of [
    "http://127.0.0.1/admin",
    "http://[::1]/admin",
    "http://[::ffff:127.0.0.1]/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://localhost/",
    "file:///etc/passwd",
    "https://user:pass@example.com/",
  ]) {
    const decision = policy(ctx({ url }));
    assert.notEqual(decision, "allow", url);
    assert.equal(typeof decision === "object" && decision.action, "deny", url);
  }
  const resolved = policy(ctx({ resolvedAddresses: ["127.0.0.1"] }));
  assert.equal(typeof resolved === "object" && resolved.action, "deny");
  const mappedResolved = policy(ctx({ resolvedAddresses: ["::ffff:7f00:1"] }));
  assert.equal(typeof mappedResolved === "object" && mappedResolved.action, "deny");
  const redirect = policy(ctx({ url: "http://10.0.0.5/private", isRedirect: true, redirectFrom: "https://example.com/" }));
  assert.equal(typeof redirect === "object" && redirect.action, "deny");
  const ws = policy(ctx({ url: "ws://127.0.0.1/socket", resourceType: "websocket" }));
  assert.equal(typeof ws === "object" && ws.action, "deny");
});

test("Oasis request policy loopback override only skips resolved-address checks in tests", () => {
  const policy = createOasisRequestPolicy({ allowPrivateNetwork: true });
  assert.equal(policy(ctx({ url: "https://127.0.0.1.nip.io/", resolvedAddresses: ["127.0.0.1"] })), "allow");
  const direct = policy(ctx({ url: "http://127.0.0.1/admin", resolvedAddresses: ["127.0.0.1"] }));
  assert.notEqual(direct, "allow");
  assert.equal(typeof direct === "object" && direct.action, "deny");
});
