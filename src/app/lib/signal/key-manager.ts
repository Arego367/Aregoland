/**
 * Signal Key Manager — Client-seitige Key-Verwaltung
 *
 * Verwaltet den lokalen Key-Lifecycle für den X3DH-Erstkontakt:
 *  - Identity-Key-Pair (Curve25519, via libsignal)
 *  - Signed Pre-Key (Rotation alle 7 Tage)
 *
 * 379e: Der Server hält keinen öffentlichen Schlüssel-Vorrat mehr. Es gibt kein
 * `/prekeys`-Upload/Fetch/Replenish/Delete mehr und keinen One-Time-Pre-Key-Pool.
 * Stattdessen baut der Key-Manager EIN signiertes, veröffentlichbares Bundle
 * (`LocalSignalBundle`), das beim Verbinden direkt P2P im id-Handshake an die
 * Gegenseite geht (signiert mit dem Konto-Schlüssel = self-zertifizierend gegen
 * die Geräte-ID). Der Erstkontakt nutzt eine Signed-Pre-Key-only-X3DH (kein
 * One-Time-Pre-Key); die laufende Forward Secrecy liefert der Double Ratchet
 * (und die ephemere ECDH-Schicht des DataChannels).
 *
 * Bestehende ECDSA P-256 Keys (Konto-Identität) bleiben für die Arego-ID. Neue
 * Curve25519 Identity-Keys für libsignal laufen parallel.
 */

import { KeyHelper } from '@privacyresearch/libsignal-protocol-typescript';
import type { KeyPairType, SignedPreKeyPairType } from '@privacyresearch/libsignal-protocol-typescript';
import type { SignalStore } from './signal-store';
import { signData, type SigningKey } from '@/app/auth/crypto';
import { SIGNAL_META_DB, signalDbName } from './identity-scope';
import { identityFor } from '@/app/lib/identities/resolver';

// Exportiert, damit Tests den Wert direkt prüfen können (statt den Quelltext per
// Suchmuster zu lesen); die Spec dazu fiel im Schnitt 2870a69d.
export const SIGNED_PRE_KEY_ROTATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 Tage

/** Base64-Encoding eines ArrayBuffer */
function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const CHUNK = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(binary);
}

/**
 * Veröffentlichbares Signal-Bundle für den Live-P2P-Erstkontakt (379e).
 * Wird im id-Handshake über den (bereits ECDH-verschlüsselten) DataChannel
 * übertragen. `accountSig` bindet den libsignal-Identity-Key an die Konto-ID:
 * der Empfänger prüft (a) Fingerabdruck(publicKeyJwk) === deviceId und
 * (b) accountSig gegen publicKeyJwk — damit ist das Bundle so stark
 * authentifiziert wie früher der server-signierte Upload, nur ohne Server.
 */
export interface LocalSignalBundle {
  v: 1;
  /** Arego-ID (= Fingerabdruck des Konto-Schlüssels, self-zertifizierend). */
  deviceId: string;
  /** Base64 der libsignal IdentityKey (Curve25519 public key). */
  signalIdentityKey: string;
  registrationId: number;
  signedPreKeyId: number;
  /** Base64 des Signed-Pre-Key-Public-Keys. */
  signedPreKey: string;
  /** Base64 der libsignal-Signatur über den Signed-Pre-Key. */
  signedPreKeySignature: string;
  /** Konto-Signatur (signData) über `canonicalBundleString(...)`. */
  accountSig: string;
  /**
   * 3534d: the Olm keys of the same identity (vodozemac, `src/app/lib/olm`).
   * A part of its own with its own account signature, because `accountSig`
   * must stay what an older device checks (`canonicalBundleString` reads only
   * the v1 fields) — an older device keeps the bundle and ignores this part.
   * Missing on a bundle of an older device, or where the WebAssembly module
   * could not load; then only the Signal port talks to it.
   */
  olm?: OlmBundlePart;
}

