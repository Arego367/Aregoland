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
import { SignalStore } from './signal-store';
import { signData, type SigningKey } from '@/app/auth/crypto';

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

/** Metadata für Key-Rotation + gecachtes Bundle im IndexedDB */
interface KeyManagerMeta {
  signedPreKeyId: number;
  signedPreKeyCreatedAt: number;
  /** Gecachtes, signiertes Bundle (379e) — über Neustarts hinweg, bis Rotation. */
  bundle?: LocalSignalBundle;
}

const META_DB_NAME = 'aregoland-signal-meta';
const META_DB_VERSION = 1;

function openMetaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(META_DB_NAME, META_DB_VERSION);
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

async function getMeta(): Promise<KeyManagerMeta> {
  const db = await openMetaDb();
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

async function saveMeta(meta: KeyManagerMeta): Promise<void> {
  const db = await openMetaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(meta, 'keyManagerMeta');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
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
 */
export async function initializeKeyManager(
  deviceId: string,
  signingKey: SigningKey,
): Promise<KeyManagerResult> {
  const store = new SignalStore();
  let isNewIdentity = false;

  // 1. Identity laden oder generieren
  const loaded = await store.loadFromStorage();
  let identityKeyPair: KeyPairType;
  let registrationId: number;

  if (loaded) {
    identityKeyPair = (await store.getIdentityKeyPair())!;
    registrationId = (await store.getLocalRegistrationId())!;
  } else {
    identityKeyPair = await KeyHelper.generateIdentityKeyPair();
    registrationId = KeyHelper.generateRegistrationId();
    await store.init(identityKeyPair, registrationId);
    isNewIdentity = true;
  }

  const meta = await getMeta();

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
  const cachedBundleUsable =
    !!meta.bundle &&
    meta.bundle.deviceId === deviceId &&
    meta.bundle.signalIdentityKey === arrayBufferToBase64(identityKeyPair.pubKey) &&
    meta.bundle.registrationId === registrationId;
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
    // Konto-Signatur über das Bundle. Bei WebAuthn ohne Nutzer-Geste kann das
    // fehlschlagen — dann kein signiertes Bundle (Erstkontakt läuft über ECDH);
    // der nächste App-Start versucht es erneut.
    try {
      const accountSig = await signData(signingKey, canonicalBundleString(unsigned));
      bundle = { ...unsigned, accountSig };
      meta.bundle = bundle;
    } catch (err) {
      console.warn('[Signal] Bundle-Signatur fehlgeschlagen (kein Live-Bundle):', err);
      bundle = null;
      meta.bundle = undefined;
    }
  }

  await saveMeta(meta);

  return { store, identityKeyPair, registrationId, isNewIdentity, bundle };
}
