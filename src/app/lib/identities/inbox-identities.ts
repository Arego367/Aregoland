/**
 * 3301 (F6): one inbox line carries all of the person's identities.
 *
 * Every identity on its own socket would cost a socket, a keep-alive and an
 * unaligned radio wake-up each — at twenty profiles noticeable battery and
 * twenty times the server lines (3217bh). So the main line, once its own `auth`
 * is proven, proves each further identity this device carries
 * (`auth_identity`, signed with that identity's key, bound to this line —
 * `getIdentityLineProof`). The server answers with that identity's own session
 * token (`auth_identity_ok`), kept per identity for HTTP calls made on its
 * behalf ({@link getIdentitySessionToken}).
 *
 * WHAT REACHES THE LINE FOR ANOTHER IDENTITY, AND WHAT HAPPENS TO IT. The server
 * tags every such frame with the identity: an inbox relay names its room
 * (`room: "inbox:<id>"`), a server frame carries `for_identity`. Such a frame
 * never reaches the main identity's handlers — {@link routeIdentityFrame} takes
 * it first and hands it to the handler registered for that identity, or drops
 * it.
 *
 * THE INBOX ROOM IS JOINED ONLY WHEN A HANDLER EXISTS. A frame relayed into a
 * room counts as delivered and the sender drops it from its outbox; a joined
 * room nobody reads would lose messages. Until a handler is registered
 * (`registerIdentityInbox`, the identity-aware listener of 3301 H3) the
 * identity is proven and holds its token, but its messages keep waiting with
 * the sender as before — and it is woken by push (F5).
 *
 * THE MAIN LISTENER'S GATE RUNS FIRST. `use-inbox-listener.ts` asks
 * `admitInboxMessage` before it calls {@link routeIdentityFrame}: a frame for
 * another identity passes the same sender-proof table as every frame, and a
 * type without an entry there never reaches an identity's handler either
 * (3301 H3 routes the identity's own frames with that in mind).
 */

import { getIdentityLineProof } from '@/app/auth/ownership-proof';
import { sessionTokenEndsAt, sessionTokenSpent } from '@/app/auth/session-token';
import type { InboxProofContext } from '@/app/lib/inbox-sender-proof';
import { dropLocal, listLocalKeys } from '@/app/lib/local-store';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { IDENTITY_SESSION_TOKEN_PREFIX, listIdentityKeyIds, readIdentityKeys } from './keys';

/**
 * 3359: like the page's token (`session-token.ts`), a further identity's token
 * counts only once this run's line has been handed it — kept in memory, never
 * read back from an earlier run (the server forgets its tokens on a restart and
 * after 12 h). Versions before 3359 stored it under this prefix; those copies
 * are dropped once.
 */
const RETIRED_TOKEN_PREFIX = IDENTITY_SESSION_TOKEN_PREFIX;
/** 3961c: with the time it ends (`sessionTokenEndsAt`, null: no lifetime named). */
const tokens = new Map<string, { token: string; endsAt: number | null }>();
let retiredDropped = false;

function dropRetiredTokens(): void {
  if (retiredDropped) return;
  retiredDropped = true;
  for (const key of listLocalKeys(RETIRED_TOKEN_PREFIX)) dropLocal(key);
}

/**
 * The session token of a further identity (by its identity id), or null. It
 * goes with the identity's keys: an identity forgotten here has none.
 */
export function getIdentitySessionToken(identityId: string): string | null {
  dropRetiredTokens();
  if (!identityId) return null;
  if (!readIdentityKeys(identityId)) { tokens.delete(identityId); return null; }
  const held = tokens.get(identityId);
  if (!held) return null;
  // 3961c: past its end it counts no more — proven again on the open line
  // instead of a call that can only come back 401 (as `getSessionToken`).
  if (sessionTokenSpent(held.endsAt)) { dropRefusedIdentitySessionToken(held.token); return null; }
  return held.token;
}

/**
 * 3301 (H2): keep a further identity's token that came on ANOTHER line of it
 * (a Haus call line logged in as that identity) — never into the page's slot.
 */
export function setIdentitySessionToken(identityId: string, token: string, ttlMs?: unknown): void {
  dropRetiredTokens();
  if (identityId && token) tokens.set(identityId, { token, endsAt: sessionTokenEndsAt(ttlMs) });
}

/**
 * 3359: a token-only call as a further identity came back 401 — that token no
 * longer counts. The main line's next login proves the identity again
 * (`auth_identity_ok`) and brings a fresh one.
 */
