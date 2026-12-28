/**
 * The own signed bundle — what a peer needs to open an Olm session to this
 * identity, and what binds it to the device id.
 *
 * 379e: there is no key supply on the server. The key manager builds ONE
 * signed, publishable bundle (`LocalSignalBundle`) that goes P2P in the id
 * handshake (and in the contact payload, the house roster and the house
 * bundle line), signed with the account key — self-certifying against the
 * device id. The first contact opens an Olm session on the bundle's fallback
 * key (no one-time keys); the running forward secrecy comes from Olm's double
 * ratchet (and the ephemeral ECDH layer of the data channel).
 *
 * 3534g — version 2: the Signal port is gone, and with it the bundle's Signal
 * half (libsignal identity key, signed pre-key and its signature, the
 * account signature over them). A v2 bundle is the device id, the
 * registration id and the Olm keys under one account signature. A v1 bundle
 * (the Signal half with an Olm part beside it) is no longer taken
 * (`verifyPeerBundle`): a device that still sends one has not updated, and
 * reaches nobody new until it does (Aras 3534ae).
 *
 * The ECDSA P-256 account keys (the Arego id) stay as they are.
 */

import type { SignalStore } from './signal-store';
import { signData, type SigningKey } from '@/app/auth/crypto';
import { SIGNAL_META_DB, signalDbName } from './identity-scope';
import { identityFor } from '@/app/lib/identities/resolver';
import { CoreCard, queryCard } from '@/app/lib/core/app-core';

/**
 * The publishable bundle (379e, v2 since 3534g). `accountSig` binds every
 * other field to the device id: the receiver checks (a)
 * fingerprint(publicKeyJwk) === deviceId and (b) accountSig against
 * publicKeyJwk over the text the core names (`bundleText`).
 */
export interface LocalSignalBundle {
  v: 2;
  /** Arego-ID (= Fingerabdruck des Konto-Schlüssels, self-zertifizierend). */
  deviceId: string;
  /** The identity's registration id (the MLS records' key, `signal-store.ts`). */
  registrationId: number;
  /** The Olm keys of this identity (vodozemac, `src/app/lib/olm`). */
  olm: OlmBundlePart;
  /** Konto-Signatur (signData) über den Text des Kerns (`bundleText`). */
  accountSig: string;
}

export interface OlmBundlePart {
  /** Curve25519 identity key of the Olm account (vodozemac base64). */
  identityKey: string;
  /** The current fallback key — a session opens on it (no one-time keys, 379e). */
  fallbackKey: string;
}

/**
 * 3998g: what the bundle's signature covers, whether a stored one still holds
 * and when the fallback key is renewed are the core's rules, one set for web
 * and native (`core/src/formats/olm_bundle.rs`, card App part `olm`).
 */
function bundleAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { olm: { q, a: JSON.stringify(a) } });
}

/** Metadata im IndexedDB: das gecachte, signierte Bundle (über Neustarts hinweg, bis zur Erneuerung). */
interface KeyManagerMeta {
  bundle?: LocalSignalBundle;
}

/**
 * The memoised identity's „new" is acted on by the first run only (see
 * initializeKeyManager). 3277: per identity — the first run of profile B must
 * not count as taken because profile A already ran.
 */
const newIdentityTaken = new Set<string>();

const META_DB_VERSION = 1;

/** 3277: the meta belongs to the identity whose bundle it caches (`identity-scope.ts`). */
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
    // 3534g: a meta of the Signal port (signed pre-key id and date, a v1
    // bundle) is read as empty — only a v2 bundle is kept.
    req.onsuccess = () => {
      const bundle = (req.result as KeyManagerMeta | undefined)?.bundle;
      resolve(bundle?.v === 2 ? { bundle } : {});
    };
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

export interface KeyManagerResult {
  store: SignalStore;
  registrationId: number;
  isNewIdentity: boolean;
  /** Veröffentlichbares Bundle für den id-Handshake (379e). `null`, wenn der
   *  Konto-Schlüssel gerade nicht still signieren kann (z.B. WebAuthn ohne
   *  Nutzer-Geste) oder das Olm-Modul nicht lädt — dann läuft der Erstkontakt
   *  über die ECDH-Schicht, und Inhalte warten (fail-closed). */
  bundle: LocalSignalBundle | null;
}

