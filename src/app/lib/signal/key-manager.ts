/**
 * Signal Key Manager — Client-seitige Key-Verwaltung
 *
 * Verwaltet den vollständigen Key-Lifecycle:
 *  - Identity-Key-Pair (Curve25519, via libsignal)
 *  - Signed Pre-Key (Rotation alle 7 Tage)
 *  - One-Time Pre-Keys (Batch von 50, Auto-Nachfüllen wenn < 10)
 *  - Upload zum Server mit ECDSA-Signatur
 *
 * Bestehende ECDSA P-256 Keys bleiben für Arego-ID-Generierung.
 * Neue Curve25519 Identity-Keys für libsignal parallel.
 */

import { KeyHelper } from '@privacyresearch/libsignal-protocol-typescript';
import type { KeyPairType, SignedPreKeyPairType, PreKeyPairType } from '@privacyresearch/libsignal-protocol-typescript';
import { SignalStore } from './signal-store';
import { signData, type SigningKey } from '@/app/auth/crypto';

const SIGNED_PRE_KEY_ROTATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 Tage
const ONE_TIME_PRE_KEY_BATCH = 50;
const ONE_TIME_PRE_KEY_THRESHOLD = 10;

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

/** Metadata für Key-Rotation im IndexedDB */
interface KeyManagerMeta {
  signedPreKeyId: number;
  signedPreKeyCreatedAt: number;
  nextOneTimePreKeyId: number;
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
      nextOneTimePreKeyId: 1,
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
}

/**
 * Initialisiert den Key-Manager:
 * - Lädt oder generiert Identity-Key-Pair
 * - Prüft Signed-Pre-Key-Rotation
 * - Füllt One-Time-Pre-Keys auf
 *
 * @param aregolandId - Die Arego-ID des Nutzers
 * @param signingKey - Signatur-Backend (Software-JWK oder WebAuthn)
 * @param serverBaseUrl - Server-URL für Pre-Key-Upload
 * @param publicKeyJwk - ECDSA-P-256-Public-Key des Nutzers. Wird bei Upload/
 *   Replenish mitgeschickt, damit der Server Konten OHNE Verzeichnis-Eintrag
 *   (Kinder, Audit 135 B5) selbst-zertifizierend prüfen kann (Mechanik wie
 *   /child-link / /whoami, Aufgabe 283). Ohne diesen Key fällt die Prüfung auf
 *   den Verzeichnis-Schlüssel zurück — der bei Kindern fehlt bzw. nach TTL abläuft.
 */
export async function initializeKeyManager(
  aregolandId: string,
  signingKey: SigningKey,
  serverBaseUrl: string,
  publicKeyJwk?: JsonWebKey,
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

  // 2. Signed Pre-Key: rotieren wenn nötig oder noch keiner existiert.
  // Audit 135 (B3): Eine NEUE Identität MUSS immer einen frischen Signed-Pre-Key
  // erzeugen. Der alte signed_pre_key wäre mit dem alten Identity-Key signiert und
  // sein Keypair liegt nach einem Store-Reset gar nicht mehr vor. Fehlte das
  // `isNewIdentity` hier (Store leer, aber Meta-DB mit signedPreKeyId>0 erhalten —
  // partielle Storage-Eviction), lief unten der Lade-Pfad `loadCurrentSignedPreKey`:
  // der lud entweder kein Bundle hoch (Store leer → null) oder einen NEU gewürfelten
  // Keypair, dessen privater Teil nie persistiert wurde → Erstkontakte über diesen
  // Signed-Pre-Key nicht entschlüsselbar. Mit `isNewIdentity` wird immer regulär
  // generiert UND via storeSignedPreKey gespeichert; der Edge-Case entfällt.
  const now = Date.now();
  const needsSignedPreKeyRotation =
    isNewIdentity ||
    meta.signedPreKeyId === 0 ||
    (now - meta.signedPreKeyCreatedAt) > SIGNED_PRE_KEY_ROTATION_MS;

  let signedPreKey: SignedPreKeyPairType | null = null;
  if (needsSignedPreKeyRotation) {
    meta.signedPreKeyId += 1;
    signedPreKey = await KeyHelper.generateSignedPreKey(identityKeyPair, meta.signedPreKeyId);
    await store.storeSignedPreKey(meta.signedPreKeyId, signedPreKey.keyPair);
    meta.signedPreKeyCreatedAt = now;
  }

  // 3. One-Time Pre-Keys: generieren wenn ein Signed-Pre-Key (neu/rotiert) hochgeht
  let newPreKeys: PreKeyPairType[] = [];
  if (needsSignedPreKeyRotation) {
    newPreKeys = await generatePreKeyBatch(store, meta, ONE_TIME_PRE_KEY_BATCH);
  }

  await saveMeta(meta);

  // 4. Upload zum Server wenn neue Keys generiert. signedPreKey ist hier garantiert
  // gesetzt: Der Block läuft nur bei needsSignedPreKeyRotation, und genau dann wurde
  // oben generiert UND persistiert. Kein Re-Derive/Neugenerieren mehr (Audit 135 B3).
  if (needsSignedPreKeyRotation && signedPreKey) {
    await uploadPreKeyBundle(
      aregolandId,
      signingKey,
      serverBaseUrl,
      identityKeyPair,
      registrationId,
      signedPreKey,
      newPreKeys,
      publicKeyJwk,
    );
  }

  // Aufgabe 1213: Beim App-Start die Server-Restmenge prüfen und ggf. nachfüllen,
  // damit der Pool nicht stillschweigend auf 0 fällt (Erst-Kontakte verbrauchen OTPs
  // beim Peer, ohne dass der Pool-Owner aktiv etwas tut). Bei frischem Upload
  // (neue Identität / Rotation) überspringen — gerade ist 50/50 hochgeladen.
  if (!needsSignedPreKeyRotation) {
    try {
      await checkAndReplenishIfNeeded(aregolandId, signingKey, serverBaseUrl, store, publicKeyJwk);
    } catch {
      // Best-Effort — App-Start nicht blockieren
    }
  }

  return { store, identityKeyPair, registrationId, isNewIdentity };
}

