// 3510cn — IS THIS OLM KEY REALLY THAT MEMBER DEVICE'S? (card 6.73)
//
// A member's first (pre-key) Olm message to the node opens a session on the
// sender's Olm identity key. The server only relays; it must not be able to
// slip in a key of its own under a member's name. So the node takes the first
// message only from the identity key the sender's OWN bundle carries — the
// rule of the app (`decideOlmTrust`, src/app/lib/olm/sessions.ts) — and checks
// that bundle the way the app does (`verifyPeerBundle`,
// src/app/lib/signal/peer-bundle-store.ts):
//   1. the device id is self-certifying: the first 12 bytes of SHA-256 over the
//      raw P-256 key, hex (`deriveDeviceId` / `deviceIdSelfCertifies`);
//   2. `accountSig` signs `canonicalBundleString`, `olm.sig` signs
//      `canonicalOlmBundleString` — both with the device key, raw ECDSA
//      (base64 r‖s) or a WebAuthn assertion (`WA1:`), as
//      `verifyAnyIdentitySignature` in src/app/auth/crypto.ts.
// This is a copy in plain JS (the node runs without the app's build); the test
// daemon/node-olm.smoke.mjs holds its verdicts equal to the app's own code on
// the same bundles, passkey-signed ones included.

const { subtle } = globalThis.crypto;
const KEY_ALGO = { name: 'ECDSA', namedCurve: 'P-256' };
const DEVICE_ID_BYTES = 12;
const WA_PREFIX = 'WA1:';

// Mirror of WEBAUTHN_ALLOWED_ORIGINS in src/app/auth/crypto.ts and server.js.
const WEBAUTHN_ALLOWED_ORIGINS = new Set([
  ...['aregoland.eu', 'aregoland.de', 'aregoland.com'].flatMap((d) =>
    ['', 'www.', 'app.', 'dev.'].map((p) => `https://${p}${d}`)),
  'https://tauri.localhost', 'http://tauri.localhost', 'tauri://localhost',
  'aregoland://app.localhost',
]);

export function canonicalBundleString(b) {
  return [b.deviceId, 'signal-bundle:v1', b.signalIdentityKey, String(b.registrationId),
    String(b.signedPreKeyId), b.signedPreKey, b.signedPreKeySignature].join(':');
}

export function canonicalOlmBundleString(b, olm) {
  return [b.deviceId, 'olm-bundle:v1', b.signalIdentityKey, String(b.registrationId),
    olm.identityKey, olm.fallbackKey].join(':');
}

function deviceIdHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

async function importPublic(jwk) {
  const { kty, crv, x, y } = jwk ?? {};
  return subtle.importKey('jwk', { kty, crv, x, y }, KEY_ALGO, true, ['verify']);
}

/** Does `jwk` belong to the claimed device id? (full 96-bit ids only) */
export async function isKeySelfCertifying(deviceId, jwk) {
  if (!deviceId || !jwk || typeof jwk !== 'object') return false;
  try {
    const raw = new Uint8Array(await subtle.exportKey('raw', await importPublic(jwk)));
    const hash = new Uint8Array(await subtle.digest('SHA-256', raw));
    const derived = Buffer.from(hash.slice(0, DEVICE_ID_BYTES)).toString('hex');
    const claimed = deviceIdHex(deviceId);
    return claimed.length === 24 && derived === claimed;
  } catch {
    return false;
  }
}

function b64urlToBytes(s) {
  return new Uint8Array(Buffer.from(String(s), 'base64url'));
}

function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function derToRawP256(der) {
  if (der[0] !== 0x30) return null;
  let offset = 2;
  if (der[1] & 0x80) offset = 2 + (der[1] & 0x7f);
  if (der[offset] !== 0x02) return null;
  const rLen = der[offset + 1];
  const rStart = offset + 2;
  let r = der.slice(rStart, rStart + rLen);
  if (r[0] === 0x00 && r.length > 32) r = r.slice(r.length - 32);
  offset = rStart + rLen;
  if (der[offset] !== 0x02) return null;
  const sLen = der[offset + 1];
  const sStart = offset + 2;
  let s = der.slice(sStart, sStart + sLen);
  if (s[0] === 0x00 && s.length > 32) s = s.slice(s.length - 32);
  if (r.length > 32 || s.length > 32) return null;
  const out = new Uint8Array(64);
  out.set(r, 32 - r.length);
  out.set(s, 64 - s.length);
  return out;
}

