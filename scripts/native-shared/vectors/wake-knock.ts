/**
 * Who is woken and how, part 1 (4454f, card 0 part `delivery`): written by the
 * web's own `wake-target-chat.ts` and `pair-knock.ts` —
 *
 *   * the keys a wake-up about a chat is tagged with (`wakeKeysOfChat`): a
 *     group by its id (the three group id families, or the row's group flag)
 *     and its room, a 1:1 chat by its pair room and the pair rooms with the
 *     contact's devices, no peer without an own id;
 *   * which chat a tapped notice's tags name (`chatForWakeTags`): exactly one
 *     of this device's chats, else none;
 *   * the answer to a server knock (`answerPairKnock`): ignored (no device id,
 *     myself, blocked), refreshed (open, a chat, a contact), opened for the
 *     hold, held again, refused past the cap; and whether the hold's end
 *     leaves the room (not when it became a kept room meanwhile).
 *
 * Each step records the platform's readings the adapter hands the core (the
 * contact's device rooms, the tags of every key, the hidden flags, the
 * knock's facts) next to the web's result, the line's calls and the timers.
 * Since 4454f the rules are the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_wake_knock.rs`).
 */
import { installEnv } from './env';

const ME = 'a'.repeat(24);
const FREUND = 'b'.repeat(24);
const FREMD = 'c'.repeat(24);
const GESPERRT = 'd'.repeat(24);
const NONCE = 'Tk9OQ0UtMTIzNA';
const hex = (n: number) => n.toString(16).padStart(24, '0');
const pair = (x: string, y: string) => [x, y].sort().join(':');

type Row = Record<string, unknown>;
const ROW = (id: string, extra: Row = {}): Row => ({ id, name: id, avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 1, unreadCount: 0, ...extra });

/** wakeKeysOfChat cases: [row or null, id, me]. */
const KEY_CASES: Array<[Row | null, string, string]> = [
  [ROW('group-xyz', { isGroup: true, roomId: 'group-xyz' }), 'group-xyz', ME],
  [ROW('fg-old', { roomId: 'fg-old-room' }), 'fg-old', ME],
  [ROW('gb-bound'), 'gb-bound', ME],
  [ROW('xgroup-no', { isGroup: true, roomId: 'r-1' }), 'xgroup-no', ME],
  [ROW('flagged', { isGroup: 1, roomId: '' }), 'flagged', ME],
  [ROW(FREUND, { roomId: pair(ME, FREUND) }), FREUND, ME],
  [ROW(FREUND, { roomId: 'other:room' }), FREUND, ME],
  [ROW('alias', { roomId: pair(ME, FREMD), peerId: FREMD }), 'alias', ME],
  [ROW('nopeer', { roomId: 'np:room', peerId: '' }), 'nopeer', ME],
  [ROW('nullpeer', { roomId: 'nul:room', peerId: null }), 'nullpeer', ME],
  [ROW(FREUND, { roomId: pair(ME, FREUND) }), FREUND, ''],
  [null, FREMD, ME],
  [null, 'group-bare', ME],
  [null, '', ME],
];

/** chatForWakeTags cases: the keys whose tags the wake-up carries. */
const TAG_CASES: string[][] = [
  [pair(ME, FREMD)],
  ['group-xyz'],
  ['zzzz:yyyy'],
  [pair(ME, FREUND), 'group-xyz'],
  [],
  ['fg-old-room', 'fg-old'],
];

type Knock = { op: 'knock'; peer: unknown; me?: string } | { op: 'timers' } | { op: 'world'; open?: string[] } | { op: 'chat'; peer: string } | { op: 'flood'; n: number };

