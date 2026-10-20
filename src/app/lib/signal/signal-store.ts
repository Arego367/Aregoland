/**
 * Signal Protocol Store — IndexedDB-basierte StorageType-Implementierung
 *
 * Persistiert alle Signal-Schlüssel und Sessions in IndexedDB:
 *  - identity: eigenes IdentityKeyPair + RegistrationId
 *  - prekeys: One-Time PreKeys
 *  - signedprekeys: Signed PreKeys
 *  - sessions: Session-Records pro Remote-Adresse
 *  - identitykeys: Remote Identity Keys (Trust-Store)
 */

import type {
  StorageType,
  KeyPairType,
  SessionRecordType,
} from '@privacyresearch/libsignal-protocol-typescript';
import { Direction } from '@privacyresearch/libsignal-protocol-typescript';
import { notifyIdbMirror } from '@/app/lib/native/idb-mirror';
import { getLearnedBundle } from './peer-bundle-store';
import { SIGNAL_STORE_DB, signalDbName } from './identity-scope';

const DB_VERSION = 1;

const STORES = {
  identity: 'identity',
  prekeys: 'prekeys',
  signedPrekeys: 'signedprekeys',
  sessions: 'sessions',
  identityKeys: 'identitykeys',
} as const;

// 3425bh: one connection per database instead of one per access. Every
// get/put opened its own and never closed it — six to eight per Signal message.
// Measured in the Linux app's WebKitGTK: 20.8 ms per decrypt, 2.1 ms of it
// libsignal itself, the rest this store; the opens alone were a quarter of it
// (a 20 MB file is ~1,900 messages). As in the other stores (file-chunk-store,
// chat-media): it closes and is forgotten on `versionchange`, so deleting the
// database (identity sweep, account deletion) is not held up by it.
const dbPromises = new Map<string, Promise<IDBDatabase>>();

// 3425bh: the two stores read on every message — the peer's identity key
// (twice: libsignal's trust check and its save) and the session record — are
// kept in memory, write-through: every write here lands in IndexedDB first and
// then in the cache, a read is answered from it once the value (or its absence)
// is known. Coherent because only this module writes these stores and only one
// app runs per profile (`app-instance.ts`); the boot restore of the mirror runs
// before (`main.tsx`). Forgotten with the connection (`versionchange` — the
// database is being deleted —, or closed by the browser).
const CACHED_STORES: ReadonlySet<string> = new Set([STORES.identityKeys, STORES.sessions]);
const ABSENT = Symbol('absent');
const valueCache = new Map<string, Map<string, unknown>>();

function cacheOf(dbName: string, storeName: string, key: IDBValidKey): { map: Map<string, unknown>; k: string } | null {
  if (!CACHED_STORES.has(storeName) || typeof key !== 'string') return null;
  let map = valueCache.get(dbName);
  if (!map) { map = new Map(); valueCache.set(dbName, map); }
  return { map, k: `${storeName}\u0000${key}` };
}

// 3425bh (2): session writes that come from a DECRYPT are collected and
// written together, at most SESSION_FLUSH_MS later, in one transaction. WebKitGTK
// syncs the disk on every committed write transaction (measured: one sync per
// commit, `relaxed` does not skip it), and a file is a Signal message per 10.5 KB
// chunk — on a VM disk the sync per message was most of the receive time.
// Safe because of WHEN it is written: every encrypt flushes everything durably
// before its frame can leave (`flushSessions` in session-manager.ts), and a
// receipt is such an encrypted frame — so no ciphertext and no receipt ever goes
// out on a state that is not on disk. What a crash can lose is the state of
// messages decrypted in the last moment and not yet acknowledged; their sender
// resends them, and the older state reads them again (a later message counter
// is derived forward). Reads always see the newest state (the cache above).
const SESSION_FLUSH_MS = 200;
const pendingSessions = new Map<string, Map<string, SessionRecordType>>();
const flushTimers = new Map<string, ReturnType<typeof setTimeout>>();
const flushChains = new Map<string, Promise<void>>();

