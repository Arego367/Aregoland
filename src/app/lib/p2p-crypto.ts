/**
 * P2P-Transportschicht (ECDH + AES-GCM) — NICHT die Ende-zu-Ende-Verschlüsselung
 *
 * Protokoll:
 *  1. Jede Session generiert ein ephemeres ECDH P-256 Schlüsselpaar
 *  2. Beide Seiten tauschen ihre ECDH Public Keys im SDP-Handshake aus
 *  3. Gemeinsamer AES-GCM-256 Session-Key wird per ECDH abgeleitet
 *  4. Rahmen ohne Signal-Session werden mit AES-GCM verschlüsselt
 *
 * Was diese Schicht NICHT leistet (3204, Audit P1-6): Die öffentlichen
 * ECDH-Schlüssel reisen unsigniert über den Signaling-Server — der Server kann
 * sich dazwischensetzen (server-vermittelter Schlüssel, kein ID-Beweis). Der
 * rohe ECDH-Wert ist der AES-Schlüssel (kein KDF, keine Bindung an den
 * Handshake, ein Schlüssel für beide Richtungen). Ende-zu-Ende geschützt ist
 * erst die ID-gebundene Signal-Session (`p2p-manager.ts`, Card 4.18/4.44).
 *
 * Was trotzdem NUR über diese Schicht geht (`encryptForRelay`-Rückfall, solange
 * keine Signal-Session steht): die erste Vorstellung `{t:'id'}` — OHNE Namen
 * (3207); sie bringt die Signal-Session erst zustande und trägt Bündel,
 * MLS-KeyPackages und Fähigkeiten, der Name folgt versiegelt nach der
 * Konvergenz —, Quittungen, das Wiederaufnehmen einer Datei und die
 * Steuer-Signale aus Kennungen und Zeiten (`CONTROL_SENDS` in
 * `tests/content-send-fail-closed.smoke.mjs`). Kein Name geht über diese
 * Schicht: jeder Inhalt ist geriegelt (`chatFailClosed`), das Gruppen-Klingeln
 * und die Frage nach dem Verlauf auch, Anrufe ebenso (`sendCallSignal`).
 * Card 4.18, „What still leaves on the ECDH layer alone“.
 *
 * WHERE IT RUNS (N2 step "P2P and calls"): reading the peer's `ek`, the key
 * derivation, the text form and the ECDH frame `{t, ct}` run in the shared
 * core (`core/src/formats/p2p.rs`, WebAssembly, start module — the first P2P
 * line opens before the cards module stands). The line's key lives there
 * (`P2pSessionKey`) and never comes out, as the non-extractable CryptoKey
 * before. The ephemeral key pair itself still comes from WebCrypto (the
 * platform's random source); its private half is handed to the core once,
 * when the key is derived.
 */

import { coreNow } from './core';
import type { P2pPeerKey, P2pSessionKey } from './core/wasm/aregoland_core.js';

/** A peer's `ek`, read by the core; a line's AES-GCM-256 key, held by the core. */
export type { P2pPeerKey, P2pSessionKey };

/** Ephemeres ECDH-Schlüsselpaar für diese Session */
export async function generateEphemeralKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey']
  );
}

export async function exportECDHPublicKey(key: CryptoKey): Promise<JsonWebKey> {
  return crypto.subtle.exportKey('jwk', key);
}

/** The peer's `ek` out of an offer or answer; throws on anything that is no P-256 public key. */
export async function importECDHPublicKey(jwk: JsonWebKey): Promise<P2pPeerKey> {
  return coreNow().P2pPeerKey.fromJwk(JSON.stringify(jwk));
}

/** Leitet AES-GCM-256 Session-Key aus eigenem Private Key + Peer Public Key ab */
export async function deriveSessionKey(
  myPrivateKey: CryptoKey,
  peerPublicKey: P2pPeerKey
): Promise<P2pSessionKey> {
  const { d } = await crypto.subtle.exportKey('jwk', myPrivateKey);
  if (!d) throw new Error('p2p: the ephemeral key has no private half');
  return coreNow().P2pSessionKey.derive(d, peerPublicKey);
}

/**
 * Verschlüsselt einen Text mit AES-GCM.
 * Gibt Base64-String zurück: [12 Byte IV][Ciphertext]
 */
export async function encryptMessage(sessionKey: P2pSessionKey, plaintext: string): Promise<string> {
  return sessionKey.encryptText(plaintext);
}

/** Entschlüsselt einen AES-GCM Base64-String */
export async function decryptMessage(sessionKey: P2pSessionKey, encoded: string): Promise<string> {
  return sessionKey.decryptText(String(encoded));
}

/**
 * The ECDH frame `encryptForRelay` sends without a proven session:
 * `{"t":<app type>,"ct":…}`, or `{"ct":…}` for an untagged send (no app type).
 */
export async function sealEcdhFrame(sessionKey: P2pSessionKey, plaintext: string, appType?: string): Promise<string> {
  return sessionKey.sealFrame(appType || undefined, plaintext);
}
