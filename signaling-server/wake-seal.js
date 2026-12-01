// The sealed part of a wake-up (cover sheet 3407).
//
// An FCM data message and an APNs payload are readable by Google and Apple.
// Until 3407 the wake-up carried its `kind` in clear — and the kinds include
// `family` and `guardian`: per token and time the push provider could see that
// a device gets guardian or family wakes, which marks a child's or a
// guardian's phone. The room was blinded since 905a (`rn`/`rt`); the kind not.
//
// Now the kind — and with it `quiet` and `test` — travels sealed:
//   • the app makes a random 32-byte WAKE KEY once per install, keeps it on the
//     device (PushTokenStore.kt) and hands it to us with /push/register;
//   • we store it beside the token (push_tokens.wake_key) and seal each wake-up
//     with AES-256-GCM under it — field `s` = base64url(nonce ‖ ciphertext ‖ tag);
//   • the plaintext is padded to a fixed length, so the size of `s` does not
//     tell the kinds apart either (`message` and `guardian` look the same).
// The provider sees `_t:'wakeup'`, a fresh nonce and a fixed-size blob — the
// same for every kind. The app opens it (WakeSeal.kt) and continues exactly as
// with the clear fields.
//
// The associated data names the purpose, so a sealed wake-up is never taken
// for anything else sealed under the same key.

import { createCipheriv, randomBytes } from 'crypto';

export const WAKE_SEAL_AAD = 'aregoland-wake-v1';
/** Fixed plaintext length: the longest form `{"k":"calendar","q":1,"t":1}` is 28 bytes. */
export const WAKE_SEAL_PLAIN_LEN = 48;

/** A wake key is exactly 32 bytes, base64url without padding (43 chars). */
export function isValidWakeKey(key) {
  return typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key)
    && Buffer.from(key, 'base64url').length === 32;
}

/**
 * Seals `{kind, quiet, test}` under the device's wake key. Returns null when the
 * key is missing or malformed — the caller then sends no kind at all, or the
 * legacy form (see `legacyWakeKind`).
 */
export function sealWake(wakeKey, { kind = null, quiet = false, test = false } = {}) {
  if (!isValidWakeKey(wakeKey)) return null;
  const inner = {};
  if (kind) inner.k = String(kind);
  if (quiet) inner.q = 1;
  if (test) inner.t = 1;
  const json = JSON.stringify(inner);
  if (Buffer.byteLength(json, 'utf8') > WAKE_SEAL_PLAIN_LEN) return null;
  const plain = Buffer.from(json.padEnd(WAKE_SEAL_PLAIN_LEN, ' '), 'utf8');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(wakeKey, 'base64url'), nonce);
  cipher.setAAD(Buffer.from(WAKE_SEAL_AAD, 'utf8'));
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([nonce, ct, cipher.getAuthTag()]).toString('base64url');
}

/**
 * The kind an app WITHOUT a wake key (an install from before 3407) still gets
 * in clear, so its notifications keep working until it re-registers with a key.
 * `family` and `guardian` — the two that mark a child's or guardian's device —
 * never go out in clear again: they become the plain `message` wake-up (the
 * woken page puts the real line in from its own data).
 */
export function legacyWakeKind(kind) {
  if (kind === 'family' || kind === 'guardian') return 'message';
  // 3495j: an app from before 3407 knows no `seen` — for it this is the plain
  // silent own-device wake it always got.
  if (kind === 'seen') return 'sync';
  // 5562: an app from before 5562 knows no `nest` — it would read „Neue
  // Nachricht". For it the Nest's wake stays a silent catch-up.
  if (kind === 'nest') return 'sync';
  return kind;
}
