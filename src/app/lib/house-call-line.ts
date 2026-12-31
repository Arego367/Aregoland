/**
 * 5657a — THE HOUSE CALL'S SIGNALS OVER THE HOUSE LINE (card 6.73, plan 4724p/x piece 3a).
 *
 * A house call's devices tell each other how to reach one another
 * (`space_call_sdp`, `space_call_ice`, sealed under the call's sender key),
 * say they leave (`space_call_leave`), and a moderator mutes or removes one
 * (`space_call_mute_remote`, `space_call_kick`). Until now all five went to
 * our server only. Since 5524a the app holds a line straight to the house's
 * node (`house-line.ts`); here these five take it too (the node's side:
 * `daemon/house-call-line.js`, which hands each to the participant it is for
 * under the server's gates, asked of the call roster the node keeps):
 *
 *  - {@link copyCallFrameToHouseLine}: after the server's line, the same frame
 *    on the house line — only as the identity the line logged in as (the node
 *    takes the line's device as the sender, never what a frame names).
 *  - {@link onHouseCallFrame}: the node's frames for this device
 *    (`space_call_sdp`, `space_call_ice`, `space_call_participant_left`,
 *    `space_call_kicked`, `space_call_muted_by_moderator`), written as the
 *    server writes them, so the call reads both ways alike.
 *  - DUPLICATES: the same frame usually comes twice, once per way; the copy
 *    over the OTHER way is dropped ({@link HouseCallDedupe}) — an SDP is
 *    applied once, a leave rotates the keys once.
 *
 * 5658a — THE CALL ITSELF: the device also joins over the line
 * ({@link joinCallOverHouseLine}, again whenever the line comes back open),
 * and the node seats it under the server's join gates as far as they stand
 * there (`daemon/house-call-line.js`): its `space_call_joined`,
 * `space_call_participant_joined` and `space_call_error` come in here too.
 * The first `space_call_joined` either way is taken; a node's
 * `space_call_error` waits while the join runs and counts only when the
 * server's line fails (the caller decides, `takeNodeNo`: until the cut the
 * server's word on a join stands, and the node answers before the server's
 * line is open; 6784).
 *
 * 5659a — THE CALL'S QUESTIONS: every `space_call_qa_*` frame the questions
 * write for our server goes on the line too ({@link QA_FRAMES_OUT}); the node
 * keeps the call's questions with the server's own rules and answers as the
 * server does. A question's id is the nonce of its sealed text, so both
 * copies name it alike. The node's question frames come in through
 * {@link onHouseQuestionFrame}; which of them the questions take
 * ({@link takeHouseQuestionFrame}): a key request or a key share always (a
 * device whose server line is down asks the holders over the node only), the
 * rest only while the server's line is down or has not seated this device in
 * the call (6540: the server drops the question frames of a line without a
 * seat, so an open line alone answers nothing) — until the cut the server's
 * questions stand, and the node's take over when it is gone.
 *
 * 5764a — THE CALL'S RELAY: a house whose node holds a line takes its call
 * relay from the node ({@link houseRelayFor}: `house_relay_ask` →
 * `house_relay` with the node's STUN/TURN and short-lived credentials,
 * `daemon/house-relay.js`), never our relay (Aras 5660c, Q768: a house never
 * falls back to us). The node's answer is kept until its `ttl` less
 * {@link HOUSE_RELAY_MARGIN_S}, forgotten and asked again whenever the line
 * comes back open. A node without a relay (`relay_unavailable`) or one that
 * does not answer within {@link HOUSE_RELAY_WAIT_MS}: the call goes direct
 * only (no relay at all). A house without a node line keeps our server's relay
 * until the cut.
 *
 * THE OLD WAY STAYS until the cut: the server's line carries every frame as
 * before. A house without a node line has the server alone.
 *
 * 5530aa — THE CALL'S VIDEO SERVER AND ITS SIZE: a token for the node's own SFU
 * ({@link askSfuTokenOnHouseLine}; the node's `space_call_sfu_token` comes in
 * like the other call frames) when our server gives none, and how many sit in
 * the call ({@link houseCallCount}, a child's cap before the join).
 *
 * 5530du — A GUEST IN THE CALL: the member who lets somebody in asks the node
 * too ({@link admitGuestOnHouseLine}); the ring then carries the node's door,
 * and the guest's device joins over a line of its own to it
 * (house-line.ts `openGuestLine`) with a ticket that says it may enter a house
 * of these age levels (call-guest-ticket.ts). The node says when only guests
 * are left (`space_call_ended`). A guest whose line to the node does not open
 * keeps our server's relay.
 *
 * What it keeps: per call the fingerprints of the last frames, in memory;
 * 5764a: per house the node's last relay answer, in memory, until its ttl.
 */
