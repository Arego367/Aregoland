// 5645a — THE NODE'S OWN FRAMES ON THE HOUSE LINE (card 6.73, plan 4724p/x piece 2e).
//
// Five kinds go between a member and the house's node, which is one end of each:
//   member → node:  a sealed Wünsche or page packet (`POST /space-node-send`,
//                   server frame `node_wishes` / `node_site`), and a 1:1 Olm
//                   message to the node (`POST /space-node/olm`, `node_olm`);
//   node → member:  a Wünsche packet (`node_wishes_send` → `node_wishes`), an
//                   Olm message (`node_olm_send` → `node_olm_from`), a page
//                   report to the founder (`node_report_send` → `node_report`)
//                   and the sealed posts a member missed (`node_backfill` →
//                   `space-chat-backfill` / `-end`).
// The node's house line (5523a, house-line-server.js) is a direct line between
// both ends, and the app uses no other (5530ac, house-node-line.ts). The native
// app and an older web app still send through our server beside it; what reaches
// the node twice so is dropped here ({@link createHouseNodeLine}`.passes`).
//
// THE FRAMES on the line:
//   in:  {type:'node_send', space_id, node_id, enc, kind?}       → as the server's
//        `{type:'node_wishes'|'node_site', space_id, from, from_founder, enc}`
//   in:  {type:'node_olm', space_id, node_id, olm_message:{type,body},
//         sender_public_key_jwk?, sender_bundle?}                 → as the server's
//        `{type:'node_olm', space_id, sender_device_id, olm_message, …}`
//   in:  a channel post or digest of a room the line sits in (house-rooms.js
//        relays it to the other members) — kept and answered here too, as the
//        server's copy of it is (chat-catchup.js);
//   in:  a device's version on opening the house (5530kk: the meta room's probe
//        and sync request) — the node answers when nobody else is there;
//   in:  a frame of the house's MLS room (5530cx: commit, resync question, a
//        tree for this node) — into the node's own group as the server's copy;
//   out: the node's own MLS frames (`node_mls_broadcast` → the room's lines:
//        a commit to all, a tree to its target's, a question to a few);
//   out: the very frames the server builds from the node's `*_send` frames,
//        node and house stamped by the node itself.
// The sender of an incoming frame is ALWAYS the sending line's device — a
// frame cannot name another (the server stamps `from` / `sender_device_id`
// the same way). The node answers nothing on the line it did not answer at
// the server: an answer would say who is online.
//
// THE GATES — the server's, as far as the node can ask them:
//   * only a member's proven line sends here at all (the login);
//   * the frame names THIS house and THIS node;
//   * a packet at most PACKET_MAX_BYTES, an Olm body at most OLM_MAX_BYTES (the
//     server's 1 MiB house sync cap); at most FRAMES_PER_MIN a minute per
//     sending device (`SPACE_SYNC_RATE_LIMIT_PER_MIN`) — over it dropped;
//   * an Olm message to or from the node only while the house's state the node
//     holds names its grant active (the server's `grant_active`) — but from the
//     founder's side always (5530ac): the state that says so comes this way, and a
//     new node holds none (what it says is checked in house-state.js);
//   * `from_founder` is true only for the founder's side of that state (the
//     server asks the founder's account; the house state carries its devices);
//   * out: a target that is no member of the house gets nothing; a page report
//     only a device of the founder's side; a backfill only the asker's lines
//     sitting in that very channel room and still allowed to read it;
//   * a post is kept, and a digest answered, only for a channel the node may
//     hold — open to all, or one the founder may read (the server's rule
//     `nodeMayReceiveWsRoom`: a restricted channel only when its setter may);
//     a digest only from the line whose device asks (`requesterId`);
//   * a probe or sync request only from the device it names;
//   * an MLS question only from the device it names (`senderDeviceId`), a tree
//     only when it names this node; what a commit may do, MLS itself decides.
//
// What it keeps: per sending device its last minute's frame times, and the
// fingerprints of the last frames for the two-way drop — in memory only.

