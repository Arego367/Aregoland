// 1224a: Per-(spaceId, epoch)-Cache des MLS-Exporter-Secrets.
//
// Wozu: Die Haus-Wolke verschlüsselt jede Datei mit einem AES-GCM-Schlüssel,
// der via `mlsExporter` aus dem MLS-Exporter-Secret der Gruppe abgeleitet
// wird. Das Exporter-Secret rotiert pro MLS-Commit (Epoch-Wechsel) — wenn ein
// Mitglied später eine Datei aus Epoch N entschlüsseln will, muss es das
// Exporter-Secret von Epoch N kennen, obwohl der lokale Group-State längst
// auf Epoch N+k weitergewandert ist.
//
// Lösung: Bei jedem `persistState` in `group-manager.ts` wird das aktuelle
// Exporter-Secret hier abgelegt. Cache-Schlüssel `(spaceId, epoch)`. Jeder
// Member sammelt damit alle Epochen, die er selbst miterlebt hat — neue
// Joiner bekommen ab ihrer Epoch alle weiteren mit, alte Files bleiben für
// die alten Members lesbar (Forward Secrecy aus dem MLS-Pattern).
//
// Lebt in `/lib/mls/` und nicht in `space-cloud-crypto.ts`, damit der
// `group-manager.ts`-Hook kein Modul außerhalb von `/lib/mls/` importieren
// muss (Vermeidung von Zyklen).

import { notifyIdbMirror } from '@/app/lib/native/idb-mirror';

const DB_NAME = 'aregoland-mls-exporter-cache';
const DB_VERSION = 1;
const STORE = 'epochSecrets';

export interface CachedEpochSecret {
  /** Composite-Key `${spaceId}::${epoch}` */
  key: string;
  spaceId: string;
  epoch: number;
  /** Roh-Bytes des MLS-Exporter-Secrets, Base64-kodiert. */
  exporterSecretBase64: string;
  /** Ciphersuite-Name (z. B. `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519`)
   *  — wird beim späteren Ableiten der Datei-Schlüssel wieder benötigt
   *  (`mlsExporter` braucht eine Ciphersuite-Implementation). */
  ciphersuiteName: string;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('cloud_exporter_cache_indexeddb_unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('spaceId', 'spaceId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function recordKey(spaceId: string, epoch: number): string {
  return `${spaceId}::${epoch}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(s);
}

export async function cacheEpochSecret(args: {
  spaceId: string;
  epoch: number;
  exporterSecret: Uint8Array;
  ciphersuiteName: string;
}): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  const full: CachedEpochSecret = {
    key: recordKey(args.spaceId, args.epoch),
    spaceId: args.spaceId,
    epoch: args.epoch,
    exporterSecretBase64: bytesToBase64(args.exporterSecret),
    ciphersuiteName: args.ciphersuiteName,
    updatedAt: Date.now(),
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    // Idempotent: wenn bereits vorhanden, nicht überschreiben (Secret ist
    // pro Epoch deterministisch — kein Update nötig).
    const store = tx.objectStore(STORE);
    const existing = store.get(full.key);
    existing.onsuccess = () => {
      if (!existing.result) store.put(full);
    };
    tx.oncomplete = () => {
      // Speicher-Umbau: Exporter-Secrets spiegeln (Browser: No-Op) — Alt-Epochen
      // lassen sich nie wieder herleiten.
      notifyIdbMirror(DB_NAME);
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 7012: takes the epoch secrets of cleared houses off this device — the keys
 * every file of the house cloud was sealed with. Until then a house that was
 * left, closed or taken away kept them here for good. Goes by the index, so no
 * other house's row is read.
 */
export async function forgetEpochSecretsForSpaces(spaceIds: readonly string[]): Promise<void> {
  if (typeof indexedDB === 'undefined' || spaceIds.length === 0) return;
  const gone = new Set(spaceIds);
  const db = await openDb();
  try {
    const dropped = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      let count = 0;
      const cursor = tx.objectStore(STORE).index('spaceId').openKeyCursor();
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) return;
        if (gone.has(String(at.key))) {
          tx.objectStore(STORE).delete(at.primaryKey);
          count += 1;
        }
        at.continue();
      };
      tx.oncomplete = () => resolve(count);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('cloud_exporter_cache_tx_aborted'));
    });
    if (dropped > 0) notifyIdbMirror(DB_NAME);
  } finally {
    db.close();
  }
}

export async function loadEpochSecret(spaceId: string, epoch: number): Promise<CachedEpochSecret | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(recordKey(spaceId, epoch));
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

