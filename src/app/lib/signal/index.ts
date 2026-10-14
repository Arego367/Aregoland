/**
 * Signal Protocol Integration — Lazy-Loading Entry Point
 *
 * Lädt die Signal-Bibliothek erst beim ersten Chat-Öffnen (Code-Splitting).
 * Alle Exporte sind async, damit Vite den Signal-Code in einen separaten
 * Chunk auslagern kann (< 500KB gzipped Ziel).
 *
 * Verwendung:
 *   const signal = await import('@/app/lib/signal');
 *   const { store, bundle } = await signal.initializeKeyManager(deviceId, signingKey);
 *   const session = await signal.establishSession(store, peerDeviceId);
 *   const packet = await signal.signalEncrypt(session, plaintext);
 */

import { KeyHelper } from '@privacyresearch/libsignal-protocol-typescript';
import type { KeyPairType } from '@privacyresearch/libsignal-protocol-typescript';
import { SignalStore } from './signal-store';
import { activeSignalIdentityId } from './identity-scope';

export { SignalStore } from './signal-store';
export { initializeKeyManager, canonicalBundleString } from './key-manager';
export { activeSignalIdentityId } from './identity-scope';
export type { KeyManagerResult, LocalSignalBundle } from './key-manager';
export {
  storeLearnedBundle,
  getLearnedBundle,
  verifyPeerBundle,
  verifyAndStoreLearnedBundle,
} from './peer-bundle-store';
export {
  establishSession,
  establishSessionFromBundle,
  getSessionCipher,
  signalEncrypt,
  signalDecrypt,
  preKeyMessageIdentityKey,
  hasSignalSession,
  serializeSignalMessage,
  isSignalMessage,
  getSignalCapability,
} from './session-manager';
export type { SignalSession, SignalCapability } from './session-manager';
export { SignalProtocolAddress } from '@privacyresearch/libsignal-protocol-typescript';
export type { KeyPairType, DeviceType, MessageType } from '@privacyresearch/libsignal-protocol-typescript';

export interface SignalIdentity {
  identityKeyPair: KeyPairType;
  registrationId: number;
  store: SignalStore;
  /** 2943: true only for the run that generated this identity. */
  isNewIdentity?: boolean;
}

// Memoisierter In-Flight-/Ergebnis-Promise der Identitäts-Initialisierung.
// Grund: initializeSignal() wird aus vielen Subsystemen nebenläufig aufgerufen
// (WS-Inbox-Handler für space_sync_enc/space_sender_key_share, mehrere parallele
// React-useEffects in SpacesScreen, sender-key-distribution, space-sync-crypto,
// mls/*). Auf einem frischen Gerät (noch keine Identität in IndexedDB) durchläuft
// JEDER dieser Aufrufe sonst den „Neue Identität generieren"-Pfad und erzeugt je
// eigene registrationId + identityKeyPair — der zuletzt schreibende gewinnt in der
// DB, die anderen Aufrufer halten aber bereits eine divergierende Identität in der
// Hand (für MLS-Registrierung, Sender-Keys, Sessions). Ergebnis: kryptografisch
// inkonsistente Identitäten. Da `await store.loadFromStorage()` ein Suspension-Punkt
// ist, schützt das Generieren-und-Schreiben keine Atomarität — nur Memoisierung des
// Promise serialisiert die Aufrufe auf EINE Identität.
//
// 3277: one memo PER IDENTITY (`identity-scope.ts`). The single module-level
// memo handed every caller the one identity of the page; with one store per
// identity it would hand profile A's keys to profile B after a switch without
// reload. Keyed by the identity id, a switch can never reuse another identity.
//
// Modul-Level ist sicher: Jeder Identitäts-Wipe (manueller Reset, Auto-Reset bei
// account_deleted, „Lokal löschen") ruft danach window.location.reload() (App.tsx,
// account-deletion.ts) — der Reload setzt diesen Modul-Zustand zurück.
const identityPromises = new Map<string, Promise<SignalIdentity>>();

/** Map key of the main identity (`null`) — no profile id is empty. */
const memoKey = (identityId: string | null) => identityId ?? '';

/**
 * Initialisiert Signal Protocol — lädt bestehende Identität aus IndexedDB
 * oder generiert eine neue. Memoisiert je Identität: alle (auch nebenläufigen)
 * Aufrufe für dieselbe Identität teilen sich EINE (siehe Kommentar oben).
 * Ohne Argument: die Identität dieser Seite (`activeSignalIdentityId`).
 */
export function initializeSignal(identityId: string | null = activeSignalIdentityId()): Promise<SignalIdentity> {
  const key = memoKey(identityId);
  let promise = identityPromises.get(key);
  if (!promise) {
    promise = doInitializeSignal(identityId).catch((err) => {
      // Bei Fehler den Memo freigeben, damit ein späterer Aufruf erneut versucht
      // (sonst klebte der Reject-Promise für die gesamte Sitzung fest).
      identityPromises.delete(key);
      throw err;
    });
    identityPromises.set(key, promise);
  }
  return promise;
}

async function doInitializeSignal(identityId: string | null): Promise<SignalIdentity> {
  const store = new SignalStore(identityId);

  // Versuche bestehende Identität zu laden
  const loaded = await store.loadFromStorage();
  if (loaded) {
    const identityKeyPair = (await store.getIdentityKeyPair())!;
    const registrationId = (await store.getLocalRegistrationId())!;
    return { identityKeyPair, registrationId, store };
  }

  // Neue Identität generieren
  const identityKeyPair = await KeyHelper.generateIdentityKeyPair();
  const registrationId = KeyHelper.generateRegistrationId();
  await store.init(identityKeyPair, registrationId);

  return { identityKeyPair, registrationId, store, isNewIdentity: true };
}
