// Markdown → HTML → Oasis VMPrint PDF (Design §9.5b/j PDF extension).
//
// We reuse EnvoyHome's existing Markdown→HTML renderer, then let Oasis's
// VMPrint layout engine do the pagination and vector PDF emission. No
// Chromium, no external PDF converter, no screenshots.

import type { OasisSession, PdfExportOptions } from "@oasiswww/browser";
import { exportDocumentJs } from "./document-export.js";
import { createOasisRequestPolicy } from "./browser-request-policy.js";
import { loadOasisBrowserSdk } from "./harness-oasis-bridge.js";
import {
  isOasisPdfPreset,
  oasisPdfPresetOptions,
  probeOasisRuntime,
  type OasisPdfPreset,
} from "./browser-oasis.js";

export type OasisMarkdownPdfOptions = PdfExportOptions & Readonly<{
  /** Prefer printable full-width layout instead of the screen article column. */
  printLayout?: boolean;
  /** Browser-print preset equivalent; deck is timeline-only and refused here. */
  preset?: OasisPdfPreset;
}>;

export async function exportMarkdownPdfWithOasis(
  markdown: string,
  opts?: {
    title?: string;
    pdfOptions?: OasisMarkdownPdfOptions;
    resolveImage?: (relPath: string) => Promise<Buffer | null>;
  },
): Promise<Buffer> {
  const probe = await probeOasisRuntime();
  if (probe.status !== "ready") {
    throw Object.assign(new Error(`envoyhome.oasis_unavailable: ${probe.installHint}`), {
      code: "oasis_unavailable",
    });
  }
  const { printLayout, preset, ...explicitPdfOptions } = opts?.pdfOptions ?? {};
  if (preset !== undefined) {
    if (!isOasisPdfPreset(preset)) {
      throw Object.assign(new Error("envoyhome.bad_params: unknown PDF preset"), { code: "bad_params" });
    }
    if (preset === "deck") {
      throw Object.assign(new Error("envoyhome.bad_params: preset deck is timeline-only and unsupported for Markdown export"), { code: "bad_params" });
    }
  }
  const htmlBuf = await exportDocumentJs("html", markdown, {
    ...(opts?.title ? { title: opts.title } : {}),
    ...(opts?.resolveImage ? { resolveImage: opts.resolveImage } : {}),
  });
  let html = htmlBuf.toString("utf8");
  if (printLayout !== false) {
    html = html.replace(
      "</head>",
      "<style>@media print{body{max-width:none!important;margin:0!important;padding:0!important}pre{white-space:pre-wrap;overflow-wrap:anywhere}}</style></head>",
    );
  }
  const withTitle = {
    ...(preset ? oasisPdfPresetOptions(preset) : {}),
    ...(opts?.title ? { title: opts.title } : {}),
    ...explicitPdfOptions,
  } as PdfExportOptions;
  let session: OasisSession | undefined;
  try {
    const mod = await loadOasisBrowserSdk();
    session = (await mod.launch({
      html,
      headless: true,
      requestPolicy: createOasisRequestPolicy(),
    })) as OasisSession;
    const bytes = await session.renderPdf(withTitle);
    return Buffer.from(bytes);
  } finally {
    await session?.close().catch(() => undefined);
  }
}
