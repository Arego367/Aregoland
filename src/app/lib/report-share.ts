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
 * are drawn on a canvas and stored as JPEG images in a minimal PDF
 * (report-pdf.ts, shared with the public page since 3400); the text stands in
 * `meldung.txt` for whoever needs to search it. The ZIP is report-zip.ts.
 *
 * 4457af: which lines stand in it and in which order, `echtheit.txt`, the
 * stamp, `pruefwert.json`/`meldung.json`, the media's names and the PDF's
 * title are the core's (card 0 reports `share`); here the words (`t`; the
 * file's own — its name, `echtheit.txt`, a page report — from
 * src/report-file/words.json in the app's language, 6785), the
 * dates as this device writes them, the drawing, the bytes and sharing.
 */
import { buildZip, type ZipEntry } from "@/app/lib/report-zip";
import { savedReportItems, savedReportMedia, type SavedReport } from "@/app/lib/saved-reports";
import { reportCanonical } from "@/app/lib/report-canonical";
import { buildPdf, offerFiles, type PdfPiece } from "@/app/lib/report-pdf";
import { saveFiles, type SavedFile } from "@/app/lib/save-file";
import { loadPageCore, pageReportFingerprint, pageReportLines } from "@/app/lib/page-report";
import { reportsAsk, reportsReady } from "@/app/lib/reports-core";
import { loadReportFileWords, type ReportFileWords } from "@/report-file/words";

type T = (key: string, opts?: Record<string, unknown>) => string;

const LINE = 34;

/** A line as the core plans it: texts, words by their key (with arguments; `f`: from the file's own table), moments. */
type Part = { s: string } | { t: string; args?: Record<string, Part[]> } | { f: string; args?: Record<string, Part[]> } | { date: number };
type Line = Part[];
interface LinesPlan {
  head: Line[];
  messages: Array<{ header: Line; media: Line | null; image: number | null; text: string[] }>;
  proofTitle: Line;
  proof: Line[];
}

const shareAsk = <R,>(op: string, input: unknown): R => reportsAsk<R>({ q: "share", op, input: JSON.stringify(input) });

/** Date and time to the second, written out. */
function when(ms: number, locale: string): string {
  return new Date(ms).toLocaleString(locale, { dateStyle: "medium", timeStyle: "medium" });
}

function render(line: Line, t: T, locale: string, own?: ReportFileWords): string {
  const args = (a: Record<string, Line> = {}) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, render(v, t, locale, own)]));
  return line.map((p) => {
    if ("s" in p) return own ? own.value(p.s) : p.s;
    if ("date" in p) return own ? own.value(when(p.date, locale)) : when(p.date, locale);
    if ("f" in p) {
      if (!own) throw new Error("report file: its words are not loaded");
      return own.word(p.f, args(p.args));
    }
    return p.args ? t(p.t, args(p.args)) : t(p.t);
  }).join("");
}

/** The two files' names: no direction marks in them. */
const fileNames = (names: FilesPlan["names"], t: T, locale: string, own: ReportFileWords) => {
  const name = (l: Line) => render(l, t, locale, own).replace(/[\u2068\u2069]/g, "");
  return { pdf: name(names.pdf), zip: name(names.zip) };
};

/** The readable lines of a saved report — for `meldung.txt` and the PDF. */
export function reportTextLines(rep: SavedReport, t: T, locale: string, own: ReportFileWords): string[] {
  const plan = shareAsk<LinesPlan>("lines", { report: rep });
  const r = (l: Line) => render(l, t, locale, own);
  const lines = plan.head.map(r);
  for (const m of plan.messages) {
    lines.push("", r(m.header));
    if (m.media) lines.push(r(m.media));
    lines.push(...m.text);
  }
  lines.push("", r(plan.proofTitle), ...plan.proof.map(r));
  return lines;
}

// ── Drawing the pages (report-pdf.ts, 3400) ────────────────────────────────

async function pdfPieces(rep: SavedReport, t: T, locale: string, own: ReportFileWords): Promise<PdfPiece[]> {
  const plan = shareAsk<LinesPlan>("lines", { report: rep });
  const r = (l: Line) => render(l, t, locale, own);
  const pieces: PdfPiece[] = [];
  const text = (s: string, opts: { size?: number; bold?: boolean; color?: string } = {}) => pieces.push({ kind: "text", text: s, ...opts });
  const gap = (h: number) => pieces.push({ kind: "gap", height: h });

  text(r(plan.head[0]), { size: 40, bold: true });
  gap(10);
  // The facts (until the message list).
  for (const l of plan.head.slice(2, -1).map(r)) {
    if (l) text(l); else gap(LINE / 2);
  }
  gap(10);
  text(r(plan.head[plan.head.length - 1]), { size: 30, bold: true });
  for (const m of plan.messages) {
    gap(14);
    text(r(m.header), { size: 20, color: "#555555" });
    if (m.image !== null) {
      const blob = await savedReportMedia(rep.id, m.image);
      const bmp = blob ? await createImageBitmap(blob).catch(() => null) : null;
      if (bmp) pieces.push({ kind: "image", bitmap: bmp, maxSide: 640 });
    }
    if (m.media) text(r(m.media), { size: 20, color: "#555555" });
    for (const l of m.text) text(l);
  }
  gap(20);
  text(r(plan.proofTitle), { size: 30, bold: true });
  for (const l of plan.proof) text(r(l), { size: 22 });
  return pieces;
}