function webAuthnOriginHost(origin) {
  if (typeof origin !== 'string' || origin.length > 200) return null;
  let u;
  try { u = new URL(origin); } catch { return null; }
  if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname === 'localhost') return 'localhost';
  if (WEBAUTHN_ALLOWED_ORIGINS.has(origin)) return u.hostname || null;
  return null;
}

async function verifyWebAuthn(key, payloadB64url, data) {
  try {
    const p = JSON.parse(new TextDecoder().decode(b64urlToBytes(payloadB64url)));
    if (!p || typeof p.s !== 'string' || typeof p.a !== 'string' || typeof p.c !== 'string') return false;
    const sigDer = b64urlToBytes(p.s);
    const authData = b64urlToBytes(p.a);
    const clientDataJSON = b64urlToBytes(p.c);
    const clientData = JSON.parse(new TextDecoder().decode(clientDataJSON));
    if (clientData.type !== 'webauthn.get') return false;
    const challenge = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(data)));
    if (!equalBytes(b64urlToBytes(clientData.challenge), challenge)) return false;
    if (authData.length < 37 || clientData.crossOrigin === true) return false;
    const host = webAuthnOriginHost(clientData.origin);
    if (!host) return false;
    if ((authData[32] & 0x01) === 0) return false; // user present
    const rpIdHash = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(host)));
    if (!equalBytes(authData.subarray(0, 32), rpIdHash)) return false;
    const cdHash = new Uint8Array(await subtle.digest('SHA-256', clientDataJSON));
    const signed = new Uint8Array(authData.length + cdHash.length);
    signed.set(authData, 0);
    signed.set(cdHash, authData.length);
    const raw = derToRawP256(sigDer);
    if (!raw) return false;
    return subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, raw, signed);
  } catch {
    return false;
  }
}

/** A device-key signature over `data` — raw ECDSA or a WebAuthn assertion. */
export async function verifyAnyIdentitySignature(publicKeyJwk, signature, data) {
  if (typeof signature !== 'string') return false;
  try {
    const key = await importPublic(publicKeyJwk);
    if (signature.startsWith(WA_PREFIX)) return verifyWebAuthn(key, signature.slice(WA_PREFIX.length), data);
    return subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key,
      new Uint8Array(Buffer.from(signature, 'base64')), new TextEncoder().encode(data));
  } catch {
    return false;
  }
}

/**
 * The Olm identity key of a member device — or null when its bundle does not
 * check out (wrong id, broken signature, no Olm part).
 */
export async function memberOlmIdentityKey(deviceId, publicKeyJwk, bundle) {
  return (await memberOlmKeys(deviceId, publicKeyJwk, bundle))?.identityKey ?? null;
}

/**
 * 3510cy: both Olm keys of a member device (identity + fallback) — what the
 * node needs to open an outbound session — or null when the bundle does not
 * check out.
 */
export async function memberOlmKeys(deviceId, publicKeyJwk, bundle) {
  if (!bundle || bundle.v !== 1 || bundle.deviceId !== deviceId) return null;
  if (!(await isKeySelfCertifying(deviceId, publicKeyJwk))) return null;
  const { accountSig, olm, ...unsigned } = bundle;
  if (!(await verifyAnyIdentitySignature(publicKeyJwk, accountSig, canonicalBundleString(unsigned)))) return null;
  if (!olm || typeof olm !== 'object' || typeof olm.identityKey !== 'string'
    || typeof olm.fallbackKey !== 'string' || typeof olm.sig !== 'string') return null;
  const ok = await verifyAnyIdentitySignature(publicKeyJwk, olm.sig,
    canonicalOlmBundleString(unsigned, { identityKey: olm.identityKey, fallbackKey: olm.fallbackKey }));
  return ok ? { identityKey: olm.identityKey, fallbackKey: olm.fallbackKey } : null;
}
