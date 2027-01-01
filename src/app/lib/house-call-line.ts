/**
 * 5657a, 5530ac — A HOUSE CALL, OVER THE HOUSE'S OWN SERVER ALONE (card 6.73, 6.25).
 *
 * A house call's devices join, tell each other how to reach one another
 * (`space_call_sdp`, `space_call_ice`, sealed under the call's sender key),
 * keep the call's questions, ask for the video server and say they leave.
 * All of it goes over the line to the house's node (`house-line.ts`) and
 * nowhere else; the node's side is `daemon/house-call-line.js`. Until 5530ac
 * it went to our server too, and each frame came twice.
 *
 *  - {@link openHouseCallLine} gives the call engine (`space-call-manager.ts`)
 *    what it used to open to our server: something with the face of a
 *    WebSocket. It opens when the house's line is open and ends with it, so
 *    the engine's own reconnect brings the call back. The line has proven who
 *    this device is: no login here, `auth_ok` comes at once. Its `join`
 *    becomes the node's `space_call_join`, a ping is answered here (the house
 *    line has its own beat), the rest goes out as it is written.
 *  - THE JOIN CARRIES A TICKET (5714a): the identity's server-signed call cap
 *    ticket (call-cap-ticket.ts) — the node takes a missing one as the
 *    strictest cap, two people. With none held the join waits for it, at most
 *    {@link CAP_TICKET_WAIT_MS}. A guest's join (5530du) carries a second one
 *    that says he may enter a house of these age levels (call-guest-ticket.ts).
 *  - {@link houseRelayFor} (5764a): the call's relay is the node's
 *    (`house_relay_ask` → `house_relay`, `daemon/house-relay.js`) or none, the
 *    call then goes direct only — never ours (Aras 5660c, Q768). The answer is
 *    kept until its `ttl` less {@link HOUSE_RELAY_MARGIN_S}, forgotten and
 *    asked again whenever the line comes back open.
 *  - {@link houseCallCount}, {@link guestSeatAtNode}: how many sit in the
 *    call, and does a guest's seat stand.
 *
 * NO OTHER WAY: a house whose line is not open has no call. An ad-hoc group
 * call (11.12) belongs to no house and keeps its line to our server.
 *
 * What it keeps: the node's last relay answer per house, in memory.
 */
import { guestLineLevels, houseLineDevice, houseLineOpen, isGuestLine, onHouseLineClose, onHouseLineFrame, onHouseLineOpen, sendOnHouseLine, type HouseLineFrame } from '@/app/lib/house-line';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { callCapTicketDue, callCapTicketOfDevice, heldCallCapTicket, renewCallCapTicket } from '@/app/lib/call-cap-ticket';
import { askCallGuestTicket } from '@/app/lib/call-guest-ticket';

/** What the call engine writes that goes to the node as it is (the join has its own way). */
const CALL_FRAMES_OUT: ReadonlySet<string> = new Set([
  'space_call_sdp', 'space_call_ice', 'space_call_leave', 'space_call_mute_remote', 'space_call_kick',
  'space_call_sfu_token_request', 'space_call_admit_guest',
  'space_call_qa_sync', 'space_call_qa_key', 'space_call_qa_key_have', 'space_call_qa_key_request',
  'space_call_qa_key_share', 'space_call_qa_ask', 'space_call_qa_vote', 'space_call_qa_moderate',
  'space_call_qa_settings',
]);

/** What the node writes to the lines it is for, with no device named in it that this one could check. */
const FRAMES_FOR_THIS_LINE: ReadonlySet<string> = new Set([
  'space_call_joined', 'space_call_error', 'space_call_ended', 'space_call_guest_admitted', 'space_call_guest_refused',
  'space_call_qa_meta', 'space_call_qa_snapshot', 'space_call_qa_question', 'space_call_qa_gone',
  'space_call_qa_refused', 'space_call_qa_key_request', 'space_call_qa_key_share',
]);
/** … and for one named device. */
const FRAMES_FOR_TARGET: ReadonlySet<string> = new Set([
  'space_call_sdp', 'space_call_ice', 'space_call_kicked', 'space_call_muted_by_moderator',
  // 5530aa: a token for the node's own SFU · 5530dv: the video server this device sat on went
  'space_call_sfu_token', 'space_call_sfu_moved',
]);

const idHex = (id: unknown): string => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();

