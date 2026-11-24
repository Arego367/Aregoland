/**
 * Halb empfangene Nest-Objekte — die Fenster eines Mesh-Empfangs, der noch
 * läuft oder abriss (2916g).
 *
 * Vorher sammelte der Empfang jedes 24-KB-Stück im Arbeitsspeicher und setzte
 * am Ende alles zusammen: ein Video von einigen GB kam auf einem Handy nie an,
 * und riss die Leitung, fing der nächste Versuch bei null an. Jetzt landen je
 * {@link NEST_WINDOW_CHUNKS} Stücke als EIN Blob hier, unter dem Fingerabdruck
 * des Inhalts — auch über Neustarts hinweg. Beim nächsten Angebot desselben
 * Inhalts sagt der Empfänger, welche Fenster er schon hat, und der Sender lässt
 * sie aus.
 *
 * Eine eigene Datenbank neben `aregoland-nest-bytes`: das hier ist
 * Zwischenstand, kein Bestand. Was sieben Tage nicht weiterkam, fliegt raus.
 *
 * 4889: every window lies sealed at rest — under the device's at-rest key of
 * the chat media (`media-at-rest.ts`, AES-GCM, non-extractable), the content
 * hash and the window number in its associated data, so a window moved under
 * another hash or number does not open. A row that does not open (a window
 * from before 4889, written plain, or the key lost) counts as not here and is
 * deleted on read — the sender offers it again.
 */

import { cardsReady, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { openBlob, sealBlob } from "@/app/lib/media-at-rest";

// 3835l: the bitmap and the expiry are the core's (`nest_pieces.rs`); IndexedDB stays here.
const rules = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { nestPieces: q });
const rulesJson = <T>(q: Record<string, unknown>): T => JSON.parse(rules<string>(q)) as T;

/** 5200z: which rows count is the core's (`windowRows`) — sealed `1` held, a sealed blob opened. */
async function sortRows(rows: WindowRow[]): Promise<{ held: number[]; legacy: string[]; open: string[] }> {
  if (!cardsReady()) await whenCards();
  return rulesJson({ q: "windowRows", rows: rows.map((r) => ({ key: r.key, win: r.win, sealed: r.sealed, blob: r.blob instanceof Blob })) });
}

const DB_NAME = "aregoland-nest-partials";
const STORE = "windows";
const DB_VERSION = 1;

/** Stücke je Fenster: 40 × 24 000 B = 960 000 B — so viel liegt höchstens im RAM. */
export const NEST_WINDOW_CHUNKS = 40;

interface WindowRow {
  key: string;
  hash: string;
  win: number;
  /** The window sealed at rest (4889) — never the plain bytes. */
  blob: Blob;
  /** 4889: 1 = `blob` is sealed; a row without it is from before and not trusted. */
  sealed?: 1;
  at: number;
}

/** 4889: what a window's seal is bound to — its content and its place. */
const windowAad = (hash: string, win: number): string => `nest-partial|${hash}|${win}`;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: "key" });
        os.createIndex("hash", "hash", { unique: false });
      }
    };
    req.onsuccess = () => {
      // 4483: closed by the browser (storage cleared, disk error) — opened anew next time.
      req.result.onclose = () => { if (dbPromise === opening) dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  const opening = dbPromise;
  // 4483: a failed open is not kept either.
  dbPromise.catch(() => { if (dbPromise === opening) dbPromise = null; });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Ein fertiges Fenster ablegen — versiegelt (4889). */
export async function putNestWindow(hash: string, win: number, blob: Blob): Promise<void> {
  const sealed = await sealBlob(blob, windowAad(hash, win));
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put({ key: `${hash}:${win}`, hash, win, blob: sealed, sealed: 1, at: Date.now() } satisfies WindowRow);
  await done(tx);
}

function rowsOf(hash: string): Promise<WindowRow[]> {
  return openDb().then((db) => new Promise<WindowRow[]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).index("hash").getAll(hash);
    req.onsuccess = () => resolve(((req.result as WindowRow[]) ?? []).filter((r) => r && r.hash === hash));
    req.onerror = () => reject(req.error);
  }));
}

async function deleteKeys(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  for (const key of keys) tx.objectStore(STORE).delete(key);
  await done(tx);
}

/**
 * Welche Fenster eines Inhalts schon liegen — nur die Nummern, nichts wird
 * geöffnet (4889). Ein Fenster von vor 4889 (unversiegelt) zählt nicht und
 * wird gelöscht.
 */
export async function heldNestWindows(hash: string): Promise<Set<number>> {
  const sorted = await sortRows(await rowsOf(hash));
  await deleteKeys(sorted.legacy).catch(() => { /* the sweep takes it */ });
  return new Set(sorted.held);
}

/**
 * Alle schon abgelegten Fenster eines Inhalts, geöffnet: Fenster-Nummer → Blob.
 * Was nicht aufgeht (von vor 4889, verschoben, Schlüssel weg), fehlt in der
 * Antwort und wird gelöscht — der Sender bietet es wieder an.
 */
export async function getNestWindows(hash: string): Promise<Map<number, Blob>> {
  const rows = await rowsOf(hash);
  const open = new Set((await sortRows(rows)).open);
  const out = new Map<number, Blob>();
  const gone: string[] = [];
  for (const r of rows) {
    if (!open.has(r.key)) { gone.push(r.key); continue; }
    try {
      out.set(r.win, await openBlob(r.blob, windowAad(hash, r.win), ""));
    } catch {
      gone.push(r.key);
    }
  }
  await deleteKeys(gone).catch(() => { /* the sweep takes it */ });
  return out;
}

/** Den Zwischenstand eines Inhalts wegwerfen (fertig oder verworfen). */
export async function dropNestWindows(hash: string): Promise<void> {
  await deleteKeys((await rowsOf(hash)).map((r) => r.key));
}

/** Was {@link PARTIAL_EXPIRE_MS} lang nicht weiterkam, wegräumen (beim Start). */
export async function sweepNestWindows(now = Date.now()): Promise<void> {
  if (!cardsReady()) await whenCards();
  const db = await openDb();
  const rows = await new Promise<WindowRow[]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result as WindowRow[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  // Je Inhalt zählt das jüngste Fenster: solange irgendein Teil frisch ist, bleibt alles (7 Tage).
  const stale = rules<string[]>({ q: "staleWindows", rows: rows.map((r) => [r.key, r.hash, r.at]), now });
  if (!stale.length) return;
  const tx = db.transaction(STORE, "readwrite");
  for (const key of stale) tx.objectStore(STORE).delete(key);
  await done(tx);
}

/** Bitkarte der vorhandenen Fenster (Bit w = Byte w>>3, Maske 1<<(w&7)), base64. */
export function windowBitmap(wins: Iterable<number>, windows: number): string {
  return rules<string>({ q: "windowBitmap", wins: [...wins], windows });
}

/** Gegenstück zu {@link windowBitmap}: welche Fenster hat die Gegenseite? */
export function windowsFromBitmap(b64: string, windows: number): Set<number> {
  return new Set(rules<number[]>({ q: "windowsFromBitmap", b64: typeof b64 === "string" ? b64 : "", windows }));
}
