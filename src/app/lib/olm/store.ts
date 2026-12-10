/**
 * 3534d: where an identity's Olm state lies — IndexedDB `aregoland-olm`
 * (main identity) or `aregoland-olm.<identityId>` (a separated profile, the
 * same scope rule as the Signal store, `identity-scope.ts`).
 *
 *   account   'account' → the account pickle, its pickle key, when its
 *                         fallback key was made
 *   sessions  <peer id> → that peer's sessions, newest first (pickles)
 *   trusted   <peer id> → the peer's Olm identity key (Curve25519) last bound
 *
 * THE PICKLE KEY LIES BESIDE THE PICKLE. vodozemac seals its pickles under a
 * 32-byte key; the key is random per identity and stored in the same record.
 * That adds no protection against someone holding the database — the same as
 * the Signal store, whose key pair lies there in the clear. It is deliberate:
 * a key kept elsewhere (the media at-rest key, `media-at-rest.ts`) is not in
 * the native mirror, so a shell whose WebView storage was wiped would restore
 * this database (idb-mirror.ts) and could no longer open its own account — a
 * new Olm identity, every contact's session broken. The database itself is
 * what is protected: by the device, and on the shells by the mirror's seal.
 *
 * Kept like the Signal store (3425bh): one connection per database, closed
 * and forgotten on `versionchange` (the identity sweep deletes it); every
 * write mirrors (`notifyIdbMirror`, browser: no-op).
 */

import { notifyIdbMirror } from '@/app/lib/native/idb-mirror';
import { localKey, localKeyFamily } from '@/app/lib/local-store';
import { OLM_STORE_DB, signalDbName } from '@/app/lib/signal/identity-scope';

/*
 * 6147i: the native apps keep the same Olm state in the core's profile store
 * (sealed SQLite, `core/src/transport/peer/olm.rs`), not in IndexedDB. Their
 * keys are declared here, beside the web's databases, so the core's store door
 * (card 0.78, `local-keys.json`) knows them; the web never writes them.
 */
localKey('aregoland_olm_account', {
  stays: 'secret',
  why: 'Native: this identity\'s Olm account (pickle, pickle key, fallback key age); a new one would break every contact\'s session.',
});
localKey('aregoland_olm_bundle', {
  stays: 'cache',
  why: 'Native: the own signed live bundle, rebuilt from the account and the identity key whenever it differs.',
});
localKeyFamily('aregoland_olm_sessions_', {
  stays: 'secret',
  why: 'Native: the Olm sessions with one peer (pickles, newest first); they are this device\'s own ratchet state.',
});
localKeyFamily('aregoland_olm_trusted_', {
  stays: 'secret',
  why: 'Native: the Olm identity key last bound to one peer; a first message is judged by it.',
});
localKeyFamily('aregoland_peer_bundle_', {
  stays: 'cache',
  why: 'Native: a peer\'s checked live bundle, learned in the introduction; every new meeting brings it again.',
});

export { OLM_STORE_DB };

const DB_VERSION = 1;
export const OLM_STORES = { account: 'account', sessions: 'sessions', trusted: 'trusted' } as const;

export interface OlmAccountRecord {
  /** vodozemac's encrypted account pickle. */
  pickle: string;
  /** The 32-byte key `pickle` is sealed under (see the head of this file). */
  pickleKey: Uint8Array;
  /** When the current fallback key was made (ms) — the weekly rotation reads it. */
  fallbackCreatedAt: number;
}

export interface OlmPeerSessions {
  /** Newest first; encrypt uses the first, decrypt tries them in order. */
  sessions: { pickle: string; lastUsed: number }[];
}

export function olmDbName(identityId: string | null): string {
  return signalDbName(OLM_STORE_DB, identityId);
}

const dbPromises = new Map<string, Promise<IDBDatabase>>();

function openDb(dbName: string): Promise<IDBDatabase> {
  const open = dbPromises.get(dbName);
  if (open) return open;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Object.values(OLM_STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const forget = () => { if (dbPromises.get(dbName) === p) dbPromises.delete(dbName); };
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget;
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  dbPromises.set(dbName, p);
  p.catch(() => { if (dbPromises.get(dbName) === p) dbPromises.delete(dbName); });
  return p;
}

export async function olmGet<T>(dbName: string, store: string, key: string): Promise<T | undefined> {
  const db = await openDb(dbName);
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function olmPut(dbName: string, store: string, key: string, value: unknown): Promise<void> {
  const db = await openDb(dbName);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => { notifyIdbMirror(dbName); resolve(); };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('olm write aborted'));
  });
}

export async function olmDelete(dbName: string, store: string, key: string): Promise<void> {
  const db = await openDb(dbName);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => { notifyIdbMirror(dbName); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
