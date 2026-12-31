// 5657a — THE HOUSE CALL'S SIGNALS ON THE NODE'S LINE (card 6.73, plan 4724p/x piece 3a).
//
// In a house call the members' devices tell each other how to reach one
// another (`space_call_sdp`, `space_call_ice`, sealed under the call's sender
// key — nobody between them reads an address), say they leave
// (`space_call_leave`), and a moderator mutes or removes one
// (`space_call_mute_remote`, `space_call_kick`). All five went member → our
// server → member only. The node's house line (5523a, house-line-server.js)
// now carries them too: the app sends each a second time on its line, the
// node hands it on to the lines of the participant it is for. The server's
// way stays beside it until the cut; the app takes what reaches it twice once
// (`src/app/lib/house-call-line.ts`).
//
// THE FRAMES on the line — in as the app writes them for our server, out as
// our server writes them, so the app reads both ways alike:
//   in:  {type:'space_call_sdp', spaceId, targetId, sealedSdp, sdpType}
//   out: {type:'space_call_sdp', spaceId, fromId, targetId, sealedSdp, sdpType}  — to target
//   in:  {type:'space_call_ice', spaceId, targetId, sealedCandidate}
//   out: {type:'space_call_ice', spaceId, fromId, targetId, sealedCandidate}     — to target
//   in:  {type:'space_call_leave', spaceId}
//   out: {type:'space_call_participant_left', spaceId, deviceId, participantCount,
//         moderatorIds, guestIds, mode:'mesh'}                                  — to the others
//   in:  {type:'space_call_mute_remote', spaceId, targetId, track}
//   out: {type:'space_call_muted_by_moderator', spaceId, targetId, moderatorId, track} — to target
//   in:  {type:'space_call_kick', spaceId, targetId}
//   out: {type:'space_call_kicked', spaceId, targetId, moderatorId}              — to target
//        + the participant_left with reason 'kicked'                            — to the others
// `fromId` / `moderatorId` / the leaver are ALWAYS the sending line's device;
// a frame cannot name another. The node answers nothing to the sender.
//
// THE GATES — the server's (2912v, 3887, 202k), asked of the node's call
// roster: the copy of the call the server hands every node of the house
// (Aufgabe 25, handlers.js `callRoster`, with its moderator set and guests):
//   * the frame names THIS house, and a call runs in it;
//   * the sender sits in the call (the server's `holdsCallSeat`; the line
//     itself is the member's proven login);
//   * the target sits in the call and is not the sender;
//   * only a sealed SDP / candidate passes (3887), at most SIGNAL_MAX_BYTES;
//   * mute and kick only from a device in the call's moderator set as the
//     server last named it (`moderatorIds`, its `isCallModerator`);
//   * at most SIGNALS_PER_MIN signals and MODERATION_PER_MIN moderator frames
//     a minute per sending device — over it dropped;
//   * a recipient line that has not read RECIPIENT_BUFFER_MAX is skipped.
//
// 5658a — THE CALL ITSELF ON THE NODE (piece 3b). A member's device also
// JOINS over the line, and the node keeps the seats it gave itself:
//   in:  {type:'space_call_join', spaceId, capTicket?}
//   out: {type:'space_call_joined', spaceId, participants, moderatorId, moderatorIds,
//         guestIds, startTime, mode:'mesh', sfuAvailable, sfuThreshold, sfuUrl} — to the joining line
//        + {type:'space_call_participant_joined', spaceId, deviceId, participantCount,
//           moderatorIds, guestIds, mode:'mesh'}                                — to the others
//        + to the joiner, one participant_joined per device only the NODE seated
//          (the server's joined does not know them; whichever joined the app took)
//   out: {type:'space_call_error', spaceId, space_id, error:'already_joined'|'call_full', cap?} — to the joining line
//        {type:'space_call_error', spaceId, space_id, error:'soft_blocked', scope,
//         scope_target, expires_at, reason:'', reason_sealed}                  — 5686c, the same
// The call the node runs is ONE: the server's roster as it hands it to every
// node (handlers.js) together with the node's own seats. Its join gates are
// the server's (server.js `space_call_join`) as far as they can stand here:
//   * only a member's proven line is here at all — the server's
//     `ownership_required` and the house list gate (`__call__` lists every
//     member device, the node's login asks the same house state); a removed
//     member is no member, a banned one is refused (5530x), neither has a line;
//   * `already_joined` — the same line joins twice; another line of a seated
//     device takes the seat over (a reconnect) and nobody hears a new join;
//   * `call_full` — the mesh holds MESH_CAP, a node with its own SFU SFU_CAP;
//     a child's guardian cap below the mesh lowers it — 5715: read from the
//     device's `capTicket` that OUR server signed (admission.js
//     `capFromTicket`: signature against the pinned admission key, its
//     device = the line's proven device, not run out), never from a bare
//     `cap` the device says itself; a missing, forged, run-out or foreign
//     ticket is the strictest cap 2 (fail-closed: the node cannot know who
//     is a child). The same min() as the server: only a cap below MESH_CAP
//     lowers;
//   * the moderators: the participants on the house's moderator list
//     (`mayModerate`, house-lists.js `computeCallModeratorAcl` — the list the
//     node publishes to the server), never a guest; so the node also says a
//     moderator's leave with the hand-over, as the server writes it.
// NOT HERE: group calls (no house).
//
// 5530du — A GUEST IN THE CALL (card 6.25, the server's 2956). A member in the
// call lets one person in, with all their devices; the seat lives on the call,
// in memory, and dies with it. The house state never hears of it:
//   in:  {type:'space_call_admit_guest', spaceId, requestId, deviceIds}
//   out: {type:'space_call_guest_admitted', spaceId, requestId, deviceIds}
//        {type:'space_call_guest_refused', spaceId, requestId, reason:'not_possible'} — to the asking line
//   in:  {type:'space_call_join', …, capTicket?, guestTicket}               — from the guest's own line
//   out: the call's frames as to a member, or space_call_error 'fsk_zu_niedrig'
//        {type:'space_call_ended', spaceId}                                  — no member is left in the call
//   * who asks sits in the call and is a member, never a guest himself;
//   * a member, a banned or blocked device gets no seat; at most
//     MAX_GUEST_SEATS seats and MAX_GUEST_DEVICES devices per ask;
//   * the first device that joins takes the seat, the person's others lose theirs;
//   * AGE: the house's levels count for a guest as at any entry. The node must
//     not learn an age, so his device shows a ticket OUR server signed for
//     exactly these levels (admission.js `guestTicketHolds`), once per seat;
//     without one no seat. The levels are the founder-signed ones of the house
//     state, without them [18];
//   * a kick takes the seat away; a guest never moderates;
//   * a guest hears the call and nothing else (house-line-server.js `guestLinesOf`).
// 5686c: a member under the house's call block (`space-call`, card 6.65; the
// node learns the blocks from our server, house-blocks.js) gets no seat and
// hears `space_call_error` `soft_blocked` with the block, as from the server. The app takes a node's
// `space_call_error` only while its server line is down: until the cut the
// server's word on a join stands.
//
// A seat ends with its device's leave, a kick, or when its line closes; a
// device the server still seats is not said to have left by the node then.
//
// 5659a — THE CALL'S QUESTIONS ON THE NODE (piece 3c, card 6.25 „Fragen im
// Anruf"). Every `space_call_qa_*` frame the app writes for our server it
// writes on the line too; the node keeps the questions of the call with the
// server's own rules (`call-questions.js`, a byte-equal copy of the server's)
// and answers as the server answers:
//   in:  space_call_qa_sync            out: qa_meta + qa_snapshot           — to the asking line
//   in:  space_call_qa_key {keyId}     out: qa_meta                         — to all (new key) / the line
//   in:  space_call_qa_key_have {keyId}                                     — nothing
//   in:  space_call_qa_key_request     out: qa_key_request {fromId}        — to up to three holders
//                                       (none present: qa_meta reset:true to all, the questions go)
//   in:  space_call_qa_key_share {targetId, sealed}
//                                      out: qa_key_share {fromId, keyId, sealed} — to the target
//   in:  space_call_qa_ask {sealed, keyId, anon, ref}
//                                      out: qa_question / qa_gone          — each participant his view
//                                           qa_refused {reason, ref}       — to the asking line
//   in:  space_call_qa_vote {id, on}   out: qa_question                    — each his view
//   in:  space_call_qa_moderate {id, action} / space_call_qa_settings {approval}
//                                      only from the call's moderators (the set above)
// A question's id is the nonce of its sealed text, so the server's copy and
// the node's name it alike and a vote or a pin sent both ways lands on the
// same question. Anonymous stays anonymous: no asker id in any view. The
// gates: the sender sits in the call, at most QA_PER_MIN frames a minute per
// device. The app reads the node's questions only while its server line is
// down; until the cut the server's stand.
//
// 5530aa — THE CALL'S VIDEO SERVER AND ITS SIZE. Two questions a member had to
// ask our server:
//   in:  {type:'space_call_sfu_token_request', spaceId, requestId, admission?}
//   out: {type:'space_call_sfu_token', spaceId, requestId, targetId, url, room, token | error} — to the asking line
//        only from a seat of the call; the identity is the seat's, never what a
//        frame names; the admission ticket (3299) is checked as for our server's
//        request (handlers.js). Only while the call's server is THIS node's: our
//        server named another one (3510ew, a traffic node) → `sfu_unavailable`,
//        else one call would stand on two servers that do not know each other.
//        5530dv: the house's other servers are on a line here (house-servers.js):
//        the token then comes from the one that carries this participant.
//   out: {type:'space_call_sfu_moved', spaceId, targetId, sfuUrl}            — 5530dv: that server went, ask anew
//   in:  {type:'space_call_info_ask', spaceId}
//   out: {type:'space_call_info', spaceId, participantCount}                — to the asking line
//        (`GET /space-call/<house>/info`: a child's cap, looked at before the join)
//
// What it keeps: per sending device the times of its last minute's frames,
// the seats it gave (device → line, the call's first moderator and start),
// and 5659a the call's sealed questions with their votes and the question
// key's fingerprint, in memory until the call ends; nothing on disk, no
// address, no key, no readable text.

