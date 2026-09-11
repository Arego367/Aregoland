/**
 * Signal Session Manager — X3DH Session-Aufbau für P2P
 *
 * Kapselt den X3DH Handshake und SessionCipher-Nutzung:
 *  1. Initiator nimmt das (direkt P2P gelernte) Pre-Key-Bundle der Gegenseite
 *  2. Führt X3DH via libsignal SessionBuilder durch
 *  3. Verschlüsselt/Entschlüsselt via SessionCipher (Double Ratchet)
 *
 * 379e: Es gibt keinen Server-Schlüssel-Vorrat mehr. Das Pre-Key-Bundle der
 * Gegenseite wird beim Verbinden direkt P2P im id-Handshake ausgetauscht und im
 * `peer-bundle-store` gecacht (Signed-Pre-Key-only-X3DH, kein One-Time-Pre-Key).
 * Fallback auf ECDH, wenn für die Gegenseite kein Bundle gelernt wurde.
 */

import {
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress,
} from '@privacyresearch/libsignal-protocol-typescript';
import type { MessageType, DeviceType } from '@privacyresearch/libsignal-protocol-typescript';
import { SignalStore } from './signal-store';
import type { LocalSignalBundle } from './key-manager';
import { getLearnedBundle } from './peer-bundle-store';
import { binaryStringToBytes } from '../wire-frame';

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer as ArrayBuffer;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const CHUNK = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as any);
  }
  return btoa(binary);
}

export interface SignalSession {
  cipher: SessionCipher;
  address: SignalProtocolAddress;
  /** true = X3DH Session, false = Fallback ECDH */
  isSignalSession: boolean;
}

/**
 * Baut eine X3DH-Session direkt aus einem (bereits geprüften) Live-Bundle auf.
 * 379e: kein Server-Abruf — das Bundle kommt aus dem id-Handshake. Signed-Pre-
 * Key-only-X3DH (kein One-Time-Pre-Key); die laufende Forward Secrecy liefert
 * der Double Ratchet.
 */
export async function establishSessionFromBundle(
  store: SignalStore,
  peerDeviceId: string,
  bundle: LocalSignalBundle,
  deviceId: number = 1,
): Promise<SignalSession | null> {
  if (!bundle || bundle.v !== 1) return null;
  const device: DeviceType = {
    identityKey: base64ToArrayBuffer(bundle.signalIdentityKey),
    registrationId: bundle.registrationId ?? 0,
    signedPreKey: {
      keyId: bundle.signedPreKeyId,
      publicKey: base64ToArrayBuffer(bundle.signedPreKey),
      signature: base64ToArrayBuffer(bundle.signedPreKeySignature),
    },
  };

  const address = new SignalProtocolAddress(peerDeviceId, deviceId);
  const builder = new SessionBuilder(store, address);
  await builder.processPreKey(device);

  const cipher = new SessionCipher(store, address);
  return { cipher, address, isSignalSession: true };
}

/**
 * Versucht eine X3DH Session mit einem Peer aufzubauen — aus dem direkt P2P
 * gelernten Bundle (peer-bundle-store, 379e). Gibt null zurück, wenn für den
 * Peer noch kein Bundle gelernt wurde (→ ECDH-Fallback / Zustellung wartet).
 */
export async function establishSession(
  store: SignalStore,
  peerDeviceId: string,
  deviceId: number = 1,
): Promise<SignalSession | null> {
  const bundle = await getLearnedBundle(peerDeviceId);
  if (!bundle) return null;
  return establishSessionFromBundle(store, peerDeviceId, bundle, deviceId);
}

/**
 * Erstellt einen SessionCipher für eine bestehende Session.
 * Nutzt die im Store gespeicherte Session (z.B. nach Empfang einer PreKeyWhisperMessage).
 */
export function getSessionCipher(
  store: SignalStore,
  peerDeviceId: string,
  deviceId: number = 1,
): SignalSession {
  const address = new SignalProtocolAddress(peerDeviceId, deviceId);
  const cipher = new SessionCipher(store, address);
  return { cipher, address, isSignalSession: true };
}