/** How long a join waits for its cap ticket when none is held. */
const CAP_TICKET_WAIT_MS = 4_000;

const within = <T,>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/** The join's tickets: a member's cap ticket (a half-spent one is renewed on the side), a guest's both. */
async function joinTickets(spaceId: string, deviceId: string): Promise<Record<string, unknown>> {
  const levels = guestLineLevels(spaceId);
  if (levels) {
    const [capTicket, guestTicket] = await Promise.all([
      within(callCapTicketOfDevice(deviceId), CAP_TICKET_WAIT_MS), within(askCallGuestTicket(deviceId, levels), CAP_TICKET_WAIT_MS),
    ]);
    // Without one it goes too: a seat the node let in before (the line came back) needs none.
    return { ...(capTicket ? { capTicket } : {}), ...(guestTicket ? { guestTicket } : {}) };
  }
  const held = heldCallCapTicket(deviceId);
  const asked = callCapTicketDue(held) ? renewCallCapTicket(spaceId) : null;
  const capTicket = held ?? (asked ? await within(asked, CAP_TICKET_WAIT_MS) : null);
  return capTicket ? { capTicket } : {};
}

/** The house line of `spaceId` speaks as `deviceId`: the member this device is there, or the guest it was let in as. */
function speaksAs(spaceId: string, deviceId: string): boolean {
  if (!houseLineOpen(spaceId) || idHex(houseLineDevice(spaceId)) !== idHex(deviceId)) return false;
  return isGuestLine(spaceId) || idHex(hausIdentity(spaceId)?.deviceId) === idHex(deviceId);
}

/** One call on the house's line, with the face of a WebSocket (see head). */
class HouseCallLine {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  private offs: (() => void)[];
  /** Who sits in the call as the node told this line: it names those it seated itself once more after `joined`. */
  private there = new Set<string>();

  constructor(private readonly spaceId: string, private readonly deviceId: string) {
    this.offs = [
      onHouseLineOpen((id) => { if (id === spaceId) this.lineOpen(); }, { guests: true }),
      onHouseLineClose((id) => { if (id === spaceId && this.readyState === 1) this.end(4802, 'house line closed'); }),
      onHouseCallFrame(spaceId, deviceId, (f) => this.take(f)),
    ];
    // After the engine has hung its handlers on, as with a real socket.
    setTimeout(() => this.lineOpen(), 0);
  }

  private lineOpen(): void {
    if (this.readyState !== 0 || !speaksAs(this.spaceId, this.deviceId)) return;
    this.readyState = 1;
    this.onopen?.();
  }

  private take(f: Record<string, unknown>): void {
    // The node seats this line already: nothing new.
    if (f.type === 'space_call_error' && f.error === 'already_joined') return;
    if (f.type === 'space_call_joined') this.there = new Set((Array.isArray(f.participants) ? f.participants : []).map(idHex));
    else if (f.type === 'space_call_participant_left') this.there.delete(idHex(f.deviceId));
    else if (f.type === 'space_call_participant_joined') {
      if (this.there.has(idHex(f.deviceId))) return;
      this.there.add(idHex(f.deviceId));
    }
    this.give(f);
  }

  private give(f: Record<string, unknown>): void {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(f) });
  }

  send(text: string): void {
    if (this.readyState !== 1) return;
    const f = JSON.parse(text) as HouseLineFrame;
    if (f.type === 'ping') setTimeout(() => this.give({ type: 'pong' }), 0);
    else if (f.type === 'auth') setTimeout(() => this.give({ type: 'auth_ok' }), 0);
    else if (f.type === 'join') void this.join();
    else if (typeof f.type === 'string' && CALL_FRAMES_OUT.has(f.type) && f.spaceId === this.spaceId) sendOnHouseLine(this.spaceId, f);
  }

  private async join(): Promise<void> {
    const tickets = await joinTickets(this.spaceId, this.deviceId).catch(() => ({}));
    if (this.readyState === 1) sendOnHouseLine(this.spaceId, { type: 'space_call_join', spaceId: this.spaceId, ...tickets });
  }

  close(): void { this.end(1000, ''); }

  private end(code: number, reason: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    for (const off of this.offs.splice(0)) off();
    setTimeout(() => this.onclose?.({ code, reason }), 0);
  }
}

/** The line of `spaceId`'s call for the call engine, as `deviceId` (see head). */
export function openHouseCallLine(spaceId: string, deviceId: string): WebSocket {
  return new HouseCallLine(spaceId, deviceId) as unknown as WebSocket;
}

