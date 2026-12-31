/**
 * 5642a — A HOUSE'S ROOMS ALSO OVER ITS NODE (card 6.73, plan 4724p/x piece 2b).
 *
 * A house's room traffic — a channel's posts, gossip, digests, backfills and
 * file chunks (`space-chat:<house>:<channel>`), the meta room's version
 * probes, sync requests and bundles (`space-meta:<house>`), the MLS room's
 * commits, welcomes and resync frames (`space-mls:<house>`) — went over our
 * server only. Since 5524a the app holds a line to the house's own node
 * (`house-line.ts`); the node relays a room to the members joined to it
 * (`daemon/house-rooms.js`, with the server's gates). Here the app puts each
 * of its house rooms on that line as well:
 *
 *  - {@link tapHouseRoom} hangs on a room's server socket, once its
 *    `onmessage` is set. It joins the room on the house line (and again each
 *    time the line comes open), sends every room frame the socket sends a
 *    second time over the house line — the same text with the room named at
 *    its end — and hands a frame the node brings to the socket's own handler,
 *    as if the server had brought it. When the socket closes, the room is left.
 *  - {@link sendToHouseRoom} is the same for a frame without a socket that
 *    listens (the MLS publisher's short line).
 *  - DUPLICATES: the same frame usually comes twice, once per way. The one
 *    that arrives second over the OTHER way is dropped (a fingerprint of the
 *    text, kept two minutes); a frame that comes again over the SAME way passes
 *    — a sender that repeats itself (a digest, a probe) is not a duplicate.
 *
 * THE OLD WAY STAYS until the cut: nothing here replaces the server room. A
 * house without a node address, or whose line is not open, simply has the
 * server way alone (`sendTextOnHouseLine` answers false). What a frame says is
 * not read here — the line-own frames (login, join, ping) stay on the socket
 * they belong to; everything else is a room frame.
 *
 * What it keeps: the rooms and the fingerprints of the last frames, in memory.
 */
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { onHouseLineFrame, onHouseLineOpen, sendTextOnHouseLine, type HouseLineFrame } from '@/app/lib/house-line';
import { defaultWakeOn } from '@/app/lib/persistent-socket';

/** How long a frame's fingerprint waits for the copy over the other way. */
export const HOUSE_ROOM_SEEN_MS = 2 * 60_000;
/** Fingerprints kept per room and way, at most. */
export const HOUSE_ROOM_SEEN_MAX = 2048;
/** A frame this short is read to know whether it is the line's own; a longer one never is. */
const OWN_FRAME_MAX = 16 * 1024;
/** The socket's own frames — they never go into a room. */
const LINE_OWN_TYPES = new Set(['auth', 'auth_challenge_request', 'join', 'leave', 'ping', 'pong']);
/** What the node answers about the room itself — not for the room's handler. */
const NODE_ROOM_ANSWERS = new Set(['joined', 'join_rejected', 'peer_joined', 'peer_left']);

type Way = 'server' | 'house';

