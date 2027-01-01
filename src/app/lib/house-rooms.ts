/**
 * 5530ac — A HOUSE'S ROOMS, OVER ITS NODE ALONE (card 6.73, plan 4724p/x piece 2b).
 *
 * A house's room traffic — a channel's posts, gossip, digests, backfills and
 * file chunks (`space-chat:<house>:<channel>`), the meta room's version
 * probes, sync requests and bundles (`space-meta:<house>`), the MLS room's
 * commits, welcomes and resync frames (`space-mls:<house>`) — goes over the
 * line to the house's own node (`house-line.ts`) and nowhere else. Until
 * 5530ac it went over our server too, and each frame came twice (5642a).
 *
 *  - {@link openHouseRoom} gives a room to whoever used to open a WebSocket to
 *    our server for it: the same events and `send`, so `persistent-socket.ts`
 *    keeps it standing like every other line. It opens when the house's line
 *    is open and ends with it; the line has proven who this device is, so
 *    there is no login here. Its `join` becomes the node's `room_join`, a ping
 *    is answered here (the house line has its own beat), everything else goes
 *    into the room, with the room named at its end.
 *  - {@link publishToHouseRoom} sends one frame and waits until the node says
 *    that it took it (the MLS publisher).
 *  - {@link sendToHouseRoom} sends one frame and waits for nothing.
 *
 * NO OTHER WAY: a house whose line is not open has no room, and says so the
 * way a dead line always did (`spaces.channelLineDown`). Nothing falls back to
 * our server. What a frame says is not read here.
 *
 * What it keeps: which rooms are open, in memory.
 */
import { logDiag, shortId } from '@/app/lib/diagnostics';
import {
  houseLineBuffered, memberLineOpen, onHouseLineClose, onHouseLineFrame, onHouseLineOpen, sendTextOnHouseLine, type HouseLineFrame,
} from '@/app/lib/house-line';
import { defaultWakeOn } from '@/app/lib/persistent-socket';

/** How long a frame's fingerprint waits for the copy over the other way. */
export const HOUSE_ROOM_SEEN_MS = 2 * 60_000;
/** Fingerprints kept per room and way, at most. */
export const HOUSE_ROOM_SEEN_MAX = 2048;
/** A frame this short is read to know whether it is the line's own; a longer one never is. */
const OWN_FRAME_MAX = 16 * 1024;
/** The socket's own frames — they never go into a room. */
const LINE_OWN_TYPES = new Set(['auth', 'auth_challenge_request', 'join', 'leave', 'ping', 'pong']);
/** A room asked for while the house's line is away ends after this long (below the reconnect plan's stable time: it has not worked). */
export const HOUSE_ROOM_LINE_WAIT_MS = 6_000;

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

/** The frame, when it is the socket's own (login, join, ping) rather than a room frame; null for a room frame. */
function ownFrame(text: string): { type?: unknown; mls_epoch?: unknown } | null {
  if (text.length > OWN_FRAME_MAX) return null;
  try {
    const f = JSON.parse(text) as { type?: unknown } | null;
    return !f || typeof f !== 'object' || (typeof f.type === 'string' && LINE_OWN_TYPES.has(f.type)) ? f ?? {} : null;
  } catch { return {}; }
}

/**
 * For the house kinds that still go both ways (sync, node frames, calls; they follow in 5530ac).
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

/** room → the sockets open in it on this device. */
const rooms = new Map<string, Set<HouseRoomSocket>>();
let wired = false;

function wire(): void {
  if (wired) return;
  wired = true;
  const each = (spaceId: string, fn: (s: HouseRoomSocket) => void) => {
    for (const set of [...rooms.values()]) for (const s of [...set]) if (s.spaceId === spaceId) fn(s);
  };
  onHouseLineOpen((spaceId) => each(spaceId, (s) => s.lineOpen()));
  onHouseLineClose((spaceId) => each(spaceId, (s) => s.lineClosed()));
  onHouseLineFrame((spaceId, frame: HouseLineFrame) => {
    const room = typeof frame.room === 'string' ? frame.room : null;
    if (!room) {
      // A node before 5530ac does not say in which room a posting block stopped the frame.
      if (frame.type === 'soft_block_blocked') each(spaceId, (s) => s.deliver(JSON.stringify(frame)));
      return;
    }
    const set = rooms.get(room);
    if (!set) return;
    // The frame went over the line as text; it is written again here exactly as
    // the node relays it (JSON.stringify keeps the order it was parsed in).
    const text = withoutRoom(JSON.stringify(frame), room);
    for (const s of [...set]) {
      if (s.spaceId !== spaceId) continue;
      if (frame.type === 'joined' && !s.takeJoined()) continue;
      if (frame.type === 'join_rejected') s.takeJoined();
      if (frame.type === 'join_rejected') logDiag('connection', 'house-room:refused', `${room.split(':')[0]} ${shortId(spaceId)} ${String(frame.reason ?? '')}`);
      s.deliver(text);
    }
  });
}

/** One room on the house's line, with the face of a WebSocket (see head). */
class HouseRoomSocket extends EventTarget {
  readyState: number = WebSocket.CONNECTING;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  private waiting: ReturnType<typeof setTimeout> | null;
  private joinAsked = 0;
  private everJoined = false;

