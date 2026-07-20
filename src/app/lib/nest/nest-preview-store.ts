/**
 * Nest-Spiegelbild-Speicher (Aufgabe 851, Stufe 2 „Behalten je Gerät").
 *
 * Kleiner, EIGENER IndexedDB-Topf NUR für die verkleinerten Vorschauen
 * („Spiegelbilder") von Nest-Byte-Objekten (Fotos/Videos). Getrennt vom
 * inhalts-adressierten Voll-Bestand (`nest-byte-store.ts`, `aregoland-nest-bytes`):
 * schiebt ein „Nicht dieses Gerät"-Gerät (`not-this`) den Volloriginal an die
 * Halter weg, behält es hier NUR noch das kleine Spiegelbild — statt wie bisher
 * ganz zu löschen. Das Volloriginal holt der Rückholweg (`restoreObject`, 10.14)
 * bei Bedarf zurück (nie das einzige Exemplar — ein Halter hat es bestätigt).
 *
 * Key = SHA-256-Hash des Volloriginals (gleiche Adressierung wie der Byte-Store),
 * Wert = kleines JPEG-Spiegelbild als DataURL. Owner-skopiert (kein Vorschau-Leck
 * zwischen Profilen). Winzig → kein Speicher-Limit-Gate, keine Verdrängung.
 */
import { loadIdentity } from '@/app/auth/identity';

const DB_NAME = 'aregoland-nest-preview';
const DB_VERSION = 1;
const STORE = 'previews';

interface NestPreviewEntry {
  hash: string;
  ownerDeviceId: string;
  preview: string;
  storedAt: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'hash' });
        store.createIndex('owner', 'ownerDeviceId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('nest_preview_open_failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('nest_preview_tx_abort'));
    tx.onerror = () => reject(tx.error ?? new Error('nest_preview_tx_error'));
  });
}

function getOwner(): string | null {
  return loadIdentity()?.deviceId ?? null;
}

/** Legt das Spiegelbild eines Nest-Objekts ab (ersetzt ein vorhandenes). */
export async function putNestPreview(hash: string, preview: string): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const entry: NestPreviewEntry = { hash, ownerDeviceId: owner, preview, storedAt: new Date().toISOString() };
    tx.objectStore(STORE).put(entry);
    await txDone(tx);
  } finally {
    db.close();
  }
}

/** Holt das Spiegelbild eines Nest-Objekts (DataURL) oder `null`. */
export async function getNestPreview(hash: string): Promise<string | null> {
  const owner = getOwner();
  if (!owner) return null;
  const db = await openDb();
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(hash);
      req.onsuccess = () => {
        const entry = req.result as NestPreviewEntry | undefined;
        resolve(entry && entry.ownerDeviceId === owner ? entry.preview : null);
      };
      req.onerror = () => reject(req.error ?? new Error('nest_preview_get_failed'));
    });
  } finally {
    db.close();
  }
}

/** Entfernt ein Spiegelbild (z.B. wenn das Volloriginal wieder lokal liegt). */
export async function dropNestPreview(hash: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(hash);
    await txDone(tx);
  } finally {
    db.close();
  }
}
