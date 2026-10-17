/**
 * „Als Datei teilen" for a saved report (3375bl, card 0.1.104): two files the
 * person can hand to the police, a school or a lawyer —
 *   * `Meldung-<Datum>.pdf` — every fact of the report, every message with
 *     sender, AL-ID and time to the second, the photos drawn in, and the proof
 *     (fingerprint, signature, our confirmation);
 *   * `Meldung-<Datum>.zip` — the PDF again, the ORIGINAL media files
 *     (`medien/<n>.<ext>`), `meldung.txt` (the same text, machine-readable) and
 *     `echtheit.txt` (fingerprint, device, signature, confirmation).
 *
 * No library (third-party code needs Aras' yes for each case): the PDF's pages
 * are drawn on a canvas — the system's fonts carry every script of the 27
 * languages, which the PDF base fonts would not — and stored as JPEG images
 * in a minimal PDF (one image per page); the text stands in `meldung.txt` for
 * whoever needs to search it. The ZIP is report-zip.ts.
 */
import { buildZip, type ZipEntry } from "@/app/lib/report-zip";
import { savedReportMedia, type SavedReport } from "@/app/lib/saved-reports";
import { reportMediaName } from "@/app/lib/report-send";

type T = (key: string, opts?: Record<string, unknown>) => string;

const PAGE_W = 1240; // A4 at 150 dpi
const PAGE_H = 1754;
const MARGIN = 90;
const BODY = 24;
const LINE = 34;

/** Date and time to the second, written out. */
function when(ms: number, locale: string): string {
  return new Date(ms).toLocaleString(locale, { dateStyle: "medium", timeStyle: "medium" });
}

/** The report as lines of text — the PDF draws them, `meldung.txt` holds them. */
export function reportTextLines(rep: SavedReport, t: T, locale: string): string[] {
  const lines = [
    t("help.reportViewTitle"),
    "",
    `${t("help.reportReported")}: ${rep.target.name}`,
    `${t("help.reportTheirAlId")}: ${rep.target.alId ?? "—"}`,
    `${t("help.reportFrom")}: ${t("chat.report.you")} (${t("help.reportOwnAlId")}: ${rep.reporter.alId ?? "—"})`,
    `${t("help.reportDevice")}: ${rep.device || "—"}`,
    `${t("help.reportSavedAt")}: ${when(rep.savedAt, locale)}`,
    `${t("help.reportReasons")}: ${rep.reasons.map((r) => t(`chat.report.reason.${r}`)).join(", ") || "—"}`,
    `${t("help.reportNote")}: ${rep.note || "—"}`,
    rep.sentAt !== null ? t("help.reportSentAt", { when: when(rep.sentAt, locale) }) : t("help.reportNotSent"),
    "",
    t("help.reportMessages"),
  ];
  for (const m of rep.messages) {
    lines.push("", `${m.mine ? t("chat.report.you") : m.name}${m.alId ? ` (${m.alId})` : ""} · ${when(m.at, locale)}${m.reported ? ` · ${t("chat.report.reportedLabel")}` : ""}`);
    if (m.kind !== "text") {
      lines.push(m.media
        ? `[${t(`chat.report.kind.${m.kind}`)}: ${reportMediaName(m.media.n, { mime: m.media.mime, fileName: m.media.fileName ?? undefined })}]`
        : `[${t("help.reportMediaMissing", { kind: t(`chat.report.kind.${m.kind}`) })}]`);
    }
    if (m.text) lines.push(...m.text.split("\n"));
  }
  lines.push("", t("help.reportProofTitle"));
  if (rep.proof) {
    lines.push(
      t("help.reportProofSigned", { alId: rep.reporter.alId ?? "—" }),
      rep.proof.confirmedAt !== null ? t("help.reportProofConfirmed", { when: when(rep.proof.confirmedAt, locale) }) : t("help.reportProofPending"),
      `SHA-256: ${rep.proof.fingerprint}`,
    );
  } else {
    lines.push(t("help.reportProofNone"));
  }
  return lines;
}

/** `echtheit.txt` — what a third party needs to check the proof. */
function proofText(rep: SavedReport): string {
  if (!rep.proof) return "Kein Prüfwert.\n";
  return [
    `Prüfwert (SHA-256): ${rep.proof.fingerprint}`,
    `Gerät (Aregoland-ID): ${rep.proof.deviceId}`,
    `Unterschrieben: aregoland/report-proof/v1|${rep.proof.deviceId}|${rep.proof.fingerprint}`,
    `Signatur (ECDSA P-256, Base64): ${rep.proof.signature}`,
    `Bestätigt von Aregoland: ${rep.proof.confirmedAt !== null ? new Date(rep.proof.confirmedAt).toISOString() : "noch nicht"}${rep.proof.confirmedAlId ? ` für AL-ID ${rep.proof.confirmedAlId}` : ""}`,
    "",
  ].join("\n");
}

// ── Drawing the pages ───────────────────────────────────────────────────────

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

