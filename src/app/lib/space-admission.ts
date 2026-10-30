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
import { houseServer, houseServerSync, houseText } from '@/app/lib/core/house-core';
import { houseFetchRule } from '@/app/lib/space-bans';


const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

export interface SpaceAdmissionTicket {
  v: 1;
  space_id: string;
  device_id: string;
  exp: number;
  signature: string;
}

const cache = new Map<string, SpaceAdmissionTicket>();
const pending = new Map<string, Promise<SpaceAdmissionTicket | null>>();

/**
 * A valid ticket for this house, from memory or freshly asked for. Never
 * throws; `null` when there is none to be had. 4010a: whether the held one
 * still serves (renewed five minutes before its end), the request and the
 * reading of its answer are the core's (`core/src/cards/house/server/
 * admission.rs`); the memory and the one request at a time stay here.
 */
export async function spaceAdmissionTicket(spaceId: string, nowMs: number = Date.now()): Promise<SpaceAdmissionTicket | null> {
  const held = spaceId ? cache.get(spaceId) : undefined;
  const at = houseText(nowMs);
  const kept = houseServerSync<'none' | 'held' | 'ask'>('spaceAdmissionHeld', { at, spaceId: houseText(spaceId), held: houseText(held) });
  if (kept === 'none') return null;
  if (kept === 'held') return held as SpaceAdmissionTicket;
  const running = pending.get(spaceId);
  if (running) return running;
  const ask = (async () => {
    const token = hausSessionToken(spaceId) /* 3301 (H1) */;
    const out = await houseServer<{ ticket: SpaceAdmissionTicket | null; memory: 'keep' | 'drop' | 'set' }>(
      'spaceAdmissionTicket', { at, spaceId: houseText(spaceId), token: houseText(token ?? undefined) }, { fetch: houseFetchRule(BASE) },
    );
    if (out.memory === 'drop') cache.delete(spaceId);
    if (out.memory === 'set' && out.ticket) cache.set(spaceId, out.ticket);
    return out.ticket;
  })().catch(() => null);
  pending.set(spaceId, ask);
  try { return await ask; } finally { pending.delete(spaceId); }
}

/** Test runs only: forget every held ticket. */
export function forgetSpaceAdmissionTickets(): void {
  cache.clear();
  pending.clear();
}
