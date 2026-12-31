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

/**
 * 5661ag: the key of our DEV server, its own since 22.12.2026 (5661af) so the
 * test devices can walk the way to a node's SFU. Only a node that is hung on
 * the dev server trusts it — a live node never does ({@link admissionKeysFor}).
 */
export const DEV_ADMISSION_KEYS = Object.freeze([
  {
    kty: 'EC',
    crv: 'P-256',
    x: 'FfR_82r5nDA8zP7j6sMXA6j4L5wD26JvWdGJkrPXz1g',
    y: 'XAZdfwcJiCLQ4s7AiiZhJgnhL3Evi-opsYNyDrHS9Hw',
  },
]);

const DEV_SERVER_HOSTS = new Set(['dev.aregoland.de', 'dev.aregoland.eu', 'dev.aregoland.com']);

/** The keys a node hung on `serverUrl` trusts: dev's on the dev server, live's everywhere else. */
export function admissionKeysFor(serverUrl) {
  try {
    const url = new URL(serverUrl);
    if (url.protocol === 'https:' && DEV_SERVER_HOSTS.has(url.hostname)) return DEV_ADMISSION_KEYS;
  } catch { /* not a URL: the live keys */ }
  return SPACE_ADMISSION_KEYS;
}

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
  return verifySigned(signature, admissionCanonical({ space_id, device_id, exp }), keys);
}

/** Does `signature` (base64 ECDSA P-256/SHA-256) sign `text` under one of `keys`? */
async function verifySigned(signature, text, keys) {
  let sig;
  try { sig = Uint8Array.from(Buffer.from(signature, 'base64')); } catch { return false; }
  const data = new TextEncoder().encode(text);
  for (const jwk of keys) {
    try {
      const key = await webcrypto.subtle.importKey('jwk', { ...jwk, ext: true, key_ops: ['verify'] },
        { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      if (await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, data)) return true;
    } catch { /* next key */ }
  }
  return false;
}

// 5715 — THE CHILD CALL CAP TICKET (cover 5714, CEO decision 5703c option A).
// The server signs `call-cap|<device_id>|<cap or ->|<exp>` with the SAME
// admission key (signaling-server/call-cap-ticket.js, word for word); the
// first field keeps it apart from an admission. The node's house call
// (house-call-line.js `join`) reads the cap from it, never from the device.

/** The cap a device has without a valid ticket: the strictest (fail-closed). */
export const CAP_WITHOUT_TICKET = 2;

export function capTicketCanonical({ device_id, cap, exp }) {
  return ['call-cap', device_id, cap === null || cap === undefined ? '-' : String(cap), exp].join('|');
}

/**
 * The cap `ticket` grants `deviceId` right now: null = no child cap, a number
 * = the guardian's cap. A missing, forged, expired or foreign ticket — or one
 * with a cap that is no whole number >= 2 — is CAP_WITHOUT_TICKET.
 * `keys` and `nowMs` are injectable for test runs only.
 */
export async function capFromTicket(ticket, { deviceId, nowMs = Date.now(), keys = SPACE_ADMISSION_KEYS }) {
  if (!ticket || typeof ticket !== 'object') return CAP_WITHOUT_TICKET;
  const { v, device_id, cap, exp, signature } = ticket;
  if (v !== 1 || typeof signature !== 'string' || !signature) return CAP_WITHOUT_TICKET;
  if (!deviceId || typeof device_id !== 'string' || idHex(device_id) !== idHex(deviceId)) return CAP_WITHOUT_TICKET;
  if (!Number.isFinite(exp) || exp <= nowMs) return CAP_WITHOUT_TICKET;
  if (cap !== null && !(Number.isInteger(cap) && cap >= 2)) return CAP_WITHOUT_TICKET;
  if (!(await verifySigned(signature, capTicketCanonical({ device_id, cap, exp }), keys))) return CAP_WITHOUT_TICKET;
  return cap;
}

// 5530du — THE CALL GUEST TICKET. A guest of the house's call is no member, so
// the house's age levels count for him; the node must not learn an age. The
// server signs `call-guest|<device_id>|<levels>|<exp>` („this device may enter
// a house of these levels", signaling-server/call-guest-ticket.js, word for word).

export function guestTicketCanonical({ device_id, levels, exp }) {
  return ['call-guest', device_id, levels.join(','), exp].join('|');
}

/**
 * Does `ticket` let `deviceId` into a house of `levels` right now? Its levels
 * must be exactly the house's; missing, forged, expired or foreign is a no.
 */
export async function guestTicketHolds(ticket, { deviceId, levels, nowMs = Date.now(), keys = SPACE_ADMISSION_KEYS }) {
  if (!ticket || typeof ticket !== 'object') return false;
  const { v, device_id, levels: named, exp, signature } = ticket;
  if (v !== 1 || typeof signature !== 'string' || !signature) return false;
  if (!deviceId || typeof device_id !== 'string' || idHex(device_id) !== idHex(deviceId)) return false;
  if (!Number.isFinite(exp) || exp <= nowMs) return false;
  if (!Array.isArray(named) || !Array.isArray(levels) || !levels.length || named.join(',') !== levels.join(',')) return false;
  return verifySigned(signature, guestTicketCanonical({ device_id, levels: named, exp }), keys);
}

function idHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}