/**
 * Prüft ob One-Time-Pre-Keys nachgefüllt werden müssen und füllt auf.
 */
export async function replenishIfNeeded(
  aregolandId: string,
  signingKey: SigningKey,
  serverBaseUrl: string,
  store: SignalStore,
  remainingKeysOnServer: number,
  publicKeyJwk?: JsonWebKey,
): Promise<void> {
  if (remainingKeysOnServer >= ONE_TIME_PRE_KEY_THRESHOLD) return;

  const meta = await getMeta();
  const count = ONE_TIME_PRE_KEY_BATCH - remainingKeysOnServer;
  const newPreKeys = await generatePreKeyBatch(store, meta, count);
  await saveMeta(meta);

  if (newPreKeys.length > 0) {
    await replenishPreKeys(aregolandId, signingKey, serverBaseUrl, newPreKeys, publicKeyJwk);
  }
}

/**
 * Prüft die Server-Restmenge der eigenen One-Time-Pre-Keys via
 * `GET /prekeys/:id/status` und füllt nach, wenn der Pool unter
 * `ONE_TIME_PRE_KEY_THRESHOLD` fällt. Aufgabe 1213: schließt die Lücke
 * "replenishIfNeeded wird nirgends aufgerufen" — der Status-Endpoint
 * konsumiert keinen OTP, der Aufruf ist also folgenlos für Erst-Kontakte.
 *
 * 404 (kein Bundle auf dem Server) ist Soft-Failure: heißt nur, dass
 * `initializeKeyManager` selbst noch nicht hochgeladen hat. Kein Replenish.
 */
export async function checkAndReplenishIfNeeded(
  aregolandId: string,
  signingKey: SigningKey,
  serverBaseUrl: string,
  store: SignalStore,
  publicKeyJwk?: JsonWebKey,
): Promise<void> {
  let remaining: number;
  try {
    const resp = await fetch(`${serverBaseUrl}/prekeys/${encodeURIComponent(aregolandId)}/status`);
    if (!resp.ok) return;
    const data = await resp.json();
    remaining = typeof data?.remaining_one_time_pre_keys === 'number'
      ? data.remaining_one_time_pre_keys
      : ONE_TIME_PRE_KEY_BATCH;
  } catch {
    return;
  }
  await replenishIfNeeded(aregolandId, signingKey, serverBaseUrl, store, remaining, publicKeyJwk);
}

