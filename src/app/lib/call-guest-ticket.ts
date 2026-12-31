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
