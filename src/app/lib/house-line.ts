/**
 * 5524a — THE APP'S LINE TO ITS HOUSE'S NODE (card 6.73, plan 4724p/x piece 2).
 *
 * Nothing of a house is to pass our server (Aras 4724w). The node opened a
 * line of its own for the house's members (5523a, daemon/house-line-server.js),
 * the installer gave it a name and a certificate (5566a), and its address
 * stands signed in the house record (5567a, {@link houseLinesOf}). Here the app
 * dials it: one line per house this device is a member of whose current grant
 * names a node with an address.
 *
 *  - THE LOGIN is the same line-bound proof the app makes at our server
 *    (`auth_v 3`, {@link getLineProof}, purpose `auth`), as the identity the
 *    house knows this person as ({@link hausIdentity}). The node answers
 *    `auth_ok` naming its house; a line that names another house is closed
 *    (a wrong address is never talked to). `not_member` is asked again after
 *    2, 4, 8 … seconds, up to every half hour (5530p, {@link houseLineRefusedWait}),
 *    and at once when who belongs to THAT house changes here (5530ik, {@link doorKey}):
 *    a new member knocks before the founder's device has handed the node the
 *    house with them in it. Refused {@link HOUSE_LINE_MOVED_AFTER} times in a row, the
 *    node list is asked: the server at this address may serve another house now.
 *    A notice that waited at the node for a person who is no member any more
 *    comes just before that answer (5530v, daemon/house-held.js).
 *  - A HOUSE THIS DEVICE HAS CLEARED keeps its line while a leave or the
 *    house's death still waits to go out (5530w, `house-line-left.ts`): only
 *    those are sent on it, nothing of a living house hangs on it
 *    ({@link onLeftHouseLine}).
 *  - A GUEST OF A HOUSE'S CALL (5530du, {@link openGuestLine}) gets a line to
 *    that house's node for as long as he is in the call: the address came with
 *    the ring, the node lets him in on his seat, and he logs in with a proof
 *    made for that node alone (5530ey, {@link getGuestLineProof}). Only the call's frames pass
 *    ({@link GUEST_FRAMES}); a handler of the line's opening hears it only when
 *    it asks for guest lines too.
 *  - KEPT like the server line: an own `ping` on the app's shared beat (7184,
 *    `line-beat.ts`, about every 15 s); nothing heard within 10 s closes it, and every close dials again after the core's reconnect
 *    wait (`muxReconnect`, card 0 0.134.8 — the same ladder and jitter as the
 *    signaling line).
 *  - WHAT TRAVELS is not decided here: the house kinds hang on
 *    {@link onHouseLineOpen} and
 *    {@link onHouseLineFrame} / {@link sendOnHouseLine} piece by piece (rooms
 *    5642, sync 5643, keys 5644, node frames 5645). None of them has another
 *    way (5530ac): `sendOnHouseLine` answering false is a message that did not
 *    go — the caller keeps it or says so. {@link sendPacedOnHouseLine} waits for
 *    a line on its way, and for what it sent to leave this device.
 *
 * What it keeps: the open lines in memory, nothing on disk. It reads the
 * addresses the node list already kept; a house without one asks the node
 * list once per ten minutes (the list's own cache).
 */
import { requiresTouchToSign, type UserIdentity } from '@/app/auth/identity';
import { canProveSilently, getGuestLineProof, getLineProof, onSessionProofSigned } from '@/app/auth/ownership-proof';
import { lineAsk } from '@/app/lib/core/line-core';
import { noteHouseElsewhere, noteHouseLetIn, noteHouseRefused } from '@/app/lib/house-refused';
import { HOUSE_DOORS_CHANGED } from '@/app/lib/house-closed';
import { housesWithoutServer } from '@/app/lib/house-without-server';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { onLineBeat } from '@/app/lib/line-beat';
import { deviceOfLeftHouse, leftHouseLines } from '@/app/lib/house-line-left';
import { hausIdentity, ownIdentityForDevice } from '@/app/lib/identities/haus-identity';
import { houseLineMissing, houseLinesOf, houseNodeReaders, nodeListFor } from '@/app/lib/node-sender-keys';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { SPACES_CHANGED_EVENT } from '@/app/lib/spaces-events';
import { sha256Hex } from '@/app/lib/support-outside';

/** 5530z: a touch key without a usable proof looks again after this (sooner when the person signs one). */
export const HOUSE_LINE_NO_PROOF_WAIT_MS = 30 * 60_000;
/** Nothing heard this long after a ping: the line is gone. The node pings too, but a dead line must be noticed here. */
export const HOUSE_LINE_PONG_WAIT_MS = 10_000;
/** A line not logged in by then is closed and dialled again (the node allows 30 s). */
export const HOUSE_LINE_LOGIN_WAIT_MS = 20_000;
/** After `not_member` the first next try; every further refusal in a row doubles it. */
export const HOUSE_LINE_REFUSED_FIRST_MS = 2_000;
/** … up to this (sooner when the house's people change). Also the wait after another house's node answered. */
export const HOUSE_LINE_REFUSED_WAIT_MS = 30 * 60_000;
/** A house without a known address asks the node list again after this. */
export const HOUSE_LINE_ASK_EVERY_MS = 10 * 60_000;
/** 5530y: a house that names no node at all asks the node list this often; an unread list is asked again after {@link HOUSE_LINE_UNREAD_AGAIN_MS}. */
export const HOUSE_LINE_NODELESS_ASK_MS = 30 * 60_000;
export const HOUSE_LINE_UNREAD_AGAIN_MS = 30_000;
/** 5530iz: a house that waits for its server asks this often while the app is on screen — nobody can tell its members that one is there. */
export const HOUSE_LINE_CLOSED_ASK_MS = 2 * 60_000;
/** 5530y: after this many failed dials in a row the node list is asked for a newer node. */
export const HOUSE_LINE_MOVED_AFTER = 4;