import { createHash } from 'node:crypto';
import { parseHouseRoom } from './house-rooms.js';

/** The server's cap for one packet or Olm body (`SPACE_SYNC_MAX_BODY_BYTES`). */
export const PACKET_MAX_BYTES = 1_048_576;
export const OLM_MAX_BYTES = 1_048_576;
/** A page report (`node_report_send` at the server: 64 KiB). */
export const REPORT_MAX_BYTES = 64 * 1024;
/** Posts in one backfill frame (`NODE_BACKFILL_MAX`). */
export const BACKFILL_MAX = 50;
/** Frames a sending device may put on the line a minute (`SPACE_SYNC_RATE_LIMIT_PER_MIN`). */
export const FRAMES_PER_MIN = 600;
/** The copy over the other way is dropped within this time. */
export const SEEN_MS = 2 * 60_000;
/** Fingerprints held at most per way. */
export const SEEN_MAX = 4096;
/** A recipient that has not read this much is skipped for this frame. */
export const RECIPIENT_BUFFER_MAX = 16 * 1024 * 1024;

const OPEN = 1;
/** 5530cx: the MLS room's frames for the node's own group, and those it sends itself. */
const MLS_ALGO = 'mls-rfc9420-v1';
const MLS_IN = new Set(['commit', 'application', 'resync-request', 'resync-tree']);
const MLS_OUT = new Set(['commit', 'resync-tree', 'resync-request']);
/** One MLS frame of the node (`node_mls_broadcast` at the server: 1 MiB). */
export const MLS_MAX_BYTES = 1024 * 1024;
/** How many lines a question for the group's tree reaches (house-rooms.js, 6832). */
const MLS_ASK_LINES = 5;
/** The channel frames the node keeps (chat-catchup.js `POST_FRAMES`) and the question it answers. */
const CHAT_FRAMES = new Set(['space-chat-msg', 'space-chat-gossip', 'space-chat-backfill', 'space-chat-digest']);
/** 5530kk: a device opening the house says its version on the meta room, in the field named here (house-sync.js `answerProbe`). */
const PROBE_FRAMES = new Map([['space-version-probe', 'responderId'], ['space-version-sync-request', 'requesterId']]);

function idHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

function fingerprint(text) {
  return createHash('sha256').update(text).digest('base64url');
}

/**
 * Which copy passes: the first over either way and a repeat over the same way
 * (a real resend); the copy over the other way within {@link SEEN_MS} is
 * dropped — the app's `TwoWayDedupe` (house-rooms.ts), on the node.
 */
export function createTwoWayDrop({ now = Date.now } = {}) {
  const seen = { server: new Map(), house: new Map() };
  return (way, key) => {
    const t = now();
    const other = seen[way === 'server' ? 'house' : 'server'];
    const at = other.get(key);
    if (at !== undefined && t - at <= SEEN_MS) { other.delete(key); return false; }
    const mine = seen[way];
    mine.delete(key);
    mine.set(key, t);
    for (const m of [mine, other]) {
      for (const [k, v] of m) {
        if (m.size <= SEEN_MAX && t - v <= SEEN_MS) break;
        m.delete(k);
      }
    }
    return true;
  };
}

/** The key a member → node frame is known by in both ways (null: not one of them). */
export function nodeFrameKey(msg) {
  if (msg?.algo === MLS_ALGO && MLS_IN.has(msg.kind)) {
    return typeof msg.msg === 'string'
      ? `mls|${msg.kind}|${msg.epoch}|${idHex(msg.senderDeviceId)}|${idHex(msg.targetDeviceId)}|${fingerprint(msg.msg)}` : null;
  }
  if (msg?.type === 'node_wishes' || msg?.type === 'node_site') {
    return typeof msg.enc === 'string' ? `${msg.type}|${idHex(msg.from)}|${fingerprint(msg.enc)}` : null;
  }
  if (msg?.type === 'node_olm') {
    const body = msg.olm_message?.body;
    return typeof body === 'string' ? `olm|${idHex(msg.sender_device_id)}|${fingerprint(body)}` : null;
  }
  if (PROBE_FRAMES.has(msg?.type)) {
    return `${msg.type}|${idHex(msg[PROBE_FRAMES.get(msg.type)])}|${msg.version ?? msg.myVersion}`;
  }
  return null;
}