function deferSessionWrite(dbName: string, address: string, record: SessionRecordType): void {
  const cached = cacheOf(dbName, STORES.sessions, address);
  if (cached) cached.map.set(cached.k, record);
  let pending = pendingSessions.get(dbName);
  if (!pending) { pending = new Map(); pendingSessions.set(dbName, pending); }
  pending.set(address, record);
  if (!flushTimers.has(dbName)) {
    flushTimers.set(dbName, setTimeout(() => {
      flushTimers.delete(dbName);
      flushSessionWrites(dbName).catch(() => { /* kept pending, retried by the next write or flush */ });
    }, SESSION_FLUSH_MS));
  }
}

function dropPendingSessions(dbName: string, address?: string): void {
  if (address === undefined) {
    pendingSessions.delete(dbName);
    const timer = flushTimers.get(dbName);
    if (timer) clearTimeout(timer);
    flushTimers.delete(dbName);
    return;
  }
  pendingSessions.get(dbName)?.delete(address);
}

/** Everything collected for `dbName` on disk; resolves when the transaction committed. */
function flushSessionWrites(dbName: string): Promise<void> {
  const run = async (): Promise<void> => {
    const batch = pendingSessions.get(dbName);
    if (!batch || batch.size === 0) return;
    pendingSessions.delete(dbName);
    const timer = flushTimers.get(dbName);
    if (timer) { clearTimeout(timer); flushTimers.delete(dbName); }
    try {
      const db = await openDb(dbName);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORES.sessions, 'readwrite');
        const os = tx.objectStore(STORES.sessions);
        for (const [address, record] of batch) os.put(record, address);
        tx.oncomplete = () => { notifyIdbMirror(dbName); resolve(); };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('signal session write aborted'));
      });
    } catch (err) {
      // Not written: back into the queue unless a newer state came meanwhile.
      let pending = pendingSessions.get(dbName);
      if (!pending) { pending = new Map(); pendingSessions.set(dbName, pending); }
      for (const [address, record] of batch) if (!pending.has(address)) pending.set(address, record);
      throw err;
    }
  };
  const next = (flushChains.get(dbName) ?? Promise.resolve()).catch(() => {}).then(run);
  flushChains.set(dbName, next);
  void next.finally(() => { if (flushChains.get(dbName) === next) flushChains.delete(dbName); }).catch(() => {});
  return next;
}

// The page going away: write what is collected (best effort — a write not
// finished then is a crash in the sense above).
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const flushAll = () => { for (const dbName of [...pendingSessions.keys()]) flushSessionWrites(dbName).catch(() => {}); };
  window.addEventListener('pagehide', flushAll);
  window.addEventListener('visibilitychange', () => { if (typeof document !== 'undefined' && document.visibilityState === 'hidden') flushAll(); });
}

function openDb(dbName: string): Promise<IDBDatabase> {
  const open = dbPromises.get(dbName);
  if (open) return open;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name);
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // The database is going (deleted) or gone: nothing collected may bring it back.
      const forget = () => { if (dbPromises.get(dbName) === p) dbPromises.delete(dbName); valueCache.delete(dbName); dropPendingSessions(dbName); };
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget; // closed by the browser (storage cleared, disk error)
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  dbPromises.set(dbName, p);
  p.catch(() => { if (dbPromises.get(dbName) === p) dbPromises.delete(dbName); });
  return p;
}

function idbGet<T>(dbName: string, storeName: string, key: IDBValidKey): Promise<T | undefined> {
  const cached = cacheOf(dbName, storeName, key);
  if (cached?.map.has(cached.k)) {
    const v = cached.map.get(cached.k);
    return Promise.resolve(v === ABSENT ? undefined : (v as T));
  }
  return openDb(dbName).then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => {
          // A write queued behind this read already set the cache — keep it.
          if (cached && !cached.map.has(cached.k)) cached.map.set(cached.k, req.result === undefined ? ABSENT : req.result);
          resolve(req.result as T | undefined);
        };
        req.onerror = () => reject(req.error);
      })
  );
}