/** One SDP or ICE frame at most (a sealed SDP is a few KiB; the server's line cap is far above). */
export const SIGNAL_MAX_BYTES = 64 * 1024;
/** SDP/ICE frames a sending device may put on the line a minute (ICE comes in bursts). */
export const SIGNALS_PER_MIN = 1200;
/** Leave, mute and kick frames a device may put on the line a minute. */
export const MODERATION_PER_MIN = 60;
/** A recipient that has not read this much is skipped for this frame. */
export const RECIPIENT_BUFFER_MAX = 16 * 1024 * 1024;
/** 5658a: a mesh call's seats — the server's MAX_SPACE_CALL_PARTICIPANTS. */
export const MESH_CAP = 8;
/** 5658a: the seats with this node's own SFU — the server's MAX_SPACE_CALL_PARTICIPANTS_SFU default. */
export const SFU_CAP = 50;
/** 5659a: question frames (ask, vote, key …) a device may put on the line a minute. */
export const QA_PER_MIN = 240;
/** 5530du: guest seats a call holds, and devices one admission names — the server's. */
export const MAX_GUEST_SEATS = 32;
export const MAX_GUEST_DEVICES = 16;

import { capFromTicket, guestTicketHolds, SPACE_ADMISSION_KEYS } from './admission.js';
import {
  createCallQuestions, claimKey, keyHoldersFor, resetQuestions, askQuestion, voteQuestion,
  moderateQuestion, questionsSnapshot, questionUpdateFor, readSealed, isKeyId,
} from './call-questions.js';

