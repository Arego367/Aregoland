/**
 * Aregoland — Direkt-Download-Link-Protokoll (Card 10.x, Aufgabe 1254c)
 *
 * Geteilte Typen und Konstanten zwischen Empfänger-Web-Seite
 * (`src/get-main.tsx`, Sub 1254c) und Sender-Frontend
 * (`SpaceCloudTab.tsx` / `CloudScreen.tsx`, Sub 1254b).
 *
 * Reines Typen-Modul ohne React-/i18n-/Aregoland-App-Code, damit das
 * `get.html`-Bundle nichts vom Haupt-App-Code mitzieht.
 *
 * Wire-Protokoll
 * --------------
 * Signaling-WS `/p2p-signal/<token>` (vom Server, siehe Card 10.x Sub a):
 *   server → peer:  p2p_signal_ready / p2p_signal_peer_joined / p2p_signal_peer_left
 *   peer ↔ peer:    1:1-Relay aller Frames (JSON-Text wie binär), Frame-Cap 64 KiB.
 *   Empfänger sendet `webrtc_offer`, Sender antwortet `webrtc_answer`, beidseitig
 *   `webrtc_ice`-Kandidaten.
 *
 * WebRTC-DataChannel `aregoland-share-v1` (geordnet/zuverlässig):
 *   Sender → Empfänger:
 *     - TEXT JSON `file_meta`   (einmalig, vor dem ersten Chunk)
 *     - BINARY    chunk-frame   (`[4 Byte BE uint32 seq][AES-GCM-Ciphertext]`)
 *     - TEXT JSON `done`        (nach dem letzten Chunk)
 *     - TEXT JSON `error`       (bei Sender-seitigem Fehler)
 *   Empfänger → Sender:
 *     - TEXT JSON `request`     (Start oder Resume; nach DataChannel-Open)
 *     - TEXT JSON `chunk_ack`   (periodisch, für Resume-Schwelle)
 *     - TEXT JSON `abort`       (Empfänger bricht ab)
 *
 * Verschlüsselung
 * ---------------
 * URL-Hash trägt den 32-Byte-AES-GCM-256-Schlüssel als Base64URL ohne Padding
 * (43 Zeichen). Pro Chunk wird die Nonce aus 8 Byte Base + 4 Byte
 * Big-Endian-Sequenznummer gebaut — die Base liegt in `file_meta.base_nonce`.
 * Damit ist jede Chunk-Nonce eindeutig und der Empfänger kann jeden Chunk
 * einzeln verifizieren/entschlüsseln (Resume-tauglich, kein Gesamt-Buffer).
 */

export const SHARE_DATACHANNEL_LABEL = 'aregoland-share-v1';

export const SHARE_CHUNK_SIZE = 64 * 1024; // 64 KiB pro Klartext-Chunk

export const SHARE_BASE_NONCE_BYTES = 8;   // erste 8 Byte der 12-Byte-Nonce

export const SHARE_KEY_BYTES = 32;          // AES-256

export const SHARE_ACK_INTERVAL_CHUNKS = 16; // Empfänger-Ack alle 16 Chunks

export const SHARE_SENDER_OFFLINE_MS = 60_000; // 60 s Fallback-Schwelle

export const SHARE_URL_HASH_KEY = 'key';   // `#key=<base64url>`

export interface SignalReadyMessage {
  type: 'p2p_signal_ready';
  file_id: string;
  sender_aregoland_id: string;
  sender_pubkey_fingerprint: string | null;
  expires_at: string;
  peer_count: number;
}

export interface SignalPeerJoinedMessage {
  type: 'p2p_signal_peer_joined';
  peer_count: number;
}

export interface SignalPeerLeftMessage {
  type: 'p2p_signal_peer_left';
  peer_count: number;
}

export interface WebRtcOfferMessage {
  type: 'webrtc_offer';
  sdp: string;
}

export interface WebRtcAnswerMessage {
  type: 'webrtc_answer';
  sdp: string;
}

export interface WebRtcIceMessage {
  type: 'webrtc_ice';
  candidate: RTCIceCandidateInit | null;
}

export type SignalingFrame =
  | SignalReadyMessage
  | SignalPeerJoinedMessage
  | SignalPeerLeftMessage
  | WebRtcOfferMessage
  | WebRtcAnswerMessage
  | WebRtcIceMessage;

export interface ShareFileMetaMessage {
  type: 'file_meta';
  name: string;
  size: number;          // Klartext-Bytes
  mime?: string;
  chunk_size: number;    // Klartext-Bytes pro Chunk (außer letztem)
  total_chunks: number;
  base_nonce: string;    // Base64 (Standard, mit `=`-Padding) der 8 Byte Basis-Nonce
}

export interface ShareDoneMessage {
  type: 'done';
}

export interface ShareErrorMessage {
  type: 'error';
  code: string;
  message: string;
}

export interface ShareRequestMessage {
  type: 'request';
  resume_from_seq?: number;
}

export interface ShareChunkAckMessage {
  type: 'chunk_ack';
  seq: number;           // höchster fortlaufend bestätigter Chunk-Index
}

export interface ShareAbortMessage {
  type: 'abort';
}

export type SenderToReceiverText =
  | ShareFileMetaMessage
  | ShareDoneMessage
  | ShareErrorMessage;

export type ReceiverToSenderText =
  | ShareRequestMessage
  | ShareChunkAckMessage
  | ShareAbortMessage;

/** Base64URL ohne Padding → Uint8Array. Toleriert auch Standard-Base64. */
export function decodeBase64Url(input: string): Uint8Array {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Standard-Base64 (mit `=`-Padding) → Uint8Array. */
export function decodeBase64(input: string): Uint8Array {
  const bin = atob(input);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Baut die 12-Byte-AES-GCM-Nonce für einen Chunk:
 *   [base_nonce (8 Byte)] [uint32 BE seq (4 Byte)]
 */
export function buildChunkNonce(baseNonce: Uint8Array, seq: number): Uint8Array {
  if (baseNonce.length !== SHARE_BASE_NONCE_BYTES) {
    throw new Error('share_protocol_bad_base_nonce_length');
  }
  const nonce = new Uint8Array(12);
  nonce.set(baseNonce, 0);
  nonce[8] = (seq >>> 24) & 0xff;
  nonce[9] = (seq >>> 16) & 0xff;
  nonce[10] = (seq >>> 8) & 0xff;
  nonce[11] = seq & 0xff;
  return nonce;
}

/** Liest den `#key=…`-Wert aus dem aktuellen URL-Hash, oder `null`. */
export function readKeyFromHash(hash: string): string | null {
  const trimmed = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!trimmed) return null;
  for (const part of trimmed.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq);
    const v = part.slice(eq + 1);
    if (k === SHARE_URL_HASH_KEY) return v;
  }
  return null;
}