/**
 * 5530ac: what a node takes in one frame when it does not say so itself
 * (`max_frame` in `auth_ok`): one before 5530ac ends the line on anything larger.
 */
export const HOUSE_LINE_FRAME_MAX = 4 * 1024 * 1024;

/** The wait after the `refusals`-th `not_member` in a row (1 = the first). */
export function houseLineRefusedWait(refusals: number): number {
  return Math.min(HOUSE_LINE_REFUSED_FIRST_MS * 2 ** Math.max(0, refusals - 1), HOUSE_LINE_REFUSED_WAIT_MS);
}

/** 7197aw: the server set or lifted a ban in this house; the node hears of it at the same moment, so a banned line dials this long after. */
export const HOUSE_LINE_LIFT_MS = [2_000, 15_000];

export type HouseLineState = 'connecting' | 'proving' | 'open' | 'refused' | 'waiting';

export type HouseLineFrame = { type?: unknown; [key: string]: unknown };
/** 5645a: `nodeId` is the node at the other end of the line — its own frames are stamped with it, never with what a frame says. */
export type HouseLineHandler = (spaceId: string, frame: HouseLineFrame, nodeId: string) => void;

/**
 * 5530w: what happened on the line of a house this device has cleared: `open`,
 * or `refused` by a node that holds the house state — it knows the house, and
 * this device is no member of it any more.
 */
export type LeftLineHandler = (spaceId: string, event: 'open' | 'refused') => void;

interface Line {
  spaceId: string;
  nodeId: string;
  url: string;
  /** 5530w: the own device id a house already cleared here knew; null for a house this device holds. */
  leftAs: string | null;
  /** 5530du: the own device that is a guest in this house's call; null on a house line. */
  guestAs: string | null;
  /** 5530du: the house's age levels, as the node named them to its guest. */
  levels: number[];
  ws: WebSocket | null;
  state: HouseLineState;
  attempts: number;
  /** 5530p: `not_member` answers in a row since the line was last open or the house's people last changed. */
  refusals: number;
  /** 7197aw: the last answer was „banned" — a lift is met at once ({@link HOUSE_LINE_LIFT_MS}). */
  banned: boolean;
  /** 5530ik: who belonged to the house at the last dial ({@link doorKey}). */
  door: string;
  timer: ReturnType<typeof setTimeout> | null;
  /** Takes the line's ping off the shared beat. */
  ping: (() => void) | null;
  pongTimer: ReturnType<typeof setTimeout> | null;
  ended: boolean;
  /** 5530ac: the largest frame this node takes ({@link HOUSE_LINE_FRAME_MAX}). */
  maxFrame: number;
  /** 5530ac: the node said at login that it holds no house yet. */
  withoutHouse: boolean;
  /** 5528c: what went wrong since the line was last open, told to the node at the next open. */
  trouble: LineTrouble | null;
}

/**
 * 5528c — HOUSE MONITORING: the member's side. A browser does not say why a
 * socket failed (DNS, refused port and certificate look the same), so three
 * words only: `unreached` (the line never opened — node down, or not
 * reachable from outside), `login_failed` (it opened but no login came
 * through in time) and `dropped` (an open line broke or stopped answering).
 * Nothing is counted while the device itself is off the network. Memory only.
 */
export interface LineTrouble {
  unreached: number;
  login_failed: number;
  dropped: number;
  first_at: number;
  last_at: number;
}
export type LineTroubleWord = 'unreached' | 'login_failed' | 'dropped';
/** One count stops growing here (a line left failing for days). */
const TROUBLE_MAX = 10_000;

function noteTrouble(line: Line, word: LineTroubleWord): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const now = Date.now();
  const t = line.trouble ?? { unreached: 0, login_failed: 0, dropped: 0, first_at: now, last_at: now };
  if (t[word] < TROUBLE_MAX) t[word] += 1;
  t.last_at = now;
  line.trouble = t;
}

/** 5528c: the frame that tells the node what went wrong, or null when nothing did. */
export function lineTroubleFrame(t: LineTrouble | null): HouseLineFrame | null {
  if (!t || t.unreached + t.login_failed + t.dropped === 0) return null;
  return {
    type: 'line_trouble', v: 1,
    unreached: t.unreached, login_failed: t.login_failed, dropped: t.dropped,
    first_at: new Date(t.first_at).toISOString(), last_at: new Date(t.last_at).toISOString(),
  };
}

