/**
 * Wolke-Spiegelbild-Speicher (Aufgabe 851, Stufe 2 „Behalten je Gerät").
 *
 * Kleiner, EIGENER IndexedDB-Topf NUR für die verkleinerten Vorschauen
 * („Spiegelbilder") von Wolke-Medien — getrennt vom Voll-Blob-Cache
 * (`cloud-file-cache.ts`, Schicht 2). Bewusst getrennt, weil die Vorschau
 * ANDERE Regeln hat als das Vollbild:
 *   * Sie wird AUCH auf „nur Vorschau"-Geräten (`cloudDeviceMode='mirror'`)
 *     gehalten — der Voll-Cache bleibt dort leer, das Spiegelbild nicht.
 *   * Sie ist winzig (ein paar KB DataURL) — kein Speicher-Limit-Gate, keine
 *     Verdrängung nötig (anders als beim MB-großen Voll-Blob).
 *
 * Reiner Klartext-DataURL-Speicher pro Datei-ID, owner-skopiert wie der
 * Voll-Cache (kein Vorschau-Leck zwischen Profilen). Kein Server, kein Cloud —
 * die Vorschau wird lokal aus dem Vollbild erzeugt (`media-preview.ts`).
 */
import { loadIdentity } from '@/app/auth/identity';

const DB_NAME = 'aregoland-cloud-preview';
const DB_VERSION = 1;
const STORE = 'previews';

interface PreviewEntry {
  fileId: string;
  ownerDeviceId: string;
  /** Kleines JPEG-Spiegelbild als DataURL (`data:image/jpeg;base64,…`). */
  preview: string;
  storedAt: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'fileId' });
        store.createIndex('owner', 'ownerDeviceId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('preview_open_failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('preview_tx_abort'));
    tx.onerror = () => reject(tx.error ?? new Error('preview_tx_error'));
  });
}

function getOwner(): string | null {
  return loadIdentity()?.deviceId ?? null;
}

/** Legt das Spiegelbild einer Wolke-Datei ab (ersetzt ein vorhandenes). */
export async function putPreview(fileId: string, preview: string): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const entry: PreviewEntry = { fileId, ownerDeviceId: owner, preview, storedAt: new Date().toISOString() };
    tx.objectStore(STORE).put(entry);
    await txDone(tx);
  } finally {
    db.close();
  }
}

/** Holt das Spiegelbild einer Wolke-Datei (DataURL) oder `null`. */
export async function getPreview(fileId: string): Promise<string | null> {
  const owner = getOwner();
  if (!owner) return null;
  const db = await openDb();
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(fileId);
      req.onsuccess = () => {
        const entry = req.result as PreviewEntry | undefined;
        resolve(entry && entry.ownerDeviceId === owner ? entry.preview : null);
      };
      req.onerror = () => reject(req.error ?? new Error('preview_get_failed'));
    });
  } finally {
    db.close();
  }
}

/** Schnell-Prüfung, ob ein Spiegelbild schon vorliegt (kein Blob-Transfer). */
export async function hasPreview(fileId: string): Promise<boolean> {
  const owner = getOwner();
  if (!owner) return false;
  const db = await openDb();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(fileId);
      req.onsuccess = () => {
        const entry = req.result as PreviewEntry | undefined;
        resolve(!!entry && entry.ownerDeviceId === owner);
      };
      req.onerror = () => reject(req.error ?? new Error('preview_has_failed'));
    });
  } finally {
    db.close();
  }
}

/** Entfernt ein Spiegelbild (z.B. nach Datei-Löschung). */
export async function dropPreview(fileId: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(fileId);
    await txDone(tx);
  } finally {
    db.close();
  }
}

/** Räumt alle Spiegelbilder des aktuellen Owners (Konto-Löschung / Modus-Wechsel). */
export async function clearOwnPreviews(): Promise<number> {
  const owner = getOwner();
  if (!owner) return 0;
  const db = await openDb();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const index = tx.objectStore(STORE).index('owner');
      const req = index.openCursor(IDBKeyRange.only(owner));
      let removed = 0;
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          removed++;
          cursor.continue();
        } else {
          resolve(removed);
        }
      };
      req.onerror = () => reject(req.error ?? new Error('preview_clear_failed'));
    });
  } finally {
    db.close();
  }
}