export function dropRefusedIdentitySessionToken(token: string | null | undefined): void {
  if (!token) return;
  let dropped = false;
  for (const [id, held] of tokens) if (held.token === token) { tokens.delete(id); dropped = true; }
  // 2702fo: prove it again on the open line instead of waiting for the next login.
  if (dropped) void proveMissingIdentitiesOnLine().catch(() => 0);
}

/**
 * 3301 (H3): the frame types an identity's instance of the inbox handler runs —
 * the Haus branches. Child, guardian, contact, device, nest and account frames
 * are the page's alone; a further identity's AL-ID change and end are asked of
 * the server as that identity (`use-inbox-listener.ts`). Since 3301 H4d also
 * the contact request to it and the pairing that answers it.
 */
export const IDENTITY_INBOX_TYPES: ReadonlySet<unknown> = new Set([
  'space_sync', 'space_sync_enc', 'space_sync_request', 'space_sender_key_share',
  'space_node_registered', 'space_node_revoked', 'space_grace_expired', 'space_founder_transfer',
  'space_founder_gone', 'node_wishes', 'node_report', 'join_request', 'join_response',
  // 3510cy: the house node's Olm message to this identity's device.
  'node_olm_from',
  // 3301 (H4d): 1:1 under the identity — a request to it, a pairing answering it.
  'contact_request', 'sym_pairing',
  // 2826m: the knock on its pair room with someone it has not opened.
  'pair_knock',
  // 5725: a house's time block on this identity, set or lifted (a wake-up).
  'soft_block_set', 'soft_block_revoked',
  // 7197x: a house set or lifted a ban on somebody (a wake-up).
  'house_doors_changed',
]);

/** The line and the attested sender a frame for another identity came with. */
export interface IdentityFrameContext {
  ws: WebSocket;
  auth?: InboxProofContext;
}

/** What a frame for another identity is handed to. */
export type IdentityFrameHandler = (msg: Record<string, unknown>, ctx: IdentityFrameContext) => void;

const handlers = new Map<string, IdentityFrameHandler>(); // identity id → handler
/** 3301 (H3): called when the identity is proven on the line (it pulls what waits for it). */
const provenListeners = new Map<string, () => void>();
/** Device id (under an identity) → identity id, for the identities proven on the line. */
const provenOnLine = new Map<string, string>();
/** Answers this line still waits for: device id → identity id. */
const awaited = new WeakMap<WebSocket, Map<string, string>>();
let currentLine: WebSocket | null = null;
/** The page's own device id on {@link currentLine} — never proven as a further identity. */
let currentOwnDeviceId: string | null = null;
/**
 * 2702fo: how often each identity was proven on a line. An identity made or
 * bound after the line's login, or whose token the server refused (3359), is
 * proven again on the same line — at most {@link PROOFS_PER_LINE} times, so a
 * server that keeps refusing cannot turn this into a loop.
 */
const proofsOnLine = new WeakMap<WebSocket, Map<string, number>>();
const PROOFS_PER_LINE = 3;

/** 3386h: told the device id of every further identity that got its token on the line. */
const tokenListeners = new Set<(deviceId: string) => void>();

/**
 * 3386h: run `fn` whenever a further identity is proven on the line and holds
 * its token — the moment a call as that identity can go out. Returns the
 * unsubscribe function.
 */
export function onIdentityTokenArrived(fn: (deviceId: string) => void): () => void {
  tokenListeners.add(fn);
  return () => { tokenListeners.delete(fn); };
}