const lines = new Map<string, Line>();
const handlers = new Set<HouseLineHandler>();
const openHandlers = new Map<(spaceId: string) => void, { guests: boolean }>();
/** 5530du: the calls this device is a guest in: house → its node's door. */
const guestDoors = new Map<string, { nodeId: string; url: string; guestAs: string }>();
/** What a guest line may bring: the call, and its relay. */
const GUEST_FRAMES = /^(space_call_[a-z_]+|house_relay)$/;
const closeHandlers = new Set<(spaceId: string) => void>();
const leftHandlers = new Set<LeftLineHandler>();
/** When a house last asked the node list, and which nodes read it then: other nodes since, and it asks at once (5530iz). */
const asked = new Map<string, { at: number; readers: string }>();
/** When a line that does not get through last asked for a newer node; forgotten once it is open. */
const askedMoved = new Map<string, number>();
let started = false;

function clearTimers(line: Line): void {
  if (line.timer) clearTimeout(line.timer);
  line.ping?.();
  if (line.pongTimer) clearTimeout(line.pongTimer);
  line.timer = null;
  line.ping = null;
  line.pongTimer = null;
}

/** 5530ac: the line is open no more — also when it is dialled again at once. */
function tellClosed(spaceId: string): void {
  for (const h of closeHandlers) {
    try { h(spaceId); } catch (err) { console.warn('[house-line] close handler failed', err); }
  }
}

function tellLeft(spaceId: string, event: 'open' | 'refused'): void {
  for (const h of leftHandlers) {
    try { h(spaceId, event); } catch (err) { console.warn('[house-line] left handler failed', err); }
  }
}

/** 5530ld: the house a refusal comes from, as `refusingHouse` in daemon/house-line-server.js writes it. */
const refusingHouse = (nonce: string, spaceId: string) => sha256Hex(`aregoland/house-refusal/v1|${nonce}|${spaceId}`);

/** Another house's node behind this address: never talk to it. */
function anotherHouse(line: Line): void {
  plan(line, HOUSE_LINE_REFUSED_WAIT_MS);
  setState(line, 'refused', 'wrong-house');
  line.banned = false;
  line.refusals = HOUSE_LINE_MOVED_AFTER; // certain at once: the house's own node is elsewhere
  if (!line.leftAs && !line.guestAs) noteHouseElsewhere(line.spaceId);
  askForMovedNode(line);
}

/** 5530ip: refused this often in a row it is no newcomer's first knock any more — the house says so to the person. */
function refusedForGood(line: Line, why: 'not_member' | 'banned', until?: unknown): void {
  if (line.leftAs || line.guestAs || line.refusals < HOUSE_LINE_MOVED_AFTER) return;
  noteHouseRefused(line.spaceId, why, until);
}

function drop(ws: WebSocket | null): void {
  if (!ws) return;
  ws.onopen = null;
  ws.onmessage = null;
  ws.onclose = null;
  ws.onerror = null;
  try { ws.close(); } catch { /* gone */ }
}

/** 5794b: what the diagnosis names of a line — short house, short node, and why when there is a reason. */
export function houseLineDetail(spaceId: string, nodeId: string, why?: string): string {
  return `house=${shortId(spaceId)} node=${shortId(nodeId)}${why ? ` ${why}` : ''}`;
}

/**
 * 5794b: every change of a line's state goes into the diagnosis (probe
 * `connection`) as `house-line:<state>` with house and node, so each device's
 * report reads how its line to the node went — also a child's, whose screen
 * shows none of it. A reason (`why`) is logged even without a change.
 */
function setState(line: Line, state: HouseLineState, why?: string): void {
  const was = line.state;
  line.state = state;
  if (state === 'open') settleWaiters(line.spaceId, !line.guestAs);
  else if (wontOpenSoon(line)) settleWaiters(line.spaceId, false);
  if (was === 'open' && state !== 'open') tellClosed(line.spaceId);
  if (was !== state || why) logDiag('connection', `house-line:${state}`, houseLineDetail(line.spaceId, line.nodeId, why));
}

function plan(line: Line, waitMs?: number): void {
  if (line.ended) return;
  clearTimers(line);
  drop(line.ws);
  line.ws = null;
  let wait = waitMs;
  if (wait === undefined) {
    const next = lineAsk<{ attempts: number; delayMs: number }>({ q: 'muxReconnect', attempts: line.attempts, random: Math.random() });
    line.attempts = next.attempts;
    wait = next.delayMs;
    setState(line, 'waiting');
    askForMovedNode(line);
  }
  line.timer = setTimeout(() => { line.timer = null; dial(line); }, wait);
}

/** Who the line logs in as. */
function lineIdentity(line: Line): UserIdentity | null {
  const as = line.leftAs ?? line.guestAs;
  return as ? ownIdentityForDevice(as) : hausIdentity(line.spaceId);
}

function dial(line: Line): void {
  if (line.ended) return;
  const identity = lineIdentity(line);
  if (!identity?.deviceId) { plan(line); return; }
  if (!requiresTouchToSign(identity)) { connect(line, identity); return; }
  // 5530z: a key that asks for a touch never signs in the background; the line
  // logs in with the proof the person's last touch made (up to 7 days). None
  // there: it waits, and dials when the next touch made one.
  void canProveSilently(identity).then((can) => {
    if (line.ended || line.ws || line.timer) return; // ended or planned anew meanwhile
    if (can) { connect(line, identity); return; }
    plan(line, HOUSE_LINE_NO_PROOF_WAIT_MS);
    setState(line, 'waiting', 'no-proof');
  });
}

