/**
 * The identity store of one identity on this device — IndexedDB
 * `aregoland-signal` (3277: `<base>.<identityId>` for a further identity,
 * `identity-scope.ts`).
 *
 * What it holds since 3534g: the identity's registration id, and nothing else.
 * The registration id is what the MLS group state of every house is keyed by
 * (`${spaceId}::${registrationId}`), and it travels in the own bundle
 * (key-manager.ts) — losing it makes every MLS record unfindable, which is why
 * the database is mirrored into the shell's file store (`idb-mirror.ts`).
 *
 * Until 3534g it was the libsignal store as well: the identity key pair,
 * pre-keys, signed pre-keys, sessions and the trust store of the Signal port.
 * The port is gone (Olm, `src/app/lib/olm`, is the only 1:1 session), and so
 * are they — the database's version 2 drops those four stores and the key
 * pair once ({@link openDb}), and a key pair that comes back from an older
 * mirror file is dropped at load ({@link SignalStore.loadFromStorage}). The
 * name stayed: the database name is what the mirror, the handover and the
 * identity sweep know it by.
 */

import { notifyIdbMirror } from '@/app/lib/native/idb-mirror';
import { SIGNAL_STORE_DB, SIGNAL_STORE_VERSION, signalDbName } from './identity-scope';

const IDENTITY = 'identity';
const REGISTRATION_ID = 'registrationId';

/** 3534g: what version 1 held besides the registration id — dropped by the upgrade. */
export const SIGNAL_PORT_STORES = ['prekeys', 'signedprekeys', 'sessions', 'identitykeys'] as const;
/** 3534g: the Signal identity key pair's entry in the `identity` store — dropped too. */
export const SIGNAL_PORT_KEY_PAIR = 'identityKeyPair';

// 3425bh: one connection per database instead of one per access. It closes
// and is forgotten on `versionchange`, so deleting the database (identity
// sweep, account deletion) is not held up by it.
const dbPromises = new Map<string, Promise<IDBDatabase>>();

function openDb(dbName: string): Promise<IDBDatabase> {
  const open = dbPromises.get(dbName);
  if (open) return open;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, SIGNAL_STORE_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDENTITY)) db.createObjectStore(IDENTITY);
      // 3534g: the one-time sweep of the Signal port — its stores go, and
      // with them every session and pre-key; the key pair beside the
      // registration id goes as well.
      for (const name of SIGNAL_PORT_STORES) if (db.objectStoreNames.contains(name)) db.deleteObjectStore(name);
      req.transaction?.objectStore(IDENTITY).delete(SIGNAL_PORT_KEY_PAIR);
    };
    req.onsuccess = () => {
      const db = req.result;
      const forget = () => { if (dbPromises.get(dbName) === p) dbPromises.delete(dbName); };
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget; // closed by the browser (storage cleared, disk error)
      // The upgrade above changed the database: the mirror follows (browser: no-op).
      notifyIdbMirror(dbName);
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  dbPromises.set(dbName, p);
  p.catch(() => { if (dbPromises.get(dbName) === p) dbPromises.delete(dbName); });
  return p;
}

function identityGet<T>(dbName: string, key: string): Promise<T | undefined> {
  return openDb(dbName).then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(IDENTITY, 'readonly');
        const req = tx.objectStore(IDENTITY).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error);
      }),
  );
}

function identityWrite(dbName: string, write: (os: IDBObjectStore) => void): Promise<void> {
  return openDb(dbName).then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(IDENTITY, 'readwrite');
        write(tx.objectStore(IDENTITY));
        tx.oncomplete = () => { notifyIdbMirror(dbName); resolve(); };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('identity write aborted'));
      }),
  );
}

/**
 * The identity store of one identity.
 *
 *   const store = new SignalStore(identityId);
 *   if (!(await store.loadFromStorage())) await store.init(newRegistrationId());
 *
 * 3277: one store per identity (`identity-scope.ts`) — `null` is the main
 * identity's `aregoland-signal`, any other id its own database. Two
 * identities never share a registration id.
 */
export class SignalStore {
  private localRegistrationId: number | undefined;
  private readonly dbName: string;

  constructor(readonly identityId: string | null = null) {
    this.dbName = signalDbName(SIGNAL_STORE_DB, identityId);
  }

  /** Writes a new identity's registration id. */
  async init(registrationId: number): Promise<void> {
    this.localRegistrationId = registrationId;
    await identityWrite(this.dbName, (os) => os.put(registrationId, REGISTRATION_ID));
  }

  /**
   * Loads the stored identity; `false` when there is none. 3534g: a Signal
   * key pair still beside it (a mirror file from before the sweep was
   * restored into the version-2 database) is dropped here.
   */
  async loadFromStorage(): Promise<boolean> {
    const regId = await identityGet<number>(this.dbName, REGISTRATION_ID);
    if ((await identityGet<unknown>(this.dbName, SIGNAL_PORT_KEY_PAIR)) !== undefined) {
      await identityWrite(this.dbName, (os) => os.delete(SIGNAL_PORT_KEY_PAIR)).catch(() => {});
    }
    if (regId == null) return false;
    this.localRegistrationId = regId;
    return true;
  }

  async getLocalRegistrationId(): Promise<number | undefined> {
    return this.localRegistrationId;
  }
}

/**
 * A new registration id — the range libsignal's `generateRegistrationId` drew
 * from (1..16380), so an id made now looks like every id made before.
 */
export function newRegistrationId(): number {
  const n = new Uint16Array(1);
  crypto.getRandomValues(n);
  return (n[0] & 0x3fff) % 16380 + 1;
}
