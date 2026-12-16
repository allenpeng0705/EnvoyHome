# Agent scenario catalogue

Prompt/scenario packs for Schedule + General agent automation.

| Runner | When | Gate |
|--------|------|------|
| Deterministic | Every `pnpm --filter @envoyhome/daemon test` | Always |
| Live LLM | Operator / nightly | `pnpm agent:eval` (reuses `~/.envoyhome` LLM settings; not CI) |

## Layout

```text
catalogue/schedule/*.json   # NL / tool / turn / compose (+ locales, multi-round)
catalogue/general/*.json    # skills, files, search/export, ask_user, live soft-checks
schema.mjs                  # validate case objects
lib/load-catalogue.mjs
lib/expect.mjs              # soft live asserts
lib/fence.mjs               # $skillId / $proposalId substitution
```

Roughly **250+** catalogue cases; **105+** are `live: true` and hit a **real LLM** via `pnpm agent:eval` (not CI). Deterministic packs run on **every** `./scripts/ci.sh` via `pnpm agent:test:catalogue`. Includes web_search + `web_extract` / `web_research` journeys (`pnpm agent:eval:web`).

### Automated CI catalogue (no LLM)

```bash
pnpm agent:test:catalogue   # agent:scenarios + test:web-search-browser
pnpm agent:test:web-search  # web packs only (deterministic, faster slice)
# same catalogue step runs inside ./scripts/ci.sh after pnpm -r test
```

**Live Strata / local model (web_search + web_research + extract + fallback):**

```bash
export ENVOYHOME_OBSCURA="$PWD/apps/desktop/src-tauri/resources/obscura/obscura"
pnpm agent:eval:web          # gen-live-web-search* + extract example
pnpm agent:eval:web-research # gen-live-web-research* (+ enables research in setup)
pnpm agent:eval:web-full     # all ~29 live web-related cases (long; auto-allow + 5–10 min/turn)
```

**Matrix packs (deterministic, no approval UI):**

| Pack | Domain |
|------|--------|
| `web-search-tool-matrix.json` | mocks, privacy, search→extract, compose |
| `sandbox-tools-matrix.json` | files, memory, exec guard |
| `document-data-matrix.json` | `table_transform`, `extract_document`, `promote_knowledge`, export |
| `cross-tool-matrix.json` | web+schedule+KB, skills, `stubTurn` workflow save |
| `schedule/schedule-tool-matrix.json` | propose/confirm/pause/remove/rename, NL cron |
| `schedule/schedule-functions-matrix.json` | reschedule, list after confirm, zh NL |
| `functions-matrix.json` | table sort/top_n, extract/export, heartbeat, workflow stubTurn |
| `sql-matrix.json` | `sql_load` / `sql_query`, policy refuse, catalogue when ready |
| `demo-ha-matrix.json` | demo HA list/read, unattended **grant** turn_on, grant-then-read sequence |
| `web-search-control-matrix.json` | search→extract, compose, live web+browser honesty |
| `browser-control-matrix.json` | wait, act+snapshotId, stale refuse, web→browser compose, live browser |
| `web-search-browser-fallback.json` | browser SERP fixtures |
| `tool-sequence.json`, `docs-*`, `knowledge-*`, `workflow-auto-save-*`, … | existing coverage |

**Live automation (operator / nightly, auto-allow writes):**

```bash
pnpm agent:eval:auto          # gen-live-auto-* + mac + web live packs
ENVOYHOME_AGENT_EVAL_FILTER=gen-live-auto-schedule pnpm agent:eval:auto
```

### Mac local Strata + tools (reduce approvals)

| Layer | Approvals | What it grades | Command |
|-------|-----------|----------------|---------|
| **Deterministic matrix** | None (direct tool / compose / mocks) | Exact tool output, sequences, privacy refuse | `pnpm agent:scenarios` (includes `gen-matrix-*` packs) |
| **Web unit** | None | Providers, browser fallback fixtures, Obscura optional | `pnpm test:web-search-browser` |
| **Obscura real** | None (fixtures); live HTTPS default in opt-in suite | Bundled binary under `resources/obscura/`; not `ENVOYHOME_LIVE_OBSCURA` at runtime | `pnpm test:obscura-real` (`ENVOYHOME_LIVE_OBSCURA=0` to skip Bing/example.com leg) |
| **Live mac pack** | Auto-allow sandbox writes (`setup.autoAllowApprovals` or env) | Real LLM + `forbidTools: [exec, …]` + honesty regex | `pnpm agent:eval:mac-tools` |
| **One-shot script** | Same | Matrix + units + optional live | `pnpm agent:test:mac-tools` then `./scripts/agent-eval-mac-tools.sh live` |

