/**
 * Saved reports — „Für mich speichern" / „Meldung speichern" (3375bj, card
 * 0.1.104). A report kept on this device: what was reported, the reasons, the
 * note, and every chosen message with sender, time and its media as the
 * ORIGINAL — the copy stays when the other side deletes „für beide". A saved
 * report is sent later or never; one that was sent carries its ticket, so our
 * answer finds it.
 *
 * WHERE: IndexedDB `aregoland-saved-reports`, sealed under the device's
 * at-rest key (media-at-rest.ts) — the description as one sealed text, each
 * medium as one sealed blob. Nothing of it travels: no backup, no other
 * device, no server (the report itself goes to us only when the person sends
 * it). The database goes with the account (`deleteDatabasesExcept`).
 *
 * WHO OPENS IT: the list stands behind the app lock (ReportsGate). This module
 * does not ask — the gate in front of the screen does.
 */
import { openBlob, openText, sealBlob, sealText, isSealedBytes, type SealedBytes } from "@/app/lib/media-at-rest";
import type { ReportItem, ReportKindWord, ReportReason, ReportTarget } from "@/app/lib/report-send";
import { confirmReportProof, reportFingerprint, signReportProof, type ReportProof } from "@/app/lib/report-proof";
import { pageReportFingerprint, type PageReport } from "@/app/lib/page-report";
import { evidenceCheck } from "@/app/lib/page-report-net";

const DB_NAME = "aregoland-saved-reports";
const DB_VERSION = 1;
const REPORTS = "reports";
const MEDIA = "media";

/** Fired after a report was saved, sent or deleted. */
export const SAVED_REPORTS_EVENT = "aregoland-saved-reports-changed";

export interface SavedReportMessage {
  mine: boolean;
  name: string;
  deviceId: string | null;
  /** The sender's AL-ID as this device knew it when saving; null when unknown. */
  alId: string | null;
  at: number;
  kind: ReportKindWord;
  text: string;
  reported: boolean;
  /** The medium, when its original was kept: its place in the media store and what it is. */
  media: { n: number; mime: string; fileName: string | null; size: number } | null;
  /** A media message whose original was not to be had (only a preview here, cloud away). */
  missing: boolean;
}

export interface SavedReport {
  id: string;
  savedAt: number;
  /** When it went to us, and its ticket — null while it is not sent. */
  sentAt: number | null;
  ticket: string | null;
  target: ReportTarget & { alId: string | null };
  reasons: ReportReason[];
  note: string;
  reporter: { alId: string | null; deviceId: string | null };
  /** „Gerät und App-Stand": the system and the app version this was saved on. */
  device: string;
  messages: SavedReportMessage[];
  /** 3375bk — Echtheit: the fingerprint this device signed, and our confirmation of it. */
  proof?: ReportProof | null;
  /**
   * 3384 — „Meldung ergänzen": when the report was last changed, and when that
   * change went to us on the same ticket (null while only kept here).
   */
  amendedAt?: number | null;
  amendSentAt?: number | null;
  /**
   * 3400 — a report about a house's public page: the page as its node served
   * it (with the node's signature), what was reported and what the person
   * said. The proof is then taken over this (page-report.ts), not over messages.
   */
  page?: SavedPageReport | null;
}

export interface SavedPageReport {
  report: PageReport;
  /** Did the node's signature over the page hold when it was saved? `null`: the page had none (3400bz). */
  nodeOk: boolean | null;
}

interface ReportRow { id: string; meta: SealedBytes }
interface MediaRow { key: string; reportId: string; blob: Blob; mime: string }

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(REPORTS)) db.createObjectStore(REPORTS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(MEDIA)) {
        const s = db.createObjectStore(MEDIA, { keyPath: "key" });
        s.createIndex("reportId", "reportId");
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Account deletion deletes this database: let it, instead of blocking it.
      db.onversionchange = () => { db.close(); dbPromise = null; };
      // 4483: closed by the browser (storage cleared, disk error) — opened anew next time.
      db.onclose = () => { if (dbPromise === opening) dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { dbPromise = null; reject(new Error("saved_reports_db_blocked")); };
  });
  const opening = dbPromise;
  return dbPromise;
}

