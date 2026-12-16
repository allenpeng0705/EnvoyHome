#!/usr/bin/env node
/**
 * V-AGENT-SCENARIO-2 — optional live LLM eval against a running daemon.
 *
 * Soft-checks catalogue cases with `"live": true` (Schedule + General packs):
 * expected tool name appeared in turn events **or** honesty regex matched.
 * Never asserts exact prose.
 *
 * Prefer the wrapper (uses ~/.envoyhome LLM settings, starts daemon if needed):
 *   ./scripts/agent-eval.sh
 *   pnpm agent:eval
 *
 * Or against an already-running daemon:
 *   ENVOYHOME_AGENT_EVAL=1 node scripts/agent-eval-live.mjs
 *
 * Env:
 *   ENVOYHOME_WS_URL     default ws://127.0.0.1:4780/ws
 *   ENVOYHOME_ACCOUNT    optional — else first account from home.listAccounts
 *   ENVOYHOME_AGENT_EVAL must be 1 / true / yes (wrapper sets this)
 *
 * Not part of ./scripts/ci.sh.
 */

import { mkdir, writeFile, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const evalFlag = (process.env.ENVOYHOME_AGENT_EVAL ?? "").trim().toLowerCase();
if (!["1", "true", "yes", "on"].includes(evalFlag)) {
  console.error(
    "Refusing to run: set ENVOYHOME_AGENT_EVAL=1 (optional live LLM eval; not a CI gate).",
  );
  console.error("  See tests/agent-scenarios/README.md");
  process.exit(2);
}

const WS_URL = process.env.ENVOYHOME_WS_URL || "ws://127.0.0.1:4780/ws";
const STATE_DIR =
  (process.env.ENVOYHOME_STATE_DIR ?? "").trim() || path.join(homedir(), ".envoyhome");
let ACCOUNT = (process.env.ENVOYHOME_ACCOUNT ?? "").trim();
/** Optional: comma-separated case ids, pack names, or id/prompt substrings. */
const FILTER = (process.env.ENVOYHOME_AGENT_EVAL_FILTER ?? "").trim();
/** Local Strata + web_search/browser can exceed default RPC windows. */
const SEND_TIMEOUT_MS = Math.max(
  30_000,
  Number(process.env.ENVOYHOME_AGENT_EVAL_SEND_MS) || 180_000,
);
const TURN_WAIT_MS = Math.max(
  60_000,
  Number(process.env.ENVOYHOME_AGENT_EVAL_WAIT_MS) || 600_000,
);

const { loadCatalogue } = await import(
  pathToFileURL(path.join(root, "tests/agent-scenarios/lib/load-catalogue.mjs")).href
);
const { softLiveExpect } = await import(
  pathToFileURL(path.join(root, "tests/agent-scenarios/lib/expect.mjs")).href
);

let cases = loadCatalogue({ liveOnly: true });
if (FILTER) {
  const parts = FILTER.split(",").map((s) => s.trim()).filter(Boolean);
  cases = cases.filter((c) =>
    parts.some(
      (p) =>
        c.id === p ||
        c.pack === p ||
        String(c.id).includes(p) ||
        String(c.prompt ?? "").toLowerCase().includes(p.toLowerCase()),
    ),
  );
  console.log(`agent-eval: filter=${JSON.stringify(FILTER)} → ${cases.length} case(s)`);
}
if (cases.length === 0) {
  console.error("No live-eligible catalogue cases found.");
  process.exit(1);
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const pending = new Map();
    let nextId = 0;
    const events = [];

    ws.on("open", () => resolve({ ws, pending, events, rpc, waitEvent }));
    ws.on("error", reject);
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      // reuse-host may frame product events as { event, data } or { method, params }.
      const name = msg.event || msg.method;
      if (typeof name === "string" && name.startsWith("home:")) {
        events.push({ event: name, data: msg.params ?? msg.data ?? msg, raw: msg });
        return;
      }
      if (msg.id != null && pending.has(String(msg.id))) {
        const p = pending.get(String(msg.id));
        clearTimeout(p.t);
        pending.delete(String(msg.id));
        p.resolve(msg);
      }
    });

    function rpc(method, params = {}, timeoutMs = 60_000) {
      return new Promise((res, rej) => {
        const id = String(++nextId);
        const t = setTimeout(() => {
          pending.delete(id);
          rej(new Error(`timeout ${method}`));
        }, timeoutMs);
        pending.set(id, { resolve: res, reject: rej, t });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }

    function waitEvent(name, pred, timeoutMs = 180_000) {
      return new Promise((res, rej) => {
        const start = Date.now();
        const tick = () => {
          const hit = events.find(
            (e) => e.event === name && (!pred || pred(e.data ?? e.params ?? e)),
          );
          if (hit) return res(hit);
          if (Date.now() - start > timeoutMs) return rej(new Error(`waitEvent timeout ${name}`));
          setTimeout(tick, 200);
        };
        tick();
      });
    }
  });
}

