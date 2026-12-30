// 5643a — THE HOUSE SYNC ON THE NODE'S LINE (card 6.73, plan 4724p/x piece 2c).
//
// A house's state travels as sealed one-to-one envelopes: the house state,
// folder keys, room rights, the cloud index, grants, removal and death
// notices, reports and leaves (the app's `sendSpaceSync`, one envelope per
// recipient device, each sealed with Olm to that device). Until here every
// envelope went member → `POST /space-sync` at our server → the target's inbox
// line. The node's house line (5523a, house-line-server.js) now carries it
// too: the app sends each envelope a second time on its line, the node hands
// it to the lines of the device it is sealed for. The server's way stays
// beside it until the cut; the app drops what reaches it twice
// (src/app/lib/house-sync-line.ts).
//
// THE FRAMES on the line:
//   in:  {type:'space_sync', space_id, target, enc, notice?:true, report?:true}
//   out: {type:'space_sync_enc', space_id, enc, notice?:true, report?:true}
// — the same frame the server writes, so the app reads both ways alike. The
// node never opens `enc` (it is sealed to the target device; the node is a
// messenger) and answers nothing: an answer would tell the sender whether a
// device is online, which the server withholds too (1377f).
//
// THE GATES — the server's (`POST /space-sync`, signaling-server/server.js),
// as far as the node can ask them, plus one the line makes possible:
//   * only a member's proven line sends here at all (the login,
//     house-line-server) — a banned person stays in the roster, but the
//     node refuses their line (5530x, house-bans.js), so the ban bar (1208,
//     1294) holds for sender and target alike;
//   * the frame names THIS house, a target and an envelope object;
//   * the envelope names the sending line's device as its sender
//     (`enc.sender_device_id`) — the receiver checks that against the Olm
//     session anyway (1536); here it costs nothing and stops a member from
//     dressing up as another before a byte reaches anyone;
//   * at most SYNC_MAX_BYTES a frame (the server's body cap, 1 MiB); the
//     notice and report marks pass only on a small envelope (64 KiB / 16 KiB,
//     as at the server), else the frame goes on unmarked;
//   * at most SYNC_PER_MIN frames a minute per sending device (the server's
//     600, 857) — over it the frame is dropped;
//   * a recipient line that has not read RECIPIENT_BUFFER_MAX is skipped for
//     this frame, not waited for (857).
// Only member lines exist here, so an envelope for a non-member (the removal
// notice to the removed, 6.98) finds no line. 5530v: such a notice, and a
// report-marked envelope for a member who is away, waits at the node until its
// person proves itself (`held`, house-held.js).
//
//   * 5686b: a member under the house's posting block (`space-post`, card
//     6.65, house-blocks.js) gets no envelope through — but a report
//     (`report:true` on a small envelope) passes, as at the server (2961ax).
//     Dropped silently: the server's 403 reaches the app on its own way, and
//     an answer here would tell the sender more than nothing.
// The house's paused subscription (1168c) is the server's matter: a node the
// house runs itself carries on.
//
// 5526a: an envelope that found no open line of its target asks the
// target's wake (`missed(target)`, house-wake.js) — the wake the server gave
// on `/space-sync` until here (379a), now from the node that saw the miss.
//
// What it keeps: per sending device the times of its last minute's frames,
// in memory; nothing on disk, no envelope.

/** The server's body cap for one sync (`SPACE_SYNC_MAX_BODY_BYTES`). */
export const SYNC_MAX_BYTES = 1_048_576;
/** A notice mark passes only this small (`SPACE_SYNC_NOTICE_MAX_BYTES`). */
export const NOTICE_MAX_BYTES = 64 * 1024;
/** A report mark passes only this small (`SPACE_SYNC_REPORT_MAX_BYTES`). */
export const REPORT_MAX_BYTES = 16 * 1024;
/** Frames a sending device may put on the line a minute (`SPACE_SYNC_RATE_LIMIT_PER_MIN`). */
export const SYNC_PER_MIN = 600;
/** A recipient that has not read this much is skipped for this frame. */
export const RECIPIENT_BUFFER_MAX = 16 * 1024 * 1024;

const OPEN = 1;

function idHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

/**
 * The house sync of one house on the node's line. `linesOf(deviceId)` gives
 * the open lines of a device (the line server's map).
 */
export function createHouseSyncLine({ spaceId, linesOf, blockOf = () => null, missed = () => {}, held = null, log = () => {}, now = Date.now }) {
  /** sender hex → times of its frames in the last minute */
  const recent = new Map();

  function withinRate(sender) {
    const t = now();
    const times = (recent.get(sender) ?? []).filter((x) => x > t - 60_000);
    if (times.length >= SYNC_PER_MIN) { recent.set(sender, times); return false; }
    times.push(t);
    recent.set(sender, times);
    return true;
  }

  /** One `space_sync` frame from `deviceId` on `line`: how many lines got it. */
  function relay(deviceId, line, msg, size) {
    if (msg.space_id !== spaceId) return 0;
    if (typeof msg.target !== 'string' || !msg.target || msg.target.length > 200) return 0;
    const enc = msg.enc;
    if (!enc || typeof enc !== 'object' || Array.isArray(enc)) return 0;
    if (typeof enc.sender_device_id !== 'string' || idHex(enc.sender_device_id) !== idHex(deviceId)) return 0;
    if (size > SYNC_MAX_BYTES + 1024) return 0;
    const encSize = JSON.stringify(enc).length;
    const asReport = msg.report === true && encSize <= REPORT_MAX_BYTES;
    // 5686b: under a posting block only a report goes on — and only as one.
    const blocked = !!blockOf(deviceId, 'space-post');
    if (blocked && !asReport) return 0;
    const sender = idHex(deviceId);
    if (!withinRate(sender)) return 0;
    const out = { type: 'space_sync_enc', space_id: spaceId, enc };
    if (!blocked && msg.notice === true && encSize <= NOTICE_MAX_BYTES) out.notice = true;
    else if (msg.report === true && encSize <= REPORT_MAX_BYTES) out.report = true;
    const text = JSON.stringify(out);
    let n = 0;
    for (const peer of linesOf(msg.target)) {
      if (peer === line || peer.readyState !== OPEN) continue;
      if ((peer.bufferedAmount ?? 0) > RECIPIENT_BUFFER_MAX) { log('[line] Haus-Sync übersprungen: Empfänger liest nicht'); continue; }
      try { peer.send(text); n++; } catch { /* gone */ }
    }
    // 5526a: nobody took it — as the server did for a missed target (a
    // clogged line counts as missed, as there).
    if (n === 0) {
      const mark = out.notice ? 'notice' : out.report ? 'report' : null;
      if (mark) { try { held?.keep({ target: msg.target, sender: deviceId, mark, enc }); } catch (err) { log(`[line] Umschlag nicht aufgehoben: ${err.message}`); } }
      try { missed(msg.target); } catch { /* best effort */ }
    }
    return n;
  }

  return {
    /** The line server's `onFrame`: true when the frame was a house sync. */
    onFrame(deviceId, msg, line, text) {
      if (msg?.type !== 'space_sync') return false;
      relay(deviceId, line, msg, typeof text === 'string' ? text.length : JSON.stringify(msg).length);
      return true;
    },
    /** For the tests: forget the minute's counts. */
    resetRate: () => recent.clear(),
  };
}