/**
 * Initialisiert den Key-Manager:
 * - lädt oder legt die Identität an (Registrierungs-ID),
 * - erneuert den Olm-Fallback-Schlüssel, wenn er älter als eine Woche ist,
 * - baut/lädt das signierte Live-Bundle (379e).
 *
 * @param deviceId - Die Arego-ID des Nutzers
 * @param signingKey - Konto-Signatur-Backend (Software-JWK, Android-Keystore oder WebAuthn)
 * @param identityId - 3277: whose identity (`identity-scope.ts`); default the page's own
 */
export async function initializeKeyManager(
  deviceId: string,
  signingKey: SigningKey,
  identityId: string | null = identityFor(),
): Promise<KeyManagerResult> {
  // 1. Identity laden oder anlegen — 2943 (G MED 4): through the ONE memoised
  // `initializeSignal`, never a second store of its own.
  const { initializeSignal } = await import('./index');
  const identity = await initializeSignal(identityId);
  const store = identity.store;
  const registrationId = identity.registrationId;
  // The memoised identity says „new" for the whole session; only the first
  // key-manager run of the session may act on it (a second run — after a
  // linking that changed the device id, or a re-init — loads the same store).
  const takenKey = identityId ?? '';
  const isNewIdentity = identity.isNewIdentity === true && !newIdentityTaken.has(takenKey);
  newIdentityTaken.add(takenKey);

  const meta = await getMeta(identityId);
  const now = Date.now();

  // 2. The Olm keys of this identity. Without them there is no bundle: a
  // browser that cannot load the module (offline at first use, no
  // WebAssembly) stays on the ECDH layer; the next start tries again.
  let olmKeys: { identityKey: string; fallbackKey: string; fallbackCreatedAt: number } | null = null;
  try {
    const olm = await import('@/app/lib/olm/sessions');
    olmKeys = await olm.olmPublicKeys(identityId);
    // vodozemac keeps the previous fallback key, so a peer on last week's
    // bundle still gets through; one older than that needs a fresh bundle
    // (OlmStaleKeyError).
    if (bundleAsk<boolean>('fallbackDue', { createdAt: olmKeys.fallbackCreatedAt, now })) {
      try {
        olmKeys = { ...olmKeys, fallbackKey: await olm.rotateOlmFallbackKey(identityId), fallbackCreatedAt: now };
      } catch (err) {
        console.warn('[Olm] Fallback-Schlüssel nicht erneuert:', err);
      }
    }
  } catch (err) {
    console.warn('[Olm] Konto nicht geladen (kein Bündel):', err);
  }
  if (!olmKeys) return { store, registrationId, isNewIdentity, bundle: null };

  // 3. The cached bundle, while it says exactly this: 2958in — it is also
  // bound to the device id it was signed for. Linking this device to an
  // existing account (`addThisDeviceToEudi`) gives it a NEW device id after
  // the identity store already exists; a bundle cached under the onboarding
  // id (and signed by that id's key) fails every peer's `verifyPeerBundle`.
  const said = { deviceId, registrationId, identityKey: olmKeys.identityKey, fallbackKey: olmKeys.fallbackKey };
  const cached = meta.bundle;
  if (cached && !isNewIdentity && bundleAsk<boolean>('bundleHolds', { stored: cached, ...said })) {
    return { store, registrationId, isNewIdentity, bundle: cached };
  }

  const unsigned: Omit<LocalSignalBundle, 'accountSig'> = {
    v: 2,
    deviceId,
    registrationId,
    olm: { identityKey: olmKeys.identityKey, fallbackKey: olmKeys.fallbackKey },
  };
  // Konto-Signatur über das Bundle. Bei WebAuthn ohne Nutzer-Geste kann das
  // fehlschlagen — dann kein signiertes Bundle (Erstkontakt läuft über ECDH);
  // der nächste App-Start versucht es erneut.
  let bundle: LocalSignalBundle | null = null;
  try {
    bundle = { ...unsigned, accountSig: await signData(signingKey, bundleAsk<string>('bundleText', said)) };
  } catch (err) {
    console.warn('[Signal] Bundle-Signatur fehlgeschlagen (kein Live-Bundle):', err);
  }
  await saveMeta(identityId, bundle ? { bundle } : {});
  return { store, registrationId, isNewIdentity, bundle };
}