/** Two 32-bit FNV-1a sums over the whole text, and its length. */
export function frameFingerprint(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
  }
  return `${text.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}

/** The text with the room named at its end, as the node relays it. */
export function withRoom(text: string, room: string): string | null {
  const t = text.trimEnd();
  if (!t.startsWith('{') || !t.endsWith('}') || t === '{}') return null;
  return `${t.slice(0, -1)},"room":${JSON.stringify(room)}}`;
}

/** A relayed text back as the sender wrote it (the room name at its end taken off). */
export function withoutRoom(text: string, room: string): string {
  const tail = `,"room":${JSON.stringify(room)}}`;
  return text.endsWith(tail) ? `${text.slice(0, -tail.length)}}` : text;
}

/** Is this frame the socket's own (login, join, ping) rather than a room frame? */
export function isLineOwnFrame(text: string): boolean {
  if (text.length > OWN_FRAME_MAX) return false;
  try {
    const f = JSON.parse(text) as { type?: unknown } | null;
    return !f || typeof f !== 'object' || (typeof f.type === 'string' && LINE_OWN_TYPES.has(f.type));
  } catch { return true; }
}

/**
 * Which copy of a frame passes: the first over either way, and a repeat over
 * the same way; the copy over the other way within {@link HOUSE_ROOM_SEEN_MS}
 * is dropped (and its fingerprint used up).
 */
export class TwoWayDedupe {
  private readonly seen: Record<Way, Map<string, number>> = { server: new Map(), house: new Map() };

  constructor(private readonly now: () => number = Date.now) {}

  /** True when the frame passes. */
  pass(way: Way, text: string): boolean {
    const t = this.now();
    const other = this.seen[way === 'server' ? 'house' : 'server'];
    const key = frameFingerprint(text);
    const at = other.get(key);
    if (at !== undefined && t - at <= HOUSE_ROOM_SEEN_MS) {
      other.delete(key);
      return false;
    }
    const mine = this.seen[way];
    mine.delete(key);
    mine.set(key, t);
    for (const m of [mine, other]) {
      for (const [k, v] of m) {
        if (m.size <= HOUSE_ROOM_SEEN_MAX && t - v <= HOUSE_ROOM_SEEN_MS) break;
        m.delete(k);
      }
    }
    return true;
  }

  /**
   * 6093: forgets what came over `way` with this text — its next copy over the
   * other way passes as news. A leave of a participant who came back in since
   * is a new leave, not the copy of an old one that never came the other way.
   */
  forget(way: Way, text: string): void {
    this.seen[way].delete(frameFingerprint(text));
  }
}

interface Tap {
  deliver(text: string): void;
  /** 5530av: the node took this line into the room (again); 5530bh: `mlsEpoch` = the newest it knows (MLS room). */
  joined?(mlsEpoch: number | null): void;
  /** 5530bh: this device's own epoch, named at the join of the MLS room. */
  ownEpoch?(): Promise<number | null>;
}

interface Room {
  spaceId: string;
  taps: Set<Tap>;
}

const rooms = new Map<string, Room>();
let wired = false;

function joinOnLine(spaceId: string, room: string): void {
  const own = [...(rooms.get(room)?.taps ?? [])].find((t) => t.ownEpoch)?.ownEpoch;
  const join = (epoch: number | null) => {
    if (own && !rooms.has(room)) return; // left while the epoch was read
    sendTextOnHouseLine(spaceId, JSON.stringify({ type: 'room_join', room, ...(epoch !== null ? { mls_epoch: epoch } : {}) }));
  };
  if (own) void own().then(join, () => join(null));
  else join(null);
}

function wire(): void {
  if (wired) return;
  wired = true;
  onHouseLineOpen((spaceId) => {
    for (const [room, r] of rooms) if (r.spaceId === spaceId) joinOnLine(spaceId, room);
  });
  onHouseLineFrame((spaceId, frame: HouseLineFrame) => {
    const room = typeof frame.room === 'string' ? frame.room : null;
    if (!room) return;
    const r = rooms.get(room);
    if (!r || r.spaceId !== spaceId) return;
    if (typeof frame.type === 'string' && NODE_ROOM_ANSWERS.has(frame.type)) {
      if (frame.type === 'joined') for (const tap of r.taps) tap.joined?.(Number.isSafeInteger(frame.mls_epoch) ? frame.mls_epoch as number : null);
      if (frame.type === 'join_rejected') logDiag('connection', 'house-room:refused', `${room.split(':')[0]} ${shortId(spaceId)} ${String(frame.reason ?? '')}`);
      return;
    }
    // The frame went over the line as text; it is written again here exactly as
    // the node relays it (JSON.stringify keeps the order it was parsed in).
    const text = withoutRoom(JSON.stringify(frame), room);
    for (const tap of r.taps) tap.deliver(text);
  });
}

function addTap(spaceId: string, room: string, tap: Tap): () => void {
  wire();
  let r = rooms.get(room);
  if (!r) {
    r = { spaceId, taps: new Set([tap]) };
    rooms.set(room, r);
    joinOnLine(spaceId, room);
  }
  r.taps.add(tap);
  return () => {
    const cur = rooms.get(room);
    if (!cur?.taps.delete(tap) || cur.taps.size > 0) return;
    rooms.delete(room);
    sendTextOnHouseLine(spaceId, JSON.stringify({ type: 'room_leave', room }));
  };
}

/**
 * Puts the room `room` of house `spaceId` that `ws` sits in at our server on
 * the house's node line too. Call it after `ws.onmessage` is set (that handler
 * gets the node's frames too, and sees each frame once). Returns the untap;
 * the socket's close unties it by itself.
 *
 * 5530av: `onJoined` runs each time the NODE took the room's line in — also
 * when the house line comes back while the server's socket stood all along (a
 * lifted ban, a node restart): what was said meanwhile has to be asked for.
 */
export function tapHouseRoom(
  ws: WebSocket, spaceId: string, room: string,
  onJoined?: (mlsEpoch: number | null) => void,
  /** 5530bh: the MLS room names this device's epoch at the join, as at the server. */
  ownEpoch?: () => Promise<number | null>,
): () => void {
  const dedupe = new TwoWayDedupe();
  const handler = ws.onmessage;
  ws.onmessage = function (this: WebSocket, ev: MessageEvent) {
    // 5530cx: the server names the room in some frames too (the node's own MLS frames).
    if (typeof ev.data === 'string' && !dedupe.pass('server', withoutRoom(ev.data, room))) return;
    return handler?.call(this, ev);
  };
  const serverSend = ws.send.bind(ws);
  ws.send = ((data: Parameters<WebSocket['send']>[0]) => {
    serverSend(data);
    if (typeof data !== 'string' || isLineOwnFrame(data)) return;
    const tagged = withRoom(data, room);
    if (tagged) sendTextOnHouseLine(spaceId, tagged);
  }) as WebSocket['send'];
  const untap = addTap(spaceId, room, {
    ownEpoch,
    joined: (mlsEpoch) => {
      if (ws.readyState !== WebSocket.OPEN) return; // its own join asks
      try { onJoined?.(mlsEpoch); } catch (err) { console.warn('[house-rooms] join handler failed', err); }
    },
    deliver: (text) => {
      if (ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CLOSED) return;
      if (!dedupe.pass('house', text)) return;
      try { handler?.call(ws, new MessageEvent('message', { data: text })); } catch (err) { console.warn('[house-rooms] handler failed', err); }
    },
  });
  let done = false;
  const end = () => { if (done) return; done = true; untap(); };
  ws.addEventListener('close', end);
  return end;
}

/**
 * 5530av: the `wakeOn` of a room's persistent line (`persistent-socket.ts`) —
 * the usual events, and the house's node taking this device in. After a lifted
 * ban the room's line else sits out its grown wait while the house line stands.
 */
export function wakeWithHouseLine(spaceId: string): (onOnline: () => void, onVisible: () => void) => () => void {
  return (onOnline, onVisible) => {
    const usual = defaultWakeOn(onOnline, onVisible);
    const house = onHouseLineOpen((id) => { if (id === spaceId) onOnline(); });
    return () => { usual(); house(); };
  };
}

/** A room frame without a listening socket (written as `text`) also over the house line; false when the line is not open. */
export function sendToHouseRoom(spaceId: string, room: string, text: string): boolean {
  const tagged = withRoom(text, room);
  return !!tagged && sendTextOnHouseLine(spaceId, tagged);
}

/** For the diagnosis and tests: the rooms held on house lines. */
export function houseRoomsHeld(): string[] {
  return [...rooms.keys()];
}
