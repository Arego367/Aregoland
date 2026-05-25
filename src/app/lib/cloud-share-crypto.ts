/**
 * Aregoland — Wolke-Direkt-Download-Sender-Krypto (Aufgabe 1254b, Card 10.x).
 *
 * Dünner Wrapper auf das gemeinsame Wire-Protokoll aus `share-protocol.ts`
 * (1254c-Authored). Empfänger und Sender teilen exakt dieselben Konstanten
 * (`SHARE_CHUNK_SIZE`, `SHARE_BASE_NONCE_BYTES`, `SHARE_KEY_BYTES`) und
 * dieselbe Nonce-Bauweise (`buildChunkNonce` — 8 Byte Base + 4 Byte BE seq).
 *
 * Hier liegen nur die Sender-Hilfen: Schlüssel erzeugen, in den URL-Hash
 * packen, Chunks AES-GCM-256-verschlüsseln. Empfangs-Pfad und Konstanten
 * leben in `share-protocol.ts`.
 */

import {
  SHARE_KEY_BYTES,
  SHARE_BASE_NONCE_BYTES,
  buildChunkNonce,
} from '@/app/lib/share-protocol';

/** Erzeugt einen frischen 32-Byte-AES-GCM-256-Schlüssel als rohe Bytes. */
export function generateLinkKeyBytes(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(SHARE_KEY_BYTES));
}

/** Erzeugt 8 Byte Basis-Nonce für den ganzen Datei-Stream. */
export function generateBaseNonce(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(SHARE_BASE_NONCE_BYTES));
}

/** Base64URL ohne Padding — passt direkt in den URL-Hash. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Standard-Base64 mit Padding — für `file_meta.base_nonce`. */
export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export async function importLinkKey(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== SHARE_KEY_BYTES) {
    throw new Error('cloud_share_link_key_bad_length');
  }
  return crypto.subtle.importKey(
    'raw',
    raw as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
}

/**
 * Verschlüsselt einen Klartext-Chunk und liefert den fertigen Wire-Frame
 * zurück: `[seq:uint32 BE][AES-GCM-Ciphertext + 16 Byte Tag]`. Die Nonce
 * wird aus `baseNonce` + `seq` rekonstruiert — der Empfänger baut sie
 * genauso zusammen (siehe `share-protocol.buildChunkNonce`).
 */
export async function encryptChunk(
  linkKey: CryptoKey,
  baseNonce: Uint8Array,
  seq: number,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  const iv = buildChunkNonce(baseNonce, seq);
  const ciphertextBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    linkKey,
    plaintext as BufferSource,
  );
  const ciphertext = new Uint8Array(ciphertextBuf);
  const frame = new Uint8Array(4 + ciphertext.length);
  frame[0] = (seq >>> 24) & 0xff;
  frame[1] = (seq >>> 16) & 0xff;
  frame[2] = (seq >>> 8) & 0xff;
  frame[3] = seq & 0xff;
  frame.set(ciphertext, 4);
  return frame;
}

/**
 * Baut die volle Direkt-Download-URL für die Zwischenablage. Der Token-Teil
 * läuft als Pfad, der Schlüssel-Teil als URL-Hash — Browser senden den Hash
 * nie an den Server, deshalb sieht Aregoland den Schlüssel nie.
 */
export function buildShareUrl(origin: string, token: string, linkKeyBytes: Uint8Array): string {
  return `${origin.replace(/\/$/, '')}/get/${encodeURIComponent(token)}#key=${bytesToBase64Url(linkKeyBytes)}`;
}
