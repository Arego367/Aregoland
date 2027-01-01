/**
 * 5530du — the call guest ticket (card 6.25/6.73).
 *
 * A guest of a house call is no member, so the house's age levels count for
 * him. A call on the house's own node cannot ask our server, and the node must
 * not learn an age. So this device asks our server for a signed „may enter a
 * house of these levels" (`POST /call-guest-ticket`,
 * `signaling-server/call-guest-ticket.js`) and shows it to the node once, at
 * the join (`daemon/admission.js` `guestTicketHolds`).
 *
 * What leaves the device: the session token and the levels the node named —
 * no house, no call, no inviter. What stays: nothing; the ticket lives in
 * memory for the one join.
 */
import { sessionTokenOfOwnDevice } from '@/app/lib/identities/haus-identity';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

export interface CallGuestTicket {
  v: 1;
  device_id: string;
  levels: number[];
  exp: number;
  signature: string;
}

/** A ticket as the server writes it, or null. */
export function readCallGuestTicket(raw: unknown): CallGuestTicket | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { v, device_id, levels, exp, signature } = raw as Record<string, unknown>;
  if (v !== 1 || typeof device_id !== 'string' || !device_id || device_id.length > 200) return null;
  if (typeof signature !== 'string' || !signature || signature.length > 200) return null;
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
  if (!Array.isArray(levels) || !levels.length || levels.length > 5 || !levels.every((l) => Number.isInteger(l))) return null;
  return { v: 1, device_id, levels: levels as number[], exp, signature };
}

/** Asks our server; null when it says no or does not answer (the node then refuses the join). Never throws. */
export async function askCallGuestTicket(deviceId: string, levels: readonly number[]): Promise<CallGuestTicket | null> {
  const token = sessionTokenOfOwnDevice(deviceId);
  if (!token || !levels.length) return null;
  try {
    const res = await fetch(`${BASE}/call-guest-ticket`, {
      method: 'POST',
      headers: { 'x-session-token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ levels }),
    });
    if (!res.ok) return null;
    const ticket = readCallGuestTicket((await res.json() as { ticket?: unknown }).ticket);
    return ticket?.device_id === deviceId ? ticket : null;
  } catch { return null; }
}

/** No longer than this: the ring waits for the answer. */
const MAY_ENTER_WAIT_MS = 4_000;

/**
 * 7197: the inviter's question before he rings: may this person enter this
 * house (`POST /call-guest-ask`)? The node cannot say it, and the guest's own
 * ticket comes only when he accepts: a phone rang for a call its owner may not
 * join. Our server takes the levels it holds itself and answers only an
 * insider, and only for a house for 18 alone, so that nobody narrows a child's
 * level down. `unknown` (any other house, no answer) rings; the join stays
 * closed without the ticket. Never throws.
 *
 * What leaves the device: the session token of the id the house knows me by,
 * the guest's device id, the house id. What comes back: yes or no, no level.
 */
export async function askGuestMayEnter(ownDeviceId: string, guestDeviceId: string, spaceId: string): Promise<'yes' | 'no' | 'unknown'> {
  const token = sessionTokenOfOwnDevice(ownDeviceId);
  if (!token) return 'unknown';
  try {
    const res = await fetch(`${BASE}/call-guest-ask`, {
      method: 'POST',
      headers: { 'x-session-token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: guestDeviceId, space_id: spaceId }),
      signal: AbortSignal.timeout(MAY_ENTER_WAIT_MS),
    });
    if (res.ok) return 'yes';
    return res.status === 403 && (await res.json() as { error?: unknown }).error === 'not_possible' ? 'no' : 'unknown';
  } catch { return 'unknown'; }
}