/**
 * Verschlüsselt eine Nachricht für den Peer.
 */
export async function signalEncrypt(
  session: SignalSession,
  plaintext: string,
): Promise<{ type: number; body: string }> {
  const encoded = new TextEncoder().encode(plaintext);
  const msg: MessageType = await session.cipher.encrypt(encoded.buffer as ArrayBuffer);
  return { type: msg.type, body: msg.body ?? '' };
}

/**
 * Entschlüsselt eine empfangene Signal-Nachricht.
 */
export async function signalDecrypt(
  session: SignalSession,
  message: { type: number; body: string },
): Promise<string> {
  let plainBuffer: ArrayBuffer;
  if (message.type === 3) {
    // PreKeyWhisperMessage — erstmalige Nachricht, Session wird aufgebaut
    plainBuffer = await session.cipher.decryptPreKeyWhisperMessage(message.body, 'binary');
  } else {
    // WhisperMessage — etablierte Session
    plainBuffer = await session.cipher.decryptWhisperMessage(message.body, 'binary');
  }
  return new TextDecoder().decode(plainBuffer);
}

/**
 * Verschlüsselt Bytes für den Peer und liefert den Chiffretext als Bytes — für
 * den schlanken Umschlag am Datenkanal (`wire-frame.ts`). Derselbe Cipher, derselbe
 * Ratchet-Schritt wie `signalEncrypt`; nur Ein- und Ausgabe sind keine Zeichenketten.
 */
export async function signalEncryptBytes(
  session: SignalSession,
  plaintext: Uint8Array,
): Promise<{ type: number; body: Uint8Array }> {
  const buffer = plaintext.slice().buffer as ArrayBuffer;
  const msg: MessageType = await session.cipher.encrypt(buffer);
  return { type: msg.type, body: binaryStringToBytes(msg.body ?? '') };
}

/** Gegenstück zu `signalEncryptBytes`. */
export async function signalDecryptBytes(
  session: SignalSession,
  message: { type: number; body: Uint8Array },
): Promise<Uint8Array> {
  const buffer = message.body.slice().buffer as ArrayBuffer;
  const plainBuffer = message.type === 3
    ? await session.cipher.decryptPreKeyWhisperMessage(buffer, 'binary')
    : await session.cipher.decryptWhisperMessage(buffer, 'binary');
  return new Uint8Array(plainBuffer);
}

/**
 * Prüft ob eine Signal-Session mit dem Peer existiert.
 */
export async function hasSignalSession(
  store: SignalStore,
  peerDeviceId: string,
  deviceId: number = 1,
): Promise<boolean> {
  const address = new SignalProtocolAddress(peerDeviceId, deviceId);
  const cipher = new SessionCipher(store, address);
  return cipher.hasOpenSession();
}

/**
 * Serialisiert eine Signal-Nachricht für den Transport über DataChannel.
 * Format: { t: 'sig', type: 3, body: '...' }
 */
export function serializeSignalMessage(msg: { type: number; body: string }): string {
  return JSON.stringify({ t: 'sig', type: msg.type, body: msg.body });
}

/**
 * Prüft ob eine DataChannel-Nachricht ein Signal-Protokoll-Message ist.
 */
export function isSignalMessage(msg: any): msg is { t: 'sig'; type: number; body: string } {
  return msg?.t === 'sig' && typeof msg.type === 'number' && typeof msg.body === 'string';
}

/**
 * Identity-Handshake-Payload: enthält Signal-Capability-Flag.
 * Wird in den bestehenden identity_exchange eingebettet.
 */
export interface SignalCapability {
  signalCapable: boolean;
  /** Base64 der libsignal IdentityKey (Curve25519 public key) */
  signalIdentityKey?: string;
}

/**
 * Erstellt das signalCapable-Flag für den Identity-Handshake.
 */
export async function getSignalCapability(store: SignalStore): Promise<SignalCapability> {
  const keyPair = await store.getIdentityKeyPair();
  if (!keyPair) return { signalCapable: false };
  return {
    signalCapable: true,
    signalIdentityKey: arrayBufferToBase64(keyPair.pubKey),
  };
}
