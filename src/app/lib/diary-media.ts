/**
 * Tagebuch-Medien — Fotos und Sprachnotizen der Einträge, ausschließlich LOKAL
 * auf dem Gerät.
 *
 * IndexedDB (nicht localStorage): Medien sprengen das ~5-MB-localStorage-Limit
 * (derselbe Grund wie beim Nest-Byte-Speicher und den Kachel-Bildern). Der
 * Eintrag selbst (`diary.ts`) hält nur die Medien-Ids und bleibt damit klein.
 *
 * Eiserne Regel: Nichts davon geht je an einen Server — kein Upload, kein
 * Index, keine Liste. Ein Tagebuch ist das Privateste, was die App hat.
 */

const DB_NAME = "aregoland-diary-media";
const STORE = "media";
const DB_VERSION = 1;

export type DiaryMediaKind = "photo" | "voice";

/** Ein Medium eines Eintrags. `id` ist der Primärschlüssel. */
export interface DiaryMedia {
  id: string;
  kind: DiaryMediaKind;
  /** DataURL — Foto: JPEG (verkleinert), Sprachnotiz: webm/opus bzw. mp4. */
  dataUrl: string;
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
        const os = db.createObjectStore(STORE, { keyPath: "id" });
        os.createIndex("kind", "kind", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** Legt ein Medium ab (idempotent — gleiche Id überschreibt sich selbst). */
export async function putDiaryMedia(media: DiaryMedia): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(media);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Holt ein Medium oder `null`. */
export async function getDiaryMedia(id: string): Promise<DiaryMedia | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as DiaryMedia) ?? null);
    req.onerror = () => reject(req.error);
  });
}

/** Löscht Medien restlos (beim Löschen eines Eintrags — nichts bleibt liegen). */
export async function deleteDiaryMedia(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const os = tx.objectStore(STORE);
    for (const id of ids) os.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