export interface OlmBundlePart {
  /** Curve25519 identity key of the Olm account (vodozemac base64). */
  identityKey: string;
  /** The current fallback key — a session opens on it (no one-time keys, 379e). */
  fallbackKey: string;
  /** Konto-Signatur (signData) über `canonicalOlmBundleString(...)`. */
  sig: string;
}

/** Kanonischer String, der von `accountSig` signiert/geprüft wird. */
export function canonicalBundleString(b: Omit<LocalSignalBundle, 'accountSig'>): string {
  return [
    b.deviceId,
    'signal-bundle:v1',
    b.signalIdentityKey,
    String(b.registrationId),
    String(b.signedPreKeyId),
    b.signedPreKey,
    b.signedPreKeySignature,
  ].join(':');
}

/**
 * 3534d: what `olm.sig` signs — the Olm keys bound to the device id AND to the
 * Signal identity and registration id of the same bundle, so an Olm part
 * cannot be moved onto another bundle of the same account.
 */
export function canonicalOlmBundleString(b: Pick<LocalSignalBundle, 'deviceId' | 'signalIdentityKey' | 'registrationId'>, olm: Omit<OlmBundlePart, 'sig'>): string {
  return [
    b.deviceId,
    'olm-bundle:v1',
    b.signalIdentityKey,
    String(b.registrationId),
    olm.identityKey,
    olm.fallbackKey,
  ].join(':');
}

/** Metadata für Key-Rotation + gecachtes Bundle im IndexedDB */
interface KeyManagerMeta {
  signedPreKeyId: number;
  signedPreKeyCreatedAt: number;
  /** Gecachtes, signiertes Bundle (379e) — über Neustarts hinweg, bis Rotation. */
  bundle?: LocalSignalBundle;
  /** 2943 (G LOW 10): signed pre-key ids up to here are already deleted. */
  signedPreKeyPrunedTo?: number;
}

/**
 * 2943 (G LOW 10): how many signed pre-keys stay after a rotation. A peer may
 * still hold an older published bundle and open a session with it (its first
 * PreKey message names the id); four weekly rotations cover that comfortably.
 */
const SIGNED_PRE_KEYS_KEPT = 4;
/** Upper bound of deletes per start, so a long backlog never stalls the boot. */
const SIGNED_PRE_KEY_PRUNE_BATCH = 200;

/**
 * The memoised identity's „new" is acted on by the first run only (see
 * initializeKeyManager). 3277: per identity — the first run of profile B must
 * not count as taken because profile A already ran.
 */
const newIdentityTaken = new Set<string>();

const META_DB_VERSION = 1;

/** 3277: the meta belongs to the identity whose store it rotates (`identity-scope.ts`). */
function openMetaDb(identityId: string | null): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(signalDbName(SIGNAL_META_DB, identityId), META_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getMeta(identityId: string | null): Promise<KeyManagerMeta> {
  const db = await openMetaDb(identityId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readonly');
    const req = tx.objectStore('meta').get('keyManagerMeta');
    req.onsuccess = () => resolve(req.result ?? {
      signedPreKeyId: 0,
      signedPreKeyCreatedAt: 0,
    });
    req.onerror = () => reject(req.error);
  });
}

