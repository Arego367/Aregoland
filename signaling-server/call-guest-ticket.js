// The call guest ticket — signed by US for the house's node (5530du, card
// 6.25/6.73; the sibling of the child call cap ticket, call-cap-ticket.js).
//
// WHY: a guest of a house call is no member, so the house's age levels apply
// to him as at any entry. Our server asks its own account level
// (`spaceFskDenial`). A call that runs on the house's node cannot: the node
// must not learn anybody's age. So the guest's device carries a short ticket
// WE signed: `call-guest|<device_id>|<levels>|<exp>` — „this device may enter
// a house of exactly these levels". The node compares the levels with its own
// house's (daemon/admission.js `guestTicketHolds`).
//
// WHAT WE LEARN: that this device wants to enter some house of these levels.
// The ask names no house, no call and no inviter (4724w). What the node
// learns: only „may" — never the level, and nothing at all on a no.
//
// SHORT: 10 minutes. It is asked for when the guest accepts and shown once at
// the join; the seat then holds for the rest of the call. Nothing is stored.
//
// THE KEY is the admission key, as for the cap ticket; the first field keeps
// the kinds apart.

import { webcrypto } from 'node:crypto';
import { loadAdmissionKey } from './space-admission.js';

export const GUEST_TICKET_TTL_MS = 10 * 60 * 1000;

/** The signed string, word for word with daemon/admission.js. `levels` ascending. */
export function guestTicketCanonical({ device_id, levels, exp }) {
  return ['call-guest', device_id, levels.join(','), exp].join('|');
}

/** Signs a ticket for `device_id` and `levels`; `null` without a key — then none may be handed out. */
export async function signGuestTicket({ device_id, levels }, nowMs = Date.now()) {
  const key = await loadAdmissionKey();
  if (!key) return null;
  const ticket = { v: 1, device_id: String(device_id), levels: [...levels], exp: nowMs + GUEST_TICKET_TTL_MS };
  const sig = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(guestTicketCanonical(ticket)));
  return { ...ticket, signature: Buffer.from(sig).toString('base64') };
}
