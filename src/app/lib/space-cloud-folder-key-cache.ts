// Aufgabe 418f (Wolke-Krypto Schritt 2/5, Card 6.74 / 10.7): lokaler Cache der
// empfangenen Ordner-Schlüssel.
//
// Wozu: Der Gründer verteilt den per ECIES gewrappten Ordner-Schlüssel
// (`space-cloud-folder-key.ts`, Schritt 1) über die Haus-Sync an die
// berechtigten Leser. Hat der Empfänger den Schlüssel einmal entpackt
// (`unwrapFolderKey`), muss er das rohe AES-256-Material lokal behalten, um
// künftige Datei-Downloads zu entschlüsseln (Schritt 3) — analog dem
// MLS-Epoch-Cache (`mls/cloud-exporter-cache.ts`), nur dass der Schlüssel hier
// nicht aus einem Gruppen-Secret abgeleitet, sondern als fertiges Material
// zugestellt wird.
//
// Cache-Schlüssel `(spaceId, folderId, keyId)`. Mehrere `keyId`-Generationen
// pro Ordner koexistieren: „Recht entziehen" erzeugt eine neue `keyId`, alte
// Dateien bleiben über den alten Schlüssel lesbar. `loadLatestFolderKey` wählt
// die jüngste Generation (höchstes `setAt`) für neue Uploads; `loadFolderKey`
// zieht eine konkrete `keyId` für einen Download.
//
// IndexedDB statt localStorage, weil hier rohes Schlüssel-Material liegt und der
// MLS-Cache dasselbe Muster nutzt (kein neues Storage-Konzept erfinden).

import type { FolderKey } from '@/app/lib/space-cloud-folder-key';

const DB_NAME = 'aregoland-space-cloud-folder-keys';
const DB_VERSION = 1;
const STORE = 'folderKeys';

