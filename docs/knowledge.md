# Knowledge (Doc KB) in EnvoyHome

EnvoyHome’s knowledge product is the **Doc KB**: Markdown under each account’s
`knowledge/` folder, indexed for search and optional local embeddings. Chat can
**promote** jail Markdown into `knowledge/` (`promote_knowledge` /
`home.promoteKnowledgeFile`). Settings → **LLM → Memory** shows index status and
inject policy.

## Where files live

On the home computer (default state dir `~/.envoyhome`):

```text
~/.envoyhome/accounts/<accountId>/files/knowledge/
```

Also reachable in the agent jail as `knowledge/…` (System → Files, Open chips).

## What we support (and what we don’t)

| Path | Support |
|------|---------|
| Doc KB (`knowledge/` Markdown + reindex) | **Yes** — product path |
| KnowYou (episodic facts) | **Yes** — separate from Doc KB |
| Edit the same folder in **Obsidian**, VS Code, vim, … | **Yes** — external editor; then **Reindex knowledge** in Memory |
| Mesh-style Obsidian plugin (wiki-links, linked vaults, auto-import) | **No** — lives in EnvoyMesh; not copied into Home |
| Mesh-style Notion Knowledge card (browse / import / export) | **No** — not a Home first-class KB |
| Notion / Memex / similar via **Owner MCP** | **Optional** — Connections / MCP: enable a server; tools appear as `mcp__…` |

**Why not Mesh parity?** Home is a household agent with a sandbox Doc KB. Mesh
owns vault-centric social knowledge plus Obsidian/Notion Knowledge UX. Duplicating
that stack here would split maintenance without matching Home’s product job.

## Practical workflow

1. Add or edit `.md` files under `knowledge/` (Settings Files, Chat promote, or any editor).
2. Optional: open that folder as an Obsidian vault for editing comfort.
3. After bulk external edits, open **LLM → Memory → Reindex knowledge**.
4. Ask in Chat; the agent uses `knowledge_search` / inject policy as configured.
5. For cloud Notion (or similar), configure an Owner MCP server — do not expect a
   Home “Notion Knowledge” settings panel.

## Design depth

- [`design_doc/EnvoyHome-Knowledge-RAG-Design.md`](../design_doc/EnvoyHome-Knowledge-RAG-Design.md) — Doc KB, KnowYou, embed `:18793`
- [`design_doc/EnvoyHome-Memory-Design.md`](../design_doc/EnvoyHome-Memory-Design.md) — standing L1–L3 vs Doc KB

**Later (not scheduled here):** optional one-way or simple folder-link import from
an Obsidian directory into `knowledge/` — still “files as truth,” not a second
plugin architecture.
