/**
 * „Text aus einem PDF lesen" — the one building block that reads the text
 * out of a PDF (0 App Module.md 0.1.122). The timetable's „Aus PDF eintragen"
 * (11.31, 5186) is its first user; anything else that needs the text of a PDF
 * takes THIS module, not a second library.
 *
 * On the device only. The engine is pdf.js (Mozilla, Apache-2.0, the legacy
 * build for the older WebViews); its worker and data files — the Adobe CMaps,
 * the standard fonts, the image decoders' wasm — are served from our own
 * origin under `/pdf/` (vite.config.ts, `pdfTextDateienPlugin`), never from a
 * CDN, and the library itself is a lazy import: nothing loads until a PDF is
 * read. The PDF is neither stored nor sent: its bytes live in this call only.
 *
 * A page without a text layer (a scanned PDF) is drawn on a canvas and read
 * by the photo block (`readPhotoText`, 0.1.114) — no second OCR.
 *
 * Interface: PDF in → its text, lines separated by "\n", page by page. What
 * the text means is the caller's business.
 */

import { canvasBlob } from "@/app/lib/canvas-blob";
import { readPhotoText } from "@/app/lib/photo-text";

export interface PdfTextOptions {
  /** 0..1 over the pages read. */
  onProgress?: (share: number) => void;
}

export interface PdfTextResult {
  /** The whole text, lines separated by "\n". */
  text: string;
  /** Pages in the PDF. */
  pages: number;
  /** Pages read through the photo block (no text layer). */
  scanned: number;
}

/** Pages read at most — a school's date list is a few pages. */
export const PDF_PAGES_MAX = 20;
/** Pages without text read through the photo block at most (each takes seconds). */
export const PDF_SCANNED_MAX = 4;
/** Fewer characters than this on a page: it has no text layer worth the name. */
const TEXT_MIN = 12;
/** The longer edge of a scanned page drawn for the photo block, in px. */
const SCAN_EDGE = 2400;
/** Items whose baselines lie closer than this share a line (PDF units). */
const SAME_LINE = 3;

/** Where the engine's files lie — our own origin, also inside the native apps' bundle. */
function pdfBase(): string {
  return new URL("/pdf/", window.location.href).toString();
}

/** Can this device run the engine? It needs module workers (pdf.js runs its parser in one). */
export function pdfTextAvailability(): "ok" | "unsupported" {
  if (typeof Worker === "undefined" || typeof document === "undefined") return "unsupported";
  return "ok";
}

interface Item {
  str: string;
  x: number;
  y: number;
}

/** The items of one page as lines, top to bottom, left to right. */
export function pageLines(items: Item[]): string[] {
  const rows: { y: number; items: Item[] }[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const row = rows.find((r) => Math.abs(r.y - it.y) <= SAME_LINE);
    if (row) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  // PDF y grows upwards: the top line has the largest y.
  rows.sort((a, b) => b.y - a.y);
  return rows
    .map((r) => r.items.sort((a, b) => a.x - b.x).map((i) => i.str.trim()).join(" ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * Read the text of a PDF. Rejects with `pdf_unsupported` when the device
 * cannot run the engine, `pdf_unreadable` when the file is no PDF it can
 * open (broken, password); the photo block's own reasons
 * (`photo_text_unsupported` / `photo_text_blocked`) come through when only
 * scanned pages were there and the photo block cannot run. An empty `text`
 * means nothing was found.
 */
export async function readPdfText(file: Blob, opts: PdfTextOptions = {}): Promise<PdfTextResult> {
  if (pdfTextAvailability() !== "ok") throw new Error("pdf_unsupported");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const base = pdfBase();
  pdfjs.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.js`; // `.js`: servers know no `.mjs` (vite.config.ts, 5500)
  const data = new Uint8Array(await file.arrayBuffer());
  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
  const task = pdfjs.getDocument({
    data,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
    // No script of the PDF runs, no font is looked up outside the file.
    enableScripting: false,
    useSystemFonts: false,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  try {
    doc = await task.promise;
  } catch {
    void task.destroy();
    throw new Error("pdf_unreadable");
  }
  try {
    const pages = doc.numPages;
    const count = Math.min(pages, PDF_PAGES_MAX);
    const out: string[] = [];
    let scanned = 0;
    let photoError: unknown = null;
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const it of content.items) {
        if ("str" in it) items.push({ str: it.str, x: Number(it.transform[4]) || 0, y: Number(it.transform[5]) || 0 });
      }
      const lines = pageLines(items);
      if (lines.join("").replace(/\s/g, "").length >= TEXT_MIN) {
        out.push(...lines);
      } else if (scanned < PDF_SCANNED_MAX) {
        scanned++;
        try {
          const one = page.getViewport({ scale: 1 });
          const scale = Math.min(4, SCAN_EDGE / Math.max(one.width, one.height));
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({ canvas, viewport }).promise;
          const blob = canvasBlob(canvas, "image/png");
          canvas.width = 0;
          canvas.height = 0;
          if (blob) out.push(...(await readPhotoText(blob)).lines.map((l) => l.text));
        } catch (e) {
          // Only „this device cannot read photos" is worth saying; a scan the
          // photo block could not make sense of is simply no text.
          const reason = e instanceof Error ? e.message : "";
          if (reason === "photo_text_unsupported" || reason === "photo_text_blocked") photoError = e;
        }
      }
      page.cleanup();
      opts.onProgress?.(n / count);
    }
    if (out.length === 0 && photoError) throw photoError;
    return { text: out.join("\n"), pages, scanned };
  } finally {
    void task.destroy();
  }
}
