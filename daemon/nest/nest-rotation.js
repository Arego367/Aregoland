// Account-secret hand-over to the Nest after a rotation (2949f).
//
// The Nest gets its bearer + byte key ONCE, in the pairing anchor (since 4307g
// as the two derived values — never the account secret). When a device is
// removed, the remaining devices switch to a fresh secret (685,
// `src/app/auth/account-secret-rotation.ts`) — but that hand-shake runs over the
// device mesh, and the Nest is not on it. Without this module every app request
// to the Nest got 401 after a removal, while the REMOVED device kept a working
// bearer + key and could read and delete everything here.
//
// The hand-over (`POST /nest/rotate`, no bearer — the Nest may hold a secret
// the sender no longer has):
//
//   { v: 1, issuer, issuer_jwk, rotated_at, sealed, sig }
//
//   sealed  PWCv1 envelope against THIS Nest's identity key (only the Nest can
//           open it) over `{ v: 2, nest, nest_key, nest_auth, rotated_at }`
//           (4307g — the byte key + token; v1 carried `account_secret`).
//   sig     the issuer's DEVICE signature over
//           `<nestId>nest-secret-handover<issuer><rotated_at><sealed>` —
//           software ECDSA (P1363, base64), Android keystore (same) or a
//           WebAuthn assertion (`WA1:`), exactly as the server accepts them.
//
// Taken only when ALL of these hold — every doubt ends without taking it
// (better the old secret than a foreign one):
//   1. issuer_jwk self-certifies `issuer` (device id = key fingerprint);
//   2. the signature verifies;
//   3. the envelope opens and names this Nest and the same `rotated_at`;
//   4. `rotated_at` is newer than the secret held here, and not in the future;
//   5. the server's device registry (`/identity/list`, asked AS this Nest)
//      still lists the issuer next to this Nest under the account anchor.
// Point 5 is what keeps the removed device out: it is unlinked at the server
// before the rotation starts, so its own "rotation" is refused here. Point 4
// keeps a captured older hand-over from being replayed.
//
// Pure Node crypto + the existing PWCv1 code — no third-party component.

import { createHash, createPublicKey, verify as cryptoVerify } from 'crypto';
import { deriveDeviceIdFromJwk, decryptNestHandover } from './account-crypto.js';
import { importPrivateKey, signWithKey } from '../identity.js';

/** Envelope form of the hand-over (also in the app, `nest-secret-handover.ts`).
 *  4307g: v2 carries the byte key + token instead of the account secret; v1
 *  from an older app is still taken (turned into them, the secret dropped). */
export const NEST_HANDOVER_VERSION = 2;
/** Upper bound of the request body. */
export const HANDOVER_MAX_BYTES = 16 * 1024;
/** A hand-over stamped further ahead than this is refused (wrong clock). */
const FUTURE_SLACK_MS = 10 * 60 * 1000;
const REGISTRY_TIMEOUT_MS = 10_000;

/** The signed string — the app builds exactly the same. */
export function handoverSignedData(nestId, issuer, rotatedAt, sealed) {
  return `${nestId}nest-secret-handover${issuer}${rotatedAt}${sealed}`;
}

// ── WebAuthn assertions (mirrors signaling-server `verifyWebAuthnAssertion`) ──

const WEBAUTHN_ORIGINS = new Set([
  ...['aregoland.eu', 'aregoland.de', 'aregoland.com'].flatMap((d) =>
    ['', 'www.', 'app.', 'dev.'].map((p) => `https://${p}${d}`)),
  'https://tauri.localhost', 'http://tauri.localhost', 'tauri://localhost',
  'aregoland://app.localhost',
]);

function webAuthnOriginHost(origin) {
  if (typeof origin !== 'string' || origin.length > 200) return null;
  let u;
  try { u = new URL(origin); } catch { return null; }
  if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname === 'localhost') return 'localhost';
  if (WEBAUTHN_ORIGINS.has(origin)) return u.hostname || null;
  return null;
}

