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

export { SignalStore } from './signal-store';
export { initializeKeyManager, canonicalBundleString } from './key-manager';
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
}

/**
 * Initialisiert Signal Protocol — lädt bestehende Identität aus IndexedDB
 * oder generiert eine neue.
 */
export async function initializeSignal(): Promise<SignalIdentity> {
  const store = new SignalStore();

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

  return { identityKeyPair, registrationId, store };
}
