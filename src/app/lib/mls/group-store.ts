// 1216: MLS-Group-State-Persistenz pro Gerät.
//
// Jedes Gerät führt einen eigenen MLS-State (RFC 9420 macht keine Annahmen
// über Multi-Device-Konten — Aregoland adressiert "User X" als Menge mehrerer
// Geräte, jedes mit eigenem MLS-Leaf). Damit hat der Store als
// Primärschlüssel `(spaceId, registrationId)`:
//
//   * `spaceId`  = der Raum, in dem die Gruppe lebt
//   * `registrationId` = Aregoland-Geräte-Kennung (die `registrationId` der Identität als
//                  Number, identisch zur Adressierung in den 1:1-Sessions)
//
// Speicherung: IndexedDB-Datenbank `aregoland-mls-groups`, ObjectStore
// `states`, Wert = TLS-Encoded GroupState (Uint8Array → Base64) plus eine
// kleine Metadaten-Hülle für Epoch-/Mitgliederzahl-Anzeigen.

import { notifyIdbMirror } from '@/app/lib/native/idb-mirror';

const DB_NAME = 'aregoland-mls-groups';
const DB_VERSION = 1;
const STORE_NAME = 'states';

export interface MlsGroupRecord {
  /** Composite-Key `${spaceId}::${registrationId}` */
  key: string;
  spaceId: string;
  registrationId: number;
  /** TLS-encoded GroupState als Base64. */
  encodedState: string;
  /** TLS-encoded `publicPackage` des eigenen MLS-Leafs (Base64). Wird beim
   *  Bootstrap/Join abgelegt und für Auto-Switch/Diagnose benutzt. */
  encodedKeyPackage: string;
  epoch: number;
  memberCount: number;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB nicht verfügbar'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('spaceId', 'spaceId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function recordKey(spaceId: string, registrationId: number): string {
  return `${spaceId}::${registrationId}`;
}

export async function saveMlsGroupRecord(record: Omit<MlsGroupRecord, 'key' | 'updatedAt'>): Promise<void> {
  const db = await openDb();
  const full: MlsGroupRecord = {
    ...record,
    key: recordKey(record.spaceId, record.registrationId),
    updatedAt: Date.now(),
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(full);
    tx.oncomplete = () => {
      // Speicher-Umbau: MLS-Zustand in die native Ablage spiegeln (Browser: No-Op)
      // — ohne lokalen State gibt es keine Selbstheilung.
      notifyIdbMirror(DB_NAME);
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadMlsGroupRecord(spaceId: string, registrationId: number): Promise<MlsGroupRecord | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(recordKey(spaceId, registrationId));
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteMlsGroupRecord(spaceId: string, registrationId: number): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(recordKey(spaceId, registrationId));
    tx.oncomplete = () => {
      notifyIdbMirror(DB_NAME); // Spiegel nachziehen (Browser: No-Op)
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

export async function listMlsGroupRecords(): Promise<MlsGroupRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result ?? []);
    req.onerror = () => reject(req.error);
  });
}

// ── Base64-Helpers für Uint8Array ────────────────────────────────────────────

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
