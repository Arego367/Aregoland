/**
 * Peer-Bundle-Store (379e) — client-seitiger Speicher für die Bundles der
 * Gegenseiten, die direkt P2P beim Verbinden gelernt wurden.
 *
 * Der Server hält keinen Schlüssel-Vorrat mehr. Stattdessen schickt jede Seite
 * ihr signiertes `LocalSignalBundle` im id-Handshake; der Empfänger prüft es
 * (self-zertifizierend gegen die Geräte-ID) und legt es hier ab. Die Olm-Sitzungen
 * (`src/app/lib/olm/sessions.ts`) lesen die Olm-Schlüssel der Gegenseite aus
 * diesem Store statt vom Server. Ist für eine Geräte-ID noch kein Bundle
 * gelernt (nie live verbunden), gibt es keinen Erstkontakt-Schlüssel — die
 * Zustellung wartet, bis beide gleichzeitig erreichbar sind (Aras' Modell).
 *
 * Dass der CLIENT die direkt gelernten Schlüssel der Kontakte cacht, ist kein
 * Server-Vorrat — es ist die normale Trust-on-First-Use-Mechanik. Der Server
 * sieht und hält nichts davon.
 *
 * 3534g: ein gelerntes Bundle von vor dem Umbau (v1, Signal-Hälfte mit Olm-Teil
 * daneben) bleibt liegen und wird gelesen wie bisher — seine Olm-Schlüssel
 * waren schon geprüft —, bis die Gegenseite ein v2-Bundle schickt. Neu
 * angenommen wird nur noch v2 (`verifyPeerBundle`).
 */

import type { LocalSignalBundle } from './key-manager';
import { canonicalBundleString } from './key-manager';
import { verifyAnyIdentitySignature } from '@/app/auth/crypto';
import { isKeySelfCertifying } from '@/app/lib/learned-identity-keys';

const DB_NAME = 'aregoland-signal-peer-bundles';
const DB_VERSION = 1;
const STORE = 'bundles';

// 3425bh: one connection, not one per access — the Olm sessions read a
// bundle for every message that opens or re-anchors a session. Closes on
// `versionchange`. What was read or stored is kept in memory, write-through
// (only this module writes the store, one app per profile — `app-instance.ts`);
// a read hands out a copy, so no caller can change the cached bundle.
let dbPromise: Promise<IDBDatabase> | null = null;
const bundleCache = new Map<string, LocalSignalBundle | null>();

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      const forget = () => { if (dbPromise === p) dbPromise = null; bundleCache.clear(); };
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget;
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  dbPromise = p;
  p.catch(() => { if (dbPromise === p) dbPromise = null; });
  return p;
}

/** Legt ein bereits geprüftes Bundle für eine Geräte-ID ab. */
export async function storeLearnedBundle(peerDeviceId: string, bundle: LocalSignalBundle): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(bundle, peerDeviceId);
    tx.oncomplete = () => { bundleCache.set(peerDeviceId, structuredClone(bundle)); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 3534f: forgets the bundle of a device that is no longer one of the own
 * account's (`forgetAccountDevice`). Without it, a first message from the
 * removed device would still be admitted on its old account-signed bundle.
 */
export async function forgetLearnedBundle(peerDeviceId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(peerDeviceId);
    tx.oncomplete = () => { bundleCache.set(peerDeviceId, null); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}

/** Liest das gelernte Bundle einer Geräte-ID (oder `null`). */
export async function getLearnedBundle(peerDeviceId: string): Promise<LocalSignalBundle | null> {
  if (bundleCache.has(peerDeviceId)) {
    const known = bundleCache.get(peerDeviceId) ?? null;
    return known ? structuredClone(known) : null;
  }
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(peerDeviceId);
    req.onsuccess = () => {
      const found = (req.result as LocalSignalBundle | undefined) ?? null;
      // A store queued behind this read already set the cache — keep it.
      if (!bundleCache.has(peerDeviceId)) bundleCache.set(peerDeviceId, found ? structuredClone(found) : null);
      resolve(found);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Prüft ein im id-Handshake (oder Kontakt-Code, Haus-Mitgliederliste)
 * empfangenes Bundle:
 *  1. Fingerabdruck(publicKeyJwk) === erwartete Geräte-ID === bundle.deviceId
 *     (self-zertifizierende Arego-ID, Aufgabe 283/325).
 *  2. Es ist ein v2-Bundle (3534g) mit Registrierungs-ID und Olm-Schlüsseln.
 *  3. `accountSig` ist eine gültige Konto-Signatur über alle übrigen Felder.
 * Erst wenn alles stimmt, ist das Bundle so stark authentifiziert wie früher
 * der server-geprüfte Upload — ohne Server, also auch ohne Server-MITM-Fläche.
 */
export async function verifyPeerBundle(
  expectedDeviceId: string,
  publicKeyJwk: JsonWebKey,
  bundle: LocalSignalBundle,
): Promise<boolean> {
  if (!bundle || typeof bundle !== 'object' || bundle.v !== 2) return false;
  if (bundle.deviceId !== expectedDeviceId) return false;
  if (!publicKeyJwk) return false;
  const { olm, accountSig, registrationId } = bundle;
  if (typeof accountSig !== 'string' || !Number.isInteger(registrationId)) return false;
  if (!olm || typeof olm !== 'object' || typeof olm.identityKey !== 'string' || typeof olm.fallbackKey !== 'string') return false;
  // 1949: the canonical answer to „does this key belong to this id" — a raw
  // comparison of the derived string reads a format difference as a foreign key.
  if (!(await isKeySelfCertifying(expectedDeviceId, publicKeyJwk))) return false;
  try {
    return await verifyAnyIdentitySignature(
      publicKeyJwk,
      accountSig,
      canonicalBundleString({ v: 2, deviceId: bundle.deviceId, registrationId, olm: { identityKey: olm.identityKey, fallbackKey: olm.fallbackKey } }),
    );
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