async function drawPages(rep: SavedReport, t: T, locale: string): Promise<HTMLCanvasElement[]> {
  const pages: Page[] = [newPage()];
  let page = pages[0];
  const width = PAGE_W - 2 * MARGIN;
  const room = (h: number) => {
    if (page.y + h <= PAGE_H - MARGIN) return;
    page = newPage();
    pages.push(page);
  };
  const text = (s: string, opts: { size?: number; bold?: boolean; color?: string } = {}) => {
    const size = opts.size ?? BODY;
    page.ctx.font = `${opts.bold ? "bold " : ""}${size}px system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif`;
    page.ctx.fillStyle = opts.color ?? "#111111";
    for (const l of wrap(page.ctx, s, width)) {
      room(size + 10);
      page.ctx.font = `${opts.bold ? "bold " : ""}${size}px system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif`;
      page.ctx.fillStyle = opts.color ?? "#111111";
      page.ctx.fillText(l, MARGIN, page.y);
      page.y += Math.round(size * 1.4);
    }
  };

  text(t("help.reportViewTitle"), { size: 40, bold: true });
  page.y += 10;
  const head = reportTextLines(rep, t, locale);
  // The facts (until the message list): head[2..10].
  for (const l of head.slice(2, head.indexOf(t("help.reportMessages")))) {
    if (l) text(l); else page.y += LINE / 2;
  }
  page.y += 10;
  text(t("help.reportMessages"), { size: 30, bold: true });
  for (const m of rep.messages) {
    page.y += 14;
    text(`${m.mine ? t("chat.report.you") : m.name}${m.alId ? ` (${m.alId})` : ""} · ${when(m.at, locale)}${m.reported ? ` · ${t("chat.report.reportedLabel")}` : ""}`, { size: 20, color: "#555555" });
    if (m.kind === "photo" && m.media) {
      const blob = await savedReportMedia(rep.id, m.media.n);
      const bmp = blob ? await createImageBitmap(blob).catch(() => null) : null;
      if (bmp) {
        const scale = Math.min(1, 640 / bmp.width, 640 / bmp.height);
        const w = Math.round(bmp.width * scale);
        const h = Math.round(bmp.height * scale);
        room(h + 10);
        page.ctx.drawImage(bmp, MARGIN, page.y, w, h);
        page.y += h + 10;
        bmp.close();
      }
      text(`[${t("chat.report.kind.photo")}: ${reportMediaName(m.media.n, { mime: m.media.mime, fileName: m.media.fileName ?? undefined })}]`, { size: 20, color: "#555555" });
    } else if (m.kind !== "text") {
      text(m.media
        ? `[${t(`chat.report.kind.${m.kind}`)}: ${reportMediaName(m.media.n, { mime: m.media.mime, fileName: m.media.fileName ?? undefined })}]`
        : `[${t("help.reportMediaMissing", { kind: t(`chat.report.kind.${m.kind}`) })}]`, { size: 20, color: "#555555" });
    }
    for (const l of m.text ? m.text.split("\n") : []) text(l);
  }
  page.y += 20;
  text(t("help.reportProofTitle"), { size: 30, bold: true });
  for (const l of head.slice(head.lastIndexOf(t("help.reportProofTitle")) + 1)) text(l, { size: 22 });

  // Page numbers.
  pages.forEach((p, i) => {
    p.ctx.font = `18px system-ui, Arial, sans-serif`;
    p.ctx.fillStyle = "#777777";
    p.ctx.fillText(`Aregoland · ${i + 1} / ${pages.length}`, MARGIN, PAGE_H - MARGIN + 30);
  });
  return pages.map((p) => p.canvas);
}

// ── A minimal PDF of page images ────────────────────────────────────────────

async function jpegOf(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.88));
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

export interface ReportFiles { pdf: File; zip: File }

/** Builds the two files of one saved report. */
export async function buildReportFiles(rep: SavedReport, t: T, locale: string): Promise<ReportFiles> {
  const stamp = new Date(rep.savedAt).toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const canvases = await drawPages(rep, t, locale);
  const pages = [];
  for (const c of canvases) pages.push({ jpeg: await jpegOf(c), width: c.width, height: c.height });
  const pdfBytes = pdfOfJpegPages(pages, `${t("help.reportViewTitle")}: ${rep.target.name}`);
  const enc = new TextEncoder();
  const entries: ZipEntry[] = [
    { name: `Meldung-${stamp}.pdf`, bytes: pdfBytes },
    { name: "meldung.txt", bytes: enc.encode(reportTextLines(rep, t, locale).join("\n") + "\n") },
    { name: "echtheit.txt", bytes: enc.encode(proofText(rep)) },
  ];
  for (const m of rep.messages) {
    if (!m.media) continue;
    const blob = await savedReportMedia(rep.id, m.media.n);
    if (blob) entries.push({ name: reportMediaName(m.media.n, { mime: m.media.mime, fileName: m.media.fileName ?? undefined }), bytes: new Uint8Array(await blob.arrayBuffer()), date: new Date(m.at) });
  }
  return {
    pdf: new File([pdfBytes as BlobPart], `Meldung-${stamp}.pdf`, { type: "application/pdf" }),
    zip: new File([buildZip(entries) as BlobPart], `Meldung-${stamp}.zip`, { type: "application/zip" }),
  };
}

/**
 * Hands the two files on: the system's share sheet where it takes files
 * (phones, the native shells), else both as downloads. Returns how it went.
 */
export async function shareReportFiles(files: ReportFiles, title: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  const both = [files.pdf, files.zip];
  if (typeof nav.canShare === "function" && nav.canShare({ files: both })) {
    try {
      await navigator.share({ files: both, title });
      return "shared";
    } catch (err) {
      if ((err as Error).name === "AbortError") return "cancelled";
    }
  }
  for (const f of both) {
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