export interface ReportFiles { pdf: File; zip: File }

interface FilesPlan {
  names: { pdf: Line; zip: Line };
  pdfTitle: Line;
  json: { name: string; text: string };
  proofLines?: Line[];
  media?: Array<{ n: number; name: string }>;
}

/**
 * 3400 — a kept page report as files: the readable lines (page-report.ts), the
 * page as the node served it and the person's words in `meldung.json`.
 */
async function buildPageReportFiles(rep: SavedReport, t: T, locale: string, own: ReportFileWords): Promise<ReportFiles> {
  const page = rep.page!;
  const fingerprint = rep.proof?.fingerprint ?? await pageReportFingerprint(page.report);
  await loadPageCore();
  const lines = pageReportLines(page.report, own, {
    fingerprint, stampedAt: rep.proof?.confirmedAt ?? null, nodeOk: page.nodeOk, alId: rep.reporter.alId,
  });
  const plan = shareAsk<FilesPlan>("files", { report: rep, fingerprint });
  const names = fileNames(plan.names, t, locale, own);
  const pdfBytes = await buildPdf(lines.map((l, i) => (i === 0 ? { kind: "text" as const, text: l, size: 36, bold: true } : l ? { kind: "text" as const, text: l } : { kind: "gap" as const, height: 16 })), render(plan.pdfTitle, t, locale, own), own.rtl);
  const enc = new TextEncoder();
  const zip = buildZip([
    { name: names.pdf, bytes: pdfBytes },
    { name: "meldung.txt", bytes: enc.encode(lines.join("\n") + "\n") },
    { name: plan.json.name, bytes: enc.encode(plan.json.text) },
  ]);
  return {
    pdf: new File([pdfBytes as BlobPart], names.pdf, { type: "application/pdf" }),
    zip: new File([zip as BlobPart], names.zip, { type: "application/zip" }),
  };
}

/** Builds the PDF and the ZIP of a saved report (the photos' bytes from IndexedDB). */
export async function buildReportFiles(rep: SavedReport, t: T, locale: string): Promise<ReportFiles> {
  await reportsReady();
  const own = await loadReportFileWords(locale);
  if (rep.page) return buildPageReportFiles(rep, t, locale, own);
  const pieces = await pdfPieces(rep, t, locale, own);
  // 3400 — what aregoland.eu/echtheit needs to check the copy without us
  // seeing it: the canonical form the fingerprint is taken over (its media by
  // their SHA-256 — the originals lie beside it), the device's signature and
  // our confirmation.
  const canonical = await reportCanonical({ target: rep.target, reasons: rep.reasons, note: rep.note, items: await savedReportItems(rep) });
  const plan = shareAsk<FilesPlan>("files", { report: rep, canonical });
  const names = fileNames(plan.names, t, locale, own);
  const pdfBytes = await buildPdf(pieces, render(plan.pdfTitle, t, locale, own), own.rtl);
  for (const p of pieces) if (p.kind === "image") p.bitmap.close();
  const enc = new TextEncoder();
  const entries: ZipEntry[] = [
    { name: names.pdf, bytes: pdfBytes },
    { name: "meldung.txt", bytes: enc.encode(reportTextLines(rep, t, locale, own).join("\n") + "\n") },
    { name: "echtheit.txt", bytes: enc.encode((plan.proofLines ?? []).map((l) => `${render(l, t, locale, own)}\n`).join("")) },
    { name: plan.json.name, bytes: enc.encode(plan.json.text) },
  ];
  for (const [i, media] of (plan.media ?? []).entries()) {
    const m = rep.messages.filter((x) => x.media)[i];
    const blob = await savedReportMedia(rep.id, media.n);
    if (blob) entries.push({ name: media.name, bytes: new Uint8Array(await blob.arrayBuffer()), date: new Date(m.at) });
  }
  return {
    pdf: new File([pdfBytes as BlobPart], names.pdf, { type: "application/pdf" }),
    zip: new File([buildZip(entries) as BlobPart], names.zip, { type: "application/zip" }),
  };
}

/**
 * Hands the two files on: the system's share sheet where it takes files
 * (phones, the native shells), else both are saved. Returns how the save
 * ended, null when nothing was saved here.
 */
export async function shareReportFiles(files: ReportFiles, title: string): Promise<SavedFile | null> {
  const both = [files.pdf, files.zip];
  return (await offerFiles(both, title)) ? null : saveFiles(both);
}