import { guestLineLevels, houseLineDevice, houseLineOpen, houseLineWanted, isGuestLine, onHouseLineFrame, onHouseLineOpen, sendOnHouseLine, type HouseLineFrame } from '@/app/lib/house-line';
import { TwoWayDedupe } from '@/app/lib/house-rooms';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { callCapTicketDue, callCapTicketOfDevice, heldCallCapTicket, renewCallCapTicket } from '@/app/lib/call-cap-ticket';
import { askCallGuestTicket } from '@/app/lib/call-guest-ticket';

/** What the app sends that also goes over the house line. */
export const CALL_FRAMES_OUT: ReadonlySet<string> = new Set([
  'space_call_sdp', 'space_call_ice', 'space_call_leave', 'space_call_mute_remote', 'space_call_kick',
]);

/** 5659a: the question frames the app writes for our server, on the house line too. */
export const QA_FRAMES_OUT: ReadonlySet<string> = new Set([
  'space_call_qa_sync', 'space_call_qa_key', 'space_call_qa_key_have', 'space_call_qa_key_request',
  'space_call_qa_key_share', 'space_call_qa_ask', 'space_call_qa_vote', 'space_call_qa_moderate',
  'space_call_qa_settings',
]);

/** 5659a: the node's question frames (as the server writes them). */
export const QA_FRAMES_IN: ReadonlySet<string> = new Set([
  'space_call_qa_meta', 'space_call_qa_snapshot', 'space_call_qa_question', 'space_call_qa_gone',
  'space_call_qa_refused', 'space_call_qa_key_request', 'space_call_qa_key_share',
]);

/** What the node's line brings for a call (as the server writes it). */
export const CALL_FRAMES_IN: ReadonlySet<string> = new Set([
  'space_call_sdp', 'space_call_ice', 'space_call_participant_left', 'space_call_kicked', 'space_call_muted_by_moderator',
  // 5658a: the call itself
  'space_call_joined', 'space_call_participant_joined', 'space_call_error',
  // 5530aa: a token for the node's own SFU
  'space_call_sfu_token',
  // 5530dv: the video server this device sat on went, the node names the next
  'space_call_sfu_moved',
  // 5530du: no member is left in the call
  'space_call_ended',
]);

const idHex = (id: unknown): string => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();

/**
 * A call frame as written for our server, on the house's line too — when the
 * line is open and logged in as `myDeviceId`. True when it went.
 */
export function copyCallFrameToHouseLine(spaceId: string | null, myDeviceId: string | null, frame: { type?: unknown; [k: string]: unknown }): boolean {
  if (!spaceId || !myDeviceId || typeof frame.type !== 'string') return false;
  if (!CALL_FRAMES_OUT.has(frame.type) && !QA_FRAMES_OUT.has(frame.type)) return false;
  if (frame.spaceId !== spaceId) return false;
  if (idHex(houseLineDevice(spaceId)) !== idHex(myDeviceId)) return false;
  return sendOnHouseLine(spaceId, frame as HouseLineFrame);
}

/**
 * 5658a: join `spaceId`'s call over the house's line too — as the identity the
 * line logged in as. 5714a: with the identity's server-signed call cap ticket
 * (`capTicket`, call-cap-ticket.ts) instead of a self-said cap — the node
 * lowers the call's cap with the ticket's, as the server does with the stored
 * switch, and takes a missing ticket as the strictest cap. A half-spent ticket
 * is asked for anew on the side. 6784: with none held the join goes at once
 * (it holds in a call of up to two) and once more with the ticket when that
 * comes, while `stillIn` says the call goes on. True when it went.
 */
export function joinCallOverHouseLine(spaceId: string | null, myDeviceId: string | null, stillIn: () => boolean): boolean {
  if (!spaceId || !myDeviceId) return false;
  if (isGuestLine(spaceId)) return joinAsGuest(spaceId, myDeviceId, stillIn);
  if (idHex(hausIdentity(spaceId)?.deviceId) !== idHex(myDeviceId)) return false;
  const capTicket = heldCallCapTicket(hausIdentity(spaceId)?.deviceId);
  if (callCapTicketDue(capTicket)) {
    void renewCallCapTicket(spaceId).then((fresh) => {
      if (!capTicket && fresh && stillIn()) sendOnHouseLine(spaceId, { type: 'space_call_join', spaceId, capTicket: fresh });
    });
  }
  const frame: HouseLineFrame = { type: 'space_call_join', spaceId };
  if (capTicket) frame.capTicket = capTicket;
  return sendOnHouseLine(spaceId, frame);
}

