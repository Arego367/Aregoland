// 3510j — WHAT A NODE CARRIES, COUNTED.
//
// Until now nobody could read off a node how much it does for its house:
// house settings → „Knoten" showed online/offline and nothing else (card 6.73
// „No load view"). The daemon counts, since it started:
//
//  * received — every frame that reached it: the members' on the house line
//    (posts, meta, sealed house states, call signalling, Wünsche and page
//    packets) and our server's own few;
//  * sent — every frame it handed on to a member: posts handed back
//    (`node_backfill`, one per post), Wünsche answers, page reports, SFU
//    access tokens;
//  * members — how many different members it handed something to;
//  * storage_bytes — the size of its database on disk.
//
// It tells the server right after its login and then every minute
// (`node_status`); the server keeps only the latest one on the line and shows
// it to whoever runs the house. Counts only — never an id, never content.

import { statSync } from 'fs';

export const STATUS_EVERY_MS = 60_000;
/** Beyond this many different members the count stops growing exactly. */
const MEMBERS_REMEMBERED = 100_000;

const NOT_COUNTED = new Set(['pong', 'node_auth_ok', 'node_auth_error']);

/** The member a frame of the node goes to, or null for one that goes to nobody. */
function memberOf(frame) {
  switch (frame?.type) {
    case 'node_backfill':
      return frame.messages ? frame.targetId : null; // the verdict is no delivery
    case 'node_wishes_send':
    case 'node_report_send':
      return frame.target_user_id;
    case 'space_call_sfu_token':
      return frame.error ? null : frame.targetId;
    default:
      return null;
  }
}

export function createLoadMeter({ dbPath = null, now = () => Date.now(), health = null } = {}) {
  const startedAt = new Date(now()).toISOString();
  let received = 0;
  let sent = 0;
  const members = new Set();

  function storageBytes() {
    if (!dbPath) return 0;
    let total = 0;
    for (const p of [dbPath, `${dbPath}-wal`]) {
      try { total += statSync(p).size; } catch { /* not there */ }
    }
    return total;
  }

  return {
    noteReceived(type) {
      if (!NOT_COUNTED.has(type)) received++;
    },
    noteSent(frame) {
      const member = memberOf(frame);
      if (typeof member !== 'string' || !member) return;
      sent++;
      if (members.size < MEMBERS_REMEMBERED) members.add(member);
    },
    statusFrame() {
      const frame = { type: 'node_status', started_at: startedAt, received, sent, members: members.size, storage_bytes: storageBytes() };
      // 5528b: the node's own health (health.js) rides along.
      if (health) frame.health = health.frame();
      return frame;
    },
  };
}
