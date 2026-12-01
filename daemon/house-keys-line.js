// 5644a — THE HOUSE'S KEYS AND SYNC ASKS ON THE NODE'S LINE (card 6.73, plan 4724p/x piece 2d).
//
// Two more house frames that went member → our server → member only:
//   * a channel's sender key, Olm-sealed to one reader device
//     (`POST /space-sender-key-share`, the app's sender-key-distribution.ts);
//   * a member's ask for the house state (`POST /space-sync-request`), which
//     the server hands to the founder's devices, else to the house's node.
// The node's house line (5523a, house-line-server.js) now carries both too:
// the app sends each a second time on its line, the node hands it to the
// lines it is for. The server's way stays beside it until the cut; the app
// drops what reaches it twice (src/app/lib/house-sync-line.ts).
//
// THE FRAMES on the line:
//   in:  {type:'space_sender_key_share', space_id, target, payload}
//   out: {type:'space_sender_key_share', payload}          — to target's lines
//   in:  {type:'space_sync_request', space_id}
//   out: {type:'space_sync_request', requester_id, space_id} — to the founder's lines
// — the frames the server writes, so the app reads both ways alike. The node
// never opens the payload (sealed to the target) and answers nothing to the
// sender: an answer would say who is online (1273 step C).
//
// THE GATES — the server's, as far as the node can ask them:
//   * only a member's proven line sends here at all (the login) — the
//     server's sender proof (1273 C) and its membership question (1670 D);
//   * the frame names THIS house; the key envelope names the same house and
//     the sending line's device as its sender (the server's S17 bar);
//   * the target of a key is a device of the house (`isMember`, the server's
//     hausZielDarf — a banned person is no member any more) and may read the
//     channel the key is for (`mayRead`, the server's 182k reader list);
//   * a key frame at most KEY_MAX_BYTES (the server's 8 KiB body cap); a sync
//     ask carries nothing but the house;
//   * at most KEYS_PER_MIN key frames and SYNC_ASKS_PER_MIN asks a minute per
//     sending device (the server's 30 for asks, 2912v) — over it dropped;
//   * a recipient line that has not read RECIPIENT_BUFFER_MAX is skipped.
// The asker of a sync is ALWAYS the sending line's device — a frame cannot
// name another (the server proves `requester_id` the same way).
//
// NO FOUNDER LINE OPEN: the ask is answered by the node itself with the
// asker's view of the house (`answerSelf`, house-sync.js — the same answer the
// server's `node_sync_request` gets, 3510dn).
//
// What it keeps: per sending device the times of its last minute's frames,
// in memory; nothing on disk, no key.

/** The server's body cap for one key share (`readBody` default, 8 KiB). */
export const KEY_MAX_BYTES = 8192;
/** Key frames a sending device may put on the line a minute (as for the sync, 857). */
export const KEYS_PER_MIN = 600;
/** Sync asks a device may put on the line a minute (`SPACE_SYNC_REQUESTS_PER_MINUTE`). */
export const SYNC_ASKS_PER_MIN = 30;
/** A recipient that has not read this much is skipped for this frame. */
export const RECIPIENT_BUFFER_MAX = 16 * 1024 * 1024;

const OPEN = 1;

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
 * The key shares and sync asks of one house on the node's line.
 *  - `linesOf(deviceId)`: the open lines of a device (the line server's map);
 *  - `isMember(deviceId)`: a device of the house's current state;
 *  - `mayRead(channelId, deviceId)`: may that device read the channel;
 *  - `founderSide()`: the founder's device ids of the current state;
 *  - `answerSelf(requesterId)`: the node answers the ask itself.
 */
export function createHouseKeysLine({
  spaceId, linesOf, isMember = () => false, mayRead = () => true, founderSide = () => [],
  answerSelf = async () => ({ sent: false }), log = () => {}, now = Date.now,
}) {
  const keyRate = createRate(KEYS_PER_MIN, now);
  const askRate = createRate(SYNC_ASKS_PER_MIN, now);

  function sendTo(deviceId, text, line) {
    let n = 0;
    for (const peer of linesOf(deviceId)) {
      if (peer === line || peer.readyState !== OPEN) continue;
      if ((peer.bufferedAmount ?? 0) > RECIPIENT_BUFFER_MAX) { log('[line] Haus-Rahmen übersprungen: Empfänger liest nicht'); continue; }
      try { peer.send(text); n++; } catch { /* gone */ }
    }
    return n;
  }

  /** One key frame from `deviceId`: how many lines got it. */
  function share(deviceId, line, msg, size) {
    if (msg.space_id !== spaceId) return 0;
    if (size > KEY_MAX_BYTES + 512) return 0;
    const target = msg.target;
    if (typeof target !== 'string' || !target || target.length > 200) return 0;
    const payload = msg.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 0;
    if (payload.space_id !== spaceId) return 0;
    if (typeof payload.sender_device_id !== 'string' || idHex(payload.sender_device_id) !== idHex(deviceId)) return 0;
    if (idHex(target) === idHex(deviceId)) return 0;
    if (!isMember(target)) return 0;
    if (typeof payload.channel_id === 'string' && payload.channel_id && !mayRead(payload.channel_id, target)) return 0;
    if (!keyRate.take(idHex(deviceId))) return 0;
    return sendTo(target, JSON.stringify({ type: 'space_sender_key_share', payload }), line);
  }

  /** One sync ask from `deviceId`: how many founder lines got it (0 → the node answered). */
  function ask(deviceId, line, msg) {
    if (msg.space_id !== spaceId) return 0;
    if (!askRate.take(idHex(deviceId))) return 0;
    const text = JSON.stringify({ type: 'space_sync_request', requester_id: deviceId, space_id: spaceId });
    const me = idHex(deviceId);
    let n = 0;
    for (const founder of new Set(founderSide())) {
      if (idHex(founder) === me) continue;
      n += sendTo(founder, text, line);
    }
    if (n === 0) {
      Promise.resolve()
        .then(() => answerSelf(deviceId))
        .catch((err) => log(`[line] Haus-Stand nicht beantwortet: ${err?.message ?? err}`));
    }
    return n;
  }

  return {
    /** The line server's `onFrame`: true when the frame was one of these. */
    onFrame(deviceId, msg, line, text) {
      const size = typeof text === 'string' ? text.length : JSON.stringify(msg ?? null).length;
      if (msg?.type === 'space_sender_key_share') { share(deviceId, line, msg, size); return true; }
      if (msg?.type === 'space_sync_request') { ask(deviceId, line, msg); return true; }
      return false;
    },
    /** For the tests: forget the minute's counts. */
    resetRate: () => { keyRate.clear(); askRate.clear(); },
  };
}
