/**
 * 5714a — the child call cap ticket (CEO 5703c option A, card 6.25/6.73).
 *
 * A house call on the house's node (`daemon/house-call-line.js`) must keep a
 * guardian's call cap, but the node may not know who is a child (3404). So
 * the device carries a ticket our server signed (`POST /call-cap-ticket`,
 * `signaling-server/call-cap-ticket.js`): `{v, device_id, cap, exp,
 * signature}` over `call-cap|<device_id>|<cap or ->|<exp>`. It names only the
 * device and its cap (`null` = no cap) — no house, no call. Every device
 * fetches one, child or not; the node takes a missing one as the strictest
 * cap (5715).
 *
 * PER IDENTITY: the house line logs in as the house's identity
 * (`hausIdentity`), so the ticket is fetched with that identity's session
 * (`hausSessionToken`) and kept under its device id.
 *
 * KEPT ON THE DEVICE so a join works with our server out of reach: it lasts
 * 6 h; it is renewed at half its life (a timer), when the app comes to the
 * front and when a house line opens. A server that answers without a ticket
 * (no key, not signed in) leaves the held one as it is — it runs out by itself —
 * and is asked again after {@link ASK_AGAIN_MS} (6784: at the app's start the
 * house line may open before the session stands, and nothing asked again until
 * the next join, which then went without a ticket).
 *
 * What leaves the device: the request itself (the session token). What stays:
 * the ticket per identity (`aregoland.callCapTicket.v1.<device id>`, a cache
 * of the server's answer).
 */
import { localKeyFamily, readLocal, writeLocal, dropLocal } from '@/app/lib/local-store';
import { hausIdentity, hausSessionToken, sessionTokenOfOwnDevice } from '@/app/lib/identities/haus-identity';
import { onHouseLineOpen } from '@/app/lib/house-line';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

export interface CallCapTicket {
  v: 1;
  device_id: string;
  cap: number | null;
  exp: number;
  signature: string;
}

/** The ticket's life on the server (call-cap-ticket.js CAP_TICKET_TTL_MS). */
export const CALL_CAP_TICKET_TTL_MS = 6 * 60 * 60 * 1000;

/** 6784: an ask that brought no fresh ticket is repeated after this. */
const ASK_AGAIN_MS = 2 * 60_000;

const ticketKey = localKeyFamily('aregoland.callCapTicket.v1.', {
  stays: 'cache',
  why: 'The server-signed call cap ticket of this identity (5714a): a cache of POST /call-cap-ticket, renewed at half its life; another device fetches its own.',
});

/** A ticket as the server writes it, or null. */
export function readCallCapTicket(raw: unknown): CallCapTicket | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { v, device_id, cap, exp, signature } = raw as Record<string, unknown>;
  if (v !== 1 || typeof device_id !== 'string' || !device_id || typeof signature !== 'string' || !signature) return null;
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
  if (cap !== null && (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 2)) return null;
  if (device_id.length > 200 || signature.length > 200) return null;
  return { v: 1, device_id, cap, exp, signature };
}

/** The held ticket of `deviceId` while it holds, else null. */
export function heldCallCapTicket(deviceId: string | null | undefined, nowMs: number = Date.now()): CallCapTicket | null {
  if (!deviceId) return null;
  let parsed: unknown = null;
  try { parsed = JSON.parse(readLocal(ticketKey(deviceId)) ?? 'null'); } catch { parsed = null; }
  const ticket = readCallCapTicket(parsed);
  if (!ticket || ticket.device_id !== deviceId || ticket.exp <= nowMs) return null;
  return ticket;
}

/** Is the held ticket past half its life (or missing)? Then it is asked for anew. */
export function callCapTicketDue(ticket: CallCapTicket | null, nowMs: number = Date.now()): boolean {
  return !ticket || ticket.exp - nowMs <= CALL_CAP_TICKET_TTL_MS / 2;
}

const pending = new Map<string, Promise<CallCapTicket | null>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const houses = new Set<string>();

function planRenewal(spaceId: string, ticket: CallCapTicket | null): void {
  const before = timers.get(spaceId);
  if (before) clearTimeout(before);
  const wait = ticket ? Math.max(60_000, ticket.exp - CALL_CAP_TICKET_TTL_MS / 2 - Date.now()) : ASK_AGAIN_MS;
  timers.set(spaceId, setTimeout(() => { timers.delete(spaceId); void renewCallCapTicket(spaceId); }, wait));
}

/** Asks our server and keeps the answer; null when it brought none. */
async function fetchTicket(deviceId: string, token: string): Promise<CallCapTicket | null> {
  const res = await fetch(`${BASE}/call-cap-ticket`, { method: 'POST', headers: { 'x-session-token': token } });
  if (!res.ok) return null;
  const ticket = readCallCapTicket((await res.json() as { ticket?: unknown }).ticket);
  if (!ticket || ticket.device_id !== deviceId) return null;
  writeLocal(ticketKey(deviceId), JSON.stringify(ticket));
  return ticket;
}

/** 5530du: the ticket of an own device that is a guest in a house's call (no house to renew it for). Never throws. */
export async function callCapTicketOfDevice(deviceId: string): Promise<CallCapTicket | null> {
  const held = heldCallCapTicket(deviceId);
  const token = sessionTokenOfOwnDevice(deviceId);
  if (!callCapTicketDue(held) || !token || withheld.has(deviceId)) return held;
  try { return await fetchTicket(deviceId, token) ?? held; } catch { return held; }
}

/**
 * The ticket of `spaceId`'s identity: the held one while it is in its first
 * half, else asked for anew (the held one stays when the ask brings none).
 * Never throws.
 */
export async function renewCallCapTicket(spaceId: string): Promise<CallCapTicket | null> {
  const deviceId = hausIdentity(spaceId)?.deviceId ?? null;
  if (!spaceId || !deviceId || withheld.has(deviceId)) return null;
  houses.add(spaceId);
  const held = heldCallCapTicket(deviceId);
  if (held && !callCapTicketDue(held)) { if (!timers.has(spaceId)) planRenewal(spaceId, held); return held; }
  const running = pending.get(deviceId);
  if (running) return running;
  const ask = (async () => {
    const token = hausSessionToken(spaceId);
    if (!token) return held;
    const ticket = await fetchTicket(deviceId, token);
    if (!ticket) return held;
    planRenewal(spaceId, ticket);
    return ticket;
  })().catch(() => held);
  pending.set(deviceId, ask);
  try {
    const got = await ask;
    if (callCapTicketDue(got)) planRenewal(spaceId, null);
    return got;
  } finally { pending.delete(deviceId); }
}

const withheld = new Set<string>();

/**
 * Test devices only (6784, `house.node-call` step `third`): this identity
 * holds no ticket and gets none until the returned function is called.
 */
export function withholdCallCapTicket(deviceId: string): () => void {
  withheld.add(deviceId);
  dropLocal(ticketKey(deviceId));
  return () => { withheld.delete(deviceId); };
}

let started = false;

/** Keeps the tickets fresh: at every house line opening and when the app comes to the front. */
export function startCallCapTickets(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  onHouseLineOpen((spaceId) => { void renewCallCapTicket(spaceId); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    for (const spaceId of houses) void renewCallCapTicket(spaceId);
  });
}