function connect(line: Line, identity: UserIdentity): void {
  let ws: WebSocket;
  try { ws = new WebSocket(line.url); } catch { plan(line); return; }
  let nonce = '';
  line.ws = ws;
  line.door = doorKey(loadSpaces().find((s) => s.id === line.spaceId));
  setState(line, 'connecting');
  line.timer = setTimeout(() => {
    logDiag('connection', 'house-line:login-timeout', houseLineDetail(line.spaceId, line.nodeId));
    noteTrouble(line, line.state === 'connecting' ? 'unreached' : 'login_failed');
    plan(line);
  }, HOUSE_LINE_LOGIN_WAIT_MS);

  ws.onopen = () => {
    setState(line, 'proving');
    // 5530ey: a guest's door came with a ring and may be anybody's server — it
    // never gets the `auth` proof our server takes, whatever it answers.
    const guest = line.guestAs !== null;
    const proving = guest ? getGuestLineProof(ws, identity, line) : getLineProof(ws, identity, 'auth', '', { silent: true });
    void proving.then((proof) => {
      if (line.ws !== ws) return;
      if (!proof) { plan(line); return; }
      try { ws.send(JSON.stringify({ type: guest ? 'auth_guest' : 'auth', ...proof })); } catch { plan(line); }
    });
  };
  ws.onmessage = (e: MessageEvent) => {
    if (line.ws !== ws || typeof e.data !== 'string') return;
    let msg: HouseLineFrame;
    try { msg = JSON.parse(e.data) as HouseLineFrame; } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    // 7184: any frame proves the line alive, not the `pong` alone.
    if (line.pongTimer) { clearTimeout(line.pongTimer); line.pongTimer = null; }
    switch (msg.type) {
      case 'auth_challenge': // the proof's own listener reads it too
        nonce = typeof msg.nonce === 'string' ? msg.nonce : '';
        return;
      case 'auth_ok':
        if (msg.space_id !== line.spaceId) {
          anotherHouse(line);
          return;
        }
        if (line.timer) { clearTimeout(line.timer); line.timer = null; }
        line.attempts = 0;
        line.refusals = 0;
        line.banned = false;
        line.maxFrame = Number.isSafeInteger(msg.max_frame) ? msg.max_frame as number : HOUSE_LINE_FRAME_MAX;
        line.withoutHouse = msg.house_known === false;
        if (!line.leftAs && !line.guestAs) askedMoved.delete(line.spaceId);
        if (line.guestAs) line.levels = Array.isArray(msg.levels) ? msg.levels.filter((l): l is number => Number.isInteger(l)).slice(0, 5) : [];
        setState(line, 'open');
        if (!line.leftAs && !line.guestAs) noteHouseLetIn(line.spaceId);
        // 5528c: what went wrong since the last open goes to the node (house monitoring).
        {
          const told = lineTroubleFrame(line.trouble);
          line.trouble = null;
          if (told && !line.guestAs) { try { ws.send(JSON.stringify(told)); } catch { /* lost, like the line */ } }
        }
        // 5642a: whoever sits in a room of this house joins it again on the fresh line.
        // 5530w: nothing of a cleared house joins or subscribes again — only what still waits goes out.
        if (line.leftAs) tellLeft(line.spaceId, 'open');
        else for (const [h, { guests }] of openHandlers) {
          if (line.guestAs && !guests) continue;
          try { h(line.spaceId); } catch (err) { console.warn('[house-line] open handler failed', err); }
        }
        line.ping?.();
        line.ping = onLineBeat(() => {
          try { ws.send(JSON.stringify({ type: 'ping' })); } catch { return; }
          if (!line.pongTimer) line.pongTimer = setTimeout(() => {
            logDiag('connection', 'house-line:no-pong', houseLineDetail(line.spaceId, line.nodeId));
            noteTrouble(line, 'dropped');
            plan(line);
          }, HOUSE_LINE_PONG_WAIT_MS);
        });
        return;
      case 'auth_error':
        // 5530ld: the refusal names its house (a node before it does not) — another one's says nothing about this one.
        if (typeof msg.house === 'string' && msg.house !== refusingHouse(nonce, line.spaceId)) {
          anotherHouse(line);
          return;
        }
        if (msg.error === 'not_member') {
          line.banned = false;
          line.refusals += 1;
          plan(line, houseLineRefusedWait(line.refusals));
          setState(line, 'refused', 'not_member');
          askForMovedNode(line);
          // 5530ip: only a server that holds the house can say so.
          if (msg.house_known === true) refusedForGood(line, 'not_member');
          // Three in a row: a newcomer's first knock may come before the node has them.
          if (line.leftAs && msg.house_known === true && line.refusals >= 3) tellLeft(line.spaceId, 'refused');
        } else if (msg.error === 'banned') {
          // 5530x: the house has banned this person; the card in the house says so (5530ip). A lift is met at once (7197aw), or at a later try.
          line.refusals += 1;
          line.banned = true;
          plan(line, houseLineRefusedWait(line.refusals));
          setState(line, 'refused', 'banned');
          refusedForGood(line, 'banned', msg.until);
        }
        return;
      case 'pong': return;
      default:
        // 5530v: somebody the house let go gets the removal or death notice that
        // waited for them right before `not_member` — the one frame taken from a
        // line that is not open. What it says is proven in the envelope (its Olm
        // session, the founder's signature), never by the line.
        if (line.state !== 'open' && !(line.state === 'proving' && msg.type === 'space_sync_enc' && msg.notice === true)) return;
        if (line.guestAs && !(typeof msg.type === 'string' && GUEST_FRAMES.test(msg.type))) return;
        for (const h of handlers) {
          try { h(line.spaceId, msg, line.nodeId); } catch (err) { console.warn('[house-line] handler failed', err); }
        }
    }
  };
  ws.onerror = () => { /* the close follows */ };
  ws.onclose = () => {
    if (line.ws !== ws) return;
    if (line.state === 'open') logDiag('connection', 'house-line:closed', houseLineDetail(line.spaceId, line.nodeId));
    // 5528c: counted for house monitoring (a refused line is the node's own no, not trouble).
    if (line.state === 'open') noteTrouble(line, 'dropped');
    else if (line.state === 'connecting') noteTrouble(line, 'unreached');
    else if (line.state === 'proving') noteTrouble(line, 'login_failed');
    if (line.state !== 'refused') plan(line);
  };
}