export interface CachedFolderKey {
  /** Composite-Key `${spaceId}::${folderId}::${keyId}` */
  key: string;
  spaceId: string;
  folderId: string;
  keyId: string;
  /** Rohes AES-256-Schlüsselmaterial (32 Byte), Base64-kodiert. */
  keyBytesBase64: string;
  /** Wer den Schlüssel gesetzt hat (Gründer-DeviceId). */
  setBy: string;
  /** ISO-Datum der Verteilung — bestimmt die „jüngste" Generation. */
  setAt: string;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('space_cloud_folder_key_cache_indexeddb_unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('folder', 'folderId', { unique: false });
        store.createIndex('space', 'spaceId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function recordKey(spaceId: string, folderId: string, keyId: string): string {
  return `${spaceId}::${folderId}::${keyId}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toFolderKey(rec: CachedFolderKey): FolderKey {
  return { keyId: rec.keyId, keyBytes: base64ToBytes(rec.keyBytesBase64) };
}

/** Legt einen entpackten Ordner-Schlüssel im lokalen Cache ab (idempotent —
 *  vorhandene `keyId` wird mit dem frischeren `setAt` aktualisiert). */
export async function cacheFolderKey(args: {
  spaceId: string;
  folderId: string;
  folderKey: FolderKey;
  setBy: string;
  setAt: string;
}): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  const full: CachedFolderKey = {
    key: recordKey(args.spaceId, args.folderId, args.folderKey.keyId),
    spaceId: args.spaceId,
    folderId: args.folderId,
    keyId: args.folderKey.keyId,
    keyBytesBase64: bytesToBase64(args.folderKey.keyBytes),
    setBy: args.setBy,
    setAt: args.setAt,
    updatedAt: Date.now(),
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(full);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Holt eine konkrete `keyId`-Generation eines Ordners (Download-Pfad). */
export async function loadFolderKey(
  spaceId: string,
  folderId: string,
  keyId: string,
): Promise<FolderKey | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(recordKey(spaceId, folderId, keyId));
    req.onsuccess = () => resolve(req.result ? toFolderKey(req.result as CachedFolderKey) : null);
    req.onerror = () => reject(req.error);
  });
}

/** Wählt die jüngste Schlüssel-Generation eines Ordners (Upload-Pfad / „mit
 *  welchem Schlüssel verschlüssele ich neu"). `null`, wenn keiner gecacht ist. */
export async function loadLatestFolderKey(
  spaceId: string,
  folderId: string,
): Promise<FolderKey | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const idx = tx.objectStore(STORE).index('folder');
    const req = idx.getAll(folderId);
    req.onsuccess = () => {
      const rows = (req.result as CachedFolderKey[]).filter((r) => r.spaceId === spaceId);
      if (rows.length === 0) { resolve(null); return; }
      rows.sort((a, b) => (a.setAt < b.setAt ? 1 : a.setAt > b.setAt ? -1 : 0));
      resolve(toFolderKey(rows[0]));
    };
    req.onerror = () => reject(req.error);
  });
}

/** True, wenn dieser Ordner mindestens einen gecachten Schlüssel hat (der Leser
 *  ist also freigegeben) — Schritt 3 entscheidet damit den Verschlüsselungs-Pfad. */
export async function hasFolderKey(spaceId: string, folderId: string): Promise<boolean> {
  return (await loadLatestFolderKey(spaceId, folderId)) !== null;
}

/** Eine Schlüssel-Generation mit ihren Verteil-Metadaten — Grundlage des
 *  Catch-up-Antwort-Pfads (`respondToFolderKeyRequest`): der Verteiler wrappt
 *  seine eigenen Generationen frisch für den Anfrager und braucht dafür
 *  `setBy`/`setAt` (Generations-Ordnung beim Empfänger bleibt erhalten). */
export interface FolderKeyGeneration {
  folderId: string;
  folderKey: FolderKey;
  setBy: string;
  setAt: string;
}

/** Enumeriert ALLE gecachten Schlüssel-Generationen eines Raums (jede `keyId`,
 *  auch überholte — alte Dateien bleiben nur über ihre alte Generation lesbar).
 *  Antwort-Seite des P2P-Catch-ups: der Verteiler beantwortet daraus die
 *  Schlüssel-Anfrage eines Mitglieds nach Offline-Phase / Neuinstallation. */
export async function loadAllFolderKeyGenerationsForSpace(spaceId: string): Promise<FolderKeyGeneration[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const idx = tx.objectStore(STORE).index('space');
    const req = idx.getAll(spaceId);
    req.onsuccess = () => {
      const rows = req.result as CachedFolderKey[];
      resolve(rows.map((r) => ({ folderId: r.folderId, folderKey: toFolderKey(r), setBy: r.setBy, setAt: r.setAt })));
    };
    req.onerror = () => reject(req.error);
  });
}

/** 418n — Enumeriert die JÜNGSTE Schlüssel-Generation JEDES Ordners eines Raums.
 *  Map `folderId → jüngster FolderKey`. Grundlage der Nachverteilung an ein neu
 *  beigetretenes Mitglied (`redistributeFolderKeysToMember`): der Annehmende
 *  reicht dem Neuen die geltenden raum-weiten Ordner-Schlüssel nach, damit er
 *  bereits abgelegte verschlüsselte Dateien (und Namen, 418m) lesen kann. */
export async function loadLatestFolderKeysForSpace(spaceId: string): Promise<Map<string, FolderKey>> {
  if (typeof indexedDB === 'undefined') return new Map();
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const idx = tx.objectStore(STORE).index('space');
    const req = idx.getAll(spaceId);
    req.onsuccess = () => {
      const rows = req.result as CachedFolderKey[];
      const latestByFolder = new Map<string, CachedFolderKey>();
      for (const r of rows) {
        const cur = latestByFolder.get(r.folderId);
        if (!cur || cur.setAt < r.setAt) latestByFolder.set(r.folderId, r);
      }
      const out = new Map<string, FolderKey>();
      for (const [folderId, rec] of latestByFolder) out.set(folderId, toFolderKey(rec));
      resolve(out);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * 1197t: ALLE Schlüssel-Generationen eines Hauses vom Gerät nehmen. Gehört zum
 * Räumen nach einem Rauswurf (`space-purge.ts`, Card 6.98) — und ist dort der
 * wichtigste Schritt: hier liegt ROHES AES-256-Material für die Ordner der
 * Haus-Wolke. Bleibt es liegen, sind die Dateien nicht weg, sondern nur zugedeckt.
 *
 * Über den `space`-Index, damit nicht der ganze Speicher durchgegangen werden
 * muss. Liefert die Anzahl der geräumten Generationen.
 */
export async function forgetFolderKeysForSpace(spaceId: string): Promise<number> {
  if (!spaceId || typeof indexedDB === 'undefined') return 0;
  const db = await openDb();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const req = store.index('space').getAllKeys(spaceId);
      req.onsuccess = () => {
        const keys = req.result as IDBValidKey[];
        for (const k of keys) store.delete(k);
        tx.oncomplete = () => resolve(keys.length);
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}