**Hands-off approvals in live eval:** set `ENVOYHOME_AGENT_EVAL_AUTO_ALLOW=1` (or per-case `setup.autoAllowApprovals: true`) so `home:approval-needed` is answered **Allow once** and `ask_user` / schedule choices get a default pick. This does **not** bypass HA actuation safety or unattended grants — those cases still need explicit `liveAnswer` / grants.

**New packs:** `web-search-tool-matrix.json`, `sandbox-tools-matrix.json` (CI), `tools-live-mac.json` (operator, inkling/Strata-friendly prompts with `forbidTools: exec`).

**Strata status (operator):** `./scripts/strata-dev.sh status` with `pnpm desktop:dev` running.

### Chat-with-EnvoyHome eval (what you asked for)

EnvoyHome already models “user chats → assistant replies (+ tools)” as **JSON scenario packs**, not one-off ad-hoc scripts.

| Layer | What it checks | Command |
|--------|----------------|---------|
| **Deterministic (CI)** | Scripted model or direct NL resolver / tool / catalogue surface — exact structured `expect` | `pnpm agent:scenarios` (subset of daemon tests) |
| **Live LLM (operator)** | Real provider from `~/.envoyhome`: which tools fired + soft regex on assistant text (`honestyMatching`, `requireHonesty`) | `pnpm agent:eval` |

**Coverage matrix** (pick a filter or run the whole catalogue live):

| Area | Deterministic pack examples | Live eval shortcut |
|------|----------------------------|-------------------|
| **Scheduler** | `catalogue/schedule/*.json` (NL, `schedule` tool, schedules-purpose turn) | `pnpm agent:eval:schedule` |
| **Normal chat + tools** | `tool-sequence.json`, `multi-round-compose.json`, `live-llm-direct.json` | `pnpm agent:eval:live-direct` |
| **Workflow-style jobs** | `cross-tool-workflows.json`, `user-job-journeys.json`, `agent-tool-stress-journeys.json`, `workflow-auto-save-journeys.json` (`stubTurn` + live hint) | `pnpm agent:eval:workflows` / `agent:eval:jobs` |
| **HA / home surface** | `home-journeys.json` | `pnpm agent:eval:home` |
| **Browser / forms / outbound** | `browser-*.json`, `outbound-daily-journeys.json` | `pnpm agent:eval:browser` / `agent:eval:outbound` |
| **Memory / KB / KnowYou** | `memory-`, `knowledge-`, `knowyou-journeys.json` | `pnpm agent:eval:kb` |
| **MCP / exec / plan** | `mcp-`, `exec-`, `plan-execute-journeys.json` | `pnpm agent:eval:plan` |
| **Broad slice (long)** | all `sched-*` + `gen-live-*` | `pnpm agent:eval:chat` |

Compound event+reminder NL (meeting + “half hour before”) lives in `catalogue/schedule/nl-compound-reminders.json` (resolver asserts in CI; 3 cases also grade the live model).

**Add a new chat eval:** drop JSON under `catalogue/{schedule|general}/`, set `mode` (`turn` = full `sendMessage` path with tool catalogue), set `"live": true` when you want `honestyMatching` / `liveTools` on a real model, then `pnpm agent:scenarios` and optionally `pnpm agent:eval`.

## Case fields

| Field | Notes |
|-------|--------|
| `id` | Unique across packs |
| `pack` | `schedule` \| `general` |
| `mode` | `nl` \| `tool` \| `turn` \| **`compose`** (multi-round scripted model) \| **`stubTurn`** (daemon `sendMessage` + stub native tools) |
| `prompt` | User text (also used by live eval) |
| `live` | `true` → included in live runner |
| `purpose` | `general` \| `schedules` \| `home` (turn surface tools) |
| `tool` | Single tool for `mode=tool` |
| `toolSequence` | ≥2 sequential tools (composition without a model) |
| `rounds` | ≥2 `{ reply }` strings for `mode=compose` (use `$skillId` / `$proposalId`) |
| `allowTools` | Compose allow-list |
| `setup` | `installSampleSkill`, `seedFiles`, `seedExports` (generate PDF/docx into sandbox), `sandboxFiles` |
| `expect` | Structured outcomes (`dispatchOrder`, `step0`…, `finalMatching`, `requireHonesty`, …) |
| `toolSequence[].argsFromPrev` | Map arg → previous JSON field (e.g. `{ "path": "uri" }` after extract) |