/**
 * 5658a: gives this device's seat back. The house line stays open after a
 * call, so a call that ends without its own leave (a refused join, an error)
 * would leave a seat nobody sits in. Where none is the node does nothing.
 */
export function leaveHouseCall(spaceId: string, deviceId: string): void {
  if (speaksAs(spaceId, deviceId)) sendOnHouseLine(spaceId, { type: 'space_call_leave', spaceId });
}

/** How long the question for the call's size waits for the node. */
const CALL_COUNT_WAIT_MS = 1_500;

/** 5530aa: how many sit in the house's call, as its node says; null without a line or an answer. */
export function houseCallCount(spaceId: string): Promise<number | null> {
  if (!houseLineOpen(spaceId)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let off = () => { /* set below */ };
    const done = (n: number | null) => { clearTimeout(timer); off(); resolve(n); };
    const timer = setTimeout(() => done(null), CALL_COUNT_WAIT_MS);
    off = onHouseLineFrame((lineSpace, frame) => {
      if (lineSpace !== spaceId || frame.type !== 'space_call_info' || frame.spaceId !== spaceId) return;
      done(Number.isSafeInteger(frame.participantCount) ? frame.participantCount as number : null);
    });
    if (!sendOnHouseLine(spaceId, { type: 'space_call_info_ask', spaceId })) done(null);
  });
}

/** 5530hp: does this guest's seat in the running call stand at the node? null without an answer (an older node gives none). */
export function guestSeatAtNode(spaceId: string): Promise<{ inCall: boolean } | null> {
  if (!isGuestLine(spaceId) || !houseLineOpen(spaceId)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let off = () => { /* set below */ };
    const done = (said: { inCall: boolean } | null) => { clearTimeout(timer); off(); resolve(said); };
    const timer = setTimeout(() => done(null), CALL_COUNT_WAIT_MS);
    off = onHouseLineFrame((lineSpace, frame) => {
      if (lineSpace !== spaceId || frame.type !== 'space_call_info' || frame.spaceId !== spaceId || frame.guest !== true) return;
      done({ inCall: frame.inCall === true });
    });
    if (!sendOnHouseLine(spaceId, { type: 'space_call_info_ask', spaceId })) done(null);
  });
}

/**
 * The node's call frames for `myDeviceId` in `spaceId`'s call, from the house
 * line: only this house's, and a frame for one target only when this device is
 * it (a leave or a join: never this device's own). Returns the unsubscribe.
 */
export function onHouseCallFrame(
  spaceId: string,
  myDeviceId: string,
  handler: (frame: Record<string, unknown>) => void,
): () => void {
  const me = idHex(myDeviceId);
  return onHouseLineFrame((lineSpace, frame) => {
    if (lineSpace !== spaceId || frame.spaceId !== spaceId || typeof frame.type !== 'string') return;
    if (frame.type === 'space_call_participant_left' || frame.type === 'space_call_participant_joined') {
      if (idHex(frame.deviceId) === me) return;
    } else if (FRAMES_FOR_TARGET.has(frame.type)) {
      if (idHex(frame.targetId) !== me) return;
    } else if (!FRAMES_FOR_THIS_LINE.has(frame.type)) {
      return;
    }
    handler(frame as Record<string, unknown>);
  });
}

// ── 5764a: the house's own call relay on the node ────────────────────────────

/** A node's relay answer is used until its `ttl` less this (a credential never runs out mid-setup). */
export const HOUSE_RELAY_MARGIN_S = 5 * 60;
/** How long a call start waits for the node's answer (the line coming open included). */
export const HOUSE_RELAY_WAIT_MS = 3_000;
/** A node that said it has no relay is asked again after this (sooner when the line reopens). */
export const HOUSE_RELAY_NONE_KEEP_MS = 10 * 60_000;

/** Which relay a house call line takes: the node's, or none (direct only). Never ours. */
export type HouseRelayVia = 'node' | 'none';
export interface HouseRelay { via: HouseRelayVia; iceServers: RTCIceServer[] }

const relayHeld = new Map<string, { relay: HouseRelay; until: number }>();
const relayWaiting = new Map<string, Set<(relay: HouseRelay | null) => void>>();
let relayListening = false;

const ICE_URL = /^(stun|turn|turns):[^\s]+$/i;