const KNOCKS: Knock[] = [
  { op: 'world' }, { op: 'knock', peer: FREMD }, { op: 'timers' },
  { op: 'world' }, { op: 'knock', peer: GESPERRT },
  { op: 'world', open: [pair(ME, FREMD)] }, { op: 'knock', peer: FREMD }, { op: 'timers' },
  { op: 'world' }, { op: 'knock', peer: FREUND }, { op: 'timers' },
  { op: 'world' }, { op: 'knock', peer: FREMD }, { op: 'chat', peer: FREMD }, { op: 'timers' },
  { op: 'world' }, { op: 'knock', peer: FREMD }, { op: 'knock', peer: FREMD }, { op: 'timers' },
  { op: 'world' }, { op: 'flood', n: 11 }, { op: 'timers' }, { op: 'knock', peer: hex(0x200) },
  { op: 'world' }, { op: 'knock', peer: ME }, { op: 'knock', peer: 42 }, { op: 'knock', peer: null }, { op: 'knock', peer: 'not-a-device' },
  { op: 'knock', peer: FREMD, me: '' }, { op: 'knock', peer: 'AC-12-34-56' }, { op: 'knock', peer: 'C'.repeat(24) }, { op: 'knock', peer: ` ${'e'.repeat(12)} ` },
  { op: 'timers' },
];

