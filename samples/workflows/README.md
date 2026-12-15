# Reference static workflows (data processing)

Copy YAML into the daemon state dir to try them in Settings → **Workflows**:

| Target | Path |
|--------|------|
| Household (all accounts) | `~/.envoyhome/workflows/<file>.yml` |
| One account overlay | `~/.envoyhome/accounts/<accountId>/workflows/<file>.yml` |

Then **Reload** workflows (or restart daemon) and use **Test run** on the workflow.

## `reference_data_pipeline.yml`

**Purpose:** End-to-end sample for clean → chart → Excel/CSV export using only core builtins (no DuckDB).

**Seed file** (sandbox-relative):

```csv
Region,Sales
North,12
South,9
East,15
North,12
```

Save as `~/.envoyhome/accounts/<accountId>/files/documents/sample-sales.csv`.

**Steps:** `table_transform` (`pipeline`: normalize → dedupe → filter) → `chart_table` → `export_document` (xlsx + csv) → `write_file` manifest.

**Keywords (when `enabled: true`):** `reference data pipeline`, `sample data pipeline`.

## `reference_data_pipeline_sql.yml`

**Purpose:** Same ingest, then **local SQL** aggregate via `sql_load` / `sql_query` (Design §9.5k).

**Requires:** Owner-installed DuckDB (`home.installLocalSql`). The `load` step expects normalized CSV under `output/tables/` from `prep` — adjust paths if your `normalize` op writes a different uri.

**Keywords:** `reference sql data pipeline`.

## Prefer order (Normative)

`table_transform` → `sql_*` (when installed) → Owner **MCP** for remote DBs / heavy BI. Chat Agent can do the same steps dynamically without saving YAML.

## Tests

`packages/daemon/test/reference-data-pipeline.test.ts` runs the core reference workflow against a temp state dir.