/**
 * Aregoland — Cross-Owner-Kopie-Krypto (Aufgabe 1226b, Card 6.74 / 10.7)
 *
 * Wenn ein Haus eine Datei mit einem Mitglied als Adressat hochlädt, gibt es
 * zwei verschlüsselte Kopien:
 *
 *   * Haus-Kopie  — SCv1 (siehe `space-cloud-crypto.ts`), MLS-Exporter-
 *                   abgeleiteter AES-Schlüssel der Haus-Gruppe-Epoch.
 *   * Patient-Kopie — PWCv1 (dieses Modul), ECIES-ähnlich: Sender
 *                   generiert ein ephemeres ECDH-P-256-Keypair, ECDH mit
 *                   dem Public-Key des Patienten ergibt ein Shared-Secret,
 *                   HKDF-SHA-256 leitet daraus den AES-GCM-256-Schlüssel ab.
 *
 * Patient entschlüsselt mit seinem eigenen ECDH-fähigen Private-Key — der
 * existiert in der bestehenden ECDSA-P-256-Identität (gleiche Kurve, Web-
 * Crypto erlaubt das Re-Import als ECDH).
 *
 * Patient kann unabhängig von einer Haus-Mitgliedschaft entschlüsseln
 * (Patient-Wolke-Versprechen aus Card 10.7) — anders als die Haus-Kopie ist
 * der Decrypt-Schlüssel nicht an MLS-Epochs gekoppelt.
 *
 * Blob-Layout (Magic `PWv1`):
 *   0..3       "PWv1"               Magic (4 Byte)
 *   4..68      ephemeral pub-key    P-256 uncompressed (65 Byte: 0x04 + X + Y)
 *   69..80     IV (12 Byte)         AES-GCM-IV
 *   81..       ciphertext + 16 Tag  Verschlüsselter Datei-Inhalt + GCM-Tag
 *
 * HKDF-Domäne: `aregoland/cross-owner/pwcv1`, info = recipient-aregoland-id.
 * Damit ist die Schlüssel-Ableitung an den konkreten Empfänger gebunden.
 */

import { getSealingKey } from '@/app/lib/learned-identity-keys';
import { cardsReady, queryCard, whenCards, CoreCard } from '@/app/lib/core/app-core';

// 3835an: the key agreement, the HKDF binding to the recipient's id, the
// layout and every check of keys and blobs are the core's
// (`core/src/cards/cloud/cross_owner.rs` on `formats::cross_owner`, card 10
// 10.50). The content's AES and the random ephemeral key and IV stay
// WebCrypto's (CEO 3835w).
const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { crossOwner: q });

const IV_BYTES = 12;
const HEADER_LEN = 4 + 65 + IV_BYTES;
const PWV1_MAGIC = [0x50, 0x57, 0x76, 0x31]; // "PWv1"

const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (t: string): Uint8Array<ArrayBuffer> => new Uint8Array(t.match(/../g)?.map((h) => parseInt(h, 16)) ?? []);

/** A refusal of the core as the web gave it (an import that failed is a `DataError`). */
function refusal(text: string): Error {
  return text.startsWith('DataError: ') ? new DOMException(text.slice('DataError: '.length), 'DataError') : new Error(text);
}

/**
 * Sender-Pfad. Erzeugt einen PWCv1-Blob mit ephemeralem Pubkey + IV +
 * Ciphertext. Wird vom Haus-Admin beim Cross-Owner-Upload aufgerufen.
 *
 * 2952: Die eine Tür zum Siegeln. Hat der Empfänger einen geprüften
 * Siegel-Schlüssel zu GENAU diesem Identitäts-Schlüssel beglaubigt
 * (`getSealingKey`), geht der Umschlag an den Siegel-Schlüssel — ein
 * Keystore-Gerät kann mit dem Identitäts-Schlüssel kein ECDH rechnen. Format
 * und HKDF-Bindung an die Kennung bleiben gleich; ohne Beglaubigung ändert
 * sich nichts.
 */