function idbPut(dbName: string, storeName: string, key: IDBValidKey, value: unknown): Promise<void> {
  return openDb(dbName).then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(value, key);
        tx.oncomplete = () => {
          const cached = cacheOf(dbName, storeName, key);
          if (cached) cached.map.set(cached.k, value);
          // Speicher-Umbau: Krypto-Bestand in die native Ablage spiegeln
          // (Browser: No-Op) — Signal-Verlust risse auch MLS mit (regId).
          notifyIdbMirror(dbName);
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      })
  );
}

function idbDelete(dbName: string, storeName: string, key: IDBValidKey): Promise<void> {
  return openDb(dbName).then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => {
          const cached = cacheOf(dbName, storeName, key);
          if (cached) cached.map.set(cached.k, ABSENT);
          notifyIdbMirror(dbName); // Spiegel nachziehen (Browser: No-Op)
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      })
  );
}

/**
 * IndexedDB-backed Signal Protocol Store.
 *
 * Verwendung:
 *   const store = new SignalStore(identityId);
 *   await store.init(identityKeyPair, registrationId);
 *
 * 3277: one store per identity (`identity-scope.ts`) — `null` is the main
 * identity's `aregoland-signal`, any other id its own database. Two identities
 * never share a key pair, a registration id, a session or a trusted key.
 */
export class SignalStore implements StorageType {
  private identityKeyPair: KeyPairType | undefined;
  private localRegistrationId: number | undefined;
  private readonly dbName: string;

  constructor(readonly identityId: string | null = null) {
    this.dbName = signalDbName(SIGNAL_STORE_DB, identityId);
  }

