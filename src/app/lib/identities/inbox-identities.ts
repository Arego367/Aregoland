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
import { localKeyFamily, readLocal, writeLocal } from '@/app/lib/local-store';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { IDENTITY_SESSION_TOKEN_PREFIX, listIdentityKeyIds, readIdentityKeys } from './keys';

const TOKEN_PREFIX = IDENTITY_SESSION_TOKEN_PREFIX;
const tokenKey = localKeyFamily(TOKEN_PREFIX, {
  stays: 'device',
  why: 'Sitzungs-Token, das der Server einer weiteren eigenen Identität auf der Leitung dieses Geräts ausstellt.',
});

/** The session token of a further identity (by its identity id), or null. */
export function getIdentitySessionToken(identityId: string): string | null {
  return identityId ? readLocal(TOKEN_PREFIX + identityId) : null;
}

/**
 * 3301 (H2): keep a further identity's token that came on ANOTHER line of it
 * (a Haus call line logged in as that identity) — never into the page's slot.
 */
export function setIdentitySessionToken(identityId: string, token: string): void {
  if (identityId && token) writeLocal(tokenKey(identityId), token);
}

/** What a frame for another identity is handed to. */
export type IdentityFrameHandler = (msg: Record<string, unknown>) => void;

const handlers = new Map<string, IdentityFrameHandler>(); // identity id → handler
/** Device id (under an identity) → identity id, for the identities proven on the line. */
const provenOnLine = new Map<string, string>();
/** Answers this line still waits for: device id → identity id. */
const awaited = new WeakMap<WebSocket, Map<string, string>>();
let currentLine: WebSocket | null = null;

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
  provenOnLine.clear();
  const active = activeSignalIdentityId();
  let sent = 0;
  for (const identityId of listIdentityKeyIds()) {
    if (identityId === active) continue;
    const keys = readIdentityKeys(identityId);
    if (!keys || keys.deviceId === ownDeviceId) continue;
    const proof = await getIdentityLineProof(ws, keys);
    if (!proof || ws.readyState !== WebSocket.OPEN) continue;
    let waiting = awaited.get(ws);
    if (!waiting) { waiting = new Map(); awaited.set(ws, waiting); }
    waiting.set(keys.deviceId, identityId);
    try {
      ws.send(JSON.stringify({ type: 'auth_identity', ...proof }));
      sent++;
    } catch { /* line gone */ }
  }
  return sent;
}

/**
 * Register the handler for one identity's frames. Joins its inbox room on the
 * current line once the identity is proven there (or right away if it is).
 * Returns the unregister function.
 */
export function registerIdentityInbox(identityId: string, handler: IdentityFrameHandler): () => void {
  handlers.set(identityId, handler);
  for (const [deviceId, id] of provenOnLine) {
    if (id === identityId && currentLine && currentLine.readyState === WebSocket.OPEN) joinInbox(currentLine, deviceId);
  }
  return () => { if (handlers.get(identityId) === handler) handlers.delete(identityId); };
}

/**
 * Take a frame that belongs to another identity before the main handlers see
 * it. `true` = it was another identity's (handed on or dropped) or the answer
 * to an `auth_identity` of this line; the caller does nothing more with it.
 */
export function routeIdentityFrame(ws: WebSocket, msg: Record<string, unknown> | null, ownDeviceId: string): boolean {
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
        writeLocal(tokenKey(identityId), msg.session_token);
      }
      provenOnLine.set(deviceId, identityId);
      if (handlers.has(identityId)) joinInbox(ws, deviceId);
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
    try { handler(msg); } catch { /* one handler never breaks the line */ }
  }
  return true;
}