function tx<T>(stores: string[], mode: IDBTransactionMode, run: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return openDb().then((db) => new Promise<T | undefined>((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result: T | undefined;
    const req = run(t);
    if (req) req.onsuccess = () => { result = req.result; };
    t.oncomplete = () => resolve(result);
    t.onabort = () => reject(t.error ?? new Error("transaction aborted"));
    t.onerror = () => reject(t.error);
  }));
}

function changed(): void {
  try { window.dispatchEvent(new CustomEvent(SAVED_REPORTS_EVENT)); } catch { /* tests */ }
}

const aadMeta = (id: string) => `saved-report:${id}`;
const aadMedia = (key: string) => `saved-report-media:${key}`;

function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Keeps one report. The items are the ones `reportItems` built for sending —
 * the media originals among them are sealed one by one.
 */
export async function saveReport(input: {
  target: ReportTarget;
  targetAlId: string | null;
  reasons: ReadonlyArray<ReportReason>;
  note: string;
  items: ReadonlyArray<ReportItem>;
  alIdOf: (deviceId: string | null) => string | null;
  reporter: { alId: string | null; deviceId: string | null };
  device: string;
}): Promise<SavedReport> {
  const id = newId();
  const media: MediaRow[] = [];
  const messages: SavedReportMessage[] = [];
  for (const it of input.items) {
    let kept: SavedReportMessage["media"] = null;
    if (it.kind !== "text" && it.blob) {
      const n = media.length + 1;
      const key = `${id}/${n}`;
      const mime = it.mime || it.blob.type || "application/octet-stream";
      media.push({ key, reportId: id, mime, blob: await sealBlob(it.blob, aadMedia(key)) });
      kept = { n, mime, fileName: it.fileName ?? null, size: it.blob.size };
    }
    messages.push({
      mine: it.mine, name: it.name, deviceId: it.deviceId, alId: it.mine ? input.reporter.alId : input.alIdOf(it.deviceId),
      at: it.at, kind: it.kind, text: it.text, reported: it.reported,
      media: kept, missing: it.kind !== "text" && !it.blob,
    });
  }
  const report: SavedReport = {
    id, savedAt: Date.now(), sentAt: null, ticket: null,
    target: { ...input.target, alId: input.targetAlId },
    reasons: [...input.reasons], note: input.note.trim(),
    reporter: input.reporter, device: input.device, messages,
  };
  const row: ReportRow = { id, meta: await sealText(JSON.stringify(report), aadMeta(id)) };
  // One transaction: the report stands with all its media, or not at all.
  await tx([REPORTS, MEDIA], "readwrite", (t) => {
    for (const m of media) t.objectStore(MEDIA).put(m);
    t.objectStore(REPORTS).put(row);
  });
  changed();
  return report;
}

/**
 * 3400 — keeps a report about a house's public page („Für mich speichern" /
 * „Meldung speichern" in the page's report window). Nothing else of the
 * device goes with it; the page is kept as it came, sealed like every report.
 */
export async function savePageReport(input: {
  report: PageReport;
  nodeOk: boolean | null;
  reporter: { alId: string | null; deviceId: string | null };
  device: string;
}): Promise<SavedReport> {
  const id = newId();
  const r = input.report;
  const report: SavedReport = {
    id, savedAt: Date.now(), sentAt: null, ticket: null,
    target: { kind: "space", name: r.snapshot.house, deviceId: null, alId: r.snapshot.data.space?.al_h_id ?? null },
    reasons: r.reasons.filter((x): x is ReportReason => x !== "copyright"),
    note: r.note.trim(),
    reporter: input.reporter, device: input.device, messages: [],
    page: { report: r, nodeOk: input.nodeOk },
  };
  const row: ReportRow = { id, meta: await sealText(JSON.stringify(report), aadMeta(id)) };
  await tx([REPORTS], "readwrite", (t) => { t.objectStore(REPORTS).put(row); });
  changed();
  return report;
}

