// Markdown → HTML → Oasis VMPrint PDF (Design §9.5b/j PDF extension).
//
// We reuse EnvoyHome's existing Markdown→HTML renderer, then let Oasis's
// VMPrint layout engine do the pagination and vector PDF emission. No
// Chromium, no external PDF converter, no screenshots.

import type { PdfExportOptions } from "@oasiswww/browser";
import { exportDocumentJs } from "./document-export.js";
import { probeOasisRuntime } from "./browser-oasis.js";

export type OasisMarkdownPdfOptions = PdfExportOptions & Readonly<{
  /** Prefer printable full-width layout instead of the screen article column. */
  printLayout?: boolean;
}>;

export async function exportMarkdownPdfWithOasis(
  markdown: string,
  opts?: { title?: string; pdfOptions?: OasisMarkdownPdfOptions },
): Promise<Buffer> {
  const probe = await probeOasisRuntime();
  if (probe.status !== "ready") {
    throw Object.assign(new Error(`envoyhome.oasis_unavailable: ${probe.installHint}`), {
      code: "oasis_unavailable",
    });
  }
  const htmlBuf = await exportDocumentJs("html", markdown, {
    ...(opts?.title ? { title: opts.title } : {}),
  });
  let html = htmlBuf.toString("utf8");
  if (opts?.pdfOptions?.printLayout !== false) {
    html = html.replace(
      "</head>",
      "<style>@media print{body{max-width:none!important;margin:0!important;padding:0!important}pre{white-space:pre-wrap;overflow-wrap:anywhere}}</style></head>",
    );
  }
  const { printLayout: _printLayout, ...pdfOptions } = opts?.pdfOptions ?? {};
  void _printLayout;
  const withTitle = {
    ...(opts?.title ? { title: opts.title } : {}),
    ...pdfOptions,
  } as PdfExportOptions;
  let session: import("@oasiswww/browser").OasisSession | undefined;
  try {
    const mod = await import("@oasiswww/browser");
    session = await mod.launch({ html, headless: true });
    const bytes = await session.renderPdf(withTitle);
    return Buffer.from(bytes);
  } finally {
    await session?.close().catch(() => undefined);
  }
}
