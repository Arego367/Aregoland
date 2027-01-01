// 5642a — THE HOUSE'S ROOMS ON THE NODE'S LINE (card 6.73, plan 4724p/x piece 2b).
//
// Until here a house's room traffic — the posts of a channel
// (`space-chat:<house>:<channel>`: messages, gossip copies, digests, backfills,
// file chunks), the house's meta room (`space-meta:<house>`: version probes,
// sync requests, pre-key bundles) and its MLS room (`space-mls:<house>`:
// commits, welcomes, resync asks and trees) — went member → our server →
// member. The node's house line (5523a, house-line-server.js) now carries it
// member → node → member: a member's app joins a room on its line, and every
// frame a member sends for that room the node hands to the other lines joined
// to it. 5530ac: the app joins them here alone (src/app/lib/house-rooms.ts).
//
// THE FRAMES on the line:
//   {type:'room_join', room}  → {type:'joined', room} | {type:'join_rejected', room, reason}
//     (5530bh: in the MLS room both may carry `mls_epoch` — the joiner's own, the newest known, house-mls-epoch.js)
//     (5530ac: in a channel room `joined` carries `peers`, the lines sitting there, the own one counted)
//     (5530ac: `join_rejected` also comes unasked, to a line whose member may no longer sit in the room)
//   {type:'room_leave', room}
//   {type:'peer_joined'|'peer_left', room, peers} ← to the others of a channel room when that number changes
//     (5530ac, as at the server: an open channel asks again once somebody is there who can answer;
//     the meta and the MLS room say nothing about who is present — nobody reads it, 2107)
//   {type:'relay_accepted', room, ack} ← to a sender whose frame named an `ack` (2298): the frame passed
//     the gates and went to the room. The number of recipients is not told; a gate's silent drop stays silent.
//   {…any room frame…, room} → to every other line joined to `room`.
// The frame goes on as the sender wrote it, byte for byte (its `room` tag
// included) — the node reads it only for the gates below and never opens it
// (the posts are sealed with the channel's keys; the node is a messenger).
//
// THE GATES are the server's relay gates (signaling-server/server.js, relay
// block), asked of the node's checked house state (house-state.js):
//   * only a member's proven line is here at all (the login, house-line-server);
//   * a room of THIS house, of the three kinds; a channel room only for a
//     member who may read the channel — the restricted-channel lists the node
//     itself publishes (house-lists.js `computeRestrictedChannelAcls`), asked
//     at the join, at every frame for the sender and at every frame for each
//     recipient (a role change after the join counts at once; 1273 R, 1535);
//   * a meta frame that names its sender (`requesterId`/`responderId`) is
//     dropped unless the name is the sender's own line (1273 C);
//   * an MLS `resync-tree` goes to the lines of its `targetDeviceId` only (2107);
//   * the line's own frames and the server's types never ride a room.
// Dropped silently, as at the server: an answer would be the very information
// the gate withholds.
//
// 5686a — THE POSTING BLOCK: a member under the house's time-limited posting
// block (`space-post`, card 6.65; the node learns them from our server,
// house-blocks.js) gets no post through: a channel frame that carries a post
// (everything but the reader's asks READER_FRAMES, the server's
// SOFT_BLOCK_READER_FRAMES) and every MLS frame are dropped, and the sender
// hears `soft_block_blocked` as from the server. The meta room carries no
// post and stays open (2957de). The ban is asked with `isMember`
// (5530x: a banned device has no line, house-bans.js).
//
// What it keeps: which line sits in which room, in memory; nothing on disk.

/** Rooms one line may sit in at once (meta + MLS + the open channel views). */
export const ROOMS_PER_LINE = 64;
/** A recipient that has not read this much is skipped for this frame, not waited for. */
export const RECIPIENT_BUFFER_MAX = 16 * 1024 * 1024;

const OPEN = 1;

/** The line's own frames and what only a server writes — never relayed in a room. */
const NOT_A_ROOM_FRAME = new Set([
  'auth', 'auth_ok', 'auth_error', 'auth_challenge', 'auth_challenge_request',
  'ping', 'pong', 'join', 'leave', 'joined', 'join_rejected', 'peer_joined', 'peer_left',
  'room_join', 'room_leave', 'relay_accepted', 'relay_refused', 'soft_block_blocked',
]);

/** What a reader asks in a channel — open under a posting block (server.js SOFT_BLOCK_READER_FRAMES). */
export const READER_FRAMES = new Set(['space-chat-digest', 'space-chat-backfill-end', 'space-chat-file-want']);

function idHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

/**
 * What a room name says, for THIS house: `{ kind, channelId? }` or null. A
 * channel id starting with `__` is a server sentinel (the call's `__call__`),
 * not a channel — the call comes over the node in its own piece (5657).
 */