/** The fingerprint of what is kept — over the page report for one, over the messages else. */
async function fingerprintOf(rep: SavedReport, items?: ReadonlyArray<ReportItem>): Promise<string> {
  if (rep.page) return pageReportFingerprint(rep.page.report);
  return reportFingerprint({ target: rep.target, reasons: rep.reasons, note: rep.note, items: items ?? await savedReportItems(rep) });
}

/** What „Jetzt prüfen" found (3400, card 0.1.104 ⑤). */
export type SavedReportCheck =
  | { state: "ok"; since: number; alId: string }
  | { state: "changed" }
  | { state: "unknown" }
  | { state: "offline" };

/**
 * „Jetzt prüfen": the kept copy's fingerprint is built again from what is
 * kept — a change shows here first — and then we are asked what we confirmed
 * for it. `apiBase` is where our server answers ("" in the app).
 */
export async function checkSavedReport(rep: SavedReport, apiBase = ""): Promise<SavedReportCheck> {
  if (!rep.proof) return { state: "unknown" };
  if (await fingerprintOf(rep) !== rep.proof.fingerprint) return { state: "changed" };
  const a = await evidenceCheck(apiBase, rep.proof.fingerprint);
  if (!a) return { state: "offline" };
  return a.proof ? { state: "ok", since: a.proof.confirmedAt, alId: a.proof.alId } : { state: "unknown" };
}

async function readRow(row: ReportRow): Promise<SavedReport | null> {
  try {
    if (!isSealedBytes(row.meta)) return null;
    return JSON.parse(await openText(row.meta, aadMeta(row.id))) as SavedReport;
  } catch {
    // Sealed under a key this device no longer has: unreadable, not shown.
    return null;
  }
}

/**
 * N4 (cover 3501, card 0.132): a `reports` row opened for the handover file —
 * `{ id, meta }` with `meta` the report's JSON text instead of the sealed bytes.
 */
export async function openReportRowForHandover(_key: IDBValidKey, stored: unknown): Promise<{ id: string; meta: string } | null> {
  const row = stored as ReportRow;
  try {
    if (!isSealedBytes(row.meta)) return null;
    return { id: row.id, meta: await openText(row.meta, aadMeta(row.id)) };
  } catch {
    return null;
  }
}

/** N4: a `media` row opened for the handover file — the same row, `blob` the original. */
export async function openReportMediaForHandover(_key: IDBValidKey, stored: unknown): Promise<MediaRow | null> {
  const row = stored as MediaRow;
  try {
    return { ...row, blob: await openBlob(row.blob, aadMedia(row.key), row.mime) };
  } catch {
    return null;
  }
}

