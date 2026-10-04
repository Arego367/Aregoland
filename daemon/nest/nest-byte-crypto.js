// Nest-Byte-Transport — Krypto-Material auf dem Nest-Speicher-Gerät (Aufgabe 577h).
//
// Spiegelt `src/app/lib/nest/nest-byte-crypto.ts`: dasselbe HKDF-Material aus dem
// KONTO-GEHEIMNIS (662, `src/app/auth/account-secret.ts`), das dieses Gerät bei
// der Nest-Kopplung im E2E-Anker mitbekommt (account-pairing.js). So weist sich
// ein hochladendes Konto-Gerät mit dem abgeleiteten Bearer-Token aus, und die
// Bytes sind mit demselben AES-GCM-Schlüssel E2E-verschlüsselt. Der eudi_hash
// taugt dafür NICHT — er ist der öffentliche Server-Anker; aus ihm abgeleitet
// könnte der Server Schlüssel + Token nachrechnen. Das Konto-Geheimnis sieht der
// Server nie (eiserne Regel).
//
// Reines Node-`crypto` (Built-in) — KEIN Fremd-Baustein.

import { hkdfSync, createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'crypto';

const HKDF_SALT_KEY = 'aregoland-nest-byte-key';
const HKDF_SALT_AUTH = 'aregoland-nest-byte-auth';
const HKDF_INFO = 'v1';

function base64UrlNoPad(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Leitet AES-GCM-Schlüssel + Auth-Token aus dem Konto-Geheimnis ab (wie der Client). */
export function deriveNestByteMaterial(accountSecret) {
  const ikm = Buffer.from(accountSecret, 'utf8');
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

/** So weit darf die Uhr des Geräts von der des Nests abweichen (2916f). */
export const SIGNATURE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Signierte Anmeldung (2916f): statt des festen Bearer-Tokens schickt die App
 * `Authorization: Nest-Sig t=<ms>,s=<hex>` mit
 * `s = HMAC-SHA256(authToken, "<METHODE>\n<Pfad+Query>\n<t>")`. Das Token selbst
 * geht so nie mehr über die Leitung — wer mitliest (eine `http://`-Adresse im
 * eigenen Netz), bekommt nur eine Unterschrift für GENAU diese Anfrage, die
 * nach zehn Minuten nichts mehr wert ist. Gibt `true`, `false` (falsch) oder
 * `'stale'` (Zeit außerhalb des Fensters — die App korrigiert ihre Uhr) zurück.
 */
export function signatureMatches(authToken, header, method, path, now = Date.now()) {
  const m = /^Nest-Sig t=(\d{1,16}),s=([0-9a-f]{64})$/.exec(String(header || ''));
  if (!m) return false;
  const t = Number(m[1]);
  const expected = createHmac('sha256', authToken).update(`${method}\n${path}\n${m[1]}`).digest('hex');
  if (!tokenMatches(expected, m[2])) return false;
  return Math.abs(now - t) <= SIGNATURE_WINDOW_MS ? true : 'stale';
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

/**
 * Verschlüsselt einen Antwort-Body im selben Layout, das der Web-Crypto-Client
 * liest: iv(12) || ciphertext+authTag(16). Für die Abgleich-Antworten des
 * Nest-Sync-Speichers (717 Welle D) — Nutzer-DATEN verlassen das Nest nie im
 * Klartext, auch nicht auf dem direkten Konto-eigenen Weg.
 */
export function encryptResponseBody(key, plainBuffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, ct, tag]);
}
