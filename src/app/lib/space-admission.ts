/**
 * The admission ticket for a Haus with a node (cover 3299, Aras 3217 Q113
 * point 5, card 6.71).
 *
 * A node hands out an SFU token only against a ticket `space-admission|
 * <space_id>|<device_id>|<exp>` that the Aregoland server signed after its
 * ban check (`POST /space-admission`); the node checks it offline with our
 * pinned key (`daemon/admission.js`). This module fetches the ticket and keeps
 * it IN MEMORY per house until shortly before it runs out — nothing is
 * stored on the device, a restart simply asks again.
 *
 * `null` means no ticket: the server has no key (dev), we are no member, a
 * ban catches us, or no line. The SFU request then goes without one and the
 * node refuses it — the call stays in the mesh, as for `sfu_unavailable`.
 */
import { hausSessionToken } from '@/app/lib/identities/haus-identity';


const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

export interface SpaceAdmissionTicket {
  v: 1;
  space_id: string;
  device_id: string;
  exp: number;
  signature: string;
}

/** Renew this long before the end, so a ticket never runs out mid-request. */
const RENEW_BEFORE_MS = 5 * 60 * 1000;

const cache = new Map<string, SpaceAdmissionTicket>();
const pending = new Map<string, Promise<SpaceAdmissionTicket | null>>();

function isTicket(x: unknown, spaceId: string): x is SpaceAdmissionTicket {
  if (!x || typeof x !== 'object') return false;
  const t = x as Record<string, unknown>;
  return t.v === 1 && t.space_id === spaceId && typeof t.device_id === 'string'
    && typeof t.exp === 'number' && Number.isFinite(t.exp) && typeof t.signature === 'string';
}

/**
 * A valid ticket for this house, from memory or freshly asked for. Never
 * throws; `null` when there is none to be had.
 */
export async function spaceAdmissionTicket(spaceId: string, nowMs: number = Date.now()): Promise<SpaceAdmissionTicket | null> {
  if (!spaceId) return null;
  const held = cache.get(spaceId);
  if (held && held.exp - RENEW_BEFORE_MS > nowMs) return held;
  const running = pending.get(spaceId);
  if (running) return running;
  const ask = (async () => {
    const token = hausSessionToken(spaceId) /* 3301 (H1) */;
    if (!token) return null;
    try {
      const res = await fetch(`${BASE}/space-admission`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-session-token': token },
        body: JSON.stringify({ space_id: spaceId }),
      });
      if (!res.ok) { cache.delete(spaceId); return null; }
      const data = await res.json().catch(() => null) as { ticket?: unknown } | null;
      if (!isTicket(data?.ticket, spaceId)) return null;
      cache.set(spaceId, data.ticket);
      return data.ticket;
    } catch {
      return null;
    }
  })();
  pending.set(spaceId, ask);
  try { return await ask; } finally { pending.delete(spaceId); }
}

/** Test runs only: forget every held ticket. */
export function forgetSpaceAdmissionTickets(): void {
  cache.clear();
  pending.clear();
}