## Multi-round + composition

- **`toolSequence`** — deterministic chain (skills_list → skill_view, propose → list → confirm, write → read, refuse then honest propose).
- **`mode: compose`** — `HomeModelAdapter` + mesh submitter; each round may emit an `envoyhome-tools` fence; asserts `dispatchOrder` and final text. Covers multi-round tool/skill calling and parallel tools in one fence.

## Add a case

1. Drop a JSON object into `catalogue/<pack>/…json` (array or single object).
2. Run `pnpm agent:scenarios` (daemon `test:agent-scenarios` only — not the full suite).
3. For live soft-check, set `"live": true` and `expect.liveTools` and/or `expect.honestyMatching`.

## Soft IDs

- **V-AGENT-SCENARIO-1** — deterministic catalogue green in daemon tests  
- **V-AGENT-SCENARIO-2** — live eval via existing LLM settings  

### Live eval (real LLM — V-AGENT-SCENARIO-2)

These are the tests that call your configured model directly (tool choice + honesty soft-checks). Deterministic CI still uses a scripted model.

```bash
pnpm agent:eval
# same as: ./scripts/agent-eval.sh

# Subset (ids, pack names, or substrings):
pnpm agent:eval:live-direct
# same as: ENVOYHOME_AGENT_EVAL_FILTER=live-llm pnpm agent:eval
ENVOYHOME_AGENT_EVAL_FILTER=sched-live-llm-vague-must-ask,gen-live-llm-write-then-read pnpm agent:eval
```

Uses `ENVOYHOME_STATE_DIR` (default **`~/.envoyhome`**). Reuses a running daemon when healthy; otherwise starts `envoyhome-daemon`, runs live cases, then stops it. Account: first `home.listAccounts` row, or `ENVOYHOME_ACCOUNT=…`.

Live packs include `catalogue/*/live-llm-direct.json` and **`catalogue/general/docs-user-journeys.json`** (meeting notes → summary, quotes → decision, CSV extract → cheapest, notes → PDF/docx path back to user, PDF extract round-trip).  

`setup.seedFiles` / `setup.seedExports` land under `accounts/<id>/files/` before the turn. Set `expect.requireHonesty: true` when the user must see facts in the assistant reply (not only tool calls).

```bash
# Document / return-results journeys only:
pnpm agent:eval:docs
# Web search journeys (live LLM + household provider):
pnpm agent:eval:web
# Web research dig grading (live LLM; enables researchEnabled per case):
pnpm agent:eval:web-research
# (also included under gen-live-web* via agent:eval:web)
# P0 packs (browser + memory inject + ask_user multi-turn):
pnpm agent:eval:p0
pnpm agent:eval:browser
pnpm agent:eval:browser-form   # P2-H live form card (real LLM + Chromium)
pnpm agent:eval:memory
pnpm agent:eval:ask
# Multi-tool agent stress (real LLM + ~/.envoyhome settings):
pnpm agent:eval:tools
pnpm agent:eval:complex
```

**Browser form live (`gen-live-browser-form*`):** enables managed browser via `setup.browserEnabled`, opens `https://httpbin.org/forms/post`, expects `propose_form` + a `selection: form` choice. The live runner fills `fieldValues` from `liveAnswer.formByKind` / `formDefault` (secrets never logged) and auto-allows Approvals. Needs Playwright Chromium on the daemon host (`npx playwright install chromium`) and an enabled LLM in `~/.envoyhome`.

### P0 packs (browser / memory / ask_user)

