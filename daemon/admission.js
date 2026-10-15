// The node checks our admission ticket OFFLINE (cover 3299, card 6.71/6.73).
//
// Before it hands a device an SFU token, the node wants a ticket
// `space-admission|<space_id>|<device_id>|<exp>` signed by the Aregoland server
// after its ban check (signaling-server/space-admission.js). The node asks
// nobody: it checks the signature against the public key below, that the
// house is ITS house, that the device is the one the request is for, and that
// the ticket has not run out.
//
// THE KEY IS PINNED HERE, not fetched: a node that took the key from the
// network could be handed another key by whoever answers. A LIST, so a key
// can be replaced without refusing every ticket in between (both stand for
// one release). The private part was made on the app server on 15.10.2026
// 14:29 UTC and never left it (3299o).
//
// The canonical string is word for word with signaling-server/space-admission.js.

import { webcrypto } from 'node:crypto';

export const SPACE_ADMISSION_KEYS = Object.freeze([
  {
    kty: 'EC',
    crv: 'P-256',
    x: 'Uyd-BrMLNt8F42ODqir1heY2x05PpSsQv2NTe-CTl0s',
    y: 'XaE2_y29N3zCTTU12IT9l2Y5GZfHPTuklu7kkTwHRds',
  },
]);

export function admissionCanonical({ space_id, device_id, exp }) {
  return ['space-admission', space_id, device_id, exp].join('|');
}

/**
 * Is `ticket` a valid admission of `deviceId` into `spaceId` right now?
 * `keys` and `nowMs` are injectable for test runs only.
 */
export async function verifyAdmission(ticket, { spaceId, deviceId, nowMs = Date.now(), keys = SPACE_ADMISSION_KEYS }) {
  if (!ticket || typeof ticket !== 'object') return false;
  const { v, space_id, device_id, exp, signature } = ticket;
  if (v !== 1 || typeof signature !== 'string' || !signature) return false;
  if (!spaceId || space_id !== spaceId) return false;
  if (!deviceId || device_id !== deviceId) return false;
  if (!Number.isFinite(exp) || exp <= nowMs) return false;
  let sig;
  try { sig = Uint8Array.from(Buffer.from(signature, 'base64')); } catch { return false; }
  const data = new TextEncoder().encode(admissionCanonical({ space_id, device_id, exp }));
  for (const jwk of keys) {
    try {
      const key = await webcrypto.subtle.importKey('jwk', { ...jwk, ext: true, key_ops: ['verify'] },
        { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      if (await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, data)) return true;
    } catch { /* next key */ }
  }
  return false;
}