/**
 * Löscht das eigene Pre-Key-Bundle auf dem Server (Aufgabe 1213). Best-Effort —
 * `false` Rückgabe heißt Netzwerkfehler oder Server-Ablehnung. Wird aus dem
 * Account-Delete-Flow (`auth/account-deletion.ts`) aufgerufen, vor dem eigentlichen
 * /account/delete (das das Bundle heute zwar auch mit cleanupt, aber das ist
 * Server-Cascade-Detail — hier dokumentieren wir die Client-Verantwortung).
 */
export async function deletePreKeyBundleFromServer(
  aregolandId: string,
  signingKey: SigningKey,
  serverBaseUrl: string,
  publicKeyJwk?: JsonWebKey,
): Promise<boolean> {
  const timestamp = new Date().toISOString();
  const dataToSign = aregolandId + 'delete' + timestamp;
  let signature: string;
  try {
    signature = await signData(signingKey, dataToSign);
  } catch {
    return false;
  }
  try {
    const resp = await fetch(`${serverBaseUrl}/prekeys/${encodeURIComponent(aregolandId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signature, timestamp, public_key_jwk: publicKeyJwk }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

// ── Interne Hilfsfunktionen ──────────────────────────────────────────────────

async function generatePreKeyBatch(
  store: SignalStore,
  meta: KeyManagerMeta,
  count: number,
): Promise<PreKeyPairType[]> {
  const preKeys: PreKeyPairType[] = [];
  for (let i = 0; i < count; i++) {
    const preKey = await KeyHelper.generatePreKey(meta.nextOneTimePreKeyId);
    await store.storePreKey(meta.nextOneTimePreKeyId, preKey.keyPair);
    preKeys.push(preKey);
    meta.nextOneTimePreKeyId += 1;
  }
  return preKeys;
}

async function uploadPreKeyBundle(
  aregolandId: string,
  signingKey: SigningKey,
  serverBaseUrl: string,
  identityKeyPair: KeyPairType,
  registrationId: number,
  signedPreKey: SignedPreKeyPairType,
  oneTimePreKeys: PreKeyPairType[],
  publicKeyJwk?: JsonWebKey,
): Promise<void> {
  const timestamp = new Date().toISOString();
  const identityKeyB64 = arrayBufferToBase64(identityKeyPair.pubKey);
  const dataToSign = aregolandId + identityKeyB64 + timestamp;
  const signature = await signData(signingKey, dataToSign);

  const payload = {
    aregoland_id: aregolandId,
    identity_key: identityKeyB64,
    registration_id: registrationId,
    signed_pre_key_id: signedPreKey.keyId,
    signed_pre_key: arrayBufferToBase64(signedPreKey.keyPair.pubKey),
    signed_pre_key_signature: arrayBufferToBase64(signedPreKey.signature),
    one_time_pre_keys: oneTimePreKeys.map(pk => ({
      id: pk.keyId,
      key: arrayBufferToBase64(pk.keyPair.pubKey),
    })),
    // Audit 135 (B5): Selbst-zertifizierender Public-Key für Konten ohne
    // Verzeichnis-Eintrag (Kinder). Der Server prüft die Signatur gegen diesen
    // Key (Fingerabdruck muss die ID ergeben) + Anker (Aufgabe 283), wenn kein
    // Verzeichnis-Schlüssel vorliegt.
    public_key_jwk: publicKeyJwk,
    signature,
    timestamp,
  };

  const resp = await fetch(`${serverBaseUrl}/prekeys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Pre-Key upload failed: ${resp.status} ${(err as { error?: string }).error || ''}`);
  }
}

async function replenishPreKeys(
  aregolandId: string,
  signingKey: SigningKey,
  serverBaseUrl: string,
  newPreKeys: PreKeyPairType[],
  publicKeyJwk?: JsonWebKey,
): Promise<void> {
  const timestamp = new Date().toISOString();
  const dataToSign = aregolandId + 'replenish' + timestamp;
  const signature = await signData(signingKey, dataToSign);

  const payload = {
    aregoland_id: aregolandId,
    one_time_pre_keys: newPreKeys.map(pk => ({
      id: pk.keyId,
      key: arrayBufferToBase64(pk.keyPair.pubKey),
    })),
    // Audit 135 (B5): selbst-zertifizierender Public-Key, siehe uploadPreKeyBundle.
    public_key_jwk: publicKeyJwk,
    signature,
    timestamp,
  };

  const resp = await fetch(`${serverBaseUrl}/prekeys/replenish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Pre-Key replenish failed: ${resp.status} ${(err as { error?: string }).error || ''}`);
  }
}
