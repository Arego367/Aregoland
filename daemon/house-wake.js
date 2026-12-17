// 5526a — THE NODE WAKES A MEMBER IT DOES NOT REACH (card 6.73, plan 4724p/x piece 4).
//
// Until here a house envelope that found its target offline was woken by our
// server: `POST /space-sync` hands it to the target's inbox line and, when no
// line took it, calls the content-free wake (`wakeupTargetDevices`). The house
// sync now travels the node's own line too (5643a, house-sync-line.js) — and
// after the cut it travels ONLY there, so the server will no longer see that
// a target was missed. The node sees it: its line found no open line of the
// target. This is the node asking for that wake.
//
// WHY STILL OUR SERVER (Aras Q755). A native wake (FCM, APNs) needs our
// project's key; handing it to every node would let any operator wake any
// user. So the node does not push itself: it asks our server over its proven
// node line, `{ type:'node_wake', space_id, target_device_id }`. The server
// takes it only from a main house-wide node with an active grant, for a device
// of that house, and sends the same content-free wake it sends today
// (one per target and minute, shared with its own). The frame carries no
// content, no kind and no sender: the server learns „wake device X of house H"
// — what it learns today from `/space-sync` anyway.
//
// THE NODE'S OWN GATES, before a frame leaves it:
//   * only a device of the house (`isMember`) — an envelope for a removed
//     member (6.98) finds no line and is no reason to wake anybody;
//   * one ask per target and WAKE_TARGET_GAP_MS (the server's own gap, so a
//     burst of envelopes asks once);
//   * at most WAKE_PER_MIN asks a minute for the whole house — a 500-member
//     house founded at once must not flood our server's node line.
// No answer comes back: the server tells the node nothing about the target.
//
// 5526b: within the same gates the node also wakes the target's browser
// itself, with Web Push under its own VAPID key (`webPush(target)`,
// node-web-push.js) — that wake needs nothing of ours, so it goes out even
// when the node's line to our server is down.
//
// What it keeps: per target the time of its last ask, in memory; nothing on
// disk.

/** One ask per target in this gap — the server's `wakeupTargetDevices` gap. */
export const WAKE_TARGET_GAP_MS = 60_000;
/** Asks a minute for the whole house. */
export const WAKE_PER_MIN = 120;

/**
 * The node's wake asks for one house. `send(frame)` puts a frame on the
 * node's line to our server (false = no line).
 */
export function createHouseWake({ spaceId, isMember, send, webPush = null, log = () => {}, now = Date.now }) {
  /** target → time of its last ask */
  const lastAsk = new Map();
  /** times of this minute's asks */
  let minute = [];

  return {
    /** Asks the wake of `target`; the reason it did or did not. */
    wake(target) {
      if (typeof target !== 'string' || !target || target.length > 200) return 'no_target';
      if (!isMember(target)) return 'not_in_house';
      const t = now();
      if (t - (lastAsk.get(target) ?? -Infinity) < WAKE_TARGET_GAP_MS) return 'recent';
      minute = minute.filter((x) => x > t - 60_000);
      if (minute.length >= WAKE_PER_MIN) return 'rate';
      // 5526b: the browser's wake straight from the node, whatever our server's line does.
      let pushed = false;
      if (webPush) {
        pushed = true;
        Promise.resolve().then(() => webPush(target)).catch(() => { /* best effort */ });
      }
      const asked = send({ type: 'node_wake', space_id: spaceId, target_device_id: target });
      if (!asked) log(`[wake] ${target.slice(0, 8)}… nicht über den Server geweckt (keine Leitung zum Server)`);
      if (!asked && !pushed) return 'no_line';
      lastAsk.set(target, t);
      minute.push(t);
      // The map holds one entry per target woken in the last gap only.
      if (lastAsk.size > 4096) for (const [k, v] of lastAsk) if (t - v >= WAKE_TARGET_GAP_MS) lastAsk.delete(k);
      return asked ? 'asked' : 'pushed';
    },
  };
}