function endLine(spaceId: string): void {
  const line = lines.get(spaceId);
  if (!line) return;
  line.ended = true;
  logDiag('connection', 'house-line:ended', houseLineDetail(line.spaceId, line.nodeId));
  clearTimers(line);
  drop(line.ws);
  line.ws = null;
  lines.delete(spaceId);
  if (line.state === 'open') tellClosed(spaceId);
}

/**
 * Which house dials which address now: every house this device holds whose
 * current grant names a node, at the first address kept for such a node.
 */
export function wantedHouseLines(
  spaces: readonly { id: string }[],
  readers: (space: { id: string }) => readonly string[],
  linesOf: (spaceId: string) => readonly { nodeId: string; url: string }[],
): Map<string, { nodeId: string; url: string }> {
  const out = new Map<string, { nodeId: string; url: string }>();
  for (const space of spaces) {
    const nodes = readers(space);
    if (!nodes.length) continue;
    const hit = linesOf(space.id).find((l) => nodes.includes(l.nodeId));
    if (hit) out.set(space.id, { nodeId: hit.nodeId, url: hit.url });
  }
  return out;
}

/**
 * 5530y: takes the founder's grant for the house's node from the node list
 * (node-grant-adopt.ts; what it adopts is announced and the round runs again).
 * A list that could not be read is asked again shortly, not in half an hour.
 */
async function takeListedNode(spaceId: string, fresh: boolean): Promise<void> {
  const got = await import('@/app/lib/node-grant-adopt')
    .then((m) => m.adoptListedGrants(spaceId, fresh))
    .catch(() => 'unread' as const);
  if (got !== 'unread') return;
  // Marked as asked for nobody: the next round reads it fresh, never the kept list of before (5530iz).
  setTimeout(() => { asked.set(spaceId, { at: 0, readers: '?' }); askedMoved.delete(spaceId); void reconcileHouseLines(false); }, HOUSE_LINE_UNREAD_AGAIN_MS);
}

/**
 * 5530ik: what of a house decides whether its node lets this device in — who is
 * in it and who was let go. Any other change (a post, a colour, another house)
 * is no reason to knock again: every save of the house list is announced, and
 * a refused line that started its waits anew each time knocked for good.
 */
export function doorKey(space: { members?: readonly { deviceId: string }[]; removedMembers?: readonly { deviceId: string }[] } | undefined): string {
  if (!space) return '';
  const ids = (list?: readonly { deviceId: string }[]) => (list ?? []).map((m) => m.deviceId).sort().join(',');
  return `${ids(space.members)}|${ids(space.removedMembers)}`;
}

/**
 * 5530y: a node that stays out of reach may be a replaced one — the fresh list names the house's new node.
 * 5530ik: so may one that keeps refusing; a list that names none closes the house (5530dz).
 */
function askForMovedNode(line: Line): void {
  if (line.leftAs || line.guestAs || Math.max(line.attempts, line.refusals) < HOUSE_LINE_MOVED_AFTER) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (Date.now() - (askedMoved.get(line.spaceId) ?? 0) < HOUSE_LINE_ASK_EVERY_MS) return;
  askedMoved.set(line.spaceId, Date.now());
  // The round after it dials the address the fresh list brought, also when the grant stayed the same.
  void takeListedNode(line.spaceId, true).then(() => reconcileHouseLines(false));
}