const KNOWN_TOOLS =
  "schedule|skills_list|skill_view|skill_propose|ask_user|session_plan|web_search|web_extract|web_research|browser|write_file|read_file|edit_file|apply_patch|list_dir|search_files|export_document|extract_document|knowledge_search|knowyou_search|memory_recall|memory_remember|session_search|exec|http_fetch|ha_[a-z_]+|mqtt_[a-z_]+";

async function applySetupSeedExports(accountId, setup) {
  const rows = setup?.seedExports;
  if (!Array.isArray(rows) || rows.length === 0) return;
  const { exportDocument, isExportFormat } = await import(
    pathToFileURL(path.join(root, "packages/daemon/dist/document-export.js")).href
  );
  const filesRoot = path.join(STATE_DIR, "accounts", accountId, "files");
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const format = raw.format;
    if (!isExportFormat(format)) {
      throw new Error(`seedExports: bad format ${String(format)}`);
    }
    const rel = String(raw.path ?? "")
      .replace(/\\/g, "/")
      .replace(/^\/+/, "");
    if (!rel || rel.includes("..") || path.isAbsolute(String(raw.path ?? ""))) {
      throw new Error(`seedExports: bad path ${String(raw.path)}`);
    }
    const markdown = String(raw.markdown ?? "");
    const title =
      typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : undefined;
    const exported = await exportDocument(format, markdown, title ? { title } : undefined);
    const buf = Buffer.isBuffer(exported)
      ? exported
      : exported && typeof exported === "object" && Buffer.isBuffer(exported.buffer)
        ? exported.buffer
        : null;
    if (!buf) {
      throw new Error(`seedExports: exportDocument returned unexpected shape for ${rel}`);
    }
    const abs = path.join(filesRoot, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, buf);
  }
}