  constructor(readonly spaceId: string, readonly room: string) {
    super();
    wire();
    const set = rooms.get(room) ?? new Set();
    rooms.set(room, set.add(this));
    this.waiting = setTimeout(() => this.end(4801, 'house line away'), HOUSE_ROOM_LINE_WAIT_MS);
    // After the caller has hung its handlers on, as with a real socket.
    if (memberLineOpen(spaceId)) setTimeout(() => { if (memberLineOpen(spaceId)) this.lineOpen(); }, 0);
  }

  get bufferedAmount(): number { return this.readyState === WebSocket.OPEN ? houseLineBuffered(this.spaceId) : 0; }

  /** The `on…` handler runs first, then the listeners — also for an event somebody else dispatches (persistent-socket.ts). */
  override dispatchEvent(ev: Event): boolean {
    const own = (this as unknown as Record<string, ((ev: Event) => void) | null>)[`on${ev.type}`];
    try { own?.call(this, ev); } catch (err) { console.warn('[house-rooms] handler failed', err); }
    return super.dispatchEvent(ev);
  }

  lineOpen(): void {
    if (this.readyState !== WebSocket.CONNECTING) return;
    if (this.waiting) { clearTimeout(this.waiting); this.waiting = null; }
    this.readyState = WebSocket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  lineClosed(): void {
    if (this.readyState === WebSocket.OPEN) this.end(4802, 'house line closed');
  }

  /** The node's `joined` answers one join; the others in this room did not ask. */
  takeJoined(): boolean {
    if (this.joinAsked === 0) return false;
    this.joinAsked -= 1;
    return true;
  }

  deliver(text: string): void {
    if (this.readyState === WebSocket.OPEN) this.dispatchEvent(new MessageEvent('message', { data: text }));
  }

  send(text: string): void {
    if (this.readyState === WebSocket.CONNECTING) throw new DOMException('the house line is not open yet', 'InvalidStateError');
    if (this.readyState !== WebSocket.OPEN) return;
    const own = ownFrame(text);
    if (own === null) {
      if (this.everJoined) sendToHouseRoom(this.spaceId, this.room, text);
      else console.warn('[house-rooms] frame before the join dropped', this.room.split(':')[0]);
    } else if (own.type === 'ping') {
      setTimeout(() => this.deliver('{"type":"pong"}'), 0);
    } else if (own.type === 'join') {
      this.joinAsked += 1;
      this.everJoined = true;
      const epoch = Number.isSafeInteger(own.mls_epoch) ? { mls_epoch: own.mls_epoch } : {};
      sendTextOnHouseLine(this.spaceId, JSON.stringify({ type: 'room_join', room: this.room, ...epoch }));
    }
  }

  close(): void { this.end(1000, ''); }

  private end(code: number, reason: string): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    if (this.waiting) { clearTimeout(this.waiting); this.waiting = null; }
    const set = rooms.get(this.room);
    set?.delete(this);
    if (set?.size === 0) {
      rooms.delete(this.room);
      if (this.everJoined) sendTextOnHouseLine(this.spaceId, JSON.stringify({ type: 'room_leave', room: this.room }));
    }
    // Later, as with a real socket: whoever closes it is done first.
    setTimeout(() => this.dispatchEvent(new CloseEvent('close', { code, reason })), 0);
  }
}

/**
 * Opens the room `room` of house `spaceId` on the line to the house's node.
 * What comes back behaves like a WebSocket: `open` once the line is there,
 * then the caller sends `{type:'join'}` and gets `joined` or `join_rejected`;
 * `close` when the line ends or did not come within {@link HOUSE_ROOM_LINE_WAIT_MS}.
 */
export function openHouseRoom(spaceId: string, room: string): WebSocket {
  return new HouseRoomSocket(spaceId, room) as unknown as WebSocket;
}

/**
 * Sends one frame into the room — no join needed, the node asks the sender's
 * right at every frame — and resolves once the node took it (`relay_accepted`,
 * 2298). Rejects when the line does not come, ends first, or nothing is
 * answered within `answerMs`.
 */
export function publishToHouseRoom(spaceId: string, room: string, frame: object, answerMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const ack = crypto.randomUUID();
    const offs: (() => void)[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const end = (err?: Error) => {
      if (timer) clearTimeout(timer);
      for (const off of offs.splice(0)) off();
      if (err) reject(err); else resolve();
    };
    const go = () => {
      if (timer) clearTimeout(timer);
      offs.push(onHouseLineFrame((id, f) => { if (id === spaceId && f.type === 'relay_accepted' && f.ack === ack) end(); }));
      offs.push(onHouseLineClose((id) => { if (id === spaceId) end(new Error('house room: the line ended — not sent')); }));
      timer = setTimeout(() => end(new Error('house room: no answer from the node — not sent')), answerMs);
      if (!sendToHouseRoom(spaceId, room, JSON.stringify({ ...frame, ack }))) end(new Error('house room: the line took nothing'));
    };
    if (memberLineOpen(spaceId)) { go(); return; }
    timer = setTimeout(() => end(new Error('house room: no line to the house server')), HOUSE_ROOM_LINE_WAIT_MS);
    offs.push(onHouseLineOpen((id) => { if (id === spaceId) { for (const off of offs.splice(0)) off(); go(); } }));
  });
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

/** A room frame (written as `text`) into the room over the house's line; false when the line is not open. */
export function sendToHouseRoom(spaceId: string, room: string, text: string): boolean {
  const tagged = withRoom(text, room);
  return !!tagged && sendTextOnHouseLine(spaceId, tagged);
}

/** For the diagnosis and tests: the rooms held on house lines. */
export function houseRoomsHeld(): string[] {
  return [...rooms.keys()];
}
