import { z } from "zod";
import {
  type HomeToolContract,
  BROWSER_ACTIONS,
  CHART_TYPES,
  EXPORT_FORMATS,
  SCHEDULE_ACTIONS,
  TABLE_OPS,
  hasText,
  jsonObjectOut,
  lowerEnum,
  jsonShape,
  obj,
  sourceOrMarkdown,
  textOut,
} from "./tool-contract-shape.js";

export const SANDBOX_CONTRACTS: Record<string, HomeToolContract> = {
  read_file: { parameters: obj({ path: z.string().min(1) }), output: textOut },
  write_file: {
    parameters: obj({ path: z.string().min(1), content: z.string().optional() }),
    output: textOut,
  },
  edit_file: {
    parameters: obj({
      path: z.string().min(1),
      oldString: z.string().optional(),
      old_string: z.string().optional(),
      newString: z.string().optional(),
      new_string: z.string().optional(),
      startLine: z.number().optional(),
      start_line: z.number().optional(),
      endLine: z.number().optional(),
      end_line: z.number().optional(),
    }),
    output: textOut,
  },
  apply_patch: {
    parameters: obj({
      patch: z.string().optional(),
      diff: z.string().optional(),
      path: z.string().optional(),
    }).refine((args) => hasText(args.patch) || hasText(args.diff), "patch or diff required"),
    output: textOut,
  },
  list_dir: { parameters: obj({ path: z.string().optional() }), output: textOut },
  search_files: {
    parameters: obj({
      pattern: z.string().min(1),
      path: z.string().optional(),
      maxDepth: z.number().optional(),
    }),
    output: textOut,
  },
  knowledge_search: {
    parameters: obj({ query: z.string().min(1), limit: z.number().optional() }),
    output: jsonShape(obj({ hits: z.unknown() })),
  },
  knowyou_search: {
    parameters: obj({ query: z.string().min(1), limit: z.number().optional() }),
    output: jsonShape(obj({ hits: z.unknown() })),
  },
  export_document: {
    parameters: obj({
      format: z.enum(EXPORT_FORMATS),
      markdown: z.string().optional(),
      sourcePath: z.string().optional(),
    }).refine(sourceOrMarkdown, "export_document requires markdown or sourcePath"),
    output: jsonShape(
      obj({
        uri: z.string(),
        bytes: z.number(),
        mimeType: z.string(),
        format: z.string(),
        engine: z.string().optional(),
        quality: z.string().optional(),
      }),
    ),
  },
  extract_document: {
    parameters: obj({
      sourcePath: z.string().min(1),
      startPage: z.number().optional(),
      endPage: z.number().optional(),
      sheetName: z.string().optional(),
      slideIndex: z.number().optional(),
      path: z.string().optional(),
    }),
    output: jsonShape(
      obj({
        uri: z.string(),
        extractChars: z.number(),
        extractor: z.string(),
        sourcePath: z.string(),
        text: z.string(),
      }),
    ),
  },
  promote_knowledge: {
    parameters: obj({
      sourcePath: z.string().min(1),
      overwrite: z.boolean().optional(),
      destName: z.string().optional(),
    }),
    output: jsonObjectOut,
  },
  table_transform: {
    parameters: obj({
      op: z.enum(TABLE_OPS),
      markdown: z.string().optional(),
      sourcePath: z.string().optional(),
    }).refine(sourceOrMarkdown, "table tool requires markdown or sourcePath"),
    output: jsonShape(
      obj({
        uri: z.string(),
        bytes: z.number(),
        op: z.string(),
        summary: z.string(),
        preview: z.string(),
        rows: z.number(),
        cols: z.number(),
      }),
    ),
  },
  sql_load: {
    parameters: obj({ name: z.string().min(1), sourcePath: z.string().min(1) }),
    output: jsonShape(
      obj({
        name: z.string(),
        sourcePath: z.string(),
        kind: z.string(),
        registryUri: z.string(),
        tables: z.array(z.string()),
      }),
    ),
  },
  sql_query: {
    parameters: obj({ sql: z.string().min(1) }),
    output: jsonShape(
      obj({
        rows: z.number(),
        cols: z.number(),
        summary: z.string(),
        loaded: z.array(z.string()),
      }),
    ),
  },
  chart_table: {
    parameters: obj({
      chartType: z.enum(CHART_TYPES),
      markdown: z.string().optional(),
      sourcePath: z.string().optional(),
    }).refine(sourceOrMarkdown, "table tool requires markdown or sourcePath"),
    output: jsonShape(
      obj({
        uri: z.string(),
        statsUri: z.string(),
        bytes: z.number(),
        mimeType: z.string(),
        chartType: z.string(),
        points: z.number(),
      }),
    ),
  },
  render_diagram: {
    parameters: obj({
      mermaid: z.string().optional(),
      sourcePath: z.string().optional(),
      theme: z.string().optional(),
    }).refine(
      (args) => hasText(args.mermaid) || hasText(args.sourcePath),
      "render_diagram requires mermaid or sourcePath",
    ),
    output: jsonShape(
      obj({
        uri: z.string(),
        bytes: z.number(),
        mimeType: z.string(),
        kind: z.string(),
        width: z.number(),
        height: z.number(),
        theme: z.string(),
        kinds: z.array(z.string()),
      }),
    ),
  },
  render_table: {
    parameters: obj({
      markdown: z.string().optional(),
      sourcePath: z.string().optional(),
      title: z.string().optional(),
      theme: z.string().optional(),
    }).refine(sourceOrMarkdown, "table tool requires markdown or sourcePath"),
    output: jsonShape(
      obj({
        uri: z.string(),
        bytes: z.number(),
        mimeType: z.string(),
        rows: z.number(),
        cols: z.number(),
        width: z.number(),
        height: z.number(),
        theme: z.string(),
      }),
    ),
  },
  exec: {
    parameters: obj({
      cmd: z.string().optional(),
      command: z.string().optional(),
    }).refine(
      (args) => hasText(args.cmd) || hasText(args.command),
      "exec requires cmd — use web_search / browser for web queries, not shell",
    ),
    output: textOut,
  },
  http_fetch: { parameters: obj({ url: z.string().min(1) }), output: textOut },
  web_search: {
    parameters: obj({ query: z.string().min(1), count: z.number().optional() }),
    output: textOut,
  },
  web_extract: {
    parameters: obj({ url: z.string().min(1), maxChars: z.number().optional() }),
    output: textOut,
  },
  web_research: {
    parameters: obj({ query: z.string().min(1), digDepth: z.number().optional() }),
    output: textOut,
  },
  browser: {
    parameters: obj({ action: z.enum(BROWSER_ACTIONS).optional() }),
    output: textOut,
  },
  schedule: {
    parameters: obj({ action: lowerEnum(SCHEDULE_ACTIONS).optional() }),
    output: jsonObjectOut,
  },
  ask_user: {
    parameters: obj({
      question: z.string().optional(),
      prompt: z.string().optional(),
    }).refine(
      (args) => hasText(args.question) || hasText(args.prompt),
      "ask_user requires question",
    ),
    output: textOut,
  },
  session_plan: {
    parameters: obj({
      entries: z.array(z.record(z.string(), z.unknown())).optional(),
    }),
    output: jsonShape(obj({ ok: z.boolean() })),
  }
};
