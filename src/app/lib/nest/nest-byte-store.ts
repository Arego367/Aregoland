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

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: "hash" });
        os.createIndex("area", "area", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** Legt ein Objekt ab (idempotent — gleicher Fingerabdruck überschreibt sich selbst). */
export async function putNestByteObject(obj: NestByteObject): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(obj);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Ein Eintrag, wie er in IndexedDB liegen kann — vor 2916c mit `bytes`. */
type StoredRow = Omit<NestByteObject, "blob"> & { blob?: Blob; bytes?: Uint8Array };

function fromRow(row: StoredRow | undefined): NestByteObject | null {
  if (!row) return null;
  const { bytes, blob, ...meta } = row;
  const b = blob ?? (bytes ? new Blob([bytes as BlobPart], { type: meta.mime }) : null);
  return b ? { ...meta, blob: b } : null;
}

/** Holt ein Objekt (inkl. Bytes) oder `null`. */
export async function getNestByteObject(hash: string): Promise<NestByteObject | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(hash);
    req.onsuccess = () => resolve(fromRow(req.result as StoredRow | undefined));
    req.onerror = () => reject(req.error);
  });
}

/** Liegt ein Inhalt (per Fingerabdruck) schon lokal? — für die Dopplungs-Prüfung. */
export async function hasNestByteObject(hash: string): Promise<boolean> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getKey(hash);
    req.onsuccess = () => resolve(req.result != null);
    req.onerror = () => reject(req.error);
  });
}

/** Löscht ein Objekt lokal (sicheres Löschen NUR nach bestätigter Übergabe). */
export async function deleteNestByteObject(hash: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(hash);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