  /**
   * Initialisiert den Store mit einem bestehenden oder neuen IdentityKeyPair.
   * 2943: key pair and registration id go in ONE transaction — two separate
   * puts could leave a torn identity (pair of one run, id of another).
   */
  async init(keyPair: KeyPairType, registrationId: number): Promise<void> {
    this.identityKeyPair = keyPair;
    this.localRegistrationId = registrationId;
    const db = await openDb(this.dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORES.identity, 'readwrite');
      const os = tx.objectStore(STORES.identity);
      os.put(keyPair, 'identityKeyPair');
      os.put(registrationId, 'registrationId');
      tx.oncomplete = () => {
        notifyIdbMirror(this.dbName);
        resolve();
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('signal identity write aborted'));
    });
  }

  /** Lädt gespeicherte Identität aus IndexedDB (falls vorhanden) */
  async loadFromStorage(): Promise<boolean> {
    const keyPair = await idbGet<KeyPairType>(this.dbName, STORES.identity, 'identityKeyPair');
    const regId = await idbGet<number>(this.dbName, STORES.identity, 'registrationId');
    if (keyPair && regId != null) {
      this.identityKeyPair = keyPair;
      this.localRegistrationId = regId;
      return true;
    }
    return false;
  }

  // --- StorageType Interface ---

  async getIdentityKeyPair(): Promise<KeyPairType | undefined> {
    return this.identityKeyPair;
  }

  async getLocalRegistrationId(): Promise<number | undefined> {
    return this.localRegistrationId;
  }

  /**
   * 2943: no more blind Trust on First Use. libsignal asks with the bare
   * name (`deviceId`) but saves under the encoded address (`deviceId.1`), so the
   * old lookup never found anything and EVERY key was trusted — a forged
   * PreKey message under any sender id planted the attacker's identity. Now
   * the key must match the account-signed bundle learned for that id
   * (`verifyPeerBundle`); without a bundle, only an already stored key counts.
   * A peer that re-keyed (wiped IDB, same account) is re-anchored as soon as
   * its new bundle passes `verifyPeerBundle`.
   */
  async isTrustedIdentity(
    identifier: string,
    identityKey: ArrayBuffer,
    _direction: Direction
  ): Promise<boolean> {
    return this.trusts(identifier, identityKey);
  }

  async saveIdentity(
    encodedAddress: string,
    publicKey: ArrayBuffer
  ): Promise<boolean> {
    // processV3 (PreKey receive) does not await isTrustedIdentity, so the
    // binding has to hold HERE: an unbound key is never saved and the session
    // that would carry it is not stored either (the decrypt throws).
    if (!(await this.trusts(encodedAddress, publicKey))) {
      throw new Error('Identity key not bound to the sender id');
    }
    const existing = await idbGet<ArrayBuffer>(this.dbName, STORES.identityKeys, encodedAddress);
    // 3425bh: libsignal saves the identity on EVERY encrypt and decrypt; the
    // same key written again was a readwrite transaction per message for
    // nothing (measured 6–9.5 ms of each in WebKitGTK). Written only when new
    // or changed.
    const unchanged = existing != null && arrayBuffersEqual(existing, publicKey);
    if (!unchanged) await idbPut(this.dbName, STORES.identityKeys, encodedAddress, publicKey);
    // 2943 (C4): a first-use grant is single use — spent by the save it allowed.
    this.firstUse.delete(addressNameOf(encodedAddress));
    // true = Identity hat sich geändert (Key Change)
    return existing != null && !unchanged;
  }

  private async trusts(addressOrName: string, identityKey: ArrayBuffer): Promise<boolean> {
    const name = addressNameOf(addressOrName);
    let bundleKey: string | null = null;
    try {
      bundleKey = (await getLearnedBundle(name))?.signalIdentityKey ?? null;
    } catch { bundleKey = null; }
    const stored =
      (await idbGet<ArrayBuffer>(this.dbName, STORES.identityKeys, `${name}.1`)) ??
      (await idbGet<ArrayBuffer>(this.dbName, STORES.identityKeys, name)) ??
      null;
    return decideIdentityTrust(identityKey, bundleKey, stored, firstUseAdmits(this.firstUse, addressOrName));
  }

  /**
   * 2943: names for which a first, unbound key may be taken — set ONLY by the
   * live P2P path for the pair-room peer whose bundle is unknown (account that
   * could not sign one). The inbox paths never set it, so a forged PreKey
   * message with a claimed sender id cannot plant a key there.
   */
  // 2943 (C4): no longer a store-wide flag that stays up forever: a grant
  // names ONE peer, admits only that peer's own address (`name` / `name.1`,
  // never another device number under it), expires after FIRST_USE_TTL_MS and
  // is spent by the save it allowed (saveIdentity).
  private firstUse: FirstUseGrants = new Map();

  allowFirstUseFor(name: string): void {
    const peer = addressNameOf(name);
    if (!peer) return;
    pruneFirstUse(this.firstUse);
    this.firstUse.set(peer, Date.now() + FIRST_USE_TTL_MS);
  }

  async loadPreKey(keyId: string | number): Promise<KeyPairType | undefined> {
    return idbGet<KeyPairType>(this.dbName, STORES.prekeys, String(keyId));
  }

  async storePreKey(keyId: number | string, keyPair: KeyPairType): Promise<void> {
    await idbPut(this.dbName, STORES.prekeys, String(keyId), keyPair);
  }

  async removePreKey(keyId: number | string): Promise<void> {
    await idbDelete(this.dbName, STORES.prekeys, String(keyId));
  }

  async loadSignedPreKey(keyId: number | string): Promise<KeyPairType | undefined> {
    return idbGet<KeyPairType>(this.dbName, STORES.signedPrekeys, String(keyId));
  }

  async storeSignedPreKey(keyId: number | string, keyPair: KeyPairType): Promise<void> {
    await idbPut(this.dbName, STORES.signedPrekeys, String(keyId), keyPair);
  }

  async removeSignedPreKey(keyId: number | string): Promise<void> {
    await idbDelete(this.dbName, STORES.signedPrekeys, String(keyId));
  }

  async loadSession(encodedAddress: string): Promise<SessionRecordType | undefined> {
    return idbGet<SessionRecordType>(this.dbName, STORES.sessions, encodedAddress);
  }

  async storeSession(encodedAddress: string, record: SessionRecordType): Promise<void> {
    // 3425bh (2): collected, see `deferSessionWrite`; an encrypt flushes it.
    deferSessionWrite(this.dbName, encodedAddress, record);
  }

  /**
   * 3425bh (2): every collected session state of this store on disk. Called
   * after each encrypt, before its frame can leave (session-manager.ts).
   */
  flushSessions(): Promise<void> {
    return flushSessionWrites(this.dbName);
  }

  /**
   * 2943 (G MED 8): drops the session record(s) of a peer whose identity was
   * re-anchored — a record of the dead identity must not be loaded again.
   */
  async removeSession(name: string): Promise<void> {
    const peer = addressNameOf(name);
    if (!peer) return;
    // A collected state of the dead identity must not be written after the delete.
    dropPendingSessions(this.dbName, `${peer}.1`);
    dropPendingSessions(this.dbName, peer);
    await idbDelete(this.dbName, STORES.sessions, `${peer}.1`);
    await idbDelete(this.dbName, STORES.sessions, peer);
  }
}