export async function encryptForRecipient(
  recipientDeviceId: string,
  recipientPublicKeyJwk: JsonWebKey,
  plaintext: ArrayBuffer,
): Promise<Blob> {
  if (!crypto?.subtle) throw new Error('cross_owner_crypto_subtle_unavailable');
  if (!cardsReady()) await whenCards();
  const recipient = JSON.stringify(getSealingKey(recipientDeviceId, recipientPublicKeyJwk));
  // The recipient's key is checked before anything is generated.
  const bad = ask<string | null>({ q: 'recipientOk', recipient });
  if (bad !== null) throw refusal(bad);
  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'],
  ) as CryptoKeyPair;
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ephemeralD = (await crypto.subtle.exportKey('jwk', ephemeral.privateKey)).d!;
  const sealed = ask<{ head?: string; key?: string; throws?: string }>({ q: 'seal', recipientDeviceId, recipient, ephemeralD, iv: toHex(iv) });
  if (sealed.throws !== undefined) throw refusal(sealed.throws);
  const aesKey = await crypto.subtle.importKey('raw', fromHex(sealed.key!), { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext));
  const head = fromHex(sealed.head!);
  const out = new Uint8Array(head.length + ciphertext.length);
  out.set(head, 0);
  out.set(ciphertext, head.length);
  return new Blob([out], { type: 'application/octet-stream' });
}

/**
 * Empfänger-Pfad. Patient nimmt den eigenen Private-Key + den PWCv1-Blob
 * und bekommt den Klartext zurück.
 */
export async function decryptFromSender(
  myPrivateKeyJwk: JsonWebKey,
  myDeviceId: string,
  blob: Blob,
): Promise<ArrayBuffer> {
  if (!crypto?.subtle) throw new Error('cross_owner_crypto_subtle_unavailable');
  if (!cardsReady()) await whenCards();
  const buf = new Uint8Array(await blob.arrayBuffer());
  const opened = ask<{ key?: string; iv?: string; throws?: string }>({
    q: 'open', my: JSON.stringify(myPrivateKeyJwk), deviceId: myDeviceId, head: toHex(buf.subarray(0, HEADER_LEN)), len: buf.length,
  });
  if (opened.throws !== undefined) throw refusal(opened.throws);
  const aesKey = await crypto.subtle.importKey('raw', fromHex(opened.key!), { name: 'AES-GCM' }, false, ['decrypt']);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromHex(opened.iv!) }, aesKey, buf.slice(HEADER_LEN));
}

/**
 * 366e — Namens-/Kurztext-Verschlüsselung für den Empfänger (Cross-Owner).
 * Der Patient liest den Datei-Namen + den Herkunfts-Haus-Namen unabhängig von
 * der MLS-Mitgliedschaft (Patient-Wolke-Versprechen), darum werden diese Texte
 * mit demselben PWCv1-ECIES-Pfad wie der Inhalt für ihn verschlüsselt. Format
 * ist selbst-beschreibend (`enc:pw1:` + base64(PWv1-Blob)), damit der Lesepfad
 * Alt-Klartext ohne Präfix erkennt.
 */
const NAME_PREFIX_PW1 = 'enc:pw1:';

function b64Encode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function b64Decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function isEncryptedRecipientName(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(NAME_PREFIX_PW1);
}

export async function encryptStringForRecipient(
  recipientDeviceId: string,
  recipientPublicKeyJwk: JsonWebKey,
  text: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const blob = await encryptForRecipient(
    recipientDeviceId, recipientPublicKeyJwk, bytes.slice().buffer,
  );
  const buf = new Uint8Array(await blob.arrayBuffer());
  return NAME_PREFIX_PW1 + b64Encode(buf);
}

export async function decryptStringFromSender(
  myPrivateKeyJwk: JsonWebKey,
  myDeviceId: string,
  stored: string,
): Promise<string> {
  if (!isEncryptedRecipientName(stored)) return stored; // Alt-Klartext ohne Präfix
  const buf = b64Decode(stored.slice(NAME_PREFIX_PW1.length));
  const ptBuf = await decryptFromSender(
    myPrivateKeyJwk, myDeviceId, new Blob([buf as BlobPart]),
  );
  return new TextDecoder().decode(ptBuf);
}

// 3835cd: the three checks below stay here, pure — their callers (guardian
// relay and settings, child state, soft blocks, device hold, the cloud list)
// run before the cards module stands, and a yes/no or a size has no
// „while loading" answer. The core answers the same (`cross_owner.rs`
// `isPwcv1`/`plainSize`/`isSealedName`, held equal by cross-owner-crypto.json)
// for the native apps; `tests/cross-owner-sync-helpers.smoke.mjs` holds that
// these answer with the module not loaded.

export function isPwcv1Blob(buf: Uint8Array): boolean {
  if (buf.length < 4) return false;
  for (let i = 0; i < 4; i++) if (buf[i] !== PWV1_MAGIC[i]) return false;
  return true;
}

/**
 * Klartext-Größe aus PWCv1-Blob-Größe schätzen. Header = 4 + 65 + 12 = 81
 * Byte; GCM-Tag = 16 Byte.
 */
export function plaintextSizeFromPwcv1(encryptedSize: number): number {
  return Math.max(0, encryptedSize - HEADER_LEN - 16);
}