export function parseHouseRoom(room, spaceId) {
  if (typeof room !== 'string' || room.length > 200 || !spaceId) return null;
  if (room === `space-meta:${spaceId}`) return { kind: 'meta' };
  if (room === `space-mls:${spaceId}`) return { kind: 'mls' };
  const prefix = `space-chat:${spaceId}:`;
  if (!room.startsWith(prefix)) return null;
  const channelId = room.slice(prefix.length);
  if (!channelId || channelId.includes(':') || channelId.startsWith('__')) return null;
  return { kind: 'chat', channelId };
}

/** channel id → Set of reader ids (hex), for the restricted channels of `state`. */
export function restrictedReaders(state, computeRestrictedChannelAcls) {
  const out = new Map();
  const channels = Array.isArray(state?.content?.channels) ? state.content.channels : [];
  for (const acl of computeRestrictedChannelAcls(state?.members ?? [], channels)) {
    out.set(acl.channel_id, new Set(acl.reader_ids.map(idHex)));
  }
  return out;
}

/**
 * The rooms of one house on the node's line. `isMember(deviceId)` is the line
 * server's own question (a member's device of the current state); `readers`
 * comes from `setHouseState`.
 */
/**
 * 5686a: the block scope a room frame falls under — 'space-post' for a post
 * (a channel frame but a reader's ask, every MLS frame), null for the rest.
 */
export function blockScopeOf(parsed, msg) {
  if (!parsed) return null;
  if (parsed.kind === 'mls') return 'space-post';
  if (parsed.kind === 'chat') return READER_FRAMES.has(msg?.type) ? null : 'space-post';
  return null;
}

/** 6832: how many lines a `resync-request` reaches (server.js `linesToAskForResync`). */
const MLS_RESYNC_ASK_LINES = 5;