/** 2943 (C4): name → expiry (ms) of a first-use grant. */
export type FirstUseGrants = Map<string, number>;

/** 2943 (C4): how long a first-use grant for a live pair-room peer stands. */
export const FIRST_USE_TTL_MS = 30_000;

function pruneFirstUse(grants: FirstUseGrants, now = Date.now()): void {
  for (const [k, until] of grants) if (until <= now) grants.delete(k);
}

/**
 * 2943 (C4): does a first-use grant cover THIS address? Only the granted
 * peer's bare name or its device-1 address (the only device id this app uses),
 * and only while the grant has not expired. Pure, for the smoke test.
 */
export function firstUseAdmits(grants: FirstUseGrants, addressOrName: string, now = Date.now()): boolean {
  const dot = addressOrName.lastIndexOf('.');
  const suffix = dot > 0 ? addressOrName.slice(dot + 1) : '';
  if (/^\d+$/.test(suffix) && suffix !== '1') return false;
  const name = addressNameOf(addressOrName);
  const until = grants.get(name);
  if (until === undefined) return false;
  if (until <= now) { grants.delete(name); return false; }
  return true;
}

/** `deviceId.1` → `deviceId` (libsignal's encoded address); a bare name stays. */
function addressNameOf(addressOrName: string): string {
  const dot = addressOrName.lastIndexOf('.');
  return dot > 0 && /^\d+$/.test(addressOrName.slice(dot + 1)) ? addressOrName.slice(0, dot) : addressOrName;
}

function base64OfBuffer(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/**
 * 2943 — the trust rule, pure for the smoke test:
 *  - a learned, account-verified bundle exists → trusted iff the key IS its
 *    `signalIdentityKey` (this also re-anchors a re-keyed peer);
 *  - no bundle, a stored key exists → trusted iff equal (sessions from before);
 *  - neither → only if the live P2P path allowed a first use for that peer;
 *    otherwise not trusted (no blind first use: the inbox id is unauthenticated).
 */
export function decideIdentityTrust(
  identityKey: ArrayBuffer,
  bundleKeyB64: string | null,
  stored: ArrayBuffer | null,
  firstUseAllowed = false,
): boolean {
  if (bundleKeyB64) return base64OfBuffer(identityKey) === bundleKeyB64;
  if (stored) return arrayBuffersEqual(stored, identityKey);
  return firstUseAllowed;
}

function arrayBuffersEqual(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const va = new Uint8Array(a);
  const vb = new Uint8Array(b);
  for (let i = 0; i < va.length; i++) {
    if (va[i] !== vb[i]) return false;
  }
  return true;
}
