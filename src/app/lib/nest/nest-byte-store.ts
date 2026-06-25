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
  bytes: Uint8Array;
  storedAt: string;
}

/** Meta eines Objekts ohne die Bytes (für Listen/Status — kein Speicher-Lärm). */
export type NestByteMeta = Omit<NestByteObject, "bytes">;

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

/** Holt ein Objekt (inkl. Bytes) oder `null`. */
export async function getNestByteObject(hash: string): Promise<NestByteObject | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(hash);
    req.onsuccess = () => resolve((req.result as NestByteObject) ?? null);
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

/** Alle Objekt-Metas eines Bereichs (ohne Bytes) — für den Sicher-Status. */
export async function listNestByteMeta(
  area: Extract<NestArea, "photos" | "videos" | "documents">,
): Promise<NestByteMeta[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).index("area").getAll(area);
    req.onsuccess = () => {
      const rows = (req.result as NestByteObject[]) ?? [];
      resolve(rows.map(({ bytes: _bytes, ...meta }) => meta));
    };
    req.onerror = () => reject(req.error);
  });
}

/** Anzahl + Gesamtgröße der lokal gehaltenen Objekte eines Bereichs. */
export async function nestByteAreaUsage(
  area: Extract<NestArea, "photos" | "videos" | "documents">,
): Promise<{ count: number; sizeBytes: number }> {
  const metas = await listNestByteMeta(area);
  return {
    count: metas.length,
    sizeBytes: metas.reduce((sum, m) => sum + (m.sizeBytes || 0), 0),
  };
}
