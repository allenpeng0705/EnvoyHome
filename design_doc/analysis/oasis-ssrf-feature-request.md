# Suggested request to the Oasis developers — request-level egress policy (SSRF)

> Historical research snapshot. Engine names retired by the 2026-12-23 Oasis migration may appear; current behavior is defined by the Design and `docs/oasis-browser.md`.

Status: **resolved in Oasis prealpha.8** — `requestPolicy` (pre-request hook with redirect/subresource/WebSocket coverage) and default-deny `allowPrivateNetwork:false` are now available and wired into EnvoyHome. This file is kept as historical context. Originally drafted 2026-12-23. Context and evidence:
`oasis-playwright-parity.md` §5.3.

## Why ask

Our own §9.5g rule needs to stop a **page** (not just the URL we pass to `open`) from reaching
loopback / RFC1918 / link-local / cloud-metadata addresses. Chromium gives us the CDP `Fetch`
domain (Playwright's `page.route` uses it). Obscura 0.2.9 blocks private/internal addresses by
default, at DNS-resolution time, with an explicit `--allow-private-network` opt-out; Obscura also
accepts CDP `Fetch` interception. Oasis prealpha.7 has neither a public request-interception API
nor a default private-network block; its CDP has no `Fetch` domain, and `HTTP_PROXY` env vars are
ignored (tested), with no proxy option in `launch`/CLI.

## Draft message

**Subject: Request: SSRF-safe egress for Oasis sessions — default private-network guard and a
request policy hook**

Hi Oasis team,

We are evaluating `@oasiswww/browser@0.1.0-prealpha.7` as the managed headless browser for a
local AI agent (macOS arm64, Node 24). The spatial observation / SDL, revision-bound `@eN`
handles and the SDK are a strong fit. One capability is blocking adoption: we need request-level
egress control for SSRF protection.

We need the browser to be able to browse arbitrary sites while guaranteeing that no
**page-originated** request can reach loopback, RFC1918/LAN, link-local / cloud metadata, or
similar internal addresses — including via redirects, subresources, `fetch`/XHR, forms,
iframes, workers and WebSockets.

What we have today on the other engines:

- Chromium: the CDP `Fetch` domain (`Fetch.enable` → `requestPaused` → `continueRequest` /
  `failRequest` / `fulfillRequest`). Playwright's `page.route()` is built on it; we use that
  for our SSRF guard.
- Obscura 0.2.9: a **built-in default deny** for loopback / RFC1918 / CGNAT / link-local
  (incl. `169.254.169.254`) / IPv6 ULA / multicast, validated at DNS-resolution time, with an
  explicit `--allow-private-network` (or `OBSCURA_ALLOW_PRIVATE_NETWORK=1`) opt-out. It also
  supports CDP `Fetch` interception and has a `--proxy` option.

With Oasis we found `session.route` undefined, no `Fetch` domain in the `Oasis.*`/CDP surface,
no proxy option in `Oasis.launch` or the CLI, and setting `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`
had no effect. We did not find a public request-policy hook in the SDK types or docs.

Could you add one or more of the following?

1. **A built-in private-network guard, on by default** — reject requests whose destination
   (including the DNS-resolved address) is loopback/RFC1918/link-local/metadata; opt out
   explicitly (e.g. `--allow-private-network` / a launch option). Obscura behaviour is the model.
2. **A per-session request policy / interception API** — e.g.
   `Oasis.launch({ requestPolicy: (req) => … })` or `session.route(...)`, and/or CDP
   `Fetch.enable` + `Fetch.requestPaused` etc. It should fire *before* the request is sent for
   top-level navigation, redirects, subresources, iframes, workers and WebSockets, with enough
   context to decide: URL, method, resource type, frame URL, and (ideally) the resolved IP.
   Allow/deny; fail closed on hook error.
3. **A per-session proxy/egress option** (`proxy: …` / CLI flag) so we can route all traffic
   through a local policy proxy.

Would one of these be on your roadmap? We're happy to test a build against our fixtures (local +
redirect + subresource cases). Thank you.

## Concrete acceptance checks (for our spike)

- `navigate http://127.0.0.1:<port>/` → blocked before any connect.
- public page with `<img src="http://169.254.169.254/...">`, `fetch('http://10.0.0.1/...')`,
  redirect to `http://192.168.1.1/`, iframe to metadata, WebSocket to localhost → all denied.
- a public hostname that resolves to `127.0.0.1` → denied at connect time (DNS-rebinding-safe).
- allowed public site still loads + all Oasis spatial/action calls work.
- hook error/missing decision → deny (fail closed).
- same behaviour through the Node SDK and `oasis serve` CDP.

## Is this a should-have for Oasis itself (not just EnvoyHome)?

- **Not a browser-spec must-have.** Chromium has no built-in general SSRF policy either; it
  exposes CDP `Fetch`. A browser is allowed to let its embedder decide network policy.
- **A should-have for Oasis's stated position** — a headless browser embedded in Node for AI
  agents and scraping. Those users run it inside an app/server, against untrusted page content,
  on hosts that can reach loopback APIs, LAN devices and cloud metadata. SSRF is a named OWASP
  risk. Obscura already ships a default private-network deny-set (DNS-resolution-time) with an
  opt-out flag; Chromium/Playwright/Puppeteer all offer request interception primitives. An
  Oasis adopter currently has no supported way to get that baseline.
- The broader value is not only SSRF: a request policy/interception surface is also used for
  network auditing, mocking, offline tests, ad/tracker blocking and tool integrations — a
  standard automation capability.
- Design suggestion: make the **built-in private-network deny default-on with an explicit
  opt-out** (local development needs localhost), *and* expose a session request-policy or
  Fetch-compatible hook for finer policies. Oasis's internal PassportOffice / PolicyGate
  network-policy layer is the natural place to attach this.
- If it remains opt-in-only API, it is still a reasonable "developer-experience / security
  parity" request; if default-on, it is a genuine differentiator for the agent-browser market.
