/**
 * Wolke-Direkt-Download — lokaler Link-Schlüssel-Speicher (Aufgabe 1254b).
 *
 * Speichert pro erzeugtem Share-Token den zufälligen `K_link` lokal in
 * IndexedDB. Wir brauchen das, weil der Sender nach Tab-Refresh oder am
 * Folgetag noch dasselbe Token bedienen können muss — der Schlüssel wandert
 * nie zum Server (siehe `cloud-share-crypto.ts`). Eviction passiert beim
 * Host-Hook beim Mount: abgelaufene oder widerrufene Tokens werden mitsamt
 * Schlüssel-Eintrag entfernt.
 *
 * Layout: IDB-DB `aregoland-cloud-share-keys`, Object-Store `keys`,
 *   key   = token (string)
 *   value = { token, fileId, ownerAregolandId, linkKey (Uint8Array), expiresAt, createdAt }
 */

const DB_NAME = 'aregoland-cloud-share-keys';
const DB_VERSION = 1;
const STORE = 'keys';

export interface ShareKeyEntry {
  token: string;
  fileId: string;
  ownerAregolandId: string;
  linkKey: Uint8Array;
  expiresAt: string;
  createdAt: string;
  /** Anzeige-Felder für den Empfänger; werden im Stream-Hello mitgesendet. */
  fileName?: string;
  fileMimeType?: string;
  fileSizeBytes?: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'token' });
        store.createIndex('owner', 'ownerAregolandId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('share_store_open_failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('share_store_tx_abort'));
    tx.onerror = () => reject(tx.error ?? new Error('share_store_tx_error'));
  });
}

export async function putShareKey(entry: ShareKeyEntry): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(entry);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function getShareKey(token: string): Promise<ShareKeyEntry | null> {
  const db = await openDb();
  try {
    return await new Promise<ShareKeyEntry | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(token);
      req.onsuccess = () => resolve((req.result as ShareKeyEntry | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('share_store_get_failed'));
    });
  } finally {
    db.close();
  }
}

export async function listShareKeysForOwner(ownerAregolandId: string): Promise<ShareKeyEntry[]> {
  const db = await openDb();
  try {
    return await new Promise<ShareKeyEntry[]>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const index = tx.objectStore(STORE).index('owner');
      const req = index.getAll(IDBKeyRange.only(ownerAregolandId));
      req.onsuccess = () => resolve((req.result as ShareKeyEntry[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('share_store_list_failed'));
    });
  } finally {
    db.close();
  }
}

export async function deleteShareKey(token: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(token);
    await txDone(tx);
  } finally {
    db.close();
  }
}
