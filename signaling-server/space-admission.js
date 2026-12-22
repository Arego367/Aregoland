// The admission ticket for a Haus with a node — signed by US after the ban
// check (cover 3299, Aras 3217 Q113 point 5, card 6.71).
//
// WHY: a node admits whoever comes to it. Today the only door to a node is
// the SFU path (6.25), and that request passes our server, which checks the
// call seat. Once the Haus no longer goes through us, the node must be able to
// turn away someone it cannot ask us about — a banned person who knows its
// address. So before we let a device in, we sign a short ticket
// `space-admission|<space_id>|<device_id>|<exp>`, and the node checks it
// OFFLINE against our public key, pinned in the daemon (`daemon/admission.js`).
//
// STATELESS: nothing is stored. A renewal is asking again; a ban set after
// admission is refused at the next renewal, and the old ticket runs out by
// itself (`ADMISSION_TTL_MS`). Each renewal tells us that this device is still
// in that Haus — that is the price, named on the card.
//
// THE KEY: the private part stands as `SPACE_ADMISSION_SIGNING_KEY` (PKCS8,
// base64) in the app server's environment — the same path as
// `FOUNDER_TRANSFER_SIGNING_KEY` (transfer-approval.js), made ON the machine on
// 15.10.2026 (3299o) and never off it. Its OWN key, not the founder key: a
// ticket can never be read as a founder approval or the other way round, and
// either can be replaced alone. Without a key there is no ticket (fail-closed;
// the route answers 503). Dev has a key of its OWN since 22.12.2026 (5661af),
// trusted only by a node hung on the dev server (`admissionKeysFor`).
//
// The canonical string is part of the promise: word for word with
// `daemon/admission.js`.

import { webcrypto } from 'node:crypto';

/** How long a ticket holds. Short: a ban must reach a sitting member soon. */
export const ADMISSION_TTL_MS = 60 * 60 * 1000;

/** The signed string. Field order is part of the promise. */
export function admissionCanonical({ space_id, device_id, exp }) {
  return ['space-admission', space_id, device_id, exp].join('|');
}

// Loaded once as ONE promise (see transfer-approval.js for why not a flag).
let keyLoad = null;

export function loadAdmissionKey() {
  if (!keyLoad) keyLoad = importAdmissionKey();
  return keyLoad;
}

async function importAdmissionKey() {
  const raw = process.env.SPACE_ADMISSION_SIGNING_KEY;
  if (!raw || !raw.trim()) return null;
  try {
    const pkcs8 = Uint8Array.from(Buffer.from(raw.trim(), 'base64'));
    return await webcrypto.subtle.importKey('pkcs8', pkcs8, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  } catch (e) {
    console.error('[Einlass-3299] SPACE_ADMISSION_SIGNING_KEY unbrauchbar:', String(e?.message || e).slice(0, 120));
    return null;
  }
}

/** Test runs only: forget the loaded key so the environment counts again. */
export function forgetAdmissionKey() {
  keyLoad = null;
}

/**
 * Signs a ticket for this device in this Haus, valid until `nowMs + TTL`.
 * `null` without a key — then NO ticket may be handed out.
 */
export async function signAdmission({ space_id, device_id }, nowMs = Date.now()) {
  const key = await loadAdmissionKey();
  if (!key) return null;
  const ticket = { v: 1, space_id: String(space_id), device_id: String(device_id), exp: nowMs + ADMISSION_TTL_MS };
  const sig = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(admissionCanonical(ticket)));
  return { ...ticket, signature: Buffer.from(sig).toString('base64') };
}

/**
 * The ticket a client hands along with its SFU request, reduced to its known
 * fields — the server does not check it (the node does), it only keeps junk
 * and size off the node's line. `null` if it is no ticket at all.
 */
export function admissionForRelay(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { v, space_id, device_id, exp, signature } = raw;
  if (v !== 1 || typeof space_id !== 'string' || typeof device_id !== 'string'
    || !Number.isFinite(exp) || typeof signature !== 'string') return null;
  if (space_id.length > 200 || device_id.length > 200 || signature.length > 200) return null;
  return { v, space_id, device_id, exp, signature };
}
