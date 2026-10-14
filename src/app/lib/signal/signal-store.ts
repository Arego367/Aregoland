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

function openDb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name);
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet<T>(dbName: string, storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return openDb(dbName).then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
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
    await idbPut(this.dbName, STORES.identityKeys, encodedAddress, publicKey);
    // 2943 (C4): a first-use grant is single use — spent by the save it allowed.
    this.firstUse.delete(addressNameOf(encodedAddress));
    // true = Identity hat sich geändert (Key Change)
    return existing != null && !arrayBuffersEqual(existing, publicKey);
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
    await idbPut(this.dbName, STORES.sessions, encodedAddress, record);
  }

  /**
   * 2943 (G MED 8): drops the session record(s) of a peer whose identity was
   * re-anchored — a record of the dead identity must not be loaded again.
   */
  async removeSession(name: string): Promise<void> {
    const peer = addressNameOf(name);
    if (!peer) return;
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