const OPEN = 1;
const SIGNALS = new Set(['space_call_sdp', 'space_call_ice']);
const ACTIONS = new Set(['space_call_leave', 'space_call_mute_remote', 'space_call_kick']);
const JOIN = 'space_call_join';
const SFU_TOKEN = 'space_call_sfu_token_request';
const INFO = 'space_call_info_ask';
const ADMIT = 'space_call_admit_guest';
const QA_PREFIX = 'space_call_qa_';

function idHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

function createRate(perMin, now) {
  const recent = new Map();
  return {
    take(who) {
      const t = now();
      const times = (recent.get(who) ?? []).filter((x) => x > t - 60_000);
      if (times.length >= perMin) { recent.set(who, times); return false; }
      times.push(t);
      recent.set(who, times);
      return true;
    },
    clear: () => recent.clear(),
  };
}

/**
 * The house call's frames of one house on the node's line.
 *  - `linesOf(deviceId)`: the open lines of a device (the line server's map);
 *  - `callRoster(spaceId)`: the node's copy of the server's running call (handlers.js), or null;
 *  - `note(frame)`: a frame the node handed on, into its own roster and SFU (handlers.dispatch);
 *  - 5658a `isMember(deviceId)`: a device of the house (the line's login asks the same);
 *  - 5658a `mayModerate(deviceId)`: on the house's call moderator list — true/false,
 *    or null when the node holds no house state (then the server's set counts);
 *  - 5658a `sfu`: this node's own SFU (`{ url, threshold? }`) or null.
 *  - 5530aa `sfuToken({ identity, requestId, admission })`: this node's answer to a token request (handlers.js), or null;
 *  - 5686c `blockOf(deviceId, scope)`: the active house block (house-blocks.js `find`) or null.
 *  - 5530du `isBanned(deviceId)`; `houseLevels()`: the house's age levels; `onSeatsGone()`: guest seats ended, their lines may close.
 *  - 5530dv `servers`: the house's servers for the call (house-servers.js), or null: this node's own SFU alone.
 *  - 5715 `capKeys`: the keys a cap ticket is checked against (the pinned admission keys of the server this node is hung on, `admissionKeysFor`).
 */
