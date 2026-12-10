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

import { hkdfSync, createCipheriv, createDecipheriv, createHmac, createECDH, createPublicKey, createPrivateKey, diffieHellman, generateKeyPairSync, verify as cryptoVerify, sign, randomBytes, timingSafeEqual } from 'crypto';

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

// ── The request signature v2: the Nest keeps only a verifier (6116d) ────────
// Aras 5927 / rule draft 831: nothing on the Nest's disk may open or stand in
// for the account. v1 (above) is an HMAC under the token — the Nest needs the
// token to check it, so whoever reads its disk can sign as the account. v2:
// every account device derives a P-256 signing key from the token; the Nest
// keeps only the public half and checks with it. Mirror of the core's
// `formats::nest::{sign_key, verifier, sign_request_v2}`:
//
//   d    = HKDF-SHA-256(ikm = token, salt "aregoland-nest-sign", info "v1/<i>", 32),
//          i = 0, 1, … the first with 0 < d < n
//   line = `Nest-Sig2 t=<ms>,s=<128 lowercase hex = r ‖ s>` over
//          "METHOD\n<path+query>\n<t>" (header `X-Nest-Sig2`)

const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');

/** The signing scalar from the token — devices sign with it; on the Nest only to derive the verifier. */
export function nestSignKey(authToken) {
  for (let i = 0; i < 16; i += 1) {
    const d = Buffer.from(hkdfSync('sha256', Buffer.from(String(authToken), 'utf8'), Buffer.from('aregoland-nest-sign'), Buffer.from(`v1/${i}`), 32));
    const n = BigInt(`0x${d.toString('hex')}`);
    if (n > 0n && n < P256_N) return d;
  }
  throw new Error('nest sign key: no scalar in 16 rounds');
}

/** The verifier `{ x, y }` (JWK members, base64url) — all the Nest keeps to check v2. */
export function nestVerifierFromToken(authToken) {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(nestSignKey(authToken));
  const pub = ecdh.getPublicKey();
  return { x: base64UrlNoPad(pub.subarray(1, 33)), y: base64UrlNoPad(pub.subarray(33, 65)) };
}

/** Form check of a stored verifier. */
export function verifierOk(v) {
  return !!v && typeof v === 'object' && /^[A-Za-z0-9_-]{43}$/.test(v.x ?? '') && /^[A-Za-z0-9_-]{43}$/.test(v.y ?? '');
}

/**
 * A v2 line against the verifier — `true`, `false` or `'stale'` (time outside
 * the window), like {@link signatureMatches}.
 */
export function signatureV2Matches(verifier, header, method, path, now = Date.now()) {
  if (!verifierOk(verifier)) return false;
  const m = /^Nest-Sig2 t=(\d{1,16}),s=([0-9a-f]{128})$/.exec(String(header || ''));
  if (!m) return false;
  let ok = false;
  try {
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: verifier.x, y: verifier.y }, format: 'jwk' });
    ok = cryptoVerify('sha256', Buffer.from(`${method}\n${path}\n${m[1]}`, 'utf8'), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[2], 'hex'));
  } catch { ok = false; }
  if (!ok) return false;
  return Math.abs(now - Number(m[1])) <= SIGNATURE_WINDOW_MS ? true : 'stale';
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
  return frontOf(decryptUploadBody(key, sealed), 1);
}

/** `len ‖ head ‖ body` → `{ head, body }` when the head is an object of version `v`. */
function frontOf(plain, v) {
  if (!plain || plain.length < 4) return null;
  const n = plain.readUInt32BE(0);
  if (n < 2 || n > ENVELOPE_HEAD_MAX || 4 + n > plain.length) return null;
  let head;
  try { head = JSON.parse(plain.subarray(4, 4 + n).toString('utf8')); } catch { return null; }
  if (!head || typeof head !== 'object' || Array.isArray(head) || head.v !== v) return null;
  return { head, body: plain.subarray(4 + n) };
}

