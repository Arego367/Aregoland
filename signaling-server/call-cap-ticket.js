// The child call cap ticket — signed by US for the house's node (cover 5714,
// CEO decision 5703c option A, card 6.25/6.73).
//
// WHY: a guardian may cap how many people a child's call holds
// (`max_call_participants` below the mesh, 24d). Our server gates its own
// house call with the stored switch (space_call_join). A house call that runs
// on the house's node (`daemon/house-call-line.js`) cannot ask us — and since
// 3404 neither the house nor the node knows who is a child or who guards whom,
// and must not learn it. So the device carries a short ticket WE signed:
// `call-cap|<device_id>|<cap or ->|<exp>`. It names the device the node line
// proved and the cap that holds for it, nothing else: no house, no call, no
// guardian, not even "child" — a capped device and an uncapped one differ only
// in the number (4724w).
//
// FAIL-CLOSED ON THE NODE: a missing, forged, expired or foreign ticket counts
// as the strictest cap (2) there (5715). So every device fetches its ticket,
// child or not, and keeps it on the device so a join works offline too.
//
// SHORT: `CAP_TICKET_TTL_MS` (6 h). A lifted or lowered cap reaches the node at
// the device's next renewal (it renews at half the life), at the latest when
// the old ticket runs out.
//
// STATELESS: nothing is stored. Each renewal tells us that this device is
// still in use — no more than its session already does.
//
// THE KEY: the admission key (`SPACE_ADMISSION_SIGNING_KEY`,
// space-admission.js), whose public part every node already has pinned
// (`daemon/admission.js`). The first field of the signed string keeps the two
// apart: a cap ticket starts with `call-cap`, an admission with
// `space-admission`, so neither can be read as the other.
//
// The canonical string is part of the promise: word for word with the node's
// check (5715) and `src/app/lib/call-cap-ticket.ts`.

import { webcrypto } from 'node:crypto';
import { loadAdmissionKey } from './space-admission.js';

/** How long a ticket holds. Short: a changed cap must reach the node soon. */
export const CAP_TICKET_TTL_MS = 6 * 60 * 60 * 1000;

/** The signed string. Field order is part of the promise; no cap is `-`. */
export function capTicketCanonical({ device_id, cap, exp }) {
  return ['call-cap', device_id, cap === null || cap === undefined ? '-' : String(cap), exp].join('|');
}

/**
 * The cap a ticket names for this device: the guardian's value when it is a
 * real limit (below the mesh), else `null` (no child cap). The same rule as
 * the server's own join gate — the default 8 and the FSK-12 lift are no limit.
 */
export function capForTicket(maxParticipants, meshCap) {
  const n = Number(maxParticipants);
  if (!Number.isFinite(n) || n <= 0 || n >= meshCap) return null;
  return Math.max(2, Math.floor(n));
}

/**
 * Signs a ticket for `device_id` with `cap`, valid until `nowMs + TTL`.
 * `null` without a key — then NO ticket may be handed out.
 */
export async function signCapTicket({ device_id, cap }, nowMs = Date.now()) {
  const key = await loadAdmissionKey();
  if (!key) return null;
  const ticket = { v: 1, device_id: String(device_id), cap: cap ?? null, exp: nowMs + CAP_TICKET_TTL_MS };
  const sig = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(capTicketCanonical(ticket)));
  return { ...ticket, signature: Buffer.from(sig).toString('base64') };
}