export function createHouseCallLine({
  spaceId, linesOf, callRoster = () => null, note = () => {}, log = () => {}, now = Date.now,
  isMember = () => false, mayModerate = () => null, sfu = null, blockOf = () => null,
  capKeys = SPACE_ADMISSION_KEYS, sfuToken = async () => null,
  isBanned = () => false, houseLevels = () => [18], onSeatsGone = () => {}, servers = null,
}) {
  const signalRate = createRate(SIGNALS_PER_MIN, now);
  const actionRate = createRate(MODERATION_PER_MIN, now);
  const qaRate = createRate(QA_PER_MIN, now);
  /** 5659a: the call's questions and the server's start of the call they belong to. */
  let questions = null;
  /** 5658a: the seats the node gave itself: id as the joiner wrote it → its line. */
  const seats = new Map();
  /** 5658a: the call's first moderator and start, when the node opened it. */
  let own = null;
  /** 5530du: the guests let into this call: bare id → { person, passed } (`passed`: the age ticket was shown). */
  const guestSeats = new Map();
  /** … and the server's start of the call they belong to (as `questions.serverStart`). */
  let guestStart = null;

  function dropGuestSeats(gone = [...guestSeats.keys()]) {
    let n = 0;
    for (const id of gone) if (guestSeats.delete(id)) n++;
    if (guestSeats.size === 0) guestStart = null;
    // After the frames of this turn: a kicked guest reads why before the line closes.
    if (n) queueMicrotask(() => { try { onSeatsGone(); } catch (err) { log(`[line] Gast-Leitung nicht geschlossen: ${err?.message ?? err}`); } });
  }

  /** The guest seat of `id` in the call that runs now, or null; seats of a call that is over go here. */
  function guestSeatOf(id) {
    if (guestSeats.size === 0) return null;
    const m = callRoster(spaceId);
    const start = m?.startTime ?? null;
    // A restarted server names a new start for a call that goes on here: over only when nobody sits here either.
    if (seats.size === 0 && (!m || (start !== null && guestStart !== null && start !== guestStart))) { dropGuestSeats(); return null; }
    if (start !== null) guestStart = start;
    return guestSeats.get(idHex(id)) ?? null;
  }

  function seatKey(id) {
    const want = idHex(id);
    for (const k of seats.keys()) if (idHex(k) === want) return k;
    return null;
  }

  /**
   * The one call: the server's roster with the node's own seats, its
   * moderators as the house's list names them (the server's set while the
   * node knows no list), its guests as the server named them.
   */
  function view() {
    const m = callRoster(spaceId);
    const participants = [...(m?.participants ?? [])].map(String);
    for (const k of seats.keys()) if (!participants.some((p) => idHex(p) === idHex(k))) participants.push(k);
    if (participants.length === 0) return null;
    const guestSet = new Set((m?.guestIds ?? []).map(idHex));
    for (const k of seats.keys()) if (guestSeatOf(k)) guestSet.add(idHex(k)); // 5530du
    const guestIds = participants.filter((p) => guestSet.has(idHex(p)));
    // Guests are never moderators; a member's answer is null when the node knows no list.
    const asked = participants.filter((p) => !guestSet.has(idHex(p))).map((p) => [p, mayModerate(p)]);
    const listed = asked.some(([, v]) => v !== null);
    const moderatorIds = listed
      ? asked.filter(([, v]) => v === true).map(([p]) => p)
      : (Array.isArray(m?.moderatorIds) ? m.moderatorIds.map(String) : null);
    const moderatorId = m?.moderatorId ?? own?.moderatorId ?? null;
    return {
      participants, guestIds, moderatorIds, moderatorId,
      listed,
      startTime: m?.startTime ?? own?.startTime ?? null,
      inServer: (id) => (m?.participants ?? []).some((p) => idHex(p) === idHex(id)),
      sfu: m?.sfu ?? null,
    };
  }

  /** 5530dv: the call's video server as our server names it while it holds the call, else as this node does. */
  function sfuOf(roster) {
    if (servers) return servers.info(roster?.sfu ?? null);
    return roster?.sfu ?? (sfu ? { available: true, threshold: sfu.threshold ?? null, url: sfu.url ?? null } : null);
  }

  function sendTo(deviceId, text, line) {
    let n = 0;
    for (const peer of linesOf(deviceId)) {
      if (peer === line || peer.readyState !== OPEN) continue;
      if ((peer.bufferedAmount ?? 0) > RECIPIENT_BUFFER_MAX) { log('[line] Anruf-Rahmen übersprungen: Empfänger liest nicht'); continue; }
      try { peer.send(text); n++; } catch { /* gone */ }
    }
    return n;
  }

  /** The id as the roster writes it, when that device sits in the call; else null. */
  function seated(roster, id) {
    const want = idHex(id);
    if (!want) return null;
    return (roster.participants ?? []).find((p) => idHex(p) === want) ?? null;
  }

  function isModerator(roster, id) {
    if (!Array.isArray(roster.moderatorIds)) return false;
    const want = idHex(id);
    return roster.moderatorIds.some((m) => idHex(m) === want);
  }

  function noteSafely(frame) {
    Promise.resolve().then(() => note(frame)).catch((err) => log(`[line] Anruf-Rahmen nicht vermerkt: ${err?.message ?? err}`));
  }

  /**
   * The leave of `goneId` to everyone else in the call — as the server writes
   * it, the moderators' hand-over included (5658a: the node knows the house's
   * moderator list; without one a moderator's leave stays the server's).
   * 5530du: when only guests are left the call ends for them instead. The
   * node's seat of `goneId` ends either way.
   */
  function leftToOthers(roster, goneId, line, reason) {
    const k = seatKey(goneId);
    if (k !== null) seats.delete(k);
    const rest = roster.participants.filter((p) => idHex(p) !== idHex(goneId));
    if (seats.size === 0 && !callRoster(spaceId)) callOver();
    const guestsLeft = new Set(roster.guestIds.map(idHex));
    if (rest.length > 0 && rest.every((p) => guestsLeft.has(idHex(p)))) return endForGuests(goneId, rest, reason);
    if (!Array.isArray(roster.moderatorIds)) return 0;
    if (!roster.listed && (isModerator(roster, goneId) || idHex(roster.moderatorId) === idHex(goneId))) return 0;
    if (rest.length === 0) return 0;
    const guests = new Set(roster.guestIds.map(idHex));
    let moderatorId = roster.moderatorId;
    if (idHex(moderatorId) === idHex(goneId)) moderatorId = rest.find((p) => !guests.has(idHex(p))) ?? null;
    if (own && idHex(own.moderatorId) === idHex(goneId)) own.moderatorId = moderatorId;
    const frame = {
      type: 'space_call_participant_left',
      spaceId,
      deviceId: goneId,
      participantCount: rest.length,
      moderatorId,
      moderatorIds: roster.moderatorIds.filter((m) => idHex(m) !== idHex(goneId)),
      guestIds: rest.filter((p) => guests.has(idHex(p))),
      mode: 'mesh',
      ...(reason ? { reason } : {}),
    };
    const text = JSON.stringify(frame);
    let n = 0;
    for (const p of rest) n += sendTo(p, text, line);
    noteSafely(frame);
    return n;
  }

  /** The call is over: everything kept for it goes. */
  function callOver() {
    own = null;
    questions = null;
    dropGuestSeats();
    servers?.over();
  }

  /**
   * 5530du: a guest is in the call because a member let him in; when the last
   * member is gone it ends for the guests too (the server's
   * `endCallWithoutMembers`). The node's own roster hears the leaves in order,
   * the last with nobody left.
   */
  function endForGuests(goneId, rest, reason) {
    const text = JSON.stringify({ type: 'space_call_ended', spaceId });
    let n = 0;
    for (const p of rest) {
      n += sendTo(p, text, null);
      const k = seatKey(p);
      if (k !== null) seats.delete(k);
    }
    const gone = [goneId, ...rest];
    gone.forEach((id, i) => noteSafely({
      type: 'space_call_participant_left', spaceId, deviceId: id, participantCount: gone.length - i - 1,
      moderatorId: null, moderatorIds: [], guestIds: rest.slice(i), mode: 'mesh',
      ...(i > 0 ? { reason: 'call_ended' } : reason ? { reason } : {}),
    }));
    callOver();
    return n;
  }

  /** 5530du: a member in the call lets one person in — their devices get seats, the asker the answer. */
  function admitGuest(deviceId, line, msg) {
    const roster = view();
    const me = roster && seated(roster, deviceId);
    if (!me || !isMember(deviceId) || guestSeatOf(deviceId) || !actionRate.take(idHex(deviceId))) return;
    const requestId = typeof msg.requestId === 'string' ? msg.requestId.slice(0, 64) : '';
    const answer = (body) => { try { line.send(JSON.stringify({ ...body, spaceId, requestId })); } catch { /* gone */ } };
    const asked = Array.isArray(msg.deviceIds)
      ? [...new Set(msg.deviceIds.filter((x) => typeof x === 'string' && idHex(x).length > 0 && x.length <= 64))].slice(0, MAX_GUEST_DEVICES)
      : [];
    const person = requestId || `${idHex(deviceId)}|${now()}`;
    const admitted = [];
    for (const id of asked) {
      if (seated(roster, id) || isMember(id) || isBanned(id) || blockOf(id, 'space-call')) continue;
      const has = guestSeatOf(id);
      if (!has && guestSeats.size >= MAX_GUEST_SEATS) continue;
      guestSeats.set(idHex(id), { person, passed: has?.passed ?? false });
      admitted.push(id);
    }
    if (admitted.length && guestStart === null) guestStart = callRoster(spaceId)?.startTime ?? null;
    answer(admitted.length
      ? { type: 'space_call_guest_admitted', deviceIds: admitted }
      : { type: 'space_call_guest_refused', reason: 'not_possible' });
  }

  /** 5658a: one join from `deviceId` on `line`: true when it took a seat. */
  async function join(deviceId, line, msg) {
    const asGuest = !isMember(deviceId);
    if (asGuest && !guestSeatOf(deviceId)) return false; // silent, as the server
    if (!actionRate.take(idHex(deviceId))) return false;
    // 5715: the only wait — everything after it runs in one go, so no two joins
    // can both see the last free seat.
    const childCap = await capFromTicket(msg.capTicket, { deviceId: String(deviceId), nowMs: now(), keys: capKeys });
    // 5530du: a guest's age, once per seat.
    const mayEnter = !asGuest || guestSeatOf(deviceId)?.passed
      || await guestTicketHolds(msg.guestTicket, { deviceId: String(deviceId), levels: houseLevels(), nowMs: now(), keys: capKeys });
    if (line.readyState !== undefined && line.readyState !== OPEN) return false; // closed while checking
    const guest = asGuest ? guestSeatOf(deviceId) : null;
    if (asGuest && (!guest || isBanned(deviceId))) return false; // the seat went while checking
    const error = (body) => { try { line.send(JSON.stringify({ type: 'space_call_error', spaceId, space_id: spaceId, ...body })); } catch { /* gone */ } };
    // 5686c: the call block, before any seat (the server's order: ban, then soft block).
    const block = blockOf(deviceId, 'space-call');
    if (block) {
      error({ error: 'soft_blocked', scope: block.scope, scope_target: block.scope_target, expires_at: block.expires_at, reason: '', reason_sealed: block.reason_sealed ?? null });
      return false;
    }
    if (!mayEnter) { error({ error: 'fsk_zu_niedrig' }); return false; }
    const k = seatKey(deviceId);
    if (k !== null && seats.get(k) === line) { error({ error: 'already_joined' }); return false; }
    const before = view();
    const seated = !!before && before.participants.some((p) => idHex(p) === idHex(deviceId));
    let cap = sfu || sfuOf(before)?.available ? SFU_CAP : MESH_CAP;
    if (childCap !== null && childCap < MESH_CAP) cap = Math.min(cap, childCap);
    if (before && !seated && before.participants.length >= cap) { error({ error: 'call_full', cap }); return false; }
    if (guest) {
      guest.passed = true;
      // The first device of the person takes the seat; the others rang for the same one.
      dropGuestSeats([...guestSeats].filter(([id, g]) => g.person === guest.person && id !== idHex(deviceId)
        && !(before?.participants ?? []).some((p) => idHex(p) === id)).map(([id]) => id));
    } else openCall(deviceId);
    if (k !== null) seats.delete(k);
    seats.set(String(deviceId), line);
    const v = view();
    const sfuInfo = sfuOf(v);
    const sets = { moderatorIds: v.moderatorIds ?? (v.moderatorId ? [v.moderatorId] : []), guestIds: v.guestIds };
    try {
      line.send(JSON.stringify({
        type: 'space_call_joined', spaceId, participants: v.participants, moderatorId: v.moderatorId,
        ...sets, startTime: v.startTime, mode: 'mesh',
        sfuAvailable: !!sfuInfo?.available, sfuThreshold: sfuInfo?.available ? sfuInfo.threshold ?? null : null,
        sfuUrl: sfuInfo?.available ? sfuInfo.url ?? null : null,
      }));
    } catch { /* gone */ }
    // Those only the node seated: the server's joined, if the app took that one, does not name them.
    for (const p of v.participants) {
      if (idHex(p) === idHex(deviceId) || v.inServer(p) || seatKey(p) === null) continue;
      try { line.send(JSON.stringify({ type: 'space_call_participant_joined', spaceId, deviceId: p, participantCount: v.participants.length, ...sets, mode: 'mesh' })); } catch { /* gone */ }
    }
    if (seated) return true; // a reconnect: the others know the device
    const text = JSON.stringify({ type: 'space_call_participant_joined', spaceId, deviceId: String(deviceId), participantCount: v.participants.length, ...sets, mode: 'mesh' });
    for (const p of v.participants) if (idHex(p) !== idHex(deviceId)) sendTo(p, text, line);
    return true;
  }

  /** The node opens the call when nobody sits in it yet: the first joiner moderates (fall-back). */
  function openCall(deviceId) {
    if (!callRoster(spaceId) && seats.size === 0) dropGuestSeats(); // 5530du: none carries over from a call before
    if (!callRoster(spaceId) && seats.size === 0) own = { moderatorId: String(deviceId), startTime: now() };
  }

  /** One SDP / ICE frame from `deviceId`: how many lines got it. */
  function signal(deviceId, line, msg, size) {
    if (size > SIGNAL_MAX_BYTES) return 0;
    const roster = view();
    if (!roster) return 0;
    const from = seated(roster, deviceId);
    const target = seated(roster, msg.targetId);
    if (!from || !target || idHex(from) === idHex(target)) return 0;
    let frame;
    if (msg.type === 'space_call_sdp') {
      if (!msg.sealedSdp || typeof msg.sealedSdp !== 'object' || Array.isArray(msg.sealedSdp)) return 0;
      if (msg.sdpType !== 'offer' && msg.sdpType !== 'answer') return 0;
      frame = { type: 'space_call_sdp', spaceId, fromId: from, targetId: target, sealedSdp: msg.sealedSdp, sdpType: msg.sdpType };
    } else {
      if (!msg.sealedCandidate || typeof msg.sealedCandidate !== 'object' || Array.isArray(msg.sealedCandidate)) return 0;
      frame = { type: 'space_call_ice', spaceId, fromId: from, targetId: target, sealedCandidate: msg.sealedCandidate };
    }
    if (!signalRate.take(idHex(deviceId))) return 0;
    return sendTo(target, JSON.stringify(frame), line);
  }

  /** One leave / mute / kick from `deviceId`: how many lines got something. */
  function action(deviceId, line, msg) {
    const roster = view();
    if (!roster) return 0;
    const from = seated(roster, deviceId);
    if (!from) return 0;
    if (msg.type === 'space_call_leave') {
      if (!actionRate.take(idHex(deviceId))) return 0;
      const n = leftToOthers(roster, from, line, null);
      dropGuestSeats([idHex(from)]); // 5530du: a guest who hangs up gives his seat back; a lost line keeps it
      return n;
    }
    if (!isModerator(roster, from)) return 0;
    const target = seated(roster, msg.targetId);
    if (!target || idHex(target) === idHex(from)) return 0;
    if (!actionRate.take(idHex(deviceId))) return 0;
    if (msg.type === 'space_call_mute_remote') {
      const track = msg.track === 'video' ? 'video' : 'audio';
      const frame = { type: 'space_call_muted_by_moderator', spaceId, targetId: target, moderatorId: from, track };
      const n = sendTo(target, JSON.stringify(frame), line);
      noteSafely(frame);
      noteSafely({ type: 'space_call_sfu_mute', spaceId, identity: target, track });
      servers?.moderate({ type: 'space_call_sfu_mute', spaceId, identity: target, track });
      return n;
    }
    const kicked = { type: 'space_call_kicked', spaceId, targetId: target, moderatorId: from };
    let n = sendTo(target, JSON.stringify(kicked), line);
    const kickedSeat = seatKey(target);
    if (kickedSeat !== null) seats.delete(kickedSeat);
    dropGuestSeats([idHex(target)]); // 5530du: no walking back in on the ring
    n += leftToOthers(roster, target, line, 'kicked');
    noteSafely({ type: 'space_call_sfu_kick', spaceId, identity: target });
    servers?.moderate({ type: 'space_call_sfu_kick', spaceId, identity: target });
    return n;
  }

  /** 5530aa: a token for this node's SFU, to the asking line alone. */
  async function token(deviceId, line, msg) {
    const roster = view();
    const me = roster && seated(roster, deviceId);
    if (!me || !actionRate.take(idHex(deviceId))) return;
    const requestId = typeof msg.requestId === 'string' || typeof msg.requestId === 'number' ? String(msg.requestId).slice(0, 128) : null;
    const foreign = roster.sfu?.available && roster.sfu.url && roster.sfu.url !== sfu?.url;
    const ask = { identity: me, requestId, admission: msg.admission, callGuest: !!guestSeatOf(deviceId)?.passed };
    const got = servers
      ? await servers.token({ ...ask, participants: roster.participants, serverSfu: roster.sfu })
      : sfu && !foreign ? await sfuToken(ask) : null;
    // Kicked or gone while the ticket was checked: no token any more.
    const still = view();
    if (!still || !seated(still, deviceId) || (line.readyState !== undefined && line.readyState !== OPEN)) return;
    const body = got && !got.error && got.token ? { url: got.url, room: got.room, token: got.token } : { error: String(got?.error ?? 'sfu_unavailable') };
    try { line.send(JSON.stringify({ type: 'space_call_sfu_token', spaceId, requestId, targetId: me, ...body })); } catch { /* gone */ }
  }

  /** 5530aa: how many sit in the call, to a member who asks. */
  function info(deviceId, line) {
    const guest = !isMember(deviceId);
    // 5530hp: a guest of the running call asks after his app started anew: his
    // seat stands, and is he in it — never how many are.
    if (guest && (!guestSeatOf(deviceId) || isBanned(deviceId))) return;
    if (!actionRate.take(idHex(deviceId))) return;
    const roster = view();
    const said = guest ? { guest: true, inCall: !!(roster && seated(roster, deviceId)) } : { participantCount: roster?.participants.length ?? 0 };
    try { line.send(JSON.stringify({ type: 'space_call_info', spaceId, ...said })); } catch { /* gone */ }
  }

  /**
   * 5659a: the questions of the running call — new for a new call: none
   * yet, or the server's roster names another start than the one they began in.
   */
  function questionsOf() {
    const start = callRoster(spaceId)?.startTime ?? null;
    if (questions && start !== null && questions.serverStart !== null && questions.serverStart !== start) questions = null;
    if (!questions) questions = { qa: createCallQuestions(), serverStart: start };
    else if (questions.serverStart === null && start !== null) questions.serverStart = start;
    return questions.qa;
  }

  /** 5659a: one question frame from `deviceId`, under the server's rules (server.js 556). */
  function question(deviceId, line, msg) {
    const roster = view();
    if (!roster) { questions = null; return; }
    const me = seated(roster, deviceId);
    if (!me) return;
    if (!qaRate.take(idHex(deviceId))) return;
    const qa = questionsOf();
    // The server's isCallModerator: the list's moderators; without a list the call's first moderator.
    const modOf = (p) => (Array.isArray(roster.moderatorIds) ? isModerator(roster, p) : idHex(roster.moderatorId) === idHex(p));
    const isMod = () => modOf(me);
    const toLine = (frame) => { try { line.send(JSON.stringify(frame)); } catch { /* gone */ } };
    const meta = () => ({ type: 'space_call_qa_meta', spaceId, keyId: qa.keyId, approval: qa.approval });
    const broadcast = (frame) => {
      const text = JSON.stringify(frame);
      for (const p of roster.participants) {
        if (idHex(p) === idHex(me)) toLine(frame);
        else sendTo(p, text, line);
      }
    };
    const toOne = (p, frame) => (idHex(p) === idHex(me) ? toLine(frame) : sendTo(p, JSON.stringify(frame), line));
    // One changed question to everyone: each his own view, `gone` when it left his view, or nothing.
    const fanOut = (changed) => {
      for (const p of roster.participants) {
        const mod = modOf(p);
        for (const q of changed) {
          const update = questionUpdateFor(q, p, mod);
          if (!update) continue;
          toOne(p, update.question
            ? { type: 'space_call_qa_question', spaceId, question: update.question }
            : { type: 'space_call_qa_gone', spaceId, id: update.gone });
        }
      }
    };
    switch (msg.type) {
      case 'space_call_qa_sync':
        toLine(meta());
        toLine({ type: 'space_call_qa_snapshot', spaceId, questions: questionsSnapshot(qa, me, isMod()) });
        return;
      case 'space_call_qa_key': {
        const before = qa.keyId;
        if (claimKey(qa, me, msg.keyId) && before !== qa.keyId) broadcast(meta());
        else toLine(meta());
        return;
      }
      case 'space_call_qa_key_have':
        if (isKeyId(msg.keyId) && msg.keyId === qa.keyId) qa.holders.add(me);
        return;
      case 'space_call_qa_key_request': {
        if (qa.keyId === null) { toLine(meta()); return; }
        const holders = keyHoldersFor(qa, roster.participants, me);
        if (holders.length === 0) {
          // Nobody present can open the questions any more — they go.
          resetQuestions(qa);
          broadcast({ ...meta(), reset: true });
          return;
        }
        for (const h of holders) toOne(h, { type: 'space_call_qa_key_request', spaceId, fromId: me });
        return;
      }
      case 'space_call_qa_key_share': {
        const sealed = readSealed(msg.sealed);
        const target = seated(roster, msg.targetId);
        if (!sealed || !target || idHex(target) === idHex(me) || qa.keyId === null || !qa.holders.has(me)) return;
        toOne(target, { type: 'space_call_qa_key_share', spaceId, fromId: me, keyId: qa.keyId, sealed });
        return;
      }
      case 'space_call_qa_ask': {
        const result = askQuestion(qa, me, { sealed: msg.sealed, keyId: msg.keyId, anon: msg.anon === true }, now());
        if (result.error) {
          // A copy the node took already is no refusal (the server's way may have brought it first).
          if (result.error === 'duplicate') return;
          toLine({ type: 'space_call_qa_refused', spaceId, reason: result.error, ref: typeof msg.ref === 'string' ? msg.ref.slice(0, 64) : undefined });
          if (result.error === 'no_key') toLine(meta());
          return;
        }
        fanOut([result.question]);
        return;
      }
      case 'space_call_qa_vote': {
        const q = voteQuestion(qa, me, msg.id, msg.on === true);
        if (q) fanOut([q]);
        return;
      }
      case 'space_call_qa_moderate': {
        if (!isMod()) return;
        const changed = moderateQuestion(qa, msg.id, String(msg.action ?? ''));
        if (changed) fanOut(changed);
        return;
      }
      case 'space_call_qa_settings':
        if (!isMod() || typeof msg.approval !== 'boolean') return;
        if (qa.approval !== msg.approval) { qa.approval = msg.approval; broadcast(meta()); }
        return;
      default:
    }
  }

  return {
    /** The line server's `onFrame`: true when the frame was one of these. */
    onFrame(deviceId, msg, line, text) {
      const type = msg?.type;
      const isQa = typeof type === 'string' && type.startsWith(QA_PREFIX);
      if (!SIGNALS.has(type) && !ACTIONS.has(type) && type !== JOIN && type !== SFU_TOKEN && type !== INFO && type !== ADMIT && !isQa) return false;
      if (String(msg.spaceId ?? '') !== spaceId) return true;
      guestSeatOf(deviceId); // 5530du: seats of a call that is over go before anything new begins
      if (isQa) { question(deviceId, line, msg); return true; }
      if (type === SFU_TOKEN) { token(deviceId, line, msg).catch((e) => log(`house call token: ${e?.message ?? e}`)); return true; }
      if (type === INFO) { info(deviceId, line); return true; }
      if (type === ADMIT) { admitGuest(deviceId, line, msg); return true; }
      const size = typeof text === 'string' ? text.length : JSON.stringify(msg).length;
      if (type === JOIN) join(deviceId, line, msg).catch((e) => log(`house call join: ${e?.message ?? e}`));
      else if (SIGNALS.has(type)) signal(deviceId, line, msg, size);
      else action(deviceId, line, msg);
      return true;
    },
    /**
     * 5658a: a line closed — the seat it held ends; the others hear it unless
     * the server still seats the device (its line to us holds it). 5530fy: it
     * says `disconnected`, as the server does, so the others keep a line that
     * still carries; without it they took the person for one who hung up.
     */
    onClose(line) {
      for (const [id, l] of [...seats]) {
        if (l !== line) continue;
        const v = view();
        if (v && !v.inServer(id)) leftToOthers(v, id, null, 'disconnected');
        else seats.delete(id);
      }
      if (seats.size === 0 && !callRoster(spaceId)) callOver();
    },
    /** 5530dv: does the call go on, as this node knows it. */
    running: () => view() !== null,
    /** 5530dv: the video server of these participants went; another one is ready at `url` (our server's `space_call_sfu_moved`). */
    moved(deviceIds, url) {
      const roster = view();
      if (!roster) return;
      for (const id of deviceIds) if (seated(roster, id)) sendTo(id, JSON.stringify({ type: 'space_call_sfu_moved', spaceId, targetId: id, sfuUrl: url }), null);
    },
    /** 5530du: may `deviceId` log in as a guest of the running call? `{ levels }` its ticket has to name, or null. */
    guestSeat: (deviceId) => (guestSeatOf(deviceId) && !isBanned(deviceId) ? { levels: houseLevels() } : null),
    /** 5658a: the devices the node seated itself (for the status and the tests). */
    seats: () => [...seats.keys()],
    /** For the tests: forget the minute's counts. */
    resetRate: () => { signalRate.clear(); actionRate.clear(); qaRate.clear(); },
    /** 5659a, for the tests: the call's questions as the node keeps them, or null. */
    questions: () => questions?.qa ?? null,
  };
}
