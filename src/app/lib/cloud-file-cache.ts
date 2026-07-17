/**
 * Cloud-File-Cache — lokaler IndexedDB-Cache für Wolke-Datei-Blobs (Aufgabe 1226a).
 *
 * Das Cache hält die WCv1-verschlüsselten Blobs pro Datei-ID. Speicher-Modus-
 * Geräte schreiben den Blob beim Upload und beim Nachladen aus der Cloud hinein,
 * Abbild-Modus-Geräte greifen gar nicht auf den Cache zu. Beim Lesen prüft der
 * Download-Pfad zuerst den Cache, dann die existierende Cloud-Provider-Kette.
 *
 * Layout: IDB-DB `aregoland-cloud-file-cache` mit Object-Store `files`,
 * Key = Datei-ID, Value = { fileId, blob, sizeBytes, mimeType, storedAt }.
 *
 * Cache-Eviction bleibt YAGNI bis Speicher voll — Browser haben eine eigene
 * LRU-artige Quota-Verwaltung, und beim Quota-Fehler räumt der Caller den
 * Eintrag selbst und meldet einen 'dropped'-Replica-Status an den Server.
 */
import { loadIdentity } from '@/app/auth/identity';
import {
  shouldSkipRedundantLocalCopy,
  warnStorageLimitReached,
  StorageLimitSkip,
} from '@/app/lib/storage-limit';

const DB_NAME = 'aregoland-cloud-file-cache';
const DB_VERSION = 1;
const STORE = 'files';

interface CacheEntry {
  fileId: string;
  ownerDeviceId: string;
  blob: Blob;
  sizeBytes: number;
  mimeType: string;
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
    req.onerror = () => reject(req.error ?? new Error('cache_open_failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('cache_tx_abort'));
    tx.onerror = () => reject(tx.error ?? new Error('cache_tx_error'));
  });
}

function getOwner(): string | null {
  const identity = loadIdentity();
  return identity?.deviceId ?? null;
}

/**
 * Schreibt einen verschlüsselten Datei-Blob in den lokalen Cache. Wirft bei
 * Quota-Fehler — der Caller fängt das ab und meldet 'dropped' an den Server.
 */
export async function putCachedFile(fileId: string, blob: Blob, mimeType: string): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  // Speicher-Limit (851, Stufe 1): Ist der Platz am gesetzten Limit, wird diese
  // große Datei nicht mehr ein zweites Mal lokal gedoppelt — die eine echte
  // Kopie liegt in der Cloud, geht also nicht verloren. Wie beim Quota-Fehler
  // behandelt der Caller den Wurf als „nicht gecacht" (meldet 'dropped').
  if (shouldSkipRedundantLocalCopy(blob.size)) {
    warnStorageLimitReached();
    throw new StorageLimitSkip();
  }
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const entry: CacheEntry = {
      fileId,
      ownerDeviceId: owner,
      blob,
      sizeBytes: blob.size,
      mimeType,
      storedAt: new Date().toISOString(),
    };
    tx.objectStore(STORE).put(entry);
    await txDone(tx);
  } finally {
    db.close();
  }
}

/** Holt einen Blob aus dem Cache, oder null. */
export async function getCachedFile(fileId: string): Promise<Blob | null> {
  const owner = getOwner();
  if (!owner) return null;
  const db = await openDb();
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(fileId);
      req.onsuccess = () => {
        const entry = req.result as CacheEntry | undefined;
        if (!entry || entry.ownerDeviceId !== owner) {
          resolve(null);
          return;
        }
        resolve(entry.blob);
      };
      req.onerror = () => reject(req.error ?? new Error('cache_get_failed'));
    });
  } finally {
    db.close();
  }
}

/** Prüft ob die Datei lokal im Cache liegt. Schneller als get + size-Check. */
export async function hasCachedFile(fileId: string): Promise<boolean> {
  const owner = getOwner();
  if (!owner) return false;
  const db = await openDb();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(fileId);
      req.onsuccess = () => {
        const entry = req.result as CacheEntry | undefined;
        resolve(!!entry && entry.ownerDeviceId === owner);
      };
      req.onerror = () => reject(req.error ?? new Error('cache_has_failed'));
    });
  } finally {
    db.close();
  }
}

/** Entfernt einen Eintrag — z.B. nach Datei-Löschung oder Modus-Wechsel. */
export async function dropCachedFile(fileId: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(fileId);
    await txDone(tx);
  } finally {
    db.close();
  }
}

/**
 * Räumt alle Einträge des aktuellen Owners — Aufruf wenn der Nutzer seinen
 * Wolke-Modus auf 'mirror' umstellt oder das Gerät aus dem EUDI-Verbund fliegt.
 */
export async function clearOwnCache(): Promise<number> {
  const owner = getOwner();
  if (!owner) return 0;
  const db = await openDb();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const index = store.index('owner');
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
      req.onerror = () => reject(req.error ?? new Error('cache_clear_failed'));
    });
  } finally {
    db.close();
  }
}

/** IDs aller lokal gecachten Dateien des aktuellen Owners. */
export async function listCachedFileIds(): Promise<string[]> {
  const owner = getOwner();
  if (!owner) return [];
  const db = await openDb();
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const index = store.index('owner');
      const req = index.openKeyCursor(IDBKeyRange.only(owner));
      const ids: string[] = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          ids.push(String(cursor.primaryKey));
          cursor.continue();
        } else {
          resolve(ids);
        }
      };
      req.onerror = () => reject(req.error ?? new Error('cache_list_failed'));
    });
  } finally {
    db.close();
  }
}
