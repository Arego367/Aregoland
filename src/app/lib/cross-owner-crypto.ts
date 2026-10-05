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

const MAGIC = new Uint8Array([0x50, 0x57, 0x76, 0x31]); // "PWv1"
const IV_BYTES = 12;
const EPHEMERAL_PK_BYTES = 65; // P-256 uncompressed: 0x04 | X(32) | Y(32)
const HEADER_LEN = MAGIC.length + EPHEMERAL_PK_BYTES + IV_BYTES;
const HKDF_INFO_PREFIX = 'aregoland/cross-owner/pwcv1';

function toEcdhJwk(jwk: JsonWebKey): JsonWebKey {
  // ECDSA-Identitäts-JWK in ECDH-tauglichen JWK umkopieren (gleiche Kurve,
  // andere Web-Crypto-Algorithmen-Klasse). `key_ops` und `alg` werden
  // entfernt — `importKey` setzt sie aus den Usages neu.
  const { kty, crv, x, y } = jwk as { kty?: string; crv?: string; x?: string; y?: string };
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y) {
    throw new Error('cross_owner_crypto_recipient_key_not_p256');
  }
  return { kty, crv, x, y, ext: true };
}

async function importRecipientPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', toEcdhJwk(jwk), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
}

async function importRecipientPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  if (!jwk.d) throw new Error('cross_owner_crypto_no_private_d');
  // Privatschlüssel-JWK enthält zusätzlich `d`. Wir kopieren x/y/d/kty/crv
  // und lassen Web-Crypto den ECDH-Key bauen.
  const { kty, crv, x, y, d } = jwk as { kty?: string; crv?: string; x?: string; y?: string; d?: string };
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y) {
    throw new Error('cross_owner_crypto_own_key_not_p256');
  }
  return crypto.subtle.importKey(
    'jwk', { kty, crv, x, y, d, ext: true },
    { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'],
  );
}

async function deriveAesKey(
  shared: ArrayBuffer, recipientDeviceId: string,
): Promise<CryptoKey> {
  const sharedKey = await crypto.subtle.importKey(
    'raw', shared, { name: 'HKDF' }, false, ['deriveKey'],
  );
  const info = new TextEncoder().encode(`${HKDF_INFO_PREFIX}|${recipientDeviceId}`);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
    sharedKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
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
  const recipientPub = await importRecipientPublicKey(getSealingKey(recipientDeviceId, recipientPublicKeyJwk));
  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'],
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: recipientPub }, ephemeral.privateKey, 256,
  );
  const aesKey = await deriveAesKey(sharedBits, recipientDeviceId);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertextBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext);
  const ciphertext = new Uint8Array(ciphertextBuf);
  // Ephemeralen Pubkey in raw-Form (uncompressed) exportieren.
  const ephemeralPubRaw = new Uint8Array(
    await crypto.subtle.exportKey('raw', ephemeral.publicKey),
  );
  if (ephemeralPubRaw.length !== EPHEMERAL_PK_BYTES) {
    throw new Error('cross_owner_crypto_unexpected_pub_size');
  }
  const out = new Uint8Array(HEADER_LEN + ciphertext.length);
  let offset = 0;
  out.set(MAGIC, offset); offset += MAGIC.length;
  out.set(ephemeralPubRaw, offset); offset += EPHEMERAL_PK_BYTES;
  out.set(iv, offset); offset += IV_BYTES;
  out.set(ciphertext, offset);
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
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (buf.length < HEADER_LEN + 16) throw new Error('cross_owner_crypto_blob_too_small');
  for (let i = 0; i < MAGIC.length; i++) {
    if (buf[i] !== MAGIC[i]) throw new Error('cross_owner_crypto_bad_magic');
  }
  let offset = MAGIC.length;
  const ephemeralPubRaw = buf.slice(offset, offset + EPHEMERAL_PK_BYTES);
  offset += EPHEMERAL_PK_BYTES;
  const iv = buf.slice(offset, offset + IV_BYTES);
  offset += IV_BYTES;
  const ciphertext = buf.slice(offset);
  const ephemeralPub = await crypto.subtle.importKey(
    'raw', ephemeralPubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, [],
  );
  const myPriv = await importRecipientPrivateKey(myPrivateKeyJwk);
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: ephemeralPub }, myPriv, 256,
  );
  const aesKey = await deriveAesKey(sharedBits, myDeviceId);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ciphertext);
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

export function isPwcv1Blob(buf: Uint8Array): boolean {
  if (buf.length < MAGIC.length) return false;
  for (let i = 0; i < MAGIC.length; i++) if (buf[i] !== MAGIC[i]) return false;
  return true;
}

/**
 * Klartext-Größe aus PWCv1-Blob-Größe schätzen. Header = 4 + 65 + 12 = 81
 * Byte; GCM-Tag = 16 Byte.
 */
export function plaintextSizeFromPwcv1(encryptedSize: number): number {
  return Math.max(0, encryptedSize - HEADER_LEN - 16);
}
