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

/**
 * 4307g: what a Nest keeps of the account — the two derived values, never the
 * account secret. Whoever holds this Nest's disk (a rented server, its S3)
 * must not be able to derive the keys the account's devices seal its content
 * with (card 10.64), nor any other account key. `{ key: Buffer(32), authToken }`.
 *
 * On the wire (pairing anchor, rotation hand-over v2) as
 * `nest_key` = base64 of the 32 key bytes, `nest_auth` = the token text.
 */
export function materialFromWire(nestKey, nestAuth) {
  if (typeof nestKey !== 'string' || typeof nestAuth !== 'string') return null;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(nestKey) || !/^[A-Za-z0-9_-]{43}$/.test(nestAuth)) return null;
  const key = Buffer.from(nestKey, 'base64');
  return key.length === 32 ? { key, authToken: nestAuth } : null;
}

/** The wire / store form of a material (the inverse of {@link materialFromWire}). */
export function materialToWire(material) {
  return { nest_key: Buffer.from(material.key).toString('base64'), nest_auth: material.authToken };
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

// ── The sealed envelope (4308) ───────────────────────────────────────────────
// A Nest at home is reached over plain http. Bodies and answers with content
// were sealed before, but the path (hashes, folder ids), the clear JSON answers
// (settings, upload state, the rescue's state) and the signature line crossed
// the home network readable. Now the app puts the WHOLE request into one
// envelope, `POST /nest/sealed`, and gets the whole answer back in one:
//
//   key       HMAC-SHA256(authToken, "aregoland-nest-sealed\nv1") — 32 bytes;
//             only the account's devices and its Nest hold the token
//   envelope  iv(12) ‖ ciphertext ‖ tag(16) (AES-256-GCM) over
//             len(4, big endian) ‖ head (UTF-8 JSON) ‖ body (raw bytes)
//   request   head { v:1, id, method, path, headers }
//   answer    head { v:1, id, status, headers }
//
// The request inside is signed as before (`Authorization: Nest-Sig …` in its
// headers) and runs through the same handler. Mirror: the core's
// `formats::nest` (`sealed_key`, `envelope_front`, `envelope_body_at`), which
// `src/app/lib/nest/nest-auth.ts` seals with.

/** The longest head an envelope carries (`formats::nest::ENVELOPE_HEAD_MAX`). */
export const ENVELOPE_HEAD_MAX = 64 * 1024;

/** The envelope key for this account token. */
export function sealedKey(authToken) {
  return createHmac('sha256', String(authToken)).update('aregoland-nest-sealed\nv1').digest();
}

/** One envelope: `head` (object) and `body` (Buffer) sealed together. */
export function sealEnvelope(key, head, body = Buffer.alloc(0)) {
  const h = Buffer.from(JSON.stringify(head), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(h.length, 0);
  return encryptResponseBody(key, Buffer.concat([len, h, body]));
}

/** Opens an envelope → `{ head, body }`, or `null` (wrong key, broken, no head object). */
export function openEnvelope(key, sealed) {
  const plain = decryptUploadBody(key, sealed);
  if (!plain || plain.length < 4) return null;
  const n = plain.readUInt32BE(0);
  if (n < 2 || n > ENVELOPE_HEAD_MAX || 4 + n > plain.length) return null;
  let head;
  try { head = JSON.parse(plain.subarray(4, 4 + n).toString('utf8')); } catch { return null; }
  if (!head || typeof head !== 'object' || Array.isArray(head) || head.v !== 1) return null;
  return { head, body: plain.subarray(4 + n) };
}