/**
 * The node's ICE servers as the node wrote them, kept only where they are what
 * they claim: `stun:`/`turn:`/`turns:` addresses, a TURN entry with its
 * username and credential. Anything else is dropped (a broken answer is none).
 */
export function readHouseRelayAnswer(frame: Record<string, unknown>, now = Date.now()): { relay: HouseRelay; until: number } {
  if (frame.error || !Array.isArray(frame.iceServers)) {
    return { relay: { via: 'none', iceServers: [] }, until: now + HOUSE_RELAY_NONE_KEEP_MS };
  }
  const servers: RTCIceServer[] = [];
  let turn = false;
  for (const raw of frame.iceServers as unknown[]) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as { urls?: unknown; username?: unknown; credential?: unknown };
    const urls = (Array.isArray(entry.urls) ? entry.urls : [entry.urls]).filter((u): u is string => typeof u === 'string' && ICE_URL.test(u));
    if (!urls.length) continue;
    const needsCred = urls.some((u) => /^turns?:/i.test(u));
    if (needsCred) {
      if (typeof entry.username !== 'string' || typeof entry.credential !== 'string' || !entry.username || !entry.credential) continue;
      servers.push({ urls, username: entry.username, credential: entry.credential });
      turn = true;
    } else {
      servers.push({ urls });
    }
  }
  if (!turn) return { relay: { via: 'none', iceServers: [] }, until: now + HOUSE_RELAY_NONE_KEEP_MS };
  const ttlS = Number(frame.ttl);
  const keepS = Number.isFinite(ttlS) && ttlS > HOUSE_RELAY_MARGIN_S ? ttlS - HOUSE_RELAY_MARGIN_S : 0;
  return { relay: { via: 'node', iceServers: servers }, until: now + keepS * 1000 };
}

function askRelay(spaceId: string): void {
  sendOnHouseLine(spaceId, { type: 'house_relay_ask', spaceId });
}

function settleRelay(spaceId: string, relay: HouseRelay | null): void {
  const waiting = relayWaiting.get(spaceId);
  if (!waiting) return;
  relayWaiting.delete(spaceId);
  for (const done of waiting) done(relay);
}

function listenForRelay(): void {
  if (relayListening) return;
  relayListening = true;
  onHouseLineFrame((lineSpace, frame) => {
    if (frame.type !== 'house_relay' || frame.spaceId !== lineSpace) return;
    const read = readHouseRelayAnswer(frame as Record<string, unknown>);
    relayHeld.set(lineSpace, read);
    logDiag('connection', 'house-call:relay', `${shortId(lineSpace)} ${read.relay.via}`);
    settleRelay(lineSpace, read.relay);
  });
  onHouseLineOpen((spaceId) => {
    // A fresh line: what the node said before may be gone (new credentials, a relay switched on or off).
    relayHeld.delete(spaceId);
    if (relayWaiting.has(spaceId)) askRelay(spaceId);
  }, { guests: true });
}

/**
 * The relay a call of house `spaceId` takes: the node's ICE servers
 * (`via: 'node'`), or none at all (`via: 'none'`: no relay on the node, no
 * answer in time, the line not open in time) — never ours.
 */
export async function houseRelayFor(spaceId: string, now: () => number = Date.now): Promise<HouseRelay> {
  listenForRelay();
  const held = relayHeld.get(spaceId);
  if (held && held.until > now()) return held.relay;
  relayHeld.delete(spaceId);
  return new Promise<HouseRelay>((resolve) => {
    let waiting = relayWaiting.get(spaceId);
    const first = !waiting;
    if (!waiting) { waiting = new Set(); relayWaiting.set(spaceId, waiting); }
    const timer = setTimeout(() => {
      // No answer in time: direct only for this line; a late answer still fills the cache.
      const list = relayWaiting.get(spaceId);
      list?.delete(done);
      if (list && !list.size) relayWaiting.delete(spaceId);
      logDiag('connection', 'house-call:relay', `${shortId(spaceId)} none (no answer)`);
      resolve({ via: 'none', iceServers: [] });
    }, HOUSE_RELAY_WAIT_MS);
    const done = (relay: HouseRelay | null) => {
      clearTimeout(timer);
      resolve(relay ?? { via: 'none', iceServers: [] });
    };
    waiting.add(done);
    // The line not open yet: the ask goes when it opens (listenForRelay).
    if (first && houseLineOpen(spaceId)) askRelay(spaceId);
  });
}

