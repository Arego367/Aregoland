// 1859 — A frame the SERVER built can prove that it did.
//
// THE FINDING (1298 step C, 1301q). The inbox connection carries two kinds of
// frames side by side: frames the server builds after it checked something
// (`/sym-pairing` checked the sender's signature, the WS `child_profile_sync`
// checked that the sender is a guardian of the child) and frames a stranger
// relays into `inbox:<id>` verbatim. On the receiving device both look the
// same, so "came over the wire" proved nothing, and every check the server
// made could be skipped by relaying the frame instead (S13, S17).
//
// THE KEY. The app draws a fresh random key for every connection and sends it
// inside its own signed `auth` (over TLS). It never leaves the server again:
// nobody else ever learns it, not even a device of the same account. The
// server keeps it on the proven session, in memory, for as long as the
// connection lives (S2 — nothing is stored).
//
// THE PROOF. A frame the server builds for such a connection gets one field
// appended at the very end: `"srv":"<HMAC-SHA256 hex>"`, computed over the
// exact text before the field. The relay path forwards a stranger's text
// verbatim and cannot compute the field, because it does not know the key.
// Appending instead of re-serialising means the receiver checks the bytes it
// got, not a re-ordering of them.
//
// WHAT THIS IS NOT. It does not protect against a server that has been taken
// over (S9) — such a server can attest whatever it wants. It only takes the
// server's voice away from everybody who is not the server.
//
// The receiving half is `src/app/lib/server-frame-proof.ts`; both sides are
// computed against each other by `tests/server-frame-proof.smoke.mjs`.

import { createHmac } from 'crypto';

/** Domain separator — the MAC can be confused with no other HMAC in the system. */
export const SERVER_FRAME_DOMAIN = 'aregoland-server-frame:v1\n';

const FRAME_KEY_RE = /^[0-9a-f]{64}$/;

/** The key from a client's `auth`, or null when it is missing or malformed. */
export function readFrameKey(value) {
  return typeof value === 'string' && FRAME_KEY_RE.test(value) ? value : null;
}

/**
 * Appends the attestation to a JSON object text. Anything that is not an
 * object text (or has no key) goes out unchanged — an unattested frame is
 * simply one the receiver does not take as the server's word.
 */
export function attestFrame(frameKey, text) {
  if (!readFrameKey(frameKey) || typeof text !== 'string') return text;
  if (text.length < 3 || text[0] !== '{' || !text.endsWith('}')) return text;
  const mac = createHmac('sha256', Buffer.from(frameKey, 'hex'))
    .update(SERVER_FRAME_DOMAIN + text)
    .digest('hex');
  return `${text.slice(0, -1)},"srv":"${mac}"}`;
}