// ── The sealed envelope v2 (6116e) ───────────────────────────────────────────
// v1's key comes from the account token, which lies on the Nest's disk. v2
// seals each request to the Nest's own identity key (P-256, the key its
// device id certifies) with a fresh key of the device — the Nest needs
// nothing of the account to open it:
//
//   envelope  "NSv2" ‖ epk (65, uncompressed P-256) ‖ iv (12) ‖ AES-256-GCM
//             (ciphertext ‖ tag 16) over len(4, BE) ‖ head (UTF-8 JSON) ‖ body
//   keys      z = ECDH(epk, Nest identity); HKDF-SHA256(z, salt empty,
//             info "aregoland/nest-sealed/v2|<nestDeviceId>|req" or "…|ans", 32)
//   request   head { v:2, id, method, path, headers, place? }
//   answer    the v1 layout (iv ‖ ct ‖ tag) under the `ans` key, head { v:2, id, status, headers }
//
// `place` names a guest place's tag; without it the request is the owner's.
// Who sent it is still told only by the inner request's signature.

export const SEAL_V2_MAGIC = Buffer.from('NSv2', 'latin1');
const SEAL_V2_EPK = 65;
const SEAL_V2_FRONT = SEAL_V2_MAGIC.length + SEAL_V2_EPK;

/** Does this body carry an envelope v2? */
export function isSealV2(buf) {
  return Buffer.isBuffer(buf) && buf.length > SEAL_V2_FRONT + 12 + 16 && buf.subarray(0, 4).equals(SEAL_V2_MAGIC);
}

function sealV2Keys(shared, nestDeviceId) {
  const k = (what) => Buffer.from(hkdfSync('sha256', shared, Buffer.alloc(0), Buffer.from(`aregoland/nest-sealed/v2|${nestDeviceId}|${what}`, 'utf8'), 32));
  return { req: k('req'), ans: k('ans') };
}

function pointToKey(raw) {
  if (raw.length !== SEAL_V2_EPK || raw[0] !== 0x04) return null;
  try {
    return createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: base64UrlNoPad(raw.subarray(1, 33)), y: base64UrlNoPad(raw.subarray(33, 65)) } });
  } catch { return null; }
}

/**
 * Opens an envelope v2 with the Nest's identity key → `{ head, body, answerKey }`,
 * or `null` (no v2, a point off the curve, another Nest, broken).
 */
export function openEnvelopeV2(privateKeyJwk, nestDeviceId, sealed) {
  if (!isSealV2(sealed) || !privateKeyJwk?.d || !nestDeviceId) return null;
  const epk = pointToKey(sealed.subarray(4, SEAL_V2_FRONT));
  if (!epk) return null;
  let shared;
  try {
    const { kty, crv, x, y, d } = privateKeyJwk;
    shared = diffieHellman({ privateKey: createPrivateKey({ format: 'jwk', key: { kty, crv, x, y, d } }), publicKey: epk });
  } catch { return null; }
  const keys = sealV2Keys(shared, nestDeviceId);
  const o = frontOf(decryptUploadBody(keys.req, sealed.subarray(SEAL_V2_FRONT)), 2);
  return o ? { ...o, answerKey: keys.ans } : null;
}

/**
 * The device's half of v2 (the app's `sealEnvelopeV2` in nest-auth.ts does
 * the same with WebCrypto): seals `head`/`body` to the Nest's public key →
 * `{ sealed, answerKey }`. The Nest itself never seals a request; this is for
 * the nest-lab and the Nest's own diagnosis.
 */
export function sealEnvelopeV2(nestPublicJwk, nestDeviceId, head, body = Buffer.alloc(0)) {
  const nestKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: nestPublicJwk.x, y: nestPublicJwk.y } });
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const shared = diffieHellman({ privateKey, publicKey: nestKey });
  const keys = sealV2Keys(shared, nestDeviceId);
  const jwk = publicKey.export({ format: 'jwk' });
  const epk = Buffer.concat([Buffer.from([0x04]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return { sealed: Buffer.concat([SEAL_V2_MAGIC, epk, sealEnvelope(keys.req, head, body)]), answerKey: keys.ans };
}

/**
 * 6116al: the held proof v3 — signed with the Nest's (or a guest place's)
 * identity key over `nest-held\nv3\n<deviceId>\n<addr>\n<ctHash>\n<nonce>`;
 * ECDSA P-256 / SHA-256, the signature r‖s (64 bytes, as WebCrypto gives and
 * checks it) in base64url. The device checks it with the key it seals v2 to.
 */
export function signHeldV3(privateKeyJwk, deviceId, addr, ctHash, nonce) {
  const key = createPrivateKey({ key: privateKeyJwk, format: 'jwk' });
  const sig = sign('sha256', Buffer.from(`nest-held\nv3\n${deviceId}\n${addr}\n${ctHash}\n${nonce}`, 'utf8'), { key, dsaEncoding: 'ieee-p1363' });
  return sig.toString('base64url');
}
