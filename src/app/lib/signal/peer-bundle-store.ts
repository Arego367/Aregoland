/**
 * Peer-Bundle-Store (379e) — client-seitiger Speicher für die Signal-Pre-Key-
 * Bundles der Gegenseiten, die direkt P2P beim Verbinden gelernt wurden.
 *
 * Der Server hält keinen Schlüssel-Vorrat mehr. Stattdessen schickt jede Seite
 * ihr signiertes `LocalSignalBundle` im id-Handshake; der Empfänger prüft es
 * (self-zertifizierend gegen die Geräte-ID) und legt es hier ab. `establishSession`
 * (X3DH-Erstkontakt) liest das Bundle aus diesem Store statt vom Server. Ist für
 * eine Geräte-ID noch kein Bundle gelernt (nie live verbunden), gibt es keinen
 * Erstkontakt-Schlüssel — die Zustellung wartet, bis beide gleichzeitig
 * erreichbar sind (Aras' Modell).
 *
 * Dass der CLIENT die direkt gelernten Schlüssel der Kontakte cacht, ist kein
 * Server-Vorrat — es ist die normale Trust-on-First-Use-Mechanik (wie der
 * libsignal-Identity-Trust-Store). Der Server sieht und hält nichts davon.
 */

import type { LocalSignalBundle } from './key-manager';
import { canonicalBundleString } from './key-manager';
import { verifyAnyIdentitySignature } from '@/app/auth/crypto';
import { isKeySelfCertifying } from '@/app/lib/learned-identity-keys';

const DB_NAME = 'aregoland-signal-peer-bundles';
const DB_VERSION = 1;
const STORE = 'bundles';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Legt ein bereits geprüftes Bundle für eine Geräte-ID ab. */
export async function storeLearnedBundle(peerDeviceId: string, bundle: LocalSignalBundle): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(bundle, peerDeviceId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Liest das gelernte Bundle einer Geräte-ID (oder `null`). */
export async function getLearnedBundle(peerDeviceId: string): Promise<LocalSignalBundle | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(peerDeviceId);
    req.onsuccess = () => resolve((req.result as LocalSignalBundle | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Prüft ein im id-Handshake empfangenes Bundle:
 *  1. Fingerabdruck(publicKeyJwk) === erwartete Geräte-ID === bundle.deviceId
 *     (self-zertifizierende Arego-ID, Aufgabe 283/325).
 *  2. `accountSig` ist eine gültige Konto-Signatur über das Bundle.
 * Erst wenn beides stimmt, ist das Bundle so stark authentifiziert wie früher
 * der server-geprüfte Upload — ohne Server, also auch ohne Server-MITM-Fläche.
 */
export async function verifyPeerBundle(
  expectedDeviceId: string,
  publicKeyJwk: JsonWebKey,
  bundle: LocalSignalBundle,
): Promise<boolean> {
  if (!bundle || bundle.v !== 1) return false;
  if (bundle.deviceId !== expectedDeviceId) return false;
  if (!publicKeyJwk) return false;
  // 1949: the canonical answer to „does this key belong to this id" — a raw
  // comparison of the derived string reads a format difference as a foreign key.
  if (!(await isKeySelfCertifying(expectedDeviceId, publicKeyJwk))) return false;
  const { accountSig, ...unsigned } = bundle;
  if (typeof accountSig !== 'string') return false;
  try {
    return await verifyAnyIdentitySignature(publicKeyJwk, accountSig, canonicalBundleString(unsigned));
  } catch {
    return false;
  }
}

/**
 * Prüft UND speichert ein empfangenes Bundle. Gibt das geprüfte Bundle zurück
 * (oder `null`, wenn die Prüfung fehlschlägt — dann wird nichts gespeichert).
 */
export async function verifyAndStoreLearnedBundle(
  expectedDeviceId: string,
  publicKeyJwk: JsonWebKey,
  bundle: LocalSignalBundle,
): Promise<LocalSignalBundle | null> {
  const ok = await verifyPeerBundle(expectedDeviceId, publicKeyJwk, bundle);
  if (!ok) return null;
  await storeLearnedBundle(expectedDeviceId, bundle);
  return bundle;
}
