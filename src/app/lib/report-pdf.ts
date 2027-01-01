/**
 * The PDF of a report — pages drawn on a canvas and kept as JPEG images in a
 * minimal PDF (3375bl). Moved out of report-share.ts in 3400 so the public
 * page bundle can build the same file for a report saved without an account:
 * no app stores, no word list, nothing but the canvas.
 *
 * Why images: no library (third-party code needs Aras' yes for each case), and
 * the system's fonts carry every script of the 27 languages, which the PDF
 * base fonts would not. The text stands in a `.txt` beside it for whoever
 * needs to search it.
 */

import { canvasBlob } from "@/app/lib/canvas-blob";

const PAGE_W = 1240; // A4 at 150 dpi
const PAGE_H = 1754;
const MARGIN = 90;
const BODY = 24;
const FONT = `system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif`;

/** One piece of a page: a paragraph, some space, or a picture. */
export type PdfPiece =
  | { kind: "text"; text: string; size?: number; bold?: boolean; color?: string }
  | { kind: "gap"; height: number }
  | { kind: "image"; bitmap: ImageBitmap; maxSide?: number };

interface Page { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; y: number }

function newPage(): Page {
  const canvas = document.createElement("canvas");
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  ctx.textBaseline = "top";
  return { canvas, ctx, y: MARGIN };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  if (!text) return [""];
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/(\s+)/)) {
    const next = line + word;
    if (ctx.measureText(next).width <= width || !line) { line = next; continue; }
    out.push(line.trimEnd());
    line = word.trimStart();
    // A single word wider than the line is cut by characters.
    while (ctx.measureText(line).width > width) {
      let i = line.length;
      while (i > 1 && ctx.measureText(line.slice(0, i)).width > width) i--;
      out.push(line.slice(0, i));
      line = line.slice(i);
    }
  }
  out.push(line.trimEnd());
  return out;
}

/** Draws the pieces onto as many A4 pages as they need, numbered at the foot; `rtl`: from the right edge (6785). */
export function drawPdfPages(pieces: ReadonlyArray<PdfPiece>, rtl = false): HTMLCanvasElement[] {
  const pages: Page[] = [newPage()];
  let page = pages[0];
  const width = PAGE_W - 2 * MARGIN;
  const write = (ctx: CanvasRenderingContext2D, text: string, y: number) => {
    ctx.direction = rtl ? "rtl" : "ltr";
    ctx.textAlign = rtl ? "right" : "left";
    ctx.fillText(text, rtl ? PAGE_W - MARGIN : MARGIN, y);
  };
  const room = (h: number) => {
    if (page.y + h <= PAGE_H - MARGIN) return;
    page = newPage();
    pages.push(page);
  };
  for (const p of pieces) {
    if (p.kind === "gap") { page.y += p.height; continue; }
    if (p.kind === "image") {
      const side = p.maxSide ?? 640;
      const scale = Math.min(1, side / p.bitmap.width, side / p.bitmap.height);
      const w = Math.round(p.bitmap.width * scale);
      const h = Math.round(p.bitmap.height * scale);
      room(h + 10);
      page.ctx.drawImage(p.bitmap, rtl ? PAGE_W - MARGIN - w : MARGIN, page.y, w, h);
      page.y += h + 10;
      continue;
    }
    const size = p.size ?? BODY;
    const font = `${p.bold ? "bold " : ""}${size}px ${FONT}`;
    page.ctx.font = font;
    for (const l of wrap(page.ctx, p.text, width)) {
      room(size + 10);
      page.ctx.font = font;
      page.ctx.fillStyle = p.color ?? "#111111";
      write(page.ctx, l, page.y);
      page.y += Math.round(size * 1.4);
    }
  }
  pages.forEach((p, i) => {
    p.ctx.font = `18px system-ui, Arial, sans-serif`;
    p.ctx.fillStyle = "#777777";
    write(p.ctx, `Aregoland · ${i + 1} / ${pages.length}`, PAGE_H - MARGIN + 30);
  });
  return pages.map((p) => p.canvas);
}

async function jpegOf(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = canvasBlob(canvas, "image/jpeg", 0.88);
  if (!blob) throw new Error("canvas_to_jpeg");
  return new Uint8Array(await blob.arrayBuffer());
}

/** PDF 1.4: catalog, pages, and per page one DCT image filling an A4 page. */
export function pdfOfJpegPages(pages: ReadonlyArray<{ jpeg: Uint8Array; width: number; height: number }>, title: string): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const push = (b: Uint8Array | string) => {
    const bytes = typeof b === "string" ? enc.encode(b) : b;
    parts.push(bytes);
    size += bytes.length;
  };
  const obj = (n: number, body: () => void) => { offsets[n] = size; push(`${n} 0 obj\n`); body(); push("\nendobj\n"); };
  push("%PDF-1.4\n%âãÏÓ\n");
  const A4W = 595.28, A4H = 841.89;
  const pageIds = pages.map((_, i) => 4 + i * 3);
  // Title as UTF-16BE so every script survives.
  const utf16 = (s: string) => {
    let hex = "FEFF";
    for (const ch of s) {
      const cp = ch.codePointAt(0)!;
      const units = cp > 0xffff ? [0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff)] : [cp];
      for (const u of units) hex += u.toString(16).padStart(4, "0").toUpperCase();
    }
    return `<${hex}>`;
  };
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`));
  obj(3, () => push(`<< /Title ${utf16(title)} /Producer (Aregoland) >>`));
  pages.forEach((p, i) => {
    const pid = 4 + i * 3, cid = pid + 1, iid = pid + 2;
    obj(pid, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4W} ${A4H}] /Resources << /XObject << /Im0 ${iid} 0 R >> >> /Contents ${cid} 0 R >>`));
    const content = `q ${A4W} 0 0 ${A4H} 0 0 cm /Im0 Do Q`;
    obj(cid, () => { push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`); });
    obj(iid, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push("\nendstream");
    });
  });
  const count = 4 + pages.length * 3;
  const xref = size;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** The pieces as one PDF file's bytes. */
export async function buildPdf(pieces: ReadonlyArray<PdfPiece>, title: string, rtl = false): Promise<Uint8Array> {
  const pages = [];
  for (const c of drawPdfPages(pieces, rtl)) pages.push({ jpeg: await jpegOf(c), width: c.width, height: c.height });
  return pdfOfJpegPages(pages, title);
}

/** Offers files to the system's share sheet; false: this device's takes none. */
export async function offerFiles(files: ReadonlyArray<File>, title: string): Promise<"shared" | "cancelled" | false> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  const list = [...files];
  if (typeof nav.canShare === "function" && nav.canShare({ files: list })) {
    try {
      await navigator.share({ files: list, title });
      return "shared";
    } catch (err) {
      if ((err as Error).name === "AbortError") return "cancelled";
    }
  }
  return false;
}

/** The public page: the share sheet where it takes files, else downloads. The app saves by save-file.ts. */
export async function handOverFiles(files: ReadonlyArray<File>, title: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const offered = await offerFiles(files, title);
  if (offered) return offered;
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const a = document.createElement("a");
    a.href = url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  return "downloaded";
}