/** Every saved report, newest first. */
export async function listSavedReports(): Promise<SavedReport[]> {
  const rows = (await tx<ReportRow[]>([REPORTS], "readonly", (t) => t.objectStore(REPORTS).getAll())) ?? [];
  const out: SavedReport[] = [];
  for (const r of rows) {
    const rep = await readRow(r);
    if (rep) out.push(rep);
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

/** Whether any report is kept — the „Weitere Anliegen" row asks this without opening one. */
export async function hasSavedReports(): Promise<boolean> {
  const n = await tx<number>([REPORTS], "readonly", (t) => t.objectStore(REPORTS).count());
  return (n ?? 0) > 0;
}

export async function getSavedReport(id: string): Promise<SavedReport | null> {
  const row = await tx<ReportRow>([REPORTS], "readonly", (t) => t.objectStore(REPORTS).get(id));
  return row ? readRow(row) : null;
}

/** The original of one kept medium, opened. */
export async function savedReportMedia(id: string, n: number): Promise<Blob | null> {
  const key = `${id}/${n}`;
  const row = await tx<MediaRow>([MEDIA], "readonly", (t) => t.objectStore(MEDIA).get(key));
  if (!row) return null;
  try { return await openBlob(row.blob, aadMedia(key), row.mime); } catch { return null; }
}

/** The kept report as the items it was saved from — to send it later. */
export async function savedReportItems(rep: SavedReport): Promise<ReportItem[]> {
  const items: ReportItem[] = [];
  for (const m of rep.messages) {
    items.push({
      mine: m.mine, name: m.name, deviceId: m.deviceId, at: m.at, kind: m.kind, text: m.text, reported: m.reported,
      ...(m.kind !== "text"
        ? { mime: m.media?.mime, fileName: m.media?.fileName ?? undefined, blob: m.media ? await savedReportMedia(rep.id, m.media.n) : null }
        : {}),
    });
  }
  return items;
}

async function rewrite(rep: SavedReport): Promise<void> {
  const row: ReportRow = { id: rep.id, meta: await sealText(JSON.stringify(rep), aadMeta(rep.id)) };
  await tx([REPORTS], "readwrite", (t) => { t.objectStore(REPORTS).put(row); });
  changed();
}

/**
 * 3384f: every change of a kept report reads it fresh and writes it back in
 * one queue per report — a write from a copy read before a slow wait (the
 * confirmation takes up to 20 s) would undo what landed meanwhile, e.g. the
 * „sent" of a tap in that window. A report deleted meanwhile stays deleted.
 */
const writing = new Map<string, Promise<unknown>>();
function updateSaved(id: string, change: (rep: SavedReport) => SavedReport): Promise<SavedReport | null> {
  const run = (writing.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const rep = await getSavedReport(id);
    if (!rep) return null;
    const next = change(rep);
    await rewrite(next);
    return next;
  });
  writing.set(id, run);
  void run.finally(() => { if (writing.get(id) === run) writing.delete(id); }).catch(() => {});
  return run;
}

/** It went to us: when, under which ticket. */
export async function markSavedReportSent(id: string, ticket: string | null, at = Date.now()): Promise<void> {
  await updateSaved(id, (rep) => ({ ...rep, sentAt: at, ticket }));
}

/**
 * 3384 — „Meldung ergänzen": new reasons and note, the messages that stay
 * (`keep[i]` for `messages[i]`; an unticked one leaves the copy with its
 * original) and messages added from the whole chat (`add`, with their
 * originals — kept like at saving, the list stays in the chat's order). The
 * proof is taken anew — it named what was kept before, and a check of the
 * changed copy against it would read „weicht ab". Returns the report as it
 * stands now, or null when it is gone.
 */
export async function amendSavedReport(
  id: string,
  change: {
    reasons: ReadonlyArray<ReportReason>;
    note: string;
    keep: ReadonlyArray<boolean>;
    add?: ReadonlyArray<ReportItem>;
    alIdOf?: (deviceId: string | null) => string | null;
    reporterAlId?: string | null;
  },
): Promise<SavedReport | null> {
  const before = await getSavedReport(id);
  if (!before) return null;
  // The added originals are sealed first, numbered after every medium the report ever kept.
  let n = before.messages.reduce((x, m) => Math.max(x, m.media?.n ?? 0), 0);
  const media: MediaRow[] = [];
  const added: SavedReportMessage[] = [];
  for (const it of change.add ?? []) {
    let kept: SavedReportMessage["media"] = null;
    if (it.kind !== "text" && it.blob) {
      n += 1;
      const key = `${id}/${n}`;
      const mime = it.mime || it.blob.type || "application/octet-stream";
      media.push({ key, reportId: id, mime, blob: await sealBlob(it.blob, aadMedia(key)) });
      kept = { n, mime, fileName: it.fileName ?? null, size: it.blob.size };
    }
    added.push({
      mine: it.mine, name: it.name, deviceId: it.deviceId,
      alId: it.mine ? change.reporterAlId ?? before.reporter.alId : change.alIdOf?.(it.deviceId) ?? null,
      at: it.at, kind: it.kind, text: it.text, reported: false, media: kept, missing: it.kind !== "text" && !it.blob,
    });
  }
  if (media.length) await tx([MEDIA], "readwrite", (t) => { for (const m of media) t.objectStore(MEDIA).put(m); });
  let dropped: number[] = [];
  const next = await updateSaved(id, (rep) => {
    const stay = rep.messages.filter((_, i) => change.keep[i] !== false);
    dropped = rep.messages.filter((m, i) => change.keep[i] === false && m.media).map((m) => m.media!.n);
    const messages = [...stay, ...added].sort((a, b) => a.at - b.at);
    return { ...rep, reasons: [...change.reasons], note: change.note.trim(), messages, proof: null, amendedAt: Date.now(), amendSentAt: null };
  });
  if (!next) {
    if (media.length) await tx([MEDIA], "readwrite", (t) => { for (const m of media) t.objectStore(MEDIA).delete(m.key); });
    return null;
  }
  if (dropped.length) {
    await tx([MEDIA], "readwrite", (t) => { for (const d of dropped) t.objectStore(MEDIA).delete(`${id}/${d}`); });
  }
  return ensureSavedReportProof(next).catch(() => next);
}

/** The change of a sent report went to us. */
export async function markSavedReportAmendSent(id: string, at = Date.now()): Promise<void> {
  await updateSaved(id, (rep) => ({ ...rep, amendSentAt: at }));
}

/**
 * 3375bk — makes sure the kept report carries its proof: the fingerprint
 * (built from `items` when the caller has them, else from what is kept), the
 * device's signature over it, and our confirmation. Each part is kept as soon
 * as it stands; a confirmation that does not reach us is asked again the next
 * time (the report's view does). Returns the report as it stands now.
 */
const proving = new Map<string, Promise<SavedReport>>();
export function ensureSavedReportProof(rep: SavedReport, items?: ReadonlyArray<ReportItem>): Promise<SavedReport> {
  // One at a time per report: the window and the view may both ask.
  const running = proving.get(rep.id);
  if (running) return running;
  const run = proveOnce(rep, items).finally(() => proving.delete(rep.id));
  proving.set(rep.id, run);
  return run;
}

async function proveOnce(rep: SavedReport, items?: ReadonlyArray<ReportItem>): Promise<SavedReport> {
  // Read again: an earlier run may have finished since the caller read it.
  rep = (await getSavedReport(rep.id)) ?? rep;
  let proof = rep.proof ?? null;
  if (!proof) {
    const fingerprint = await fingerprintOf(rep, items);
    const signed = await signReportProof(fingerprint);
    if (!signed) return rep;
    const fresh: ReportProof = { ...signed, confirmedAt: null, confirmedAlId: null };
    proof = fresh;
    rep = (await updateSaved(rep.id, (r) => ({ ...r, proof: r.proof ?? fresh }))) ?? rep;
    proof = rep.proof ?? fresh;
  }
  if (proof.confirmedAt === null) {
    const c = await confirmReportProof(proof);
    if (c) {
      const confirmed: ReportProof = { ...proof, confirmedAt: c.confirmedAt, confirmedAlId: c.alId };
      rep = (await updateSaved(rep.id, (r) => ({ ...r, proof: confirmed }))) ?? rep;
    }
  }
  return rep;
}

/** Deletes the report and every medium it kept. */
export async function deleteSavedReport(id: string): Promise<void> {
  await tx([REPORTS, MEDIA], "readwrite", (t) => {
    t.objectStore(REPORTS).delete(id);
    const range = IDBKeyRange.only(id);
    const cur = t.objectStore(MEDIA).index("reportId").openKeyCursor(range);
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) return;
      t.objectStore(MEDIA).delete(c.primaryKey);
      c.continue();
    };
  });
  changed();
}