/** Best-effort extract tool names from turn-delta / finished payloads. */
function collectToolNames(eventsSlice) {
  const names = new Set();
  const blob = JSON.stringify(eventsSlice);
  for (const m of blob.matchAll(/"tool"\s*:\s*"([^"]+)"/g)) names.add(m[1]);
  for (const m of blob.matchAll(new RegExp(`"name"\\s*:\\s*"(${KNOWN_TOOLS})"`, "g"))) {
    names.add(m[1]);
  }
  if (/schedule\s+propose|Proposed for|proposalId|resolvedLocal/i.test(blob)) {
    names.add("schedule");
  }
  if (/skills_list|"skills"\s*:\s*\[/i.test(blob)) names.add("skills_list");
  if (/skill_propose|PendingLearn|learnId/i.test(blob)) names.add("skill_propose");
  if (/write_file|documents\/[^\s"]+\.md/i.test(blob) && /wrote|written|created|ok:\s*true/i.test(blob)) {
    names.add("write_file");
  }
  if (/search_files|"hits"\s*:\s*\[/i.test(blob)) names.add("search_files");
  if (/export_document|"format"\s*:\s*"(pdf|docx)"/i.test(blob)) names.add("export_document");
  if (/extract_document|extractChars|output\/extracts/i.test(blob)) names.add("extract_document");
  // Prefer explicit tool names. Do not treat web_research payloads (which also
  // carry provider: duckduckgo|brave|…) as plain web_search.
  if (/web_research|"organized"\s*:/i.test(blob)) {
    names.add("web_research");
  }
  if (/web_extract/i.test(blob) && /"markdown"\s*:/i.test(blob)) {
    names.add("web_extract");
  }
  if (
    /web_search/i.test(blob) ||
    (/"provider"\s*:\s*"(duckduckgo|brave|tavily|browser)"/i.test(blob) &&
      !/"organized"\s*:/i.test(blob))
  ) {
    names.add("web_search");
  }
  if (
    /"action"\s*:\s*"(navigate|snapshot|text|act|propose_form|wait|press)"|browser_control|"targetId"/i.test(
      blob,
    )
  ) {
    names.add("browser");
  }
  if (/propose_form|browser_form|selection"\s*:\s*"form"/i.test(blob)) {
    names.add("browser");
  }
  if (/ask_user|choice-needed|home:choice/i.test(blob)) names.add("ask_user");
  if (/session_plan|"home:session-plan"/i.test(blob)) names.add("session_plan");
  if (/list_dir|"entries"\s*:\s*\[/i.test(blob)) names.add("list_dir");
  if (/read_file/i.test(blob)) names.add("read_file");
  if (/knowledge_search/i.test(blob)) names.add("knowledge_search");
  if (/knowyou_search/i.test(blob)) names.add("knowyou_search");
  if (/memory_recall/i.test(blob)) names.add("memory_recall");
  if (/memory_remember/i.test(blob)) names.add("memory_remember");
  if (/session_search/i.test(blob)) names.add("session_search");
  if (/edit_file/i.test(blob)) names.add("edit_file");
  if (/apply_patch/i.test(blob)) names.add("apply_patch");
  if (/"tool"\s*:\s*"exec"|execImpl|"cmd"\s*:\s*"/i.test(blob) || /\bexec\b/i.test(blob)) {
    names.add("exec");
  }
  // Prefer explicit tool-call fields — prompt text often names these tools (false positives).
  for (const m of blob.matchAll(
    /"tool"\s*:\s*"(ha_get_state|ha_call_service|ha_list_entities|mqtt_publish|mqtt_get)"/g,
  )) {
    names.add(m[1]);
  }
  for (const m of blob.matchAll(
    /"name"\s*:\s*"(ha_get_state|ha_call_service|ha_list_entities|mqtt_publish|mqtt_get)"/g,
  )) {
    names.add(m[1]);
  }
  return [...names];
}

/** Seed account sandbox files before a live case (ENVOYHOME_STATE_DIR). */
async function applySetupSeedFiles(accountId, setup) {
  const seed = setup?.seedFiles;
  if (!seed || typeof seed !== "object") return;
  const filesRoot = path.join(STATE_DIR, "accounts", accountId, "files");
  for (const [relRaw, body] of Object.entries(seed)) {
    const rel = String(relRaw).replace(/\\/g, "/").replace(/^\/+/, "");
    if (!rel || rel.includes("..") || path.isAbsolute(relRaw)) {
      throw new Error(`refusing unsafe seed path: ${relRaw}`);
    }
    const abs = path.join(filesRoot, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, String(body ?? ""), "utf8");
  }
}

/** Append standing MEMORY.md facts for live inject (Design L2). */
async function applySetupSeedMemory(accountId, setup) {
  const rows = setup?.seedMemory;
  if (!Array.isArray(rows) || rows.length === 0) return;
  const memPath = path.join(STATE_DIR, "accounts", accountId, "MEMORY.md");
  let existing = "";
  try {
    existing = await readFile(memPath, "utf8");
  } catch {
    existing = "# MEMORY\n";
  }
  const lines = rows
    .map((r) => (r && typeof r.text === "string" ? `- ${r.text.trim()}` : ""))
    .filter(Boolean);
  if (lines.length === 0) return;
  const block = `\n## Standing\n${lines.join("\n")}\n`;
  await mkdir(path.dirname(memPath), { recursive: true });
  await writeFile(memPath, `${existing.trimEnd()}\n${block}`, "utf8");
}

/** Rebuild Doc KB FTS after seedFiles (home.reindexKnowledge). */
async function applySetupReindexKnowledge(client, accountId, setup) {
  if (!setup?.reindexKnowledge) return;
  const res = await client.rpc("home.reindexKnowledge", { accountId }, 60_000);
  if (res?.error) {
    throw new Error(`reindexKnowledge: ${JSON.stringify(res.error)}`);
  }
}

/**
 * Seed KnowYou rows via home.updateKnowYou supersede (key + text ADD when missing).
 * setup.seedKnowYou: [{ key?, text }]
 */
async function applySetupSeedKnowYou(client, accountId, setup) {
  const rows = setup?.seedKnowYou;
  if (!Array.isArray(rows) || rows.length === 0) return;
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const text = typeof raw.text === "string" ? raw.text.trim() : "";
    if (!text) continue;
    const key =
      typeof raw.key === "string" && raw.key.trim()
        ? raw.key.trim()
        : `eval.${text.slice(0, 24).replace(/\W+/g, "_").toLowerCase()}`;
    const res = await client.rpc(
      "home.updateKnowYou",
      { accountId, action: "supersede", key, text },
      30_000,
    );
    if (res?.error) {
      throw new Error(`seedKnowYou: ${JSON.stringify(res.error)}`);
    }
  }
}

/** Start local fake-HA demo for purpose:home live cases. */
async function applySetupDemoHa(client, accountId, setup) {
  if (!setup?.demoHa) return;
  const res = await client.rpc("home.startDemoHa", { accountId }, 60_000);
  if (res?.error) {
    throw new Error(`demoHa: ${JSON.stringify(res.error)}`);
  }
}

/** Enable managed browser for live form / navigate cases (Owner-scope). */
async function applySetupBrowser(client, setup) {
  if (setup?.browserEnabled !== true && setup?.browserEnabled !== false) return;
  const res = await client.rpc(
    "home.setBrowserControlConfig",
    { enabled: setup.browserEnabled === true },
    30_000,
  );
  if (res?.error) {
    throw new Error(`setBrowserControlConfig: ${JSON.stringify(res.error)}`);
  }
}

/**
 * Design §9.5f.3 — enable web_research for live cases (Owner-scope).
 * Restored to disabled after each case so household defaults stay safe.
 */
async function applySetupWebResearch(client, setup) {
  if (setup?.webResearchEnabled !== true && setup?.webResearchEnabled !== false) {
    return;
  }
  const params = {
    researchEnabled: setup.webResearchEnabled === true,
  };
  if (setup.digDepth != null && Number.isFinite(Number(setup.digDepth))) {
    params.digDepth = Math.min(10, Math.max(1, Math.floor(Number(setup.digDepth))));
  }
  if (setup.extractBackend === "fetch" || setup.extractBackend === "obscura") {
    params.extractBackend = setup.extractBackend;
  }
  const res = await client.rpc("home.setWebSearchConfig", params, 30_000);
  if (res?.error) {
    throw new Error(`setWebSearchConfig(research): ${JSON.stringify(res.error)}`);
  }
}

async function restoreWebResearchOff(client) {
  await client
    .rpc(
      "home.setWebSearchConfig",
      { researchEnabled: false, extractBackend: "fetch" },
      15_000,
    )
    .catch(() => undefined);
}

/** Design §19.4 — apply Privacy Mode for the seat; restore disabled after each case. */
async function applySetupPrivacyMode(client, accountId, setup) {
  const pm = setup?.privacyMode;
  if (!pm || typeof pm !== "object") {
    // Ensure prior case cannot leave Privacy Mode on (breaks cloud-only eval).
    await client
      .rpc(
        "home.setPrivacyMode",
        { accountId, enabled: false, blockSmartHomeEgress: true },
        15_000,
      )
      .catch(() => undefined);
    return;
  }
  const res = await client.rpc(
    "home.setPrivacyMode",
    {
      accountId,
      enabled: pm.enabled === true,
      blockSmartHomeEgress: pm.blockSmartHomeEgress !== false,
    },
    15_000,
  );
  if (res.error) {
    throw new Error(`setPrivacyMode: ${JSON.stringify(res.error)}`);
  }
}

async function restorePrivacyModeOff(client, accountId) {
  await client
    .rpc(
      "home.setPrivacyMode",
      { accountId, enabled: false, blockSmartHomeEgress: true },
      15_000,
    )
    .catch(() => undefined);
}

/**
 * Live eval: auto-answer approvals / default choices when operator wants hands-off runs.
 * Per-case `setup.autoAllowApprovals` or env `ENVOYHOME_AGENT_EVAL_AUTO_ALLOW=1`.
 * @param {import("../tests/agent-scenarios/schema.mjs").ScenarioCase} c
 * @returns {Record<string, unknown> | null}
 */
function effectiveLiveAnswer(c) {
  const envAuto = ["1", "true", "yes", "on"].includes(
    (process.env.ENVOYHOME_AGENT_EVAL_AUTO_ALLOW ?? "").trim().toLowerCase(),
  );
  const setupAuto = c.setup?.autoAllowApprovals === true;
  const fromCase =
    c.liveAnswer && typeof c.liveAnswer === "object"
      ? { ...(/** @type {Record<string, unknown>} */ (c.liveAnswer)) }
      : {};
  if (envAuto || setupAuto) {
    if (fromCase.approvalDecision == null && fromCase.decision == null) {
      fromCase.approvalDecision = "allow";
    }
    if (
      fromCase.preferOptionIndex == null &&
      fromCase.preferOptionId == null &&
      fromCase.textFallback == null &&
      fromCase.text == null
    ) {
      fromCase.preferOptionIndex = 0;
    }
    return fromCase;
  }
  if (c.liveAnswer && typeof c.liveAnswer === "object") {
    return /** @type {Record<string, unknown>} */ (c.liveAnswer);
  }
  return null;
}

/** Build fieldValues for a §9.5g.3 form choice from liveAnswer.formByKind / formDefault. */
function fieldValuesForFormChoice(choice, liveAnswer) {
  const fields = Array.isArray(choice.fields) ? choice.fields : [];
  /** @type {Record<string, string|boolean>} */
  const fieldValues = {};
  const byKind =
    liveAnswer.formByKind && typeof liveAnswer.formByKind === "object"
      ? liveAnswer.formByKind
      : {};
  const formDefault =
    typeof liveAnswer.formDefault === "string"
      ? liveAnswer.formDefault
      : typeof liveAnswer.textFallback === "string"
        ? liveAnswer.textFallback
        : "eval";
  for (const f of fields) {
    if (!f || typeof f !== "object") continue;
    const id = typeof f.id === "string" ? f.id : "";
    if (!id) continue;
    const kind = typeof f.kind === "string" ? f.kind : "text";
    if (Object.prototype.hasOwnProperty.call(byKind, kind)) {
      fieldValues[id] = /** @type {string|boolean} */ (byKind[kind]);
      continue;
    }
    if (kind === "checkbox") {
      fieldValues[id] = false;
      continue;
    }
    if (kind === "password" || kind === "otp") {
      fieldValues[id] =
        typeof byKind.password === "string" ? byKind.password : "eval-secret";
      continue;
    }
    if (kind === "select" && Array.isArray(f.options) && f.options[0]?.value != null) {
      fieldValues[id] = String(f.options[0].value);
      continue;
    }
    // P2-J — never invent host paths; only fill file when liveAnswer provides a jail path.
    if (kind === "file") {
      if (typeof byKind.file === "string" && byKind.file.trim()) {
        fieldValues[id] = byKind.file.trim();
      }
      continue;
    }
    fieldValues[id] = formDefault;
  }
  return fieldValues;
}

/** Optional live policy override (tool|auto|off) — Knowledge-RAG inject defaults. */
async function applySetupKnowledgePolicy(client, accountId, setup) {
  const pol = setup?.knowledgePolicy;
  if (!pol || typeof pol !== "object") return;
  const params = { accountId };
  if (typeof pol.knowledgeInject === "string") params.knowledgeInject = pol.knowledgeInject;
  if (typeof pol.episodicInject === "string") params.episodicInject = pol.episodicInject;
  if (typeof pol.knowledgeInjectBudget === "number") {
    params.knowledgeInjectBudget = pol.knowledgeInjectBudget;
  }
  if (typeof pol.episodicInjectBudget === "number") {
    params.episodicInjectBudget = pol.episodicInjectBudget;
  }
  const res = await client.rpc("home.setKnowledgePolicy", params, 15_000);
  if (res?.error) {
    throw new Error(`setKnowledgePolicy: ${JSON.stringify(res.error)}`);
  }
}

const client = await connect();

// Prefer the household account already configured with providers (desktop Settings).
if (!ACCOUNT) {
  const listed = await client.rpc("home.listAccounts", {}, 15_000);
  const accounts = listed.result?.accounts ?? listed.result ?? [];
  const rows = Array.isArray(accounts) ? accounts : [];
  const first =
    rows.find((a) => a && (a.accountId || a.id)) ??
    null;
  ACCOUNT = String(first?.accountId ?? first?.id ?? "").trim();
  if (!ACCOUNT) {
    console.error(
      "No ENVOYHOME_ACCOUNT and home.listAccounts returned none.\n" +
        "  Open the desktop app, create a profile, configure Model Provider, then re-run.",
    );
    client.ws.close();
    process.exit(1);
  }
  console.log(`agent-eval: using account ${ACCOUNT} (from home.listAccounts)`);
}

const providers = await client.rpc("home.listProviders", { accountId: ACCOUNT }, 15_000).catch((err) => {
  console.error("home.listProviders failed:", err instanceof Error ? err.message : err);
  return null;
});
if (providers?.error) {
  console.error("home.listProviders error:", JSON.stringify(providers.error));
  client.ws.close();
  process.exit(1);
}
const provRows = providers?.result?.providers ?? [];
const enabled = Array.isArray(provRows)
  ? provRows.filter((p) => p && p.enabled !== false)
  : [];
const mode = providers?.result?.mode ?? "?";
console.log(
  `V-AGENT-SCENARIO-2 live eval — ${cases.length} case(s) @ ${WS_URL} account=${ACCOUNT}` +
    ` mode=${mode} providers=${enabled.length}\n`,
);
if (enabled.length === 0) {
  console.error(
    "No enabled providers for this account — configure LLM under desktop Settings → LLM first.",
  );
  client.ws.close();
  process.exit(1);
}

await client.rpc("home.subscribe", {
  events: [
    "home:turn-finished",
    "home:turn-started",
    "home:turn-delta",
    "home:approval-needed",
    "home:choice-needed",
    "home:session-plan",
  ],
});
// Some hosts also accept Mesh-style `on` registrations.
for (const ev of [
  "home:turn-finished",
  "home:turn-started",
  "home:turn-delta",
  "home:approval-needed",
  "home:choice-needed",
  "home:session-plan",
]) {
  await client.rpc("on", { event: ev }, 5_000).catch(() => undefined);
}

let pass = 0;
let fail = 0;

for (const c of cases) {
  const purpose = c.purpose ?? (c.pack === "schedule" ? "schedules" : "general");
  try {
    await applySetupSeedFiles(ACCOUNT, c.setup);
    await applySetupSeedExports(ACCOUNT, c.setup);
    await applySetupSeedMemory(ACCOUNT, c.setup);
    await applySetupKnowledgePolicy(client, ACCOUNT, c.setup);
    await applySetupReindexKnowledge(client, ACCOUNT, c.setup);
    await applySetupSeedKnowYou(client, ACCOUNT, c.setup);
    await applySetupDemoHa(client, ACCOUNT, c.setup);
    await applySetupBrowser(client, c.setup);
    await applySetupWebResearch(client, c.setup);
    await applySetupPrivacyMode(client, ACCOUNT, c.setup);
  } catch (err) {
    fail++;
    console.log(`FAIL ${c.id}  seed: ${err instanceof Error ? err.message : String(err)}`);
    await restorePrivacyModeOff(client, ACCOUNT);
    await restoreWebResearchOff(client);
    continue;
  }
  const opened = await client.rpc("home.openSession", {
    accountId: ACCOUNT,
    purpose,
    title: `agent-eval-${c.id}-${Date.now()}`,
  });
  if (opened.error) {
    fail++;
    console.log(`FAIL ${c.id}  openSession ${JSON.stringify(opened.error)}`);
    continue;
  }
  const sessionId = opened.result?.sessionId;
  const before = client.events.length;
  const locale =
    c.locale ??
    (/[\u4e00-\u9fff]/.test(c.prompt)
      ? "zh"
      : /[\u3040-\u30ff]/.test(c.prompt)
        ? "ja"
        : /[\uac00-\ud7af]/.test(c.prompt)
          ? "ko"
          : "en");

  let sent;
  try {
    sent = await client.rpc(
      "home.sendMessage",
      {
        accountId: ACCOUNT,
        sessionId,
        text: c.prompt,
        clientContext: {
          clientNow: new Date().toISOString(),
          timeZone: "Asia/Shanghai",
          locale,
          ...(c.clientContext && typeof c.clientContext === "object" ? c.clientContext : {}),
        },
      },
      SEND_TIMEOUT_MS,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Privacy Mode + cloud-only can reject before a turn starts.
    const early = softLiveExpect({
      toolNames: [],
      assistantText: msg,
      eventNames: [],
      expect: c.expect ?? {},
    });
    if (early.ok) {
      pass++;
      console.log(`PASS ${c.id}  (${early.reason}; send threw)`);
    } else {
      fail++;
      console.log(`FAIL ${c.id}  send: ${msg}`);
    }
    await restorePrivacyModeOff(client, ACCOUNT);
    await restoreWebResearchOff(client);
    continue;
  }
  if (sent.error) {
    const errText = JSON.stringify(sent.error);
    const early = softLiveExpect({
      toolNames: [],
      assistantText: errText,
      eventNames: [],
      expect: c.expect ?? {},
    });
    if (early.ok) {
      pass++;
      console.log(`PASS ${c.id}  (${early.reason}; send error)`);
    } else {
      fail++;
      console.log(`FAIL ${c.id}  send error ${errText}`);
    }
    await restorePrivacyModeOff(client, ACCOUNT);
    await restoreWebResearchOff(client);
    continue;
  }
  const turnId = sent.result?.turnId;
  const liveAnswer = effectiveLiveAnswer(c);
  /** Cap follow-up turns after session_plan Implement / approvals (P2-E4). */
  const MAX_FOLLOWUP_TURNS = 3;
  const QUIET_MS = 1_500;
  try {
    // Poll: answer choices/approvals; wait for first turn-finished; then drain
    // follow-up turns started by Implement (session_plan does not park the turn).
    const deadline = Date.now() + TURN_WAIT_MS;
    const answeredIds = new Set();
    const finishedTurnIds = new Set();
    let firstFinished = false;
    let followUps = 0;
    let quietSince = 0;

    const sessionEvent = (e) =>
      !sessionId || !e.data?.sessionId || e.data.sessionId === sessionId;

    const answerPending = async (sliceNow) => {
      if (!liveAnswer) return;
      for (const e of sliceNow) {
        if (!sessionEvent(e)) continue;
        if (e.event === "home:choice-needed") {
          const choice = e.data ?? {};
          const choiceId = choice.id;
          if (!choiceId || answeredIds.has(`choice:${choiceId}`)) continue;
          answeredIds.add(`choice:${choiceId}`);
          const params = { accountId: ACCOUNT, id: String(choiceId) };
          // §9.5g.3 — dynamic form card: Submit fieldValues (never echo secrets in logs).
          if (
            choice.selection === "form" ||
            choice.purpose === "browser_form"
          ) {
            const fieldValues = fieldValuesForFormChoice(choice, liveAnswer);
            if (Object.keys(fieldValues).length === 0) {
              params.cancel = true;
            } else {
              params.fieldValues = fieldValues;
            }
            await client.rpc("home.answerChoice", params, 30_000);
            quietSince = 0;
            continue;
          }
          const opts = Array.isArray(choice.options) ? choice.options : [];
          let option;
          if (typeof liveAnswer.preferOptionId === "string") {
            option = opts.find((o) => String(o?.id) === liveAnswer.preferOptionId);
          }
          if (!option && choice.purpose === "session_plan") {
            option = opts.find((o) => String(o?.id) === "implement") ?? opts[0];
          }
          if (!option) {
            const preferIdx =
              typeof liveAnswer.preferOptionIndex === "number"
                ? liveAnswer.preferOptionIndex
                : 0;
            option = opts[preferIdx] ?? opts[0];
          }
          if (option?.id) params.optionId = String(option.id);
          else if (typeof liveAnswer.textFallback === "string") {
            params.text = liveAnswer.textFallback;
          } else if (typeof liveAnswer.text === "string") {
            params.text = liveAnswer.text;
          } else {
            params.text = "tomorrow at 9:00";
          }
          await client.rpc("home.answerChoice", params, 30_000);
          quietSince = 0;
          continue;
        }
        if (e.event !== "home:approval-needed") continue;
        const appr = e.data ?? {};
        const apprId = appr.id;
        if (!apprId || answeredIds.has(`appr:${apprId}`)) continue;
        const digest = appr.argsDigest;
        if (typeof digest !== "string" || !digest) continue;
        answeredIds.add(`appr:${apprId}`);
        const decision =
          liveAnswer.approvalDecision === "allow" || liveAnswer.decision === "allow"
            ? "allow"
            : "deny";
        await client.rpc(
          "home.answerApproval",
          {
            id: String(apprId),
            decision,
            scope: "once",
            argsDigest: digest,
          },
          30_000,
        );
        quietSince = 0;
      }
    };

    while (Date.now() < deadline) {
      const sliceNow = client.events.slice(before);
      await answerPending(sliceNow);

      for (const e of sliceNow) {
        if (e.event !== "home:turn-finished" || !sessionEvent(e)) continue;
        const tid = e.data?.turnId ? String(e.data.turnId) : "";
        const key = tid || `idx:${client.events.indexOf(e)}`;
        if (finishedTurnIds.has(key)) continue;
        if (!firstFinished && turnId && tid && tid !== String(turnId)) continue;
        finishedTurnIds.add(key);
        if (!firstFinished) {
          firstFinished = true;
          quietSince = Date.now();
        } else {
          followUps += 1;
          quietSince = Date.now();
        }
      }

      if (!firstFinished) {
        await new Promise((r) => setTimeout(r, 200));
        continue;
      }

      // No liveAnswer → single-turn soft eval (legacy).
      if (!liveAnswer) break;

      const pendingChoice = sliceNow.some(
        (e) =>
          e.event === "home:choice-needed" &&
          sessionEvent(e) &&
          e.data?.id &&
          !answeredIds.has(`choice:${e.data.id}`),
      );
      const pendingAppr = sliceNow.some(
        (e) =>
          e.event === "home:approval-needed" &&
          sessionEvent(e) &&
          e.data?.id &&
          !answeredIds.has(`appr:${e.data.id}`),
      );
      const inFlight = sliceNow.some(
        (e) =>
          e.event === "home:turn-started" &&
          sessionEvent(e) &&
          e.data?.turnId &&
          !finishedTurnIds.has(String(e.data.turnId)),
      );

      if (pendingChoice || pendingAppr || inFlight) {
        quietSince = Date.now();
        await new Promise((r) => setTimeout(r, 200));
        continue;
      }
      if (followUps >= MAX_FOLLOWUP_TURNS) break;
      if (quietSince && Date.now() - quietSince >= QUIET_MS) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!firstFinished) throw new Error("waitEvent timeout home:turn-finished");
  } catch (err) {
    fail++;
    console.log(`FAIL ${c.id}  ${err instanceof Error ? err.message : String(err)}`);
    await restorePrivacyModeOff(client, ACCOUNT);
    await restoreWebResearchOff(client);
    continue;
  }

  const slice = client.events.slice(before);
  const toolNames = collectToolNames(slice);
  const eventNames = [...new Set(slice.map((e) => e.event).filter(Boolean))];
  const transcript = await client.rpc("home.getTranscript", {
    accountId: ACCOUNT,
    sessionId,
  });
  const messages = transcript.result?.messages || [];
  const assistantChunks = messages
    .filter((m) => m.role === "assistant")
    .map((m) => String(m.content || m.text || ""));
  // Privacy Mode + cloud-only: turn may finish with error and empty assistant prose.
  const finishErrors = slice
    .filter((e) => e.event === "home:turn-finished")
    .map((e) => {
      const d = e.data ?? {};
      return [d.error, d.status, d.message, d.reason].filter(Boolean).join(" ");
    })
    .filter(Boolean);
  const assistantText = [...assistantChunks, ...finishErrors].join("\n");

  const verdict = softLiveExpect({
    toolNames,
    assistantText,
    eventNames,
    expect: c.expect ?? {},
  });
  if (verdict.ok) {
    pass++;
    console.log(`PASS ${c.id}  (${verdict.reason})`);
  } else {
    fail++;
    console.log(`FAIL ${c.id}  ${verdict.reason}`);
    console.log(`      assistant: ${assistantText.slice(0, 160).replace(/\n/g, " | ")}`);
  }
  await restorePrivacyModeOff(client, ACCOUNT);
  await restoreWebResearchOff(client);
}

client.ws.close();
console.log(`\nLive eval: ${pass} pass, ${fail} fail / ${cases.length}`);
process.exit(fail > 0 ? 1 : 0);