export function createHouseRooms({ spaceId, computeRestrictedChannelAcls, isMember = () => true, blockOf = () => null, mlsEpoch = null, log = () => {} }) {
  /** room → Set of lines */
  const rooms = new Map();
  /** line → Set of rooms */
  const roomsOf = new Map();
  let readers = new Map();

  function mayEnter(deviceId, parsed) {
    if (!parsed || !deviceId || !isMember(deviceId)) return false;
    if (parsed.kind !== 'chat') return true;
    const list = readers.get(parsed.channelId);
    // A channel the lists do not name is open to every member, as at the
    // server (`channelReaderSetForWsRoom` null = open).
    return !list || list.has(idHex(deviceId));
  }

  /** 5530ac: the lines in a channel room that may be there, or null for a room that tells nothing of them. */
  function present(room) {
    const parsed = parseHouseRoom(room, spaceId);
    if (parsed?.kind !== 'chat') return null;
    return [...(rooms.get(room) ?? [])].filter((l) => l.readyState === OPEN && mayEnter(l._houseDevice, parsed));
  }

  /** 5530ac: tells a channel room's other lines that one came or went. */
  function tellPresence(type, room, line) {
    const there = present(room);
    for (const peer of there ?? []) if (peer !== line) send(peer, { type, room, peers: there.length });
  }

  function leave(line, room) {
    const set = rooms.get(room);
    const sat = !!set?.delete(line);
    if (set?.size === 0) rooms.delete(room);
    if (sat) tellPresence('peer_left', room, line);
    const mine = roomsOf.get(line);
    if (mine) { mine.delete(room); if (mine.size === 0) roomsOf.delete(line); }
  }

  const send = (line, obj) => { if (line.readyState === OPEN) { try { line.send(JSON.stringify(obj)); } catch { /* gone */ } } };

  function join(deviceId, line, room, ownEpoch) {
    const parsed = parseHouseRoom(room, spaceId);
    if (!parsed) { send(line, { type: 'join_rejected', room: typeof room === 'string' ? room.slice(0, 200) : null, reason: 'unknown_room' }); return; }
    if (!mayEnter(deviceId, parsed)) { send(line, { type: 'join_rejected', room, reason: 'not_allowed' }); return; }
    let mine = roomsOf.get(line);
    const isNew = !mine?.has(room);
    if (isNew) {
      if ((mine?.size ?? 0) >= ROOMS_PER_LINE) { send(line, { type: 'join_rejected', room, reason: 'too_many_rooms' }); return; }
      if (!mine) { mine = new Set(); roomsOf.set(line, mine); }
      mine.add(room);
      let set = rooms.get(room);
      if (!set) { set = new Set(); rooms.set(room, set); }
      set.add(line);
    }
    // 5530bh: a device that missed a commit learns it here (as at the server, 6832).
    if (parsed.kind === 'mls') mlsEpoch?.learn(ownEpoch);
    const newest = parsed.kind === 'mls' ? mlsEpoch?.newest() ?? null : null;
    const there = present(room);
    send(line, { type: 'joined', room, ...(there ? { peers: there.length } : {}), ...(newest !== null ? { mls_epoch: newest } : {}) });
    if (isNew) tellPresence('peer_joined', room, line);
  }

  /** 5686a: the active block that stops this frame of `deviceId`, or null. */
  function blocked(deviceId, msg) {
    const scope = blockScopeOf(parseHouseRoom(msg?.room, spaceId), msg);
    return scope ? blockOf(deviceId, scope) : null;
  }

  /** One room frame from `deviceId` on `line`; `text` is the frame as it came. */
  function relay(deviceId, line, msg, text) {
    const room = msg.room;
    const parsed = parseHouseRoom(room, spaceId);
    if (!parsed) return 0;
    if (typeof msg.type === 'string' && (NOT_A_ROOM_FRAME.has(msg.type) || msg.type.startsWith('node_'))) return 0;
    if (!mayEnter(deviceId, parsed)) return 0;
    if (parsed.kind === 'meta') {
      const claimed = typeof msg.requesterId === 'string' ? msg.requesterId
        : typeof msg.responderId === 'string' ? msg.responderId : null;
      if (claimed !== null && idHex(claimed) !== idHex(deviceId)) return 0;
    }
    const target = parsed.kind === 'mls' && msg.kind === 'resync-tree'
      ? (typeof msg.targetDeviceId === 'string' ? idHex(msg.targetDeviceId) : null)
      : undefined;
    if (target === null) return 0;
    // 5686a: the posting block, after the silent gates (as at the server).
    const block = blocked(deviceId, msg);
    if (block) {
      send(line, { type: 'soft_block_blocked', room, scope: block.scope, scope_target: block.scope_target, expires_at: block.expires_at, reason: '', reason_sealed: block.reason_sealed ?? null });
      return 0;
    }
    if (parsed.kind === 'mls') mlsEpoch?.learnFrom(msg);
    const n = handOn(deviceId, line, parsed, msg, text, target);
    if (typeof msg.ack === 'string' && msg.ack.length > 0 && msg.ack.length <= 64) send(line, { type: 'relay_accepted', room, ack: msg.ack });
    return n;
  }

  /** The frame to every other line of its room; the number of lines it went to. */
  function handOn(deviceId, line, parsed, msg, text, target) {
    const set = rooms.get(msg.room);
    if (!set) return 0;
    let n = 0;
    // 6832: a question for the group's tree goes to a few lines, as at the server.
    const asks = parsed.kind === 'mls' && msg.kind === 'resync-request';
    const peers = asks ? [...set].filter((p) => idHex(p._houseDevice) !== idHex(deviceId)).sort(() => Math.random() - 0.5) : set;
    for (const peer of peers) {
      if (asks && n >= MLS_RESYNC_ASK_LINES) break;
      if (peer === line || peer.readyState !== OPEN) continue;
      const peerId = peer._houseDevice;
      if (target !== undefined && idHex(peerId) !== target) continue;
      if (!mayEnter(peerId, parsed)) continue;
      if ((peer.bufferedAmount ?? 0) > RECIPIENT_BUFFER_MAX) { log('[line] Raum-Rahmen übersprungen: Empfänger liest nicht'); continue; }
      try { peer.send(text); n++; } catch { /* gone */ }
    }
    return n;
  }

  return {
    /** The line server's `onFrame`: true when the frame was a room frame. */
    onFrame(deviceId, msg, line, text) {
      if (msg.type === 'room_join') { join(deviceId, line, msg.room, msg.mls_epoch); return true; }
      if (msg.type === 'room_leave') { if (typeof msg.room === 'string') leave(line, msg.room); return true; }
      if (typeof msg.room !== 'string') return false;
      relay(deviceId, line, msg, typeof text === 'string' ? text : JSON.stringify(msg));
      return true;
    },
    /**
     * 5686a: true when a posting block stops this frame of `deviceId` — the
     * node then keeps nothing of it either (index.js, before house-node-line).
     */
    isBlocked: (deviceId, msg) => !!blocked(deviceId, msg),
    /** A line closed: it leaves every room. */
    onClose(line) {
      for (const room of [...(roomsOf.get(line) ?? [])]) leave(line, room);
    },
    /** A new checked house state: new reader lists; whoever may no longer sit in a room leaves it. */
    setHouseState(state) {
      readers = restrictedReaders(state, computeRestrictedChannelAcls);
      for (const [room, set] of [...rooms]) {
        const parsed = parseHouseRoom(room, spaceId);
        for (const line of [...set]) {
          if (mayEnter(line._houseDevice, parsed)) continue;
          leave(line, room);
          send(line, { type: 'join_rejected', room, reason: 'not_allowed' }); // 5530ac: the app asks again, should the right come back
        }
      }
    },
    /**
     * 5645a: the lines sitting in `room` that may still be there (the node's
     * backfill goes only to the asker's lines in the very room, house-node-line.js).
     */
    linesIn(room) {
      const parsed = parseHouseRoom(room, spaceId);
      if (!parsed) return [];
      return [...(rooms.get(room) ?? [])].filter((line) => line.readyState === OPEN && mayEnter(line._houseDevice, parsed));
    },
    /** For the diagnosis and tests: room → number of lines. */
    counts: () => Object.fromEntries([...rooms].map(([r, s]) => [r, s.size])),
  };
}