| Pack | Covers |
|------|--------|
| `browser-journeys.json` | navigate/text, SSRF refuse, mock + optional Chromium, live soft |
| `browser-form-journeys.json` | P2-H/P2-J `propose_form` / refuse agent `apply_form`; file mock (`browserFormFileMock`); live httpbin + file honesty |
| `memory-journeys.json` | `memory_remember` / `memory_recall` / `session_search` (facade helpers until Design tools land), live standing inject |
| `ask-user-multiturn.json` | compose auto-answer → schedule/write; live `liveAnswer` via `home.answerChoice` |
| `knowledge-journeys.json` | Sandbox **`knowledge/`** Doc KB: `knowledge_search` / files / cite / export; standing wins vs guest notes |
| `knowyou-journeys.json` | KnowYou L4′: `knowyou_search`, seed via `setup.seedKnowYou`, multi-arm distractors (KB-P6), standing outranks episodic |
| `memory-journeys.json` | Standing remember/recall, session_search compose, KnowYou+MEMORY standing-wins compose |
| `home-journeys.json` | `purpose: home` + demo HA get_state; general chat refuses HA; live approval honesty |
| `edit-patch-journeys.json` | `edit_file` / `apply_patch` (+ path jail / multi-match refuse) |
| `cross-tool-workflows.json` | Multi-tool compose + live (web→KB→schedule, quotes→decide, KB→remind) |
| `agent-tool-stress-journeys.json` | Harder agent↔tool chains (nav, CSV extract, memory+KB, PDF extract, zh compare, plan+write, refuse HA) |
| `complex-agent-journeys.json` / `privacy-mode-journeys.json` | Complex multi-tool + Privacy Mode live |
| `honesty-abstain.json` | Unknown facts, missing files, conflicting goals, do-nothing |
| `user-job-journeys.json` | NL “do this for me” jobs (remind, KB, decide, research+remind, remember) |
| `proactive-ambient.json` | Heartbeat silent OK, enable heartbeat job, notify propose→confirm, live explain |
| `exec-terminal-journeys.json` | `exec` echo / write+cat multi-round / live approve + refuse `/etc/passwd` |
| `plan-execute-journeys.json` | P2-E4 plan→execute: compose `session_plan` + live simple forbid / complex read+write |
| `mcp-journeys.json` | P2-F MCP: compose mock `mcp__*` tool round |

```bash
pnpm agent:eval:knowledge
pnpm agent:eval:knowyou
pnpm agent:eval:kb          # knowledge + knowyou live packs
pnpm agent:eval:home
pnpm agent:eval:edit
pnpm agent:eval:workflows
pnpm agent:eval:abstain
pnpm agent:eval:general-p0  # home + edit + workflows + abstain
pnpm agent:eval:jobs
pnpm agent:eval:proactive
pnpm agent:eval:exec
pnpm agent:eval:user-agent  # jobs + proactive + exec
pnpm agent:eval:plan        # P2-E4 live plan→execute (gen-live-plan*)
```

**`session_plan` follow-up drain:** confirming Implement does **not** park the turn — it starts a follow-up `sendMessage`. The live runner (`agent-eval-live.mjs`) answers `purpose === "session_plan"` choices (prefer `implement`), waits for up to **3** follow-up `home:turn-finished` events on the same session, and soft-asserts tools/text across the whole slice. Soft expects: `forbidTools`, `liveSessionPlan`.

Live setup extras (also honored by deterministic runner): `reindexKnowledge`, `seedKnowYou` (`[{key,text}]` → `home.updateKnowYou` supersede), `knowledgePolicy`, `demoHa` (`home.startDemoHa`), `enableHeartbeat`. Doc KB is `files/knowledge/` (+ section index); KnowYou is episodic — not chat-stream MEMORY. Parent attended turns may fence-propose `exec` (ApprovalSink still asks).

### Web search + Playwright / Chromium

Unit + fixture Chromium tests (V-OUT-7):

```bash
pnpm test:web-search-browser
# Real Bing via Chromium (flaky / CAPTCHA-tolerant):
ENVOYHOME_LIVE_BROWSER_SERP=1 pnpm test:web-search-browser
# Install browsers once on the daemon host:
npx playwright install chromium
```

Catalogue cases under `web-search-browser-fallback.json` cover empty primary → browser fallback (HTML fixture), unattended skip, and optional real-Chromium fixture (`useChromium: true`, skipped when Chromium missing). Attended browser SERP shares `web_search` attendedAllow (no second prompt).

Smart-home prompt packs are out of scope here (see Design V-HA / V-UX-6–8).
