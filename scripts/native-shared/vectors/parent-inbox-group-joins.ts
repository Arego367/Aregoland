/**
 * Parent inbox vectors, part 4 (cover 4456, piece 4456ac): a child under 12
 * invited into a group in `parent-inbox.ts` (card 2 2.5; 1730, 1979e, 2025,
 * 2943 D13, 2950e), written by the web app's own code before it ran on the
 * core:
 *
 *   * the guardian's inbox of such invitations: adding (one per child and
 *     group, the newest wins; at most 16 members by name, ids capped at 64 and
 *     names at 40, members without an id dropped; the member count never below
 *     the names; the roster digest only as 64 hex; at most 50 per child and
 *     300 in all; an answered invitation whose yes still waits answers a
 *     repeat), reading, marking answered, removing;
 *   * the child's ask: ids and names capped, the full member count, as many
 *     names as fit the envelope (names fall before the ask does), `false`
 *     where nothing fits and where the tier says none.
 *
 * After every step: the answer or the error, the drawn ids, the tier, and the
 * inbox and the relay queue as payloads. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_parent_inbox_group_joins.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 13, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('parent-inbox-group-joins-vectors-4456ac');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const realRandom = Math.random;
  let seed = 13;
  Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const I = await import('../../../src/app/lib/parent-inbox');
    const L = await import('../../../src/app/lib/child-lock');
    const T = await import('../../../src/app/lib/guardian-notify-tier');
    const S = await import('../../../src/app/lib/local-store');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'ME', displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {} }));
    const KEYS = { inbox: 'aregoland_parent_group_join_inbox', outbox: 'aregoland_pending_guardian_deliveries' } as const;
    const RELAYS = 'aregoland_pending_guardian_relays';

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const add = (label: string, req: Record<string, unknown>) => st({ op: 'add', label, req: JSON.stringify(req) }, () => I.addPendingChildGroupJoinRequest(req as never));
    const load = (label: string) => st({ op: 'load', label }, () => I.loadPendingChildGroupJoinRequests());
    const mark = (label: string, id: string, at?: number) => st({ op: 'mark', label, id, at: at ?? null }, () => { I.markPendingChildGroupJoinRequestAnswered(id, at); return null; });
    const remove = (label: string, id: string) => st({ op: 'remove', label, id }, () => { I.removePendingChildGroupJoinRequest(id); return null; });
    const ask = (label: string, req: Record<string, unknown>) => st({ op: 'ask', label, req: JSON.stringify(req) }, () => I.requestGroupJoinApproval(req as never));
    const D = 'ab'.repeat(32);
    const mem = (n: number, name = (i: number) => `Kind ${i}`) => Array.from({ length: n }, (_, i) => ({ device_id: `M${i}`, display_name: name(i) }));
    const inv = (child: string, group: string, extra: Record<string, unknown> = {}) => ({ id: `${child}-${group}`, childId: child, groupId: group, groupName: `Gruppe ${group}`, inviterId: 'INV', inviterName: 'Oma', members: mem(3), memberCount: 3, rosterDigest: D, ...extra });

    // ── The guardian's inbox ──
    load('empty');
    add('an invitation', inv('K1', 'G1'));
    clock(1000);
    add('many members, long names', inv('K1', 'G2', { members: [...mem(20, (i) => 'n'.repeat(50) + i), { device_id: '', display_name: 'leer' }, null, 'x', { device_id: 'i'.repeat(80) }], memberCount: 25 }));
    add('a count below the names', inv('K1', 'G3', { memberCount: 1 }));
    add('a count that is no number', inv('K1', 'G4', { memberCount: 'viele' }));
    add('a fractional count', inv('K1', 'G5', { memberCount: 7.5 }));
    add('members that are no list', inv('K1', 'G6', { members: { a: 1 } }));
    add('a digest in capitals', inv('K1', 'G7', { rosterDigest: 'AB'.repeat(32) }));
    add('a short digest', inv('K1', 'G8', { rosterDigest: 'ab' }));
    add('without an id or time', { childId: 'K2', groupId: 'G1', groupName: 5, inviterId: 'I', inviterName: 'x', members: [{ device_id: 7, display_name: 8 }], memberCount: 1 });
    add('the first again, newer', inv('K1', 'G1', { id: 'again', groupName: 'neu' }));
    load('the inbox');
    mark('mark G2', 'K1-G2', 1_794_600_000_000);
    mark('mark G2 again', 'K1-G2', 1_794_700_000_000);
    add('G2 again, its yes not held', inv('K1', 'G2', { id: 'g2b' }));
    raw(KEYS.outbox, JSON.stringify([{ childId: 'K1', key: 'groupjoin:G2', message: { t: 'x' } }]));
    mark('mark G2 anew', 'g2b');
    add('G2 again while its yes is held', inv('K1', 'G2', { id: 'g2c', groupName: 'anders' }));
    remove('remove the first', 'again');
    load('after');
    raw(KEYS.inbox, null);
    for (let i = 0; i < 53; i++) add(`flood ${i}`, inv('K3', `F${i}`));
    st({ op: 'count', label: 'how many are kept' }, () => I.loadPendingChildGroupJoinRequests().length);
    raw(KEYS.inbox, JSON.stringify([null]));
    add('over an invitation that is none', inv('K1', 'N'));
    raw(KEYS.inbox, 'kaputt');
    add('onto an inbox that does not read', inv('K1', 'N'));

    // ── The child's ask ──
    st({ op: 'account', label: 'a child of 6' }, () => { L.noteServerAccountState({ level: 6, isChild: true }); });
    const m2 = (n: number, len: number) => Array.from({ length: n }, (_, i) => ({ deviceId: `D${i}`, displayName: 'ü'.repeat(len) }));
    ask('an ask', { groupId: 'G1', groupName: 'Fussball', inviterId: 'INV', inviterName: 'Oma', members: m2(3, 5), rosterDigest: D });
    ask('long fields', { groupId: 'g'.repeat(100), groupName: 'n'.repeat(300), inviterId: 'i'.repeat(100), inviterName: 'o'.repeat(100), members: [{ deviceId: 'd'.repeat(100), displayName: 'x'.repeat(100) }], rosterDigest: D });
    ask('more members than names travel', { groupId: 'G2', groupName: 'x', inviterId: 'INV', inviterName: 'Oma', members: m2(30, 3), rosterDigest: D });
    ask('names that do not all fit', { groupId: 'G3', groupName: 'x', inviterId: 'INV', inviterName: 'Oma', members: m2(16, 40), rosterDigest: D });
    ask('nothing fits', { groupId: 'G4', groupName: 'x'.repeat(200), inviterId: 'INV', inviterName: 'o'.repeat(80), members: [], rosterDigest: 'z'.repeat(3000) });
    ask('a member without a name', { groupId: 'G5', groupName: 'x', inviterId: 'INV', inviterName: 'Oma', members: [{ deviceId: 'D' }], rosterDigest: D });
    st({ op: 'account', label: 'a child of 12' }, () => { L.noteServerAccountState({ level: 12, isChild: true }); });
    ask('at tier none', { groupId: 'G6', groupName: 'x', inviterId: 'INV', inviterName: 'Oma', members: m2(1, 3), rosterDigest: D });

    const strings = (v: unknown, out: Set<string>) => {
      if (typeof v === 'string') { out.add(v); if (v.startsWith('{') || v.startsWith('[')) { try { strings(JSON.parse(v), out); } catch { /* text */ } } }
      else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
      else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
    };
    void strings;
    const relays = () => S.readLocalList<Record<string, unknown>>(S.localKey(RELAYS, { travels: 'pot', pot: 'guardian_relay_pending' })).map((i) => ({ key: i.key, payload: i.payload }));
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      const before = seed;
      step.tier = T.guardianNotifyTier();
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      if (seed !== before && ret && typeof ret === 'object' && typeof (ret as { id?: unknown }).id === 'string') step.drawn = (ret as { id: string }).id;
      else if (seed !== before) step.drawn = 'drawn-and-dropped';
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)), stores, relays: relays() });
    }
    localStorage.clear();
    return { about: 'a child invited into a group (cover 4456, 4456ac)', steps: out };
  } finally {
    Math.random = realRandom;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; relays: unknown[] }>;
  if (!steps.some((s) => s.op === 'add' && s.ret)) problems.push('parent-inbox-group-joins: no invitation was added');
  if (!steps.some((s) => s.op === 'ask' && s.ret === true) || !steps.some((s) => s.op === 'ask' && s.ret === false)) problems.push('parent-inbox-group-joins: the ask never both went and failed');
  return problems;
}