/** 5530du: the same as a guest: both tickets first, then the join. False while the line is not open (its opening calls again). */
function joinAsGuest(spaceId: string, myDeviceId: string, stillIn: () => boolean): boolean {
  const levels = guestLineLevels(spaceId);
  if (!levels || idHex(houseLineDevice(spaceId)) !== idHex(myDeviceId)) return false;
  void Promise.all([callCapTicketOfDevice(myDeviceId), askCallGuestTicket(myDeviceId, levels)]).then(([capTicket, guestTicket]) => {
    if (!stillIn()) return;
    // Without a ticket it goes too: a seat the node let in before (the line came back) needs none.
    sendOnHouseLine(spaceId, { type: 'space_call_join', spaceId, ...(capTicket ? { capTicket } : {}), ...(guestTicket ? { guestTicket } : {}) });
  });
  return true;
}

/** How long an admission waits for the node. */
const ADMIT_WAIT_MS = 1_500;

/** 5530du: asks the house's node for seats in its running call; which devices got one, null without a line or an answer. */
export function admitGuestOnHouseLine(spaceId: string, frame: { requestId: string; deviceIds: string[] }): Promise<string[] | null> {
  if (!houseLineOpen(spaceId) || isGuestLine(spaceId)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let off = () => { /* set below */ };
    const done = (ids: string[] | null) => { clearTimeout(timer); off(); resolve(ids); };
    const timer = setTimeout(() => done(null), ADMIT_WAIT_MS);
    off = onHouseLineFrame((lineSpace, answer) => {
      if (lineSpace !== spaceId || answer.spaceId !== spaceId || answer.requestId !== frame.requestId) return;
      if (answer.type === 'space_call_guest_refused') done([]);
      else if (answer.type === 'space_call_guest_admitted' && Array.isArray(answer.deviceIds)) done(answer.deviceIds.map(String));
    });
    if (!sendOnHouseLine(spaceId, { type: 'space_call_admit_guest', spaceId, ...frame })) done(null);
  });
}

