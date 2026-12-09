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
 *
 * 4457d: the records' rules run in the core (card 0, reports part `saved`,
 * `core/src/cards/app/reports/saved.rs`, cards module). This file keeps
 * IndexedDB, sealing at rest, the write queue per report, the id, the
 * fingerprint, signing, the network and the event.
 */
import { openBlob, openText, sealBlob, sealText, isSealedBytes, type SealedBytes } from "@/app/lib/media-at-rest";
import type { ReportItem, ReportKindWord, ReportReason, ReportTarget } from "@/app/lib/report-send";
import { confirmReportProof, reportFingerprint, signReportProof, type ReportProof } from "@/app/lib/report-proof";
import { pageReportFingerprint, type PageReport } from "@/app/lib/page-report";
import { evidenceCheck } from "@/app/lib/page-report-net";
import { reportsAsk, reportsReady } from "@/app/lib/reports-core";
import { localKey } from "@/app/lib/local-store";

/** A question to the core's saved-report rules; the input crosses as JSON text. */
async function savedAsk<T>(op: string, input: Record<string, unknown>): Promise<T> {
  await reportsReady();
  return reportsAsk<T>({ q: "saved", op, input: JSON.stringify(input) });
}

/** An item as the core reads it — its blob stays here. */
function itemMeta(it: ReportItem): Record<string, unknown> {
  const { blob, ...rest } = it;
  return { ...rest, hasBlob: !!blob, blobType: blob ? blob.type : null, size: blob ? blob.size : null };
}

interface MediaPlan { at: number; n: number; key: string; mime: string }

/**
 * 6097n: where the NATIVE apps keep their saved reports — the core's sealed
 * profile store (card 0 reports `kept*`), one record list under this key. The
 * web never writes it: here they stay in the sealed IndexedDB below. Declared
 * here so the core's store knows the key and its reach (card 0.78).
 */
export const NATIVE_KEPT_REPORTS_KEY = localKey("aregoland_kept_reports", {
  stays: "device",
  why: "Gespeicherte Meldungen der nativen App — was gemeldet wurde, die Gründe und die Notiz. Sie liegen versiegelt nur auf diesem Gerät, gehen nirgends hin und verschwinden mit „Löschen“ und mit dem Konto.",
});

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
  const { items, alIdOf, ...rest } = input;
  const plan = await savedAsk<{ report: string; media: MediaPlan[] }>("new", {
    ...rest, items: items.map(itemMeta), alIds: items.map((it) => alIdOf(it.deviceId)), id, now: Date.now(),
  });
  const media: MediaRow[] = [];
  for (const m of plan.media) media.push({ key: m.key, reportId: id, mime: m.mime, blob: await sealBlob(items[m.at].blob!, aadMedia(m.key)) });
  const row: ReportRow = { id, meta: await sealText(plan.report, aadMeta(id)) };
  // One transaction: the report stands with all its media, or not at all.
  await tx([REPORTS, MEDIA], "readwrite", (t) => {
    for (const m of media) t.objectStore(MEDIA).put(m);
    t.objectStore(REPORTS).put(row);
  });
  changed();
  return JSON.parse(plan.report) as SavedReport;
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
  const text = await savedAsk<string>("page", { ...input, id, now: Date.now() });
  const row: ReportRow = { id, meta: await sealText(text, aadMeta(id)) };
  await tx([REPORTS], "readwrite", (t) => { t.objectStore(REPORTS).put(row); });
  changed();
  return JSON.parse(text) as SavedReport;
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
  if (!rep.proof) return inOrder(await savedAsk<SavedReportCheck>("check", { hasProof: false }));
  const same = await fingerprintOf(rep) === rep.proof.fingerprint;
  const evidence = same ? await evidenceCheck(apiBase, rep.proof.fingerprint) : null;
  return inOrder(await savedAsk<SavedReportCheck>("check", { hasProof: true, same, evidence }));
}

/** The verdict with its members in the order this module always wrote them. */
function inOrder(c: SavedReportCheck): SavedReportCheck {
  return c.state === "ok" ? { state: "ok", since: c.since, alId: c.alId } : { state: c.state };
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
  return JSON.parse(await savedAsk<string>("sort", { list: out })) as SavedReport[];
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
  for (const s of await savedAsk<Array<{ item: string; media: boolean; n: number | null }>>("items", { report: rep })) {
    const item = JSON.parse(s.item) as ReportItem;
    items.push(s.media ? { ...item, blob: s.n !== null ? await savedReportMedia(rep.id, s.n) : null } : item);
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
function updateSaved(id: string, change: (rep: SavedReport) => SavedReport | Promise<SavedReport>): Promise<SavedReport | null> {
  const run = (writing.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const rep = await getSavedReport(id);
    if (!rep) return null;
    const next = await change(rep);
    await rewrite(next);
    return next;
  });
  writing.set(id, run);
  void run.finally(() => { if (writing.get(id) === run) writing.delete(id); }).catch(() => {});
  return run;
}

/** It went to us: when, under which ticket. */
export async function markSavedReportSent(id: string, ticket: string | null, at = Date.now()): Promise<void> {
  await updateSaved(id, async (rep) => JSON.parse(await savedAsk<string>("sent", { report: rep, ticket, at })) as SavedReport);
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
  const add = change.add ?? [];
  const plan = await savedAsk<{ media: MediaPlan[]; added: string }>("amendPlan", {
    id, before, add: add.map(itemMeta), alIds: add.map((it) => change.alIdOf?.(it.deviceId) ?? null),
    ...(change.reporterAlId !== undefined ? { reporterAlId: change.reporterAlId } : {}),
  });
  const media: MediaRow[] = [];
  for (const m of plan.media) media.push({ key: m.key, reportId: id, mime: m.mime, blob: await sealBlob(add[m.at].blob!, aadMedia(m.key)) });
  const added = JSON.parse(plan.added) as SavedReportMessage[];
  if (media.length) await tx([MEDIA], "readwrite", (t) => { for (const m of media) t.objectStore(MEDIA).put(m); });
  let dropped: number[] = [];
  const next = await updateSaved(id, async (rep) => {
    const r = await savedAsk<{ next: string; dropped: number[] }>("amendApply", {
      report: rep, added, keep: change.keep, reasons: change.reasons, note: change.note, now: Date.now(),
    });
    dropped = r.dropped;
    return JSON.parse(r.next) as SavedReport;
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
  await updateSaved(id, async (rep) => JSON.parse(await savedAsk<string>("amendSent", { report: rep, at })) as SavedReport);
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
  let proof: ReportProof | null = null;
  if (await savedAsk<boolean>("needsProof", { report: rep })) {
    const fingerprint = await fingerprintOf(rep, items);
    const signed = await signReportProof(fingerprint);
    if (!signed) return rep;
    const kept = rep;
    const written = await updateSaved(rep.id, async (r) => JSON.parse(await savedAsk<string>("proofFresh", { report: r, signed })) as SavedReport);
    // Deleted meanwhile: the fresh proof is still asked to be confirmed, as before.
    rep = written ?? kept;
    proof = written?.proof ?? (JSON.parse(await savedAsk<string>("proofFresh", { report: kept, signed })) as SavedReport).proof!;
  }
  proof ??= rep.proof as ReportProof;
  if (await savedAsk<boolean>("needsConfirm", { proof })) {
    const c = await confirmReportProof(proof);
    if (c) {
      const kept = rep;
      rep = (await updateSaved(rep.id, async (r) => JSON.parse(await savedAsk<string>("proofConfirm", { report: r, proof, confirmation: c })) as SavedReport)) ?? kept;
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