function joinInbox(ws: WebSocket, deviceId: string): void {
  try { ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${deviceId}` })); } catch { /* line gone */ }
}

/**
 * Prove every further identity of this device on `ws` (the main line, after its
 * own proven `auth_ok`). The identity the page itself runs under is the line's
 * own and is skipped.
 */
export async function proveIdentitiesOnLine(ws: WebSocket, ownDeviceId: string): Promise<number> {
  currentLine = ws;
  currentOwnDeviceId = ownDeviceId;
  provenOnLine.clear();
  let sent = 0;
  for (const identityId of listIdentityKeyIds()) {
    if (await proveOne(ws, identityId, ownDeviceId)) sent++;
  }
  return sent;
}

/** Prove one further identity on `ws` — false when it is the page's own, unknown here, or the line is gone. */
async function proveOne(ws: WebSocket, identityId: string, ownDeviceId: string): Promise<boolean> {
  if (identityId === activeSignalIdentityId()) return false;
  const keys = readIdentityKeys(identityId);
  if (!keys || keys.deviceId === ownDeviceId) return false;
  let counts = proofsOnLine.get(ws);
  if (!counts) { counts = new Map(); proofsOnLine.set(ws, counts); }
  const n = counts.get(identityId) ?? 0;
  if (n >= PROOFS_PER_LINE) return false;
  const proof = await getIdentityLineProof(ws, keys);
  if (!proof || ws.readyState !== WebSocket.OPEN) return false;
  let waiting = awaited.get(ws);
  if (!waiting) { waiting = new Map(); awaited.set(ws, waiting); }
  waiting.set(keys.deviceId, identityId);
  try {
    ws.send(JSON.stringify({ type: 'auth_identity', ...proof }));
    counts.set(identityId, n + 1);
    return true;
  } catch {
    return false; /* line gone */
  }
}

/**
 * 2702fo: prove, on the line that is open now, every further identity that has
 * no token and no proof under way — one made or bound AFTER the line's login
 * (a new Haus profile from the join dialog, 3301w: until 2702fo it stayed
 * tokenless until the next login, so its every /space-sync came back 401 and
 * nothing for it was routed, the removal notice included), one that arrived
 * from another own device, and one whose token the server refused (3359).
 * Called on every change of the identity list and after a refused token.
 */
export async function proveMissingIdentitiesOnLine(): Promise<number> {
  const ws = currentLine;
  const own = currentOwnDeviceId;
  if (!ws || !own || ws.readyState !== WebSocket.OPEN) return 0;
  const waiting = awaited.get(ws);
  let sent = 0;
  for (const identityId of listIdentityKeyIds()) {
    const held = tokens.get(identityId);
    if (held && !sessionTokenSpent(held.endsAt)) continue;
    const keys = readIdentityKeys(identityId);
    if (!keys || waiting?.has(keys.deviceId)) continue;
    if (await proveOne(ws, identityId, own)) sent++;
  }
  return sent;
}

/**
 * Register the handler for one identity's frames. Joins its inbox room on the
 * current line once the identity is proven there (or right away if it is).
 * Returns the unregister function.
 */
export function registerIdentityInbox(identityId: string, handler: IdentityFrameHandler, onProven?: () => void): () => void {
  handlers.set(identityId, handler);
  if (onProven) provenListeners.set(identityId, onProven);
  for (const [deviceId, id] of provenOnLine) {
    if (id === identityId && currentLine && currentLine.readyState === WebSocket.OPEN) {
      joinInbox(currentLine, deviceId);
      try { onProven?.(); } catch { /* a listener never breaks the line */ }
    }
  }
  return () => {
    if (handlers.get(identityId) === handler) handlers.delete(identityId);
    if (onProven && provenListeners.get(identityId) === onProven) provenListeners.delete(identityId);
  };
}

/**
 * Take a frame that belongs to another identity before the main handlers see
 * it. `true` = it was another identity's (handed on or dropped) or the answer
 * to an `auth_identity` of this line; the caller does nothing more with it.
 */
export function routeIdentityFrame(
  ws: WebSocket, msg: Record<string, unknown> | null, ownDeviceId: string, auth?: InboxProofContext,
): boolean {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.type === 'auth_identity_ok' || msg.type === 'auth_identity_error') {
    const deviceId = typeof msg.device_id === 'string' ? msg.device_id : '';
    const waiting = awaited.get(ws);
    const identityId = waiting?.get(deviceId);
    // Only the answer to a proof THIS line sent and still waits for counts.
    if (!identityId) return true;
    waiting!.delete(deviceId);
    // 3301 (F7): the server knows no row for it any more — the identity was
    // deleted on another device; its local half goes here too.
    if (msg.type === 'auth_identity_error' && msg.error === 'unknown_identity') {
      void import('@/app/lib/profiles').then((m) => m.forgetProfileHere(identityId)).catch(() => undefined);
    }
    if (msg.type === 'auth_identity_ok') {
      if (typeof msg.session_token === 'string' && msg.session_token) {
        setIdentitySessionToken(identityId, msg.session_token, msg.session_token_ttl_ms);
        for (const fn of tokenListeners) {
          try { fn(deviceId); } catch { /* a listener never breaks the line */ }
        }
      }
      provenOnLine.set(deviceId, identityId);
      if (handlers.has(identityId)) joinInbox(ws, deviceId);
      try { provenListeners.get(identityId)?.(); } catch { /* a listener never breaks the line */ }
    }
    return true;
  }
  const forIdentity = typeof msg.for_identity === 'string' ? msg.for_identity : null;
  const room = typeof msg.room === 'string' && msg.room.startsWith('inbox:') ? msg.room.slice('inbox:'.length) : null;
  const target = forIdentity ?? (room && room !== ownDeviceId ? room : null);
  if (!target || target === ownDeviceId) return false;
  const identityId = provenOnLine.get(target);
  const handler = identityId ? handlers.get(identityId) : undefined;
  if (handler) {
    try { handler(msg, { ws, auth }); } catch { /* one handler never breaks the line */ }
  }
  return true;
}