/**
 * The node's own frames of one house on its line.
 *  - `linesOf(deviceId)`: the open lines of a device (the line server's map);
 *  - `roomLines(room)`: the lines sitting in a room and still let in (house-rooms.js);
 *  - `isMember(deviceId)`, `founderSide()`: from the node's checked house state;
 *  - `grantActive()`: does that state name this node's grant active;
 *  - `mayBringState(deviceId)`: may that device of the house speak without it;
 *  - `mayRead(channelId, deviceId)`: the restricted reader lists;
 *  - `dispatch(msg)`: hands a frame to the node's handlers as if the server sent it.
 */
export function createHouseNodeLine({
  spaceId, nodeId, linesOf, roomLines = () => [], isMember = () => false, founderSide = () => [],
  grantActive = () => false, mayBringState = () => false, mayRead = () => true, dispatch = async () => false,
  log = () => {}, now = Date.now,
}) {
  const recent = new Map();
  const drop = createTwoWayDrop({ now });

  function rate(who) {
    const t = now();
    const times = (recent.get(who) ?? []).filter((x) => x > t - 60_000);
    if (times.length >= FRAMES_PER_MIN) { recent.set(who, times); return false; }
    times.push(t);
    recent.set(who, times);
    return true;
  }

  function onFounderSide(deviceId) {
    const hex = idHex(deviceId);
    return !!hex && founderSide().some((id) => idHex(id) === hex);
  }

  /** A channel the node may hold: open to all, or the founder's side may read it. */
  function nodeMayHold(channelId) {
    return founderSide().some((id) => mayRead(channelId, id)) || mayRead(channelId, '');
  }

  function give(lines, text) {
    let n = 0;
    for (const peer of lines) {
      if (peer.readyState !== OPEN) continue;
      if ((peer.bufferedAmount ?? 0) > RECIPIENT_BUFFER_MAX) { log('[line] Knoten-Rahmen übersprungen: Empfänger liest nicht'); continue; }
      try { peer.send(text); n++; } catch { /* gone */ }
    }
    return n;
  }

  function hand(msg) {
    return Promise.resolve()
      .then(() => dispatch(msg))
      .catch((err) => log(`[line] Knoten-Rahmen nicht verarbeitet: ${err?.message ?? err}`));
  }

  /** A sealed Wünsche or page packet from `deviceId`. */
  function packet(deviceId, msg, size) {
    if (msg.space_id !== spaceId || msg.node_id !== nodeId) return false;
    if (typeof msg.enc !== 'string' || !msg.enc || size > PACKET_MAX_BYTES + 1024) return false;
    if (!isMember(deviceId) || !rate(idHex(deviceId))) return false;
    const fromFounder = onFounderSide(deviceId);
    // As at the server: the page only from the founder, and that silently.
    if (msg.kind === 'site' && !fromFounder) return false;
    const frame = { type: msg.kind === 'site' ? 'node_site' : 'node_wishes', space_id: spaceId, from: deviceId, from_founder: fromFounder, enc: msg.enc };
    if (!drop('house', nodeFrameKey(frame))) return false;
    void hand(frame);
    return true;
  }

  /** A 1:1 Olm message from `deviceId` to the node. */
  function olm(deviceId, msg) {
    if (msg.space_id !== spaceId || msg.node_id !== nodeId) return false;
    const m = msg.olm_message;
    if (!m || (m.type !== 0 && m.type !== 1) || typeof m.body !== 'string' || !m.body || m.body.length > OLM_MAX_BYTES) return false;
    if (!isMember(deviceId) || !(grantActive() || mayBringState(deviceId)) || !rate(idHex(deviceId))) return false;
    const frame = {
      type: 'node_olm', space_id: spaceId, sender_device_id: deviceId,
      olm_message: { type: m.type, body: m.body },
      ...(msg.sender_public_key_jwk && typeof msg.sender_public_key_jwk === 'object' ? { sender_public_key_jwk: msg.sender_public_key_jwk } : {}),
      ...(msg.sender_bundle && typeof msg.sender_bundle === 'object' ? { sender_bundle: msg.sender_bundle } : {}),
    };
    if (!drop('house', nodeFrameKey(frame))) return false;
    void hand(frame);
    return true;
  }

  return {
    /** The line server's `onFrame`: true when the frame was one of the node's own. */
    onFrame(deviceId, msg, line, text) {
      const size = typeof text === 'string' ? text.length : JSON.stringify(msg ?? null).length;
      if (msg?.type === 'node_send') { packet(deviceId, msg, size); return true; }
      if (msg?.type === 'node_olm') { olm(deviceId, msg); return true; }
      return false;
    },

    /**
     * A room frame the line brought (after house-rooms.js relayed it): a
     * channel post the node keeps, a digest it answers, a frame of the MLS
     * room for the node's own group (5530cx). True when handed on.
     */
    onRoomFrame(deviceId, msg) {
      if (msg?.algo === MLS_ALGO) {
        if (parseHouseRoom(msg.room, spaceId)?.kind !== 'mls' || !MLS_IN.has(msg.kind) || typeof msg.msg !== 'string') return false;
        if (!isMember(deviceId)) return false;
        if (msg.kind === 'resync-request' && idHex(msg.senderDeviceId) !== idHex(deviceId)) return false;
        if (msg.kind === 'resync-tree' && msg.targetDeviceId !== nodeId) return false;
        if (!drop('house', nodeFrameKey(msg))) return false;
        void hand(msg);
        return true;
      }
      // 5530kk: with no founder device on, the node is the one that answers it.
      if (PROBE_FRAMES.has(msg?.type)) {
        if (parseHouseRoom(msg.room, spaceId)?.kind !== 'meta' || !isMember(deviceId)) return false;
        const named = msg[PROBE_FRAMES.get(msg.type)];
        if (typeof named !== 'string' || idHex(named) !== idHex(deviceId)) return false;
        if (!drop('house', nodeFrameKey(msg))) return false;
        void hand(msg);
        return true;
      }
      if (!msg || !CHAT_FRAMES.has(msg.type)) return false;
      const parsed = parseHouseRoom(msg.room, spaceId);
      if (!parsed || parsed.kind !== 'chat') return false;
      if (!isMember(deviceId) || !mayRead(parsed.channelId, deviceId) || !nodeMayHold(parsed.channelId)) return false;
      if (msg.type === 'space-chat-digest' && idHex(msg.requesterId) !== idHex(deviceId)) return false;
      void hand(msg);
      return true;
    },

    /** The server's copy of a member → node frame: false when the line's copy came first. */
    passes(msg) {
      const key = nodeFrameKey(msg);
      return key === null || drop('server', key);
    },

    /**
     * A frame the node sends our server (`ws-client.js` `sendFrame`): when it
     * is one of the node's own to a member, the member's lines get the frame
     * the server would build of it. True when at least one line got it.
     */
    copyOut(frame) {
      const type = frame?.type;
      if (type === 'node_wishes_send') {
        const target = frame.target_user_id;
        if (frame.space_id !== spaceId || typeof target !== 'string' || !target) return false;
        if (typeof frame.enc !== 'string' || !frame.enc || frame.enc.length > PACKET_MAX_BYTES) return false;
        if (!isMember(target)) return false;
        return give(linesOf(target), JSON.stringify({ type: 'node_wishes', space_id: spaceId, node_id: nodeId, enc: frame.enc })) > 0;
      }
      if (type === 'node_olm_send') {
        const target = frame.target_device_id;
        const m = frame.olm_message;
        if (frame.space_id !== spaceId || typeof target !== 'string' || !target) return false;
        if (!m || (m.type !== 0 && m.type !== 1) || typeof m.body !== 'string' || !m.body || m.body.length > OLM_MAX_BYTES) return false;
        if (!grantActive() || !isMember(target)) return false;
        return give(linesOf(target), JSON.stringify({ type: 'node_olm_from', space_id: spaceId, node_id: nodeId, target_device_id: target, olm_message: { type: m.type, body: m.body } })) > 0;
      }
      if (type === 'node_report_send') {
        const target = frame.target_user_id;
        if (frame.space_id !== spaceId || typeof target !== 'string' || !target) return false;
        if (typeof frame.enc !== 'string' || !frame.enc || frame.enc.length > REPORT_MAX_BYTES) return false;
        if (!onFounderSide(target)) return false;
        return give(linesOf(target), JSON.stringify({ type: 'node_report', space_id: spaceId, node_id: nodeId, enc: frame.enc })) > 0;
      }
      if (type === 'node_mls_broadcast') {
        const m = frame.message;
        if (frame.space_id !== spaceId || !m || m.algo !== MLS_ALGO || !MLS_OUT.has(m.kind) || !grantActive()) return false;
        if (typeof m.msg !== 'string' || (!m.msg && m.kind !== 'resync-request') || m.msg.length > MLS_MAX_BYTES || !Number.isFinite(m.epoch)) return false;
        const room = `space-mls:${spaceId}`;
        let lines = roomLines(room);
        if (m.kind === 'resync-tree') {
          const hex = idHex(m.targetDeviceId);
          if (!hex) return false;
          lines = lines.filter((l) => idHex(l._houseDevice) === hex);
        } else if (m.kind === 'resync-request') {
          lines = [...lines].sort(() => Math.random() - 0.5).slice(0, MLS_ASK_LINES);
        }
        // The server's frame, key for key — the app drops the second copy by its text.
        return give(lines, JSON.stringify({
          algo: m.algo, kind: m.kind, msg: m.msg, epoch: m.epoch, senderRegistrationId: 0, senderDeviceId: nodeId,
          ...(m.kind === 'resync-tree' ? { targetDeviceId: m.targetDeviceId } : {}), room,
        })) > 0;
      }
      if (type === 'node_backfill') {
        const room = frame.room;
        const parsed = parseHouseRoom(room, spaceId);
        const target = typeof frame.targetId === 'string' && frame.targetId.length <= 200 ? frame.targetId : '';
        if (!parsed || parsed.kind !== 'chat' || !target) return false;
        let out;
        // The server's frame, key for key — the app drops the second copy by its text.
        if (frame.end === true) {
          out = { type: 'space-chat-backfill-end', room, channelId: parsed.channelId, targetId: target, more: frame.more === true };
        } else {
          const messages = Array.isArray(frame.messages) ? frame.messages : null;
          if (!messages || messages.length === 0 || messages.length > BACKFILL_MAX
            || !messages.every((x) => x && typeof x === 'object' && !Array.isArray(x))) return false;
          out = { type: 'space-chat-backfill', room, channelId: parsed.channelId, messages, targetId: target };
        }
        const hex = idHex(target);
        const lines = roomLines(room).filter((l) => idHex(l._houseDevice) === hex);
        return lines.length > 0 && give(lines, JSON.stringify(out)) > 0;
      }
      return false;
    },

    /** For the tests: forget the minute's counts. */
    resetRate: () => recent.clear(),
  };
}