export async function build() {
  const env = installEnv('wake-knock-vectors-4454');
  const g = globalThis as Record<string, any>;
  const realSet = g.setTimeout;
  const realClear = g.clearTimeout;
  const timers = new Map<number, () => void>();
  let next = 1;
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const store = localStorage;
    const world = () => {
      store.clear();
      store.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, publicKey: 'x', displayName: 'Ich' }));
      store.setItem('aregoland_contacts', JSON.stringify([{ id: FREUND, name: 'Freund', categories: [], avatar: '', deviceId: FREUND }]));
      store.setItem('aregoland_blocked', JSON.stringify([GESPERRT]));
    };
    world();
    const wake = await import('../../../src/app/lib/wake-target-chat');
    const knock = await import('../../../src/app/lib/pair-knock');
    const N = (await import('../../../src/app/lib/delivery-rest-rules')).deliveryNumbers(); // 5987i: the core's numbers
    const chats = await import('../../../src/app/lib/chats');
    const { resolveCallTargets } = await import('../../../src/app/lib/call-targets');
    const { wakeChatTag } = await import('../../../src/app/lib/signal/wake-chat-tag');
    const { isHiddenConversation } = await import('../../../src/app/lib/identities/hidden-identities');
    const { isBlocked } = await import('../../../src/app/auth/contacts');
    const { isUnknownSender } = await import('../../../src/app/lib/menschen-unknown');
    const { isVouchedGroupCoMember } = await import('../../../src/app/lib/menschen-group-members');
    const { isProvenKinship } = await import('../../../src/app/lib/group-actor-proof');
    const { isDeviceId } = await import('../../../src/app/auth/crypto');

    // The contact's device rooms the platform names for a peer.
    const peerRooms = (me: string, peer: unknown) => (typeof peer === 'string' && me && peer ? resolveCallTargets(me, peer).map((t) => t.roomId) : null);

    // ── keys ──
    const keys = KEY_CASES.map(([row, id, me]) => {
      const peer = row ? (row.peerId ?? id) : id;
      return { row, id, me, peerRooms: peerRooms(me, peer), keys: wake.wakeKeysOfChat((row ?? undefined) as never, id, me) };
    });

    // ── tags ──
    world();
    const saved: Row[] = [ROW('anna', { roomId: pair(ME, FREUND), peerId: FREUND }), ROW('bert', { roomId: pair(ME, FREMD) }), ROW('group-xyz', { roomId: 'group-xyz', isGroup: true }), ROW('fg-old', { roomId: 'fg-old-room' })];
    for (const r of saved) chats.savePersistedChat(r as never);
    const rows = chats.loadPersistedChats();
    const tagOf: Record<string, string> = {};
    const rowFacts = [];
    for (const r of rows) {
      const peer = (r as Row).peerId ?? r.id;
      const rooms = peerRooms(ME, peer);
      const ks = wake.wakeKeysOfChat(r, r.id, ME);
      for (const k of ks) tagOf[k] = await wakeChatTag(NONCE, k);
      rowFacts.push({ id: r.id, row: { isGroup: r.isGroup, roomId: r.roomId, peerId: (r as Row).peerId }, peerRooms: rooms, hidden: isHiddenConversation(r) });
    }
    const tagSteps = [];
    for (const want of TAG_CASES) {
      for (const k of want) tagOf[k] ??= await wakeChatTag(NONCE, k);
      const hit = await wake.chatForWakeTags(NONCE, want.map((k) => tagOf[k]));
      tagSteps.push({ want, result: hit ? hit.id : null });
    }

    // ── knocks ──
    // Only the knock's own hold timers are held here; any other module's timer runs as it would.
    g.setTimeout = (fn: () => void, ms?: number) => {
      if (!String(new Error().stack).includes('scheduleClose')) return realSet(fn, ms);
      const id = next++; timers.set(id, fn); return id;
    };
    g.clearTimeout = (id: number) => { if (timers.has(id)) timers.delete(id); else realClear(id); };
    const knocked = new Set<string>();
    const facts = (me: string, peer: unknown) => {
      if (typeof peer !== 'string' || !isDeviceId(peer) || !me || peer === me) return null;
      const room = pair(me, peer);
      return {
        blocked: isBlocked(peer),
        chatRoom: chats.loadPersistedChats().some((c) => c.roomId === room),
        unknown: isUnknownSender(peer, me),
        vouched: isVouchedGroupCoMember(peer, { isMine: (id: string) => isProvenKinship(id, me), isKnown: (id: string) => !isUnknownSender(id, me) }),
      };
    };
    let conns = new Set<string>();
    let calls: string[][] = [];
    const line = {
      hasConnection: (r: string) => conns.has(r),
      ensureFreshConnection: (r: string) => { calls.push(['fresh', r]); conns.add(r); },
      connect: (r: string) => { calls.push(['connect', r]); conns.add(r); },
      disconnect: (r: string) => { calls.push(['disconnect', r]); conns.delete(r); },
    };
    const knockSteps = [];
    for (const k of KNOCKS) {
      calls = [];
      let result: unknown = null;
      let f: unknown = null;
      switch (k.op) {
        case 'world': world(); timers.clear(); knocked.clear(); knock.resetPairKnocksForTest(); conns = new Set(k.open ?? []); break;
        case 'chat': chats.savePersistedChat(ROW(k.peer, { name: 'Unbekannt', roomId: pair(ME, k.peer) }) as never); break;
        case 'knock': {
          const me = k.me ?? ME;
          f = facts(me, k.peer);
          if (f) knocked.add(k.peer as string);
          result = knock.answerPairKnock(line, me, k.peer);
          break;
        }
        case 'flood': {
          const out = [];
          const fs = [];
          for (let i = 1; i <= k.n; i++) { const p = hex(0x100 + i); knocked.add(p); fs.push(facts(ME, p)); out.push(knock.answerPairKnock(line, ME, p)); }
          result = out;
          f = fs;
          break;
        }
        case 'timers': {
          // The facts each close's keep-check reads at that moment, per knocked peer.
          f = Object.fromEntries([...knocked].map((p) => [p, facts(ME, p)]));
          const due = [...timers.entries()];
          timers.clear();
          for (const [, fn] of due) fn();
          result = due.length;
          break;
        }
      }
      knockSteps.push({ args: JSON.stringify(k), facts: f, result, calls, timers: timers.size, open: [...conns].sort() });
    }
    return { about: 'who is woken and how, part 1 (4454f, card 0 part `delivery`)', me: ME, nonce: NONCE, holdMs: N.pairKnockHoldMs, maxOpen: N.pairKnockMaxOpen, keys, rows: rowFacts, tagOf, tags: tagSteps, knocks: knockSteps };
  } finally {
    g.setTimeout = realSet;
    g.clearTimeout = realClear;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.tags.some((t) => t.result !== null)) bad.push('wake-knock: no tap ever found its chat');
  if (!doc.knocks.some((k) => k.result === 'opened')) bad.push('wake-knock: no knock ever opened a room');
  return bad;
}
