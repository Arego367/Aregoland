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
 */
import { buildZip, type ZipEntry } from "@/app/lib/report-zip";
import { savedReportItems, savedReportMedia, type SavedReport } from "@/app/lib/saved-reports";
import { reportCanonical } from "@/app/lib/report-canonical";
import { reportMediaName } from "@/app/lib/report-send";
import { buildPdf, handOverFiles, type PdfPiece } from "@/app/lib/report-pdf";
import { loadPageCore, pageReportFingerprint, pageReportLines } from "@/app/lib/page-report";
import { reportsReady } from "@/app/lib/reports-core";

type T = (key: string, opts?: Record<string, unknown>) => string;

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

// ── Drawing the pages (report-pdf.ts, 3400) ────────────────────────────────

async function pdfPieces(rep: SavedReport, t: T, locale: string): Promise<PdfPiece[]> {
  const pieces: PdfPiece[] = [];
  const text = (s: string, opts: { size?: number; bold?: boolean; color?: string } = {}) => pieces.push({ kind: "text", text: s, ...opts });
  const gap = (h: number) => pieces.push({ kind: "gap", height: h });

  text(t("help.reportViewTitle"), { size: 40, bold: true });
  gap(10);
  const head = reportTextLines(rep, t, locale);
  // The facts (until the message list): head[2..10].
  for (const l of head.slice(2, head.indexOf(t("help.reportMessages")))) {
    if (l) text(l); else gap(LINE / 2);
  }
  gap(10);
  text(t("help.reportMessages"), { size: 30, bold: true });
  for (const m of rep.messages) {
    gap(14);
    text(`${m.mine ? t("chat.report.you") : m.name}${m.alId ? ` (${m.alId})` : ""} · ${when(m.at, locale)}${m.reported ? ` · ${t("chat.report.reportedLabel")}` : ""}`, { size: 20, color: "#555555" });
    if (m.kind === "photo" && m.media) {
      const blob = await savedReportMedia(rep.id, m.media.n);
      const bmp = blob ? await createImageBitmap(blob).catch(() => null) : null;
      if (bmp) pieces.push({ kind: "image", bitmap: bmp, maxSide: 640 });
      text(`[${t("chat.report.kind.photo")}: ${reportMediaName(m.media.n, { mime: m.media.mime, fileName: m.media.fileName ?? undefined })}]`, { size: 20, color: "#555555" });
    } else if (m.kind !== "text") {
      text(m.media
        ? `[${t(`chat.report.kind.${m.kind}`)}: ${reportMediaName(m.media.n, { mime: m.media.mime, fileName: m.media.fileName ?? undefined })}]`
        : `[${t("help.reportMediaMissing", { kind: t(`chat.report.kind.${m.kind}`) })}]`, { size: 20, color: "#555555" });
    }
    for (const l of m.text ? m.text.split("\n") : []) text(l);
  }
  gap(20);
  text(t("help.reportProofTitle"), { size: 30, bold: true });
  for (const l of head.slice(head.lastIndexOf(t("help.reportProofTitle")) + 1)) text(l, { size: 22 });
  return pieces;
}

export interface ReportFiles { pdf: File; zip: File }

/**
 * 3400 — the two files of a kept PAGE report: the page as the node served it
 * (`meldung.json`, with the node's signature, so anyone can check it on
 * aregoland.eu/echtheit), its readable lines and the PDF of them. The same
 * shape the public page builds for a copy without an account, plus the
 * device's signature and our confirmation.
 */
async function buildPageReportFiles(rep: SavedReport, stamp: string): Promise<ReportFiles> {
  const page = rep.page!;
  const fingerprint = rep.proof?.fingerprint ?? await pageReportFingerprint(page.report);
  await loadPageCore();
  const lines = pageReportLines(page.report, {
    fingerprint, stampedAt: rep.proof?.confirmedAt ?? null, nodeOk: page.nodeOk, alId: rep.reporter.alId,
  });
  const pdfBytes = await buildPdf(lines.map((l, i) => (i === 0 ? { kind: "text" as const, text: l, size: 36, bold: true } : l ? { kind: "text" as const, text: l } : { kind: "gap" as const, height: 16 })), `Meldung: ${page.report.snapshot.house}`);
  const enc = new TextEncoder();
  const json = {
    kind: "aregoland-page-report", v: 1, report: page.report, fingerprint,
    signed: rep.proof ? { device_id: rep.proof.deviceId, signature: rep.proof.signature, al_id: rep.reporter.alId } : null,
    confirmed_at: rep.proof?.confirmedAt ?? null,
  };
  const zip = buildZip([
    { name: `Meldung-${stamp}.pdf`, bytes: pdfBytes },
    { name: "meldung.txt", bytes: enc.encode(lines.join("\n") + "\n") },
    { name: "meldung.json", bytes: enc.encode(JSON.stringify(json, null, 1)) },
  ]);
  return {
    pdf: new File([pdfBytes as BlobPart], `Meldung-${stamp}.pdf`, { type: "application/pdf" }),
    zip: new File([zip as BlobPart], `Meldung-${stamp}.zip`, { type: "application/zip" }),
  };
}

/** Builds the two files of one saved report. */
export async function buildReportFiles(rep: SavedReport, t: T, locale: string): Promise<ReportFiles> {
  await reportsReady();
  const stamp = new Date(rep.savedAt).toISOString().slice(0, 19).replace(/[:T]/g, "-");
  if (rep.page) return buildPageReportFiles(rep, stamp);
  const pieces = await pdfPieces(rep, t, locale);
  const pdfBytes = await buildPdf(pieces, `${t("help.reportViewTitle")}: ${rep.target.name}`);
  for (const p of pieces) if (p.kind === "image") p.bitmap.close();
  const enc = new TextEncoder();
  // 3400 — what aregoland.eu/echtheit needs to check the copy without us
  // seeing it: the canonical form the fingerprint is taken over (its media by
  // their SHA-256 — the originals lie beside it), the device's signature and
  // our confirmation.
  const canonical = await reportCanonical({ target: rep.target, reasons: rep.reasons, note: rep.note, items: await savedReportItems(rep) });
  const entries: ZipEntry[] = [
    { name: `Meldung-${stamp}.pdf`, bytes: pdfBytes },
    { name: "meldung.txt", bytes: enc.encode(reportTextLines(rep, t, locale).join("\n") + "\n") },
    { name: "echtheit.txt", bytes: enc.encode(proofText(rep)) },
    { name: "pruefwert.json", bytes: enc.encode(JSON.stringify({
      kind: "aregoland-chat-report", v: 1, canonical, fingerprint: rep.proof?.fingerprint ?? null,
      signed: rep.proof ? { device_id: rep.proof.deviceId, signature: rep.proof.signature, al_id: rep.reporter.alId } : null,
      confirmed_at: rep.proof?.confirmedAt ?? null,
    }, null, 1)) },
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
export function shareReportFiles(files: ReportFiles, title: string): Promise<"shared" | "downloaded" | "cancelled"> {
  return handOverFiles([files.pdf, files.zip], title);
}
