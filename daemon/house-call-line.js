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
// WHAT STAYS WITH THE SERVER until the call state moves (5658a): who joins,
// the guests' seats, the end of a call that only guests are left in, and the
// hand-over of a moderator who leaves or is removed. So the node says no
// leave of a moderator and none that leaves only guests behind — the server's
// frame carries those. The node's own roster follows what it handed on (the
// frame goes through handlers.js like the server's copy), and its SFU (if it
// hosts one) mutes or removes at once (529g).
//
// What it keeps: per sending device the times of its last minute's frames,
// in memory; nothing on disk, no address, no key.

/** One SDP or ICE frame at most (a sealed SDP is a few KiB; the server's line cap is far above). */
export const SIGNAL_MAX_BYTES = 64 * 1024;
/** SDP/ICE frames a sending device may put on the line a minute (ICE comes in bursts). */
export const SIGNALS_PER_MIN = 1200;
/** Leave, mute and kick frames a device may put on the line a minute. */
export const MODERATION_PER_MIN = 60;
/** A recipient that has not read this much is skipped for this frame. */
export const RECIPIENT_BUFFER_MAX = 16 * 1024 * 1024;

const OPEN = 1;
const SIGNALS = new Set(['space_call_sdp', 'space_call_ice']);
const ACTIONS = new Set(['space_call_leave', 'space_call_mute_remote', 'space_call_kick']);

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
 *  - `callRoster(spaceId)`: the node's copy of the running call (handlers.js), or null;
 *  - `note(frame)`: a frame the node handed on, into its own roster and SFU (handlers.dispatch).
 */
export function createHouseCallLine({
  spaceId, linesOf, callRoster = () => null, note = () => {}, log = () => {}, now = Date.now,
}) {
  const signalRate = createRate(SIGNALS_PER_MIN, now);
  const actionRate = createRate(MODERATION_PER_MIN, now);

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
   * The leave of `goneId` to everyone else in the call — when the node can say
   * it as the server would: not a moderator's (the hand-over is the server's),
   * not the last member's beside guests (the server ends that call).
   */
  function leftToOthers(roster, goneId, line, reason) {
    if (!Array.isArray(roster.moderatorIds) || isModerator(roster, goneId)) return 0;
    if (idHex(roster.moderatorId) === idHex(goneId)) return 0;
    const rest = (roster.participants ?? []).filter((p) => idHex(p) !== idHex(goneId));
    if (rest.length === 0) return 0;
    const guests = new Set((roster.guestIds ?? []).map(idHex));
    if (rest.every((p) => guests.has(idHex(p)))) return 0;
    const frame = {
      type: 'space_call_participant_left',
      spaceId,
      deviceId: goneId,
      participantCount: rest.length,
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

  /** One SDP / ICE frame from `deviceId`: how many lines got it. */
  function signal(deviceId, line, msg, size) {
    if (size > SIGNAL_MAX_BYTES) return 0;
    const roster = callRoster(spaceId);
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
    const roster = callRoster(spaceId);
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
    n += leftToOthers(roster, target, line, 'kicked');
    noteSafely({ type: 'space_call_sfu_kick', spaceId, identity: target });
    return n;
  }

  return {
    /** The line server's `onFrame`: true when the frame was one of these. */
    onFrame(deviceId, msg, line, text) {
      const type = msg?.type;
      if (!SIGNALS.has(type) && !ACTIONS.has(type)) return false;
      if (String(msg.spaceId ?? '') !== spaceId) return true;
      const size = typeof text === 'string' ? text.length : JSON.stringify(msg).length;
      if (SIGNALS.has(type)) signal(deviceId, line, msg, size);
      else action(deviceId, line, msg);
      return true;
    },
    /** For the tests: forget the minute's counts. */
    resetRate: () => { signalRate.clear(); actionRate.clear(); },
  };
}