async function saveMeta(identityId: string | null, meta: KeyManagerMeta): Promise<void> {
  const db = await openMetaDb(identityId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(meta, 'keyManagerMeta');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function pruneSignedPreKeys(store: SignalStore, meta: KeyManagerMeta): Promise<void> {
  const upTo = meta.signedPreKeyId - SIGNED_PRE_KEYS_KEPT;
  let from = (meta.signedPreKeyPrunedTo ?? 0) + 1;
  if (upTo < from) return;
  const stop = Math.min(upTo, from + SIGNED_PRE_KEY_PRUNE_BATCH - 1);
  try {
    for (; from <= stop; from++) await store.removeSignedPreKey(from);
    meta.signedPreKeyPrunedTo = stop;
  } catch (err) {
    // Best effort: what is left gets another go at the next rotation.
    meta.signedPreKeyPrunedTo = from - 1;
    console.warn('[Signal] Alte Signed-Pre-Keys nicht gelöscht:', err);
  }
}

export interface KeyManagerResult {
  store: SignalStore;
  identityKeyPair: KeyPairType;
  registrationId: number;
  isNewIdentity: boolean;
  /** Veröffentlichbares Bundle für den id-Handshake (379e). `null`, wenn der
   *  Konto-Schlüssel gerade nicht still signieren kann (z.B. WebAuthn ohne
   *  Nutzer-Geste) — dann läuft der Erstkontakt über die ECDH-Schicht. */
  bundle: LocalSignalBundle | null;
}

/**
 * Initialisiert den Key-Manager:
 * - Lädt oder generiert Identity-Key-Pair
 * - Prüft Signed-Pre-Key-Rotation
 * - Baut/lädt das signierte Live-Bundle (379e)
 *
 * @param deviceId - Die Arego-ID des Nutzers
 * @param signingKey - Konto-Signatur-Backend (Software-JWK, Android-Keystore oder WebAuthn)
 * @param identityId - 3277: whose Signal store (`identity-scope.ts`); default the page's own
 */
export async function initializeKeyManager(
  deviceId: string,
  signingKey: SigningKey,
  identityId: string | null = identityFor(),
): Promise<KeyManagerResult> {
  // 1. Identity laden oder generieren — 2943 (G MED 4): through the ONE
  // memoised `initializeSignal`, never a second store of its own. On a fresh
  // device two parallel generators each wrote their own identity; the bundle
  // could then carry a key the sessions do not use.
  const { initializeSignal } = await import('./index');
  const identity = await initializeSignal(identityId);
  const store = identity.store;
  const identityKeyPair: KeyPairType = identity.identityKeyPair;
  const registrationId: number = identity.registrationId;
  // The memoised identity says „new" for the whole session; only the first
  // key-manager run of the session may act on it (a second run — after a
  // linking that changed the device id, or a re-init — loads the same store).
  // 3277: „the same store" is the same IDENTITY's store; another identity
  // (a separated profile) has its own key pair and its own meta.
  const takenKey = identityId ?? '';
  const isNewIdentity = identity.isNewIdentity === true && !newIdentityTaken.has(takenKey);
  newIdentityTaken.add(takenKey);

  const meta = await getMeta(identityId);

  // 2. Signed Pre-Key: rotieren wenn nötig, keiner existiert, oder das gecachte
  // Bundle fehlt/unvollständig ist (z.B. Upgrade von einer Alt-Meta vor 379e —
  // dort wurde die Signed-Pre-Key-Signatur nie persistiert und lässt sich nicht
  // rekonstruieren). Eine NEUE Identität MUSS immer frisch generieren (der alte
  // Signed-Pre-Key wäre mit dem alten Identity-Key signiert und sein privater
  // Teil liegt nach einem Store-Reset nicht mehr vor).
  const now = Date.now();
  // 2958in: the bundle is also bound to the device id it was signed for. Linking
  // this device to an existing account (`addThisDeviceToEudi`) gives it a NEW
  // identity after the Signal store already exists; a bundle cached under the
  // onboarding id (and signed by that id's key) fails every peer's
  // `verifyPeerBundle`, no X3DH comes up, and the line stays fail-closed both ways.
  // 3534d: the Olm keys of this identity, beside the Signal ones. Optional: a
  // browser that cannot load the module (offline at first use, no WebAssembly)
  // still gets its Signal bundle; the next start tries again.
  let olmKeys: { identityKey: string; fallbackKey: string; fallbackCreatedAt: number } | null = null;
  try {
    const { olmPublicKeys } = await import('@/app/lib/olm/sessions');
    olmKeys = await olmPublicKeys(identityId);
  } catch (err) {
    console.warn('[Olm] Konto nicht geladen (Bündel ohne Olm-Teil):', err);
  }
  const cachedBundleUsable =
    !!meta.bundle &&
    meta.bundle.deviceId === deviceId &&
    meta.bundle.signalIdentityKey === arrayBufferToBase64(identityKeyPair.pubKey) &&
    meta.bundle.registrationId === registrationId &&
    // 3534d: a cached bundle without the Olm part (from before, or from a start
    // without the module) is made again once the account is there.
    (!olmKeys || (meta.bundle.olm?.identityKey === olmKeys.identityKey && meta.bundle.olm?.fallbackKey === olmKeys.fallbackKey));
  const needsRotation =
    isNewIdentity ||
    meta.signedPreKeyId === 0 ||
    (now - meta.signedPreKeyCreatedAt) > SIGNED_PRE_KEY_ROTATION_MS ||
    !cachedBundleUsable;

  let bundle: LocalSignalBundle | null = cachedBundleUsable ? meta.bundle! : null;

  if (needsRotation) {
    meta.signedPreKeyId += 1;
    const signedPreKey: SignedPreKeyPairType = await KeyHelper.generateSignedPreKey(
      identityKeyPair,
      meta.signedPreKeyId,
    );
    await store.storeSignedPreKey(meta.signedPreKeyId, signedPreKey.keyPair);
    meta.signedPreKeyCreatedAt = now;

    const unsigned: Omit<LocalSignalBundle, 'accountSig'> = {
      v: 1,
      deviceId,
      signalIdentityKey: arrayBufferToBase64(identityKeyPair.pubKey),
      registrationId,
      signedPreKeyId: meta.signedPreKeyId,
      signedPreKey: arrayBufferToBase64(signedPreKey.keyPair.pubKey),
      signedPreKeySignature: arrayBufferToBase64(signedPreKey.signature),
    };
    // 3534d: the Olm fallback key rotates with the signed pre-key (weekly);
    // a fresh account (made above, `olmPublicKeys`) already has its first one.
    // vodozemac keeps the previous key, so a peer on last week's bundle still
    // gets through; one older than that needs a fresh bundle (OlmStaleKeyError).
    if (olmKeys && (now - olmKeys.fallbackCreatedAt) > SIGNED_PRE_KEY_ROTATION_MS) {
      try {
        const { rotateOlmFallbackKey } = await import('@/app/lib/olm/sessions');
        olmKeys = { ...olmKeys, fallbackKey: await rotateOlmFallbackKey(identityId), fallbackCreatedAt: now };
      } catch (err) {
        console.warn('[Olm] Fallback-Schlüssel nicht erneuert:', err);
      }
    }
    // Konto-Signatur über das Bundle. Bei WebAuthn ohne Nutzer-Geste kann das
    // fehlschlagen — dann kein signiertes Bundle (Erstkontakt läuft über ECDH);
    // der nächste App-Start versucht es erneut.
    try {
      const accountSig = await signData(signingKey, canonicalBundleString(unsigned));
      let olm: OlmBundlePart | undefined;
      if (olmKeys) {
        const part = { identityKey: olmKeys.identityKey, fallbackKey: olmKeys.fallbackKey };
        olm = { ...part, sig: await signData(signingKey, canonicalOlmBundleString(unsigned, part)) };
      }
      bundle = { ...unsigned, accountSig, ...(olm ? { olm } : {}) };
      meta.bundle = bundle;
      // 2943 (G LOW 10): old signed pre-keys were never deleted. Prune only
      // after a NEW bundle went out — when signing fails, the last published
      // bundle (an older id) is still what peers use, so nothing is dropped.
      await pruneSignedPreKeys(store, meta);
    } catch (err) {
      console.warn('[Signal] Bundle-Signatur fehlgeschlagen (kein Live-Bundle):', err);
      bundle = null;
      meta.bundle = undefined;
    }
  }

  await saveMeta(identityId, meta);

  return { store, identityKeyPair, registrationId, isNewIdentity, bundle };
}