/** Opens the lines that are wanted, ends the ones that are not, re-dials a refused one when its house's people changed. */
export async function reconcileHouseLines(refusedToo = false): Promise<void> {
  const spaces = loadSpaces();
  // A house with a node but no address for it yet asks the node list (it keeps the addresses).
  // 6608: an address kept only for a node that no longer reads the house counts as none.
  // 5530y: a house that names no node yet (a newcomer's stump), or only one that
  // is gone, takes the founder's grant from the same list (node-grant-adopt.ts).
  for (const ids of [asked, askedMoved]) for (const id of ids.keys()) if (!spaces.some((s) => s.id === id)) ids.delete(id); // left and joined again: asked anew
  const closedForServer = housesWithoutServer();
  for (const space of spaces) {
    const readers = houseNodeReaders(space);
    const closed = closedForServer.has(space.id); // 5530dz: it waits for its server, the kept list is the old one — and so is an address it still has
    if (!closed && readers.length && !houseLineMissing(space.id, readers)) continue;
    const last = asked.get(space.id);
    const names = [...readers].sort().join(',');
    // 5530iz: its nodes changed since the last question — the answer of then is about others.
    const changed = !!last && last.readers !== names;
    const every = closed ? HOUSE_LINE_CLOSED_ASK_MS : readers.length ? HOUSE_LINE_ASK_EVERY_MS : HOUSE_LINE_NODELESS_ASK_MS;
    if (last && !changed && Date.now() - last.at < every) continue;
    asked.set(space.id, { at: Date.now(), readers: names });
    // Beside the round: houses without a node must not hold up the lines of the others.
    if (closed || !readers.length) { void takeListedNode(space.id, closed || changed); continue; }
    const me = hausIdentity(space.id)?.deviceId;
    // Kept addresses of a gone node: the cached list is the old one too — read it fresh.
    if (me) { try { await nodeListFor(space.id, me, changed || houseLinesOf(space.id).length > 0); } catch { /* next round */ } }
    if (houseLineMissing(space.id, houseNodeReaders(space))) void takeListedNode(space.id, false);
  }
  const held = loadSpaces();
  const wanted: Map<string, { nodeId: string; url: string; deviceId?: string; guestAs?: string }> = wantedHouseLines(held, houseNodeReaders, houseLinesOf);
  for (const [spaceId, left] of leftHouseLines()) if (!wanted.has(spaceId)) wanted.set(spaceId, left);
  for (const [spaceId, door] of guestDoors) if (!wanted.has(spaceId)) wanted.set(spaceId, door);
  for (const spaceId of [...lines.keys()]) {
    const want = wanted.get(spaceId);
    const line = lines.get(spaceId)!;
    if (!want || want.url !== line.url || (want.guestAs ?? null) !== line.guestAs) endLine(spaceId);
  }
  for (const [spaceId, want] of wanted) {
    const line = lines.get(spaceId);
    if (line) {
      line.leftAs = want.deviceId ?? null; // cleared (or taken in again) while the line stood
      if (refusedToo && line.state === 'refused' && doorKey(held.find((s) => s.id === spaceId)) !== line.door) { line.attempts = 0; line.refusals = 0; plan(line, 0); }
      continue;
    }
    const fresh: Line = { spaceId, nodeId: want.nodeId, url: want.url, leftAs: want.deviceId ?? null, guestAs: want.guestAs ?? null, levels: [], ws: null, state: 'waiting', attempts: 0, refusals: 0, banned: false, door: '', timer: null, ping: null, pongTimer: null, ended: false, maxFrame: HOUSE_LINE_FRAME_MAX, withoutHouse: false, trouble: null };
    lines.set(spaceId, fresh);
    dial(fresh);
  }
}

/** 5530ip: the house took this person in (again) — a refused line knocks now and starts its waits anew. */
export function knockAgain(spaceId: string): void {
  const line = lines.get(spaceId);
  if (line?.state === 'refused') { line.attempts = 0; line.refusals = 0; plan(line, 0); }
}