/** 5530aa: the token request for our server, on the house's line — the caller sends it when our server gives none. True when it went. */
export function askSfuTokenOnHouseLine(spaceId: string, myDeviceId: string | null, frame: HouseLineFrame): boolean {
  if (!myDeviceId || idHex(houseLineDevice(spaceId)) !== idHex(myDeviceId)) return false;
  return sendOnHouseLine(spaceId, frame);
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

/** The key a call frame is known by in both ways, or null (not one of ours). */
export function callFrameKey(msg: { type?: unknown; [k: string]: unknown }): string | null {
  switch (msg.type) {
    case 'space_call_sdp':
      return `sdp|${idHex(msg.fromId)}|${idHex(msg.targetId)}|${JSON.stringify(msg.sealedSdp ?? null)}`;
    case 'space_call_ice':
      return `ice|${idHex(msg.fromId)}|${idHex(msg.targetId)}|${JSON.stringify(msg.sealedCandidate ?? null)}`;
    case 'space_call_participant_left':
      return `left|${idHex(msg.deviceId)}|${String(msg.reason ?? '')}`;
    case 'space_call_kicked':
      return `kicked|${idHex(msg.targetId)}|${idHex(msg.moderatorId)}`;
    case 'space_call_muted_by_moderator':
      return `muted|${idHex(msg.targetId)}|${idHex(msg.moderatorId)}|${String(msg.track ?? 'audio')}`;
    // 5530dv: our server and the node may both say it.
    case 'space_call_sfu_moved':
      return `moved|${String(msg.sfuUrl ?? '')}`;
    // 5658a: one manager, one device — the first joined either way is taken.
    case 'space_call_joined':
      return 'joined';
    case 'space_call_participant_joined':
      return `pjoined|${idHex(msg.deviceId)}`;
    case 'space_call_error':
      return `error|${String(msg.error ?? '')}`;
    default:
      return null;
  }
}

/** One call's two ways: which copy of a frame is taken. */
export class HouseCallDedupe {
  private readonly seen: TwoWayDedupe;

  constructor(now: () => number = Date.now) {
    this.seen = new TwoWayDedupe(now);
  }

  /**
   * 6093: per participant, the keys of its leaves and joins taken so far.
   * grosseltern hung up, kind2's watch saw it in the call 60 s on with its
   * server line open: a leave or join of the same participant earlier in the
   * call, its copy never come over the other way, would have swallowed the
   * later real one as that copy for two minutes.
   */
  private readonly comings = new Map<string, Set<string>>();

  /** True when this copy is to be taken (`way`: which way it came). */
  pass(way: 'server' | 'house', msg: { type?: unknown; [k: string]: unknown }): boolean {
    const key = callFrameKey(msg);
    if (key === null) return true;
    if (!this.seen.pass(way, key)) return false;
    if (msg.type === 'space_call_participant_left' || msg.type === 'space_call_participant_joined') this.turn(way, idHex(msg.deviceId), key);
    else if (msg.type === 'space_call_joined' && Array.isArray(msg.participants)) {
      for (const id of msg.participants) this.turn(way, idHex(id), key);
    }
    return true;
  }

  /**
   * 6093: a participant came or went over `way` — what the other way brought
   * of it before and this way never matched is no copy of anything after. This
   * way's own stay: their copies may still come late over the other.
   */
  private turn(way: 'server' | 'house', id: string, key: string): void {
    const keys = this.comings.get(id) ?? new Set<string>();
    const other = way === 'server' ? 'house' : 'server';
    const came = key !== 'joined' && !key.startsWith('pjoined|') ? 'left|' : 'pjoined|';
    for (const k of keys) if (!k.startsWith(came)) this.seen.forget(other, k);
    if (key !== 'joined') keys.add(key);
    this.comings.set(id, keys);
  }
}

/**
 * The node's call frames for `myDeviceId` in `spaceId`'s call, from the house
 * line: only this house's, only one of {@link CALL_FRAMES_IN}, and a frame for
 * one target only when this device is it (a leave or a join: never this
 * device's own; the join's answer and error come to the joining line only).
 * Returns the unsubscribe.
 */
export function onHouseCallFrame(
  spaceId: string,
  myDeviceId: string,
  handler: (frame: Record<string, unknown>) => void,
): () => void {
  const me = idHex(myDeviceId);
  return onHouseLineFrame((lineSpace, frame) => {
    if (lineSpace !== spaceId || frame.spaceId !== spaceId) return;
    if (typeof frame.type !== 'string' || !CALL_FRAMES_IN.has(frame.type)) return;
    if (frame.type === 'space_call_participant_left' || frame.type === 'space_call_participant_joined') {
      if (idHex(frame.deviceId) === me) return;
    } else if (frame.type === 'space_call_joined' || frame.type === 'space_call_error' || frame.type === 'space_call_ended') {
      // 5658a: the node writes these to the joining line only; the end of the call names nobody.
    } else if (idHex(frame.targetId) !== me) {
      return;
    }
    handler(frame as Record<string, unknown>);
  });
}

/**
 * 5659a: does the call's questions take this node question frame? A key
 * request or share always (the asker may reach us over the node only; the
 * questions open a key once), the rest only while our server's line is down
 * or holds no seat for this device (6540: `serverLineOpen` = open AND seated).
 */
export function takeHouseQuestionFrame(type: unknown, serverLineOpen: boolean): boolean {
  if (type === 'space_call_qa_key_request' || type === 'space_call_qa_key_share') return true;
  return !serverLineOpen;
}

/**
 * 5659a: the node's question frames of `spaceId`'s call, from the house line
 * (the node writes each to the lines it is for). Returns the unsubscribe.
 */
export function onHouseQuestionFrame(
  spaceId: string,
  handler: (frame: Record<string, unknown>) => void,
): () => void {
  return onHouseLineFrame((lineSpace, frame) => {
    if (lineSpace !== spaceId || frame.spaceId !== spaceId) return;
    if (typeof frame.type !== 'string' || !QA_FRAMES_IN.has(frame.type)) return;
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
 * The relay a call of `spaceId` takes, or null: this house has no node line
 * (our server's relay until the cut). With a line: the node's ICE servers
 * (`via: 'node'`), or none at all (`via: 'none'`: no relay on the node, no
 * answer in time, the line not open in time) — never ours.
 */
export async function houseRelayFor(spaceId: string | null, now: () => number = Date.now): Promise<HouseRelay | null> {
  if (!spaceId || !houseLineWanted(spaceId)) return null;
  listenForRelay();
  const held = relayHeld.get(spaceId);
  if (held && held.until > now()) return held.relay;
  relayHeld.delete(spaceId);
  return new Promise<HouseRelay | null>((resolve) => {
    let waiting = relayWaiting.get(spaceId);
    const first = !waiting;
    if (!waiting) { waiting = new Set(); relayWaiting.set(spaceId, waiting); }
    const timer = setTimeout(() => {
      // No answer in time: direct only for this line; a late answer still fills the cache.
      const list = relayWaiting.get(spaceId);
      list?.delete(done);
      if (list && !list.size) relayWaiting.delete(spaceId);
      // 5530du: a guest who does not reach the node is in the call over our server only — with its relay.
      if (isGuestLine(spaceId) && !houseLineOpen(spaceId)) { resolve(null); return; }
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

