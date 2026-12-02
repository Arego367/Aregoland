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
//   in:  {type:'space_call_join', spaceId, cap?}
//   out: {type:'space_call_joined', spaceId, participants, moderatorId, moderatorIds,
//         guestIds, startTime, mode:'mesh', sfuAvailable, sfuThreshold, sfuUrl} — to the joining line
//        + {type:'space_call_participant_joined', spaceId, deviceId, participantCount,
//           moderatorIds, guestIds, mode:'mesh'}                                — to the others
//        + to the joiner, one participant_joined per device only the NODE seated
//          (the server's joined does not know them; whichever joined the app took)
//   out: {type:'space_call_error', spaceId, space_id, error:'already_joined'|'call_full', cap?} — to the joining line
// The call the node runs is ONE: the server's roster as it hands it to every
// node (handlers.js) together with the node's own seats. Its join gates are
// the server's (server.js `space_call_join`) as far as they can stand here:
//   * only a member's proven line is here at all — the server's
//     `ownership_required` and the house list gate (`__call__` lists every
//     member device, the node's login asks the same house state); a banned or
//     removed member is no member and has no line;
//   * `already_joined` — the same line joins twice; another line of a seated
//     device takes the seat over (a reconnect) and nobody hears a new join;
//   * `call_full` — the mesh holds MESH_CAP, a node with its own SFU SFU_CAP;
//     a child's guardian cap below the mesh (the device's own `cap`, as its
//     app already refuses a fuller call before it rings) lowers it;
//   * the moderators: the participants on the house's moderator list
//     (`mayModerate`, house-lists.js `computeCallModeratorAcl` — the list the
//     node publishes to the server), never a guest; so the node also says a
//     moderator's leave with the hand-over, as the server writes it.
// NOT HERE (the server alone, until they come to the node): a call guest's
// seat (a guest is no member and has no line), the end of a call that only
// guests are left in (said to the guests, who are not here), a soft block on
// the call (the server's table — 5686), group calls (no house), and the age
// gate (asked of guests and group calls only). The app takes a node's
// `space_call_error` only while its server line is down: until the cut the
// server's word on a join stands.
//
// A seat ends with its device's leave, a kick, or when its line closes; a
// device the server still seats is not said to have left by the node then.
//
// What it keeps: per sending device the times of its last minute's frames,
// and the seats it gave (device → line, the call's first moderator and start),
// in memory; nothing on disk, no address, no key.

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

const OPEN = 1;
const SIGNALS = new Set(['space_call_sdp', 'space_call_ice']);
const ACTIONS = new Set(['space_call_leave', 'space_call_mute_remote', 'space_call_kick']);
const JOIN = 'space_call_join';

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
 */
export function createHouseCallLine({
  spaceId, linesOf, callRoster = () => null, note = () => {}, log = () => {}, now = Date.now,
  isMember = () => false, mayModerate = () => null, sfu = null,
}) {
  const signalRate = createRate(SIGNALS_PER_MIN, now);
  const actionRate = createRate(MODERATION_PER_MIN, now);
  /** 5658a: the seats the node gave itself: id as the joiner wrote it → its line. */
  const seats = new Map();
  /** 5658a: the call's first moderator and start, when the node opened it. */
  let own = null;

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
   * moderator list; without one a moderator's leave stays the server's), and
   * never one that leaves only guests (the server ends that call). The
   * node's seat of `goneId` ends either way.
   */
  function leftToOthers(roster, goneId, line, reason) {
    const k = seatKey(goneId);
    if (k !== null) seats.delete(k);
    const rest = roster.participants.filter((p) => idHex(p) !== idHex(goneId));
    if (seats.size === 0 && !callRoster(spaceId)) own = null;
    if (!Array.isArray(roster.moderatorIds)) return 0;
    if (!roster.listed && (isModerator(roster, goneId) || idHex(roster.moderatorId) === idHex(goneId))) return 0;
    if (rest.length === 0) return 0;
    const guests = new Set(roster.guestIds.map(idHex));
    if (rest.every((p) => guests.has(idHex(p)))) return 0;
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

  /** 5658a: one join from `deviceId` on `line`: true when it took a seat. */
  function join(deviceId, line, msg) {
    if (!isMember(deviceId)) return false; // silent, as the server
    if (!actionRate.take(idHex(deviceId))) return false;
    const error = (body) => { try { line.send(JSON.stringify({ type: 'space_call_error', spaceId, space_id: spaceId, ...body })); } catch { /* gone */ } };
    const k = seatKey(deviceId);
    if (k !== null && seats.get(k) === line) { error({ error: 'already_joined' }); return false; }
    const before = view();
    const seated = !!before && before.participants.some((p) => idHex(p) === idHex(deviceId));
    let cap = sfu || before?.sfu?.available ? SFU_CAP : MESH_CAP;
    const asked = Number(msg.cap);
    if (Number.isFinite(asked) && asked > 0 && asked < MESH_CAP) cap = Math.min(cap, Math.floor(asked));
    if (before && !seated && before.participants.length >= cap) { error({ error: 'call_full', cap }); return false; }
    openCall(deviceId);
    if (k !== null) seats.delete(k);
    seats.set(String(deviceId), line);
    const v = view();
    const sfuInfo = v.sfu ?? (sfu ? { available: true, threshold: sfu.threshold ?? null, url: sfu.url ?? null } : null);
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
      return leftToOthers(roster, from, line, null);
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
      return n;
    }
    const kicked = { type: 'space_call_kicked', spaceId, targetId: target, moderatorId: from };
    let n = sendTo(target, JSON.stringify(kicked), line);
    const kickedSeat = seatKey(target);
    if (kickedSeat !== null) seats.delete(kickedSeat);
    n += leftToOthers(roster, target, line, 'kicked');
    noteSafely({ type: 'space_call_sfu_kick', spaceId, identity: target });
    return n;
  }

  return {
    /** The line server's `onFrame`: true when the frame was one of these. */
    onFrame(deviceId, msg, line, text) {
      const type = msg?.type;
      if (!SIGNALS.has(type) && !ACTIONS.has(type) && type !== JOIN) return false;
      if (String(msg.spaceId ?? '') !== spaceId) return true;
      const size = typeof text === 'string' ? text.length : JSON.stringify(msg).length;
      if (type === JOIN) join(deviceId, line, msg);
      else if (SIGNALS.has(type)) signal(deviceId, line, msg, size);
      else action(deviceId, line, msg);
      return true;
    },
    /**
     * 5658a: a line closed — the seat it held ends; the others hear it unless
     * the server still seats the device (its line to us holds it).
     */
    onClose(line) {
      for (const [id, l] of [...seats]) {
        if (l !== line) continue;
        const v = view();
        if (v && !v.inServer(id)) leftToOthers(v, id, null, null);
        else seats.delete(id);
      }
      if (seats.size === 0 && !callRoster(spaceId)) own = null;
    },
    /** 5658a: the devices the node seated itself (for the status and the tests). */
    seats: () => [...seats.keys()],
    /** For the tests: forget the minute's counts. */
    resetRate: () => { signalRate.clear(); actionRate.clear(); },
  };
}
