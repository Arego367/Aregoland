// Nest-Byte-Transport — Krypto-Material auf dem Nest-Speicher-Gerät (Aufgabe 577h).
//
// Spiegelt `src/app/lib/nest/nest-byte-crypto.ts`: dasselbe HKDF-Material aus dem
// EUDI-Hash (den dieses Gerät als Konto-Anker lokal hält). So weist sich ein
// hochladendes Konto-Gerät mit dem abgeleiteten Bearer-Token aus, ohne den
// EUDI-Hash preiszugeben, und die Bytes sind mit demselben AES-GCM-Schlüssel
// E2E-verschlüsselt. Der Server sieht und berührt nichts davon (eiserne Regel).
//
// Reines Node-`crypto` (Built-in) — KEIN Fremd-Baustein.

import { hkdfSync, createDecipheriv, timingSafeEqual } from 'crypto';

const HKDF_SALT_KEY = 'aregoland-nest-byte-key';
const HKDF_SALT_AUTH = 'aregoland-nest-byte-auth';
const HKDF_INFO = 'v1';

function base64UrlNoPad(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Leitet AES-GCM-Schlüssel + Auth-Token aus dem EUDI-Hash ab (wie der Client). */
export function deriveNestByteMaterial(eudiHash) {
  const ikm = Buffer.from(eudiHash, 'utf8');
  const key = Buffer.from(hkdfSync('sha256', ikm, Buffer.from(HKDF_SALT_KEY), Buffer.from(HKDF_INFO), 32));
  const authRaw = Buffer.from(hkdfSync('sha256', ikm, Buffer.from(HKDF_SALT_AUTH), Buffer.from(HKDF_INFO), 32));
  return { key, authToken: base64UrlNoPad(authRaw) };
}

/** Konstantzeit-Vergleich zweier Tokens (verhindert Timing-Lecks bei der Auth). */
export function tokenMatches(expected, given) {
  if (typeof given !== 'string' || given.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(expected), Buffer.from(given));
  } catch {
    return false;
  }
}

/**
 * Entschlüsselt einen Upload-Body. Layout (wie der Web-Crypto-Client schreibt):
 * iv(12) || ciphertext || authTag(16). Web-Crypto hängt das GCM-Tag an den
 * Ciphertext an; Node verlangt es getrennt. Gibt die Klartext-Bytes zurück oder
 * `null` bei ungültigem Tag/Format.
 */
export function decryptUploadBody(key, body) {
  if (!Buffer.isBuffer(body) || body.length < 12 + 16) return null;
  const iv = body.subarray(0, 12);
  const tag = body.subarray(body.length - 16);
  const ct = body.subarray(12, body.length - 16);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    return null;
  }
}