/** Starts the house lines once; they follow the houses, the network and the foreground. */
export function startHouseLines(): void {
  if (started || typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  started = true;
  const again = (refusedToo: boolean) => () => { void reconcileHouseLines(refusedToo); };
  window.addEventListener(SPACES_CHANGED_EVENT, again(true));
  // 5530z: the person's touch made a fresh proof — the lines of that identity that waited for one dial now.
  onSessionProofSigned((deviceId) => {
    for (const line of lines.values()) {
      if (line.state !== 'waiting') continue;
      const identity = lineIdentity(line);
      if (identity?.deviceId === deviceId && requiresTouchToSign(identity)) plan(line, 0);
    }
    void reconcileHouseLines(false);
  });
  window.addEventListener('online', () => {
    // Back on the network: a waiting line dials now instead of at the end of its wait.
    for (const line of lines.values()) if (line.state === 'waiting') { line.attempts = 0; plan(line, 0); }
    void reconcileHouseLines(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void reconcileHouseLines(false);
  });
  // 5530iz: a house that waits for its server looks for one by itself while somebody may be looking at it.
  setInterval(() => {
    if (document.visibilityState === 'visible' && housesWithoutServer().size) void reconcileHouseLines(false);
  }, HOUSE_LINE_CLOSED_ASK_MS / 4);
  // 5530dz: our server says that a node came or went — the list says whether the house has a server.
  const readAgain = (spaceId: unknown) => { if (typeof spaceId === 'string') void takeListedNode(spaceId, true).then(() => reconcileHouseLines(false)); };
  window.addEventListener('aregoland-space-node-registered', (ev) => readAgain((ev as CustomEvent).detail?.node?.space_id));
  window.addEventListener('aregoland-space-node-revoked', (ev) => readAgain((ev as CustomEvent).detail?.space_id));
  // 7197aw: a ban was set or lifted in the house. A line shut out by one dials again; still shut out, it waits on as before.
  window.addEventListener(HOUSE_DOORS_CHANGED, (ev) => {
    const spaceId = (ev as CustomEvent<{ space_id?: string | null }>).detail?.space_id;
    if (!spaceId) return;
    for (const ms of HOUSE_LINE_LIFT_MS) setTimeout(() => {
      const line = lines.get(spaceId);
      if (line?.state === 'refused' && line.banned) plan(line, 0);
    }, ms);
  });
  void reconcileHouseLines(false);
}

/** 5526c: after a wake, an open line that does not answer a ping by then is dialled again at once. */
export const HOUSE_LINE_WAKE_PONG_MS = 5_000;

/**
 * 5526c: a wake came (the house's node missed this device). A line in its
 * reconnect wait dials now instead of at the end of its wait; an open line —
 * which may be a socket the sleep left dead — is pinged at once and dialled
 * again when no `pong` comes within {@link HOUSE_LINE_WAKE_PONG_MS}. Then the
 * wanted lines are reconciled (a house the wake found without a line dials).
 */
export function wakeHouseLines(why: string): void {
  for (const line of lines.values()) {
    if (line.ended) continue;
    if (line.state === 'waiting') {
      logDiag('connection', 'house-line:wake', houseLineDetail(line.spaceId, line.nodeId, why));
      line.attempts = 0;
      plan(line, 0);
      continue;
    }
    if (line.state !== 'open' || !line.ws) continue;
    try { line.ws.send(JSON.stringify({ type: 'ping' })); } catch { plan(line, 0); continue; }
    if (line.pongTimer) continue;
    line.pongTimer = setTimeout(() => {
      line.pongTimer = null;
      logDiag('connection', 'house-line:no-pong', houseLineDetail(line.spaceId, line.nodeId, `wake ${why}`));
      line.attempts = 0;
      plan(line, 0);
    }, HOUSE_LINE_WAKE_PONG_MS);
  }
  void reconcileHouseLines(false);
}

/** Hears every house frame that is not the line's own (login, ping). Returns the unsubscribe. */
export function onHouseLineFrame(handler: HouseLineHandler): () => void {
  handlers.add(handler);
  return () => { handlers.delete(handler); };
}

/** Hears the house's line come open (after every login); a guest's line to a call only with `guests`. Returns the unsubscribe. */
export function onHouseLineOpen(handler: (spaceId: string) => void, opts: { guests?: boolean } = {}): () => void {
  openHandlers.set(handler, { guests: opts.guests === true });
  return () => { openHandlers.delete(handler); };
}

/** 5530ac: hears the house's line end, whichever way. Returns the unsubscribe. */
export function onHouseLineClose(handler: (spaceId: string) => void): () => void {
  closeHandlers.add(handler);
  return () => { closeHandlers.delete(handler); };
}

/** 5530ac: the line a member of the house speaks on is open (not a guest's, not one of a cleared house). */
export function memberLineOpen(spaceId: string): boolean {
  const line = lines.get(spaceId);
  return line?.state === 'open' && !line.leftAs && !line.guestAs;
}

/** 5530ac: the node at the other end said that it holds no house yet. */
export function houseLineWithoutHouse(spaceId: string): boolean {
  const line = lines.get(spaceId);
  return line?.state === 'open' && line.withoutHouse;
}

/** 5530ac: what the house's line has not written out yet. */
export function houseLineBuffered(spaceId: string): number {
  return lines.get(spaceId)?.ws?.bufferedAmount ?? 0;
}

/** 5530w: hears the line of a house this device has cleared. Returns the unsubscribe. */
export function onLeftHouseLine(handler: LeftLineHandler): () => void {
  leftHandlers.add(handler);
  return () => { leftHandlers.delete(handler); };
}

/** The own device id a house knows (or knew, once cleared here) — who its line is logged in as. */
export function houseLineDevice(spaceId: string): string | null {
  return lines.get(spaceId)?.leftAs ?? lines.get(spaceId)?.guestAs ?? deviceOfLeftHouse(spaceId) ?? hausIdentity(spaceId)?.deviceId ?? null;
}

/** Sends `frame` on the house's line; false when it is not open (nothing went). */
export function sendOnHouseLine(spaceId: string, frame: HouseLineFrame): boolean {
  return sendTextOnHouseLine(spaceId, JSON.stringify(frame));
}

/** The same with a frame already written as text (5642a: a room frame goes on as the sender wrote it). */
export function sendTextOnHouseLine(spaceId: string, text: string): boolean {
  const line = lines.get(spaceId);
  if (!line || line.state !== 'open' || !line.ws || line.ws.readyState !== WebSocket.OPEN) return false;
  if (text.length > line.maxFrame) { // sent all the same it would end the line, and everything else on it
    logDiag('connection', 'house-line:frame-too-large', houseLineDetail(line.spaceId, line.nodeId, `${text.length} > ${line.maxFrame}`));
    return false;
  }
  try { line.ws.send(text); return true; } catch { return false; }
}

// ── 5530ac: a send that waits for the line ───────────────────────────────────

/** A send waits this long for a line that is not open yet. */
export const HOUSE_LINE_SEND_WAIT_MS = 6_000;
/** After a wait in vain the next sends say at once that there is no line, this long. */
const HOUSE_LINE_NO_WAIT_MS = 30_000;
/** More than this unsent on the line: the next send waits until it has left. */
const HOUSE_LINE_PACE_BYTES = 1024 * 1024;

const waiters = new Map<string, { promise: Promise<boolean>; settle: (open: boolean) => void }>();
const waitedInVain = new Map<string, number>();

/** Shut out more often than a newcomer's first knocks explain: nothing to wait for. */
function wontOpenSoon(line: Line): boolean {
  return line.state === 'refused' && (line.banned || line.refusals >= HOUSE_LINE_MOVED_AFTER);
}

function settleWaiters(spaceId: string, open: boolean): void {
  if (open) waitedInVain.delete(spaceId);
  waiters.get(spaceId)?.settle(open);
}

/**
 * Is the house's line open — or does it open within {@link HOUSE_LINE_SEND_WAIT_MS}?
 * All sends of a house share one wait. A guest's line to a call is none to send
 * house frames on; the line of a cleared house is (a leave, a death).
 */
export function whenHouseLine(spaceId: string): Promise<boolean> {
  const line = lines.get(spaceId);
  if (line?.state === 'open') return Promise.resolve(!line.guestAs);
  if (!spaceId || line?.guestAs || (line && wontOpenSoon(line)) || navigator.onLine === false) return Promise.resolve(false);
  const waiting = waiters.get(spaceId);
  if (waiting) return waiting.promise;
  if (Date.now() - (waitedInVain.get(spaceId) ?? 0) < HOUSE_LINE_NO_WAIT_MS) return Promise.resolve(false);
  let settle: (open: boolean) => void = () => {};
  const promise = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => { waitedInVain.set(spaceId, Date.now()); settle(false); }, HOUSE_LINE_SEND_WAIT_MS);
    settle = (open) => { clearTimeout(timer); waiters.delete(spaceId); resolve(open); };
  });
  waiters.set(spaceId, { promise, settle });
  return promise;
}