function b64url(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function verifyWebAuthn(keyObject, payloadB64Url, data) {
  let payload;
  try { payload = JSON.parse(b64url(payloadB64Url).toString('utf8')); } catch { return false; }
  if (!payload || typeof payload.s !== 'string' || typeof payload.a !== 'string' || typeof payload.c !== 'string') return false;
  const authData = b64url(payload.a);
  const clientDataJSON = b64url(payload.c);
  let clientData;
  try { clientData = JSON.parse(clientDataJSON.toString('utf8')); } catch { return false; }
  if (clientData?.type !== 'webauthn.get' || clientData.crossOrigin === true) return false;
  const challenge = createHash('sha256').update(data, 'utf8').digest();
  if (!b64url(clientData.challenge ?? '').equals(challenge)) return false;
  const host = webAuthnOriginHost(clientData.origin);
  if (!host || authData.length < 37 || (authData[32] & 0x01) === 0) return false;
  if (!authData.subarray(0, 32).equals(createHash('sha256').update(host).digest())) return false;
  const signed = Buffer.concat([authData, createHash('sha256').update(clientDataJSON).digest()]);
  try {
    return cryptoVerify('sha256', signed, { key: keyObject, dsaEncoding: 'der' }, b64url(payload.s));
  } catch {
    return false;
  }
}

/** Verifies a device signature in any of the three forms an Aregoland device makes. */
export function verifyDeviceSignature(publicKeyJwk, signature, data) {
  if (typeof signature !== 'string' || !signature) return false;
  let keyObject;
  try {
    const { kty, crv, x, y } = publicKeyJwk ?? {};
    if (kty !== 'EC' || crv !== 'P-256') return false;
    keyObject = createPublicKey({ key: { kty, crv, x, y }, format: 'jwk' });
  } catch {
    return false;
  }
  if (signature.startsWith('WA1:')) return verifyWebAuthn(keyObject, signature.slice(4), data);
  try {
    return cryptoVerify('sha256', Buffer.from(data, 'utf8'), { key: keyObject, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

/**
 * Does the server's registry still list `issuer` next to this Nest under the
 * account anchor? Asked AS this Nest (signed `/identity/list`, the path the
 * server keeps for callers without a session). `linked` | `not_linked` |
 * `unanswered`.
 */
export async function issuerStillLinked({ serverUrl, eudiHash, nestId, identity, issuer, fetchImpl = fetch }) {
  try {
    const timestamp = new Date().toISOString();
    const privateKey = await importPrivateKey(identity.privateKeyJwk);
    const signature = await signWithKey(privateKey, `${nestId}identity_list${eudiHash}${timestamp}`);
    const res = await fetchImpl(`${serverUrl}/identity/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eudi_hash: eudiHash, device_id: nestId, signature, timestamp, public_key_jwk: identity.publicKeyJwk,
      }),
      signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
    });
    // 403: the Nest itself is no longer under the anchor — then nobody may
    // hand it a secret through this door.
    if (res.status === 403) return 'not_linked';
    if (!res.ok) return 'unanswered';
    const body = await res.json().catch(() => null);
    const list = Array.isArray(body?.linked_identities) ? body.linked_identities : null;
    // 4307au: the registry lists ids as the devices wrote them — compared in either spelling.
    if (!list || !list.some((d) => sameDeviceId(d?.device_id, nestId))) return 'unanswered';
    return list.some((d) => sameDeviceId(d?.device_id, issuer) && !d.is_separated) ? 'linked' : 'not_linked';
  } catch {
    return 'unanswered';
  }
}

/**
 * 4307au: a device id in either spelling — the app's 24 (or older 12) hex
 * digits, lowercase, no prefix (`src/app/auth/device-id.ts`, 376), or the
 * Nest's `AC-XXXX-…` groups (account-crypto.js). Both are the first bytes of
 * the same SHA-256 of the device key. Returns the uppercase hex, or '' when
 * the string is no device id.
 */
export function deviceIdHex(id) {
  const v = typeof id === 'string' ? id.trim() : '';
  if (/^[0-9a-fA-F]{24}$/.test(v) || /^[0-9a-fA-F]{12}$/.test(v)) return v.toUpperCase();
  if (/^AC-[0-9A-Fa-f]{4}(-[0-9A-Fa-f]{4}){2,5}$/.test(v)) return v.slice(3).replace(/-/g, '').toUpperCase();
  return '';
}

/**
 * Do two device ids name the same device? Equal hex, or a short 12-digit id
 * from before 329a that is the start of the full one (as the server's
 * self-certification accepts both widths).
 */
export function sameDeviceId(a, b) {
  const x = deviceIdHex(a);
  const y = deviceIdHex(b);
  if (!x || !y) return false;
  if (x.length === y.length) return x === y;
  return x.length === 12 ? y.startsWith(x) : x.startsWith(y);
}

/**
 * The hand-over door. `held()` → `{ rotatedAt }` of the secret held now;
 * `adopt(material, rotatedAt, verifier)` stores the new byte key + token (4307g)
 * — 6116bm: or, from a v3 hand-over, only the new verifier (material null). Returns
 * `{ status, body }` for the HTTP answer — 200 taken (or the same secret again),
 * 409 `stale` (this Nest already holds this or a newer one), 403 refused,
 * 503 registry not reachable (the app tries again), 400 malformed.
 */
export function createRotationDoor({ cfg, identity, account, held, adopt, log = () => {}, now = () => Date.now(), registry = issuerStillLinked }) {
  return async function handle(rawBody) {
    let msg;
    try { msg = JSON.parse(rawBody.toString('utf8')); } catch { msg = null; }
    const issuer = typeof msg?.issuer === 'string' ? msg.issuer : '';
    const rotatedAt = typeof msg?.rotated_at === 'string' ? msg.rotated_at : '';
    const sealed = typeof msg?.sealed === 'string' ? msg.sealed : '';
    // 4307au: the issuer as the app writes it (24 hex since 376) or as before (AC-…).
    if ((msg?.v !== NEST_HANDOVER_VERSION && msg?.v !== 1) || !deviceIdHex(issuer) || !sealed || !msg.issuer_jwk) {
      return { status: 400, body: { ok: false, error: 'bad_request' } };
    }
    const at = Date.parse(rotatedAt);
    if (!Number.isFinite(at) || new Date(at).toISOString() !== rotatedAt) {
      return { status: 400, body: { ok: false, error: 'bad_request' } };
    }
    if (at > now() + FUTURE_SLACK_MS) return { status: 403, body: { ok: false, error: 'future' } };
    const heldAt = Date.parse(held()?.rotatedAt ?? '');
    if (Number.isFinite(heldAt) && at <= heldAt) return { status: 409, body: { ok: false, error: 'stale' } };

    const nestId = account.deviceId;
    let derived;
    try { derived = await deriveDeviceIdFromJwk(msg.issuer_jwk); } catch { derived = null; }
    if (!sameDeviceId(derived, issuer)) return { status: 403, body: { ok: false, error: 'refused' } };
    if (!verifyDeviceSignature(msg.issuer_jwk, msg.sig, handoverSignedData(nestId, issuer, rotatedAt, sealed))) {
      return { status: 403, body: { ok: false, error: 'refused' } };
    }
    let inner;
    try { inner = await decryptNestHandover(identity.privateKeyJwk, nestId, sealed); } catch { inner = null; }
    if (!inner || inner.nest !== nestId || inner.rotatedAt !== rotatedAt) {
      return { status: 403, body: { ok: false, error: 'refused' } };
    }

    const linked = await registry({
      serverUrl: cfg.serverUrl, eudiHash: account.eudiHash, nestId, identity, issuer,
    });
    if (linked === 'unanswered') return { status: 503, body: { ok: false, error: 'registry_unreachable' } };
    if (linked !== 'linked') {
      log(`[nest-rotate] Neues Konto-Geheimnis von ${issuer} abgelehnt — das Gerät steht nicht (mehr) im Konto.`);
      return { status: 403, body: { ok: false, error: 'refused' } };
    }
    // 3005q: the stamp is kept as min(stamp, arrival). A device that is about to
    // be removed could post its own secret stamped up to FUTURE_SLACK_MS ahead;
    // kept as sent, that stamp outranked the owner's real rotation minutes
    // later (409 `stale`), and the Nest kept the removed device's secret. A
    // rotation cannot have happened after it arrived here.
    adopt(inner.material, new Date(Math.min(at, now())).toISOString(), inner.verifier ?? null);
    log(`[nest-rotate] Neues Konto-Geheimnis übernommen (Stand ${rotatedAt}, von ${issuer}). Das alte gilt hier nicht mehr.`);
    return { status: 200, body: { ok: true } };
  };
}
