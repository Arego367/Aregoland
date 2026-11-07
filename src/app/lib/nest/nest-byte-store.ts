/**
 * Nest-Byte-Speicher — lokaler, inhalts-adressierter Ablageort (Aufgabe 577h, Schicht 1).
 *
 * Wo ein Gerät die Nest-Byte-Objekte (Fotos/Videos/Dokumente) DAUERHAFT hält, die
 * es laut Verteilung (`nest-distribution.ts`) halten soll — rein lokal, KEINE Cloud,
 * KEIN Server (Schicht 1). Anders als der Wolke-Datei-Cache (`cloud-file-cache.ts`,
 * Schicht 2) ist das hier der eigentliche Nest-Bestand, nicht nur ein Vorschau-Cache.
 *
 * INHALTS-ADRESSIERT: Schlüssel ist der SHA-256-Fingerabdruck der KLARTEXT-Bytes
 * (gleiche Vorgabe wie das Nest-Speicher-Gerät, `daemon/nest/nest-storage.js`). So
 * liegt ein Inhalt genau EINMAL, auch wenn er auf mehreren Geräten ankommt
 * (Dopplungsfreiheit, Schritt E), und der Fingerabdruck ist zugleich der Beleg fürs
 * sichere Löschen: lokal erst löschen, wenn ein Halter denselben Fingerabdruck
 * bestätigt hat.
 *
 * IndexedDB (nicht localStorage) — Datei-Bytes sprengen das ~5-MB-localStorage-Limit.
 *
 * Der Inhalt liegt als `Blob` (2916c): IndexedDB hält einen Blob auf der Platte,
 * und wer ihn liest, bekommt nur einen Verweis — gelesen wird erst mit
 * `blob.slice(…)`, Stück für Stück. So liegt auch ein 10-GB-Video nie am Stück im
 * Arbeitsspeicher. Ältere Einträge tragen noch `bytes: Uint8Array`; beim Lesen
 * wird daraus derselbe Blob.
 */

const DB_NAME = "aregoland-nest-bytes";
const STORE = "objects";
const DB_VERSION = 1;

import type { NestArea } from "@/app/lib/nest/nest-types";
import { loadIdentity } from "@/app/auth/identity";

/** Ein gehaltenes Nest-Byte-Objekt. `hash` (SHA-256 hex) ist der Primärschlüssel. */
export interface NestByteObject {
  hash: string;
  area: Extract<NestArea, "photos" | "videos" | "documents">;
  name: string;
  mime: string;
  sizeBytes: number;
  blob: Blob;
  storedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

/**
 * 2949an: the same pattern as `diary-media.ts` — a tab holding the old version
 * lets go (`onversionchange`), a blocked open fails honestly (`onblocked`)
 * instead of hanging, and a failed open is not cached: until now one rejected
 * promise made every later call fail until the page was reloaded.
 */
function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    let blocked = false;
    req.onblocked = () => { blocked = true; reject(new Error("nest_byte_db_blocked")); };
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: "hash" });
        os.createIndex("area", "area", { unique: false });
      }
    };
    req.onsuccess = () => {
      if (blocked) { req.result.close(); return; }
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      // 4483: closed by the browser (storage cleared, disk error) — opened anew next time.
      req.result.onclose = () => { if (dbPromise === opening) dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  const opening = dbPromise;
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

/**
 * 2949an: Whose a row is. The store is content-addressed (one row per
 * fingerprint, whoever brought it), but a second profile on the same device
 * must not see — or delete — the first one's bytes. A row carries the device
 * ids that hold it (`owners`); a row from before (no `owners`) is adopted by
 * the first profile that reads it, which on an existing device is the one that
 * stored it.
 */
function currentOwner(): string {
  return loadIdentity()?.deviceId ?? "";
}

/** Ein Eintrag, wie er in IndexedDB liegen kann — vor 2916c mit `bytes`, vor 2949an ohne `owners`. */
type StoredRow = Omit<NestByteObject, "blob"> & { blob?: Blob; bytes?: Uint8Array; owners?: string[] };

function ownedBy(row: StoredRow | undefined, owner: string): boolean {
  if (!row) return false;
  return !Array.isArray(row.owners) || row.owners.includes(owner);
}

/** Legt ein Objekt ab (idempotent — gleicher Fingerabdruck überschreibt sich selbst). */
export async function putNestByteObject(obj: NestByteObject): Promise<void> {
  const db = await openDb();
  const owner = currentOwner();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const os = tx.objectStore(STORE);
    const req = os.get(obj.hash);
    req.onsuccess = () => {
      const prev = req.result as StoredRow | undefined;
      const owners = new Set(Array.isArray(prev?.owners) ? prev!.owners : prev ? [owner] : []);
      owners.add(owner);
      os.put({ ...obj, owners: [...owners] });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function fromRow(row: StoredRow | undefined): NestByteObject | null {
  if (!row) return null;
  const { bytes, blob, owners: _owners, ...meta } = row;
  const b = blob ?? (bytes ? new Blob([bytes as BlobPart], { type: meta.mime }) : null);
  return b ? { ...meta, blob: b } : null;
}

/** Reads a row of this owner, adopting one from before 2949an. */
function readOwned(hash: string): Promise<StoredRow | undefined> {
  const owner = currentOwner();
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const os = tx.objectStore(STORE);
    const req = os.get(hash);
    let out: StoredRow | undefined;
    req.onsuccess = () => {
      const row = req.result as StoredRow | undefined;
      if (!ownedBy(row, owner)) return;
      out = row;
      if (row && !Array.isArray(row.owners)) os.put({ ...row, owners: [owner] });
    };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
  }));
}

/** Holt ein Objekt (inkl. Bytes) oder `null`. */
export async function getNestByteObject(hash: string): Promise<NestByteObject | null> {
  return fromRow(await readOwned(hash));
}

/** Liegt ein Inhalt (per Fingerabdruck) schon lokal? — für die Dopplungs-Prüfung. */
export async function hasNestByteObject(hash: string): Promise<boolean> {
  return !!(await readOwned(hash));
}

/**
 * Löscht ein Objekt lokal (sicheres Löschen NUR nach bestätigter Übergabe).
 * 2949an: only this owner's hold — the row goes when nobody holds it any more.
 */
export async function deleteNestByteObject(hash: string): Promise<void> {
  const db = await openDb();
  const owner = currentOwner();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const os = tx.objectStore(STORE);
    const req = os.get(hash);
    req.onsuccess = () => {
      const row = req.result as StoredRow | undefined;
      if (!row || !ownedBy(row, owner)) return;
      const rest = Array.isArray(row.owners) ? row.owners.filter((o) => o !== owner) : [];
      if (rest.length) os.put({ ...row, owners: rest });
      else os.delete(hash);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