/**
 * Sends a house frame (as text) on the line, waiting for one on its way, and
 * answers when it has left this device but for {@link HOUSE_LINE_PACE_BYTES} —
 * so a large file's pieces follow each other instead of piling up. False: no
 * line, or it ended before all had left.
 */
export async function sendPacedOnHouseLine(spaceId: string, text: string): Promise<boolean> {
  if (!(await whenHouseLine(spaceId)) || !sendTextOnHouseLine(spaceId, text)) return false;
  const ws = lines.get(spaceId)?.ws;
  while (ws && ws.bufferedAmount > HOUSE_LINE_PACE_BYTES) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

/** 5645a: the node at the other end of the house's open line, or null. */
export function houseLineNode(spaceId: string): string | null {
  const line = lines.get(spaceId);
  return line?.state === 'open' ? line.nodeId : null;
}

/**
 * 5764a: does this device dial a line to the house's node at all (open or
 * still on its way)? A house with one takes its call relay from the node, never
 * from our server (house-call-line.ts {@link houseRelayFor}).
 */
export function houseLineWanted(spaceId: string): boolean {
  return lines.has(spaceId);
}

/** Is the house's line open now? */
export function houseLineOpen(spaceId: string): boolean {
  return lines.get(spaceId)?.state === 'open';
}

// ── 5530du: a guest's line to the node of the house he is called into ────────

/** Where a house's node opens its line. */
export interface HouseDoor { nodeId: string; url: string }

/** The door of this house's open line, to hand to a guest of its call; null without one. */
export function houseLineDoor(spaceId: string): HouseDoor | null {
  const line = lines.get(spaceId);
  return line?.state === 'open' && !line.guestAs && !line.leftAs ? { nodeId: line.nodeId, url: line.url } : null;
}

/** The same form the node takes for its own address (daemon/config.js HOUSE_LINE_URL_RE). */
const DOOR_URL = /^wss:\/\/[A-Za-z0-9.\-[\]][A-Za-z0-9.\-:[\]]*(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9._~-]+)*$/;

/** A door as it came with a ring, or null: a bare wss address, nothing else in it. */
export function readHouseDoor(raw: unknown): HouseDoor | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { nodeId, url } = raw as Record<string, unknown>;
  if (typeof nodeId !== 'string' || !nodeId || nodeId.length > 80) return null;
  if (typeof url !== 'string' || url.length > 256 || !DOOR_URL.test(url)) return null;
  return { nodeId, url };
}

/** This device joins `spaceId`'s call as a guest: a line to its node, logged in as `deviceId`. */
export function openGuestLine(spaceId: string, deviceId: string, door: HouseDoor): void {
  guestDoors.set(spaceId, { ...door, guestAs: deviceId });
  void reconcileHouseLines(false);
}

/** The call is over for this guest. */
export function closeGuestLine(spaceId: string): void {
  if (!guestDoors.delete(spaceId)) return;
  if (lines.get(spaceId)?.guestAs) endLine(spaceId);
}

/** The levels the node named to its guest; null on a line that is no guest's or not open. */
export function guestLineLevels(spaceId: string): readonly number[] | null {
  const line = lines.get(spaceId);
  return line?.guestAs && line.state === 'open' ? line.levels : null;
}

/** 5530hp: the node said no to this guest: no seat in a running call there. */
export function guestLineRefused(spaceId: string): boolean {
  const line = lines.get(spaceId);
  return !!line?.guestAs && line.state === 'refused';
}

/** Is this device's line to `spaceId` a guest's? */
export function isGuestLine(spaceId: string): boolean {
  return guestDoors.has(spaceId) || !!lines.get(spaceId)?.guestAs;
}

/** The lines as they stand, for the diagnosis (short house id, node, state). */
export function houseLineStates(): { space: string; node: string; state: HouseLineState }[] {
  return [...lines.values()].map((l) => ({ space: shortId(l.spaceId), node: shortId(l.nodeId), state: l.state }));
}

