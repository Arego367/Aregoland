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
 *
 * 2949: an entry may name the content it was made from (`contentKey` = the
 * file record's storage key). After a new version or a restore on another
 * device the id stays but the content changes; a reader passing the current key
 * then gets `null` for the outdated image (and the entry is dropped). Entries
 * without a key (written before 2949, or by callers that do not know it) are
 * taken as they are.
 */
import { loadIdentity } from '@/app/auth/identity';
import { queryCard, CoreCard } from '@/app/lib/core/app-core';

const DB_NAME = 'aregoland-cloud-preview';
const DB_VERSION = 1;
const STORE = 'previews';

interface PreviewEntry {
  fileId: string;
  ownerDeviceId: string;
  /** Kleines JPEG-Spiegelbild als DataURL (`data:image/jpeg;base64,…`). */
  preview: string;
  storedAt: string;
  /** Storage key of the content the image was made from (2949). */
  contentKey?: string;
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
export async function putPreview(fileId: string, preview: string, contentKey?: string): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const entry: PreviewEntry = {
      fileId, ownerDeviceId: owner, preview, storedAt: new Date().toISOString(),
      ...(contentKey ? { contentKey } : {}),
    };
    tx.objectStore(STORE).put(entry);
    await txDone(tx);
  } finally {
    db.close();
  }
}

/**
 * What a stored entry is worth to this reader: another owner's or none at
 * all → `none`; made from other content than `contentKey` → `stale` (the
 * reader drops it); otherwise `take`. An entry or a reader without a key is
 * taken as it is.
 */
export function previewEntryState(
  entry: { ownerDeviceId?: unknown; contentKey?: unknown } | null | undefined,
  owner: string,
  contentKey?: string,
): 'none' | 'stale' | 'take' {
  // 3835ak: the rule is the core's (`offload.rs`, card 10 10.45).
  return queryCard<'none' | 'stale' | 'take'>(CoreCard.Cloud, {
    offload: { q: 'previewEntry', entry: entry ? JSON.stringify(entry) : null, owner, contentKey: contentKey ?? null },
  });
}

/** The owner's entry for `fileId` that still matches `contentKey`, or `null`. */
async function readEntry(fileId: string, contentKey?: string): Promise<PreviewEntry | null> {
  const owner = getOwner();
  if (!owner) return null;
  const db = await openDb();
  let stale = false;
  try {
    return await new Promise<PreviewEntry | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(fileId);
      req.onsuccess = () => {
        const entry = req.result as PreviewEntry | undefined;
        const state = previewEntryState(entry, owner, contentKey);
        if (state === 'stale') stale = true;
        resolve(state === 'take' ? entry! : null);
      };
      req.onerror = () => reject(req.error ?? new Error('preview_get_failed'));
    });
  } finally {
    db.close();
    if (stale) void dropPreview(fileId).catch(() => {});
  }
}

/** Holt das Spiegelbild einer Wolke-Datei (DataURL) oder `null`. */
export async function getPreview(fileId: string, contentKey?: string): Promise<string | null> {
  return (await readEntry(fileId, contentKey))?.preview ?? null;
}

/** Schnell-Prüfung, ob ein (zum Inhalt passendes) Spiegelbild schon vorliegt. */
export async function hasPreview(fileId: string, contentKey?: string): Promise<boolean> {
  return (await readEntry(fileId, contentKey)) !== null;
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
