/**
 * Parent inbox vectors, part 5 (cover 4456, piece 4456ad): a child under 12
 * who wants to create a group, and the sweep of the answered cards, in
 * `parent-inbox.ts` (card 2 2.5; 1730o, 1979e, 2025, 2943 D13, 3382ao),
 * written by the web app's own code before it ran on the core:
 *
 *   * the guardian's inbox of such wishes: adding (a list of at most 30
 *     members, every one an object with an id — else nothing; ids capped at
 *     64, names at 40; one per child and wish, the newest wins; the caps; an
 *     answered wish whose yes still waits answers a repeat), reading, marking
 *     answered, removing, the child's withdrawal;
 *   * the child's side: the wish's payload (every member, never cut), whether
 *     it fits the envelope, the ask (`stored` only), the withdrawal's notice;
 *   * the sweep: every answered card of the five inboxes whose yes no longer
 *     waits in the delivery queue goes — nothing without the child's devices.
 *
 * After every step: the answer or the error, the drawn ids, the tier, the
 * inboxes, the relay queue as payloads and every payload written to it during
 * the step. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_parent_inbox_group_creates.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 13, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('parent-inbox-group-creates-vectors-4456ad');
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
  let seed = 17;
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
    const KEYS = { inbox: 'aregoland_parent_group_create_inbox', contacts: 'aregoland_parent_inbox', spaces: 'aregoland_parent_space_join_inbox', groups: 'aregoland_parent_group_join_inbox', calendar: 'aregoland_parent_calendar_invite_inbox', outbox: 'aregoland_pending_guardian_deliveries' } as const;
    const RELAYS = 'aregoland_pending_guardian_relays';

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const add = (label: string, req: Record<string, unknown>) => st({ op: 'add', label, req: JSON.stringify(req) }, () => I.addPendingChildGroupCreateRequest(req as never));
    const load = (label: string) => st({ op: 'load', label }, () => I.loadPendingChildGroupCreateRequests());
    const mark = (label: string, id: string, at?: number) => st({ op: 'mark', label, id, at: at ?? null }, () => { I.markPendingChildGroupCreateRequestAnswered(id, at); return null; });
    const remove = (label: string, id: string) => st({ op: 'remove', label, id }, () => { I.removePendingChildGroupCreateRequest(id); return null; });
    const ask = (label: string, req: Record<string, unknown>) => st({ op: 'ask', label, req: JSON.stringify(req) }, () => I.requestGroupCreateApproval(req as never));
    const mem = (n: number, name = (i: number) => `Kind ${i}`) => Array.from({ length: n }, (_, i) => ({ device_id: `M${i}`, display_name: name(i) }));
    const wish = (child: string, req: string, extra: Record<string, unknown> = {}) => ({ id: `${child}-${req}`, childId: child, requestId: req, groupName: `Gruppe ${req}`, members: mem(3), ...extra });

    // ── The guardian's inbox ──
    load('empty');
    add('a wish', wish('K1', 'R1'));
    clock(1000);
    add('long ids and names', wish('K1', 'R2', { members: mem(2, () => 'n'.repeat(90)).map((m) => ({ ...m, device_id: 'd'.repeat(90) })) }));
    add('thirty members', wish('K1', 'R3', { members: mem(30) }));
    add('thirty-one members', wish('K1', 'R4', { members: mem(31) }));
    add('members that are no list', wish('K1', 'R5', { members: { a: 1 } }));
    add('a member without an id', wish('K1', 'R6', { members: [...mem(2), { device_id: '', display_name: 'x' }] }));
    add('a member that is none', wish('K1', 'R7', { members: [...mem(2), null] }));
    add('an id that is no text', wish('K1', 'R8', { members: [{ device_id: 7, display_name: 8 }] }));
    add('no members', wish('K1', 'R9', { members: [] }));
    add('without an id or time', { childId: 'K2', requestId: 'R1', groupName: 5, members: mem(1) });
    add('the first again, newer', wish('K1', 'R1', { id: 'again', groupName: 'neu' }));
    load('the inbox');
    mark('mark R2', 'K1-R2', 1_794_600_000_000);
    mark('mark R2 again', 'K1-R2', 1_794_700_000_000);
    add('R2 again, its yes not held', wish('K1', 'R2', { id: 'r2b' }));
    raw(KEYS.outbox, JSON.stringify([{ childId: 'K1', key: 'groupcreate:R2', message: { t: 'x' } }]));
    mark('mark R2 anew', 'r2b');
    add('R2 again while its yes is held', wish('K1', 'R2', { id: 'r2c', groupName: 'anders' }));
    st({ op: 'withdraw', label: 'the child withdraws R3', child: 'K1', request: 'R3' }, () => { I.withdrawPendingChildGroupCreateRequest('K1', 'R3'); return null; });
    st({ op: 'withdraw', label: 'an unknown withdrawal', child: 'K1', request: 'nope' }, () => { I.withdrawPendingChildGroupCreateRequest('K1', 'nope'); return null; });
    st({ op: 'withdraw', label: 'the answered R2 withdrawn', child: 'K1', request: 'R2' }, () => { I.withdrawPendingChildGroupCreateRequest('K1', 'R2'); return null; });
    remove('remove the first', 'again');
    load('after');
    raw(KEYS.inbox, null);
    for (let i = 0; i < 53; i++) add(`flood ${i}`, wish('K3', `F${i}`));
    st({ op: 'count', label: 'how many are kept' }, () => I.loadPendingChildGroupCreateRequests().length);
    raw(KEYS.inbox, JSON.stringify([null]));
    add('over a wish that is none', wish('K1', 'N'));
    st({ op: 'withdraw', label: 'withdraw over a wish that is none', child: 'K1', request: 'N' }, () => { I.withdrawPendingChildGroupCreateRequest('K1', 'N'); return null; });
    raw(KEYS.inbox, 'kaputt');
    add('onto an inbox that does not read', wish('K1', 'N'));

    // ── The sweep ──
    const sweep = (label: string, devices: string[]) => st({ op: 'sweep', label, devices }, () => I.dropAnsweredChildRequests(devices));
    const card = (extra: Record<string, unknown>) => ({ id: 'c', childId: 'K1', requestedAt: 1, ...extra });
    raw(KEYS.contacts, JSON.stringify([card({ id: 'a1', fromDeviceId: 'A', answeredAt: 5, receivedAt: 1 }), card({ id: 'a2', fromDeviceId: 'B', answeredAt: 5, receivedAt: 1 }), card({ id: 'a3', fromDeviceId: 'C', receivedAt: 1 })]));
    raw(KEYS.spaces, JSON.stringify([card({ id: 's1', spaceId: 'H1', answeredAt: 5 }), card({ id: 's2', spaceId: 'H2' })]));
    raw(KEYS.groups, JSON.stringify([card({ id: 'g1', groupId: 'G1', answeredAt: 5 }), card({ id: 'g2', groupId: 'G2', answeredAt: 5, childId: 'K9' })]));
    raw(KEYS.inbox, JSON.stringify([card({ id: 'w1', requestId: 'R1', answeredAt: 5 }), card({ id: 'w2', requestId: 'R2', answeredAt: 5 })]));
    raw(KEYS.calendar, JSON.stringify([card({ id: 'e1', eventId: 'E1', answeredAt: 5 }), card({ id: 'e2', eventId: 'E2', answeredAt: 0 })]));
    raw(KEYS.outbox, JSON.stringify([{ childId: 'K1', key: 'contact:B', message: { t: 'x' } }, { childId: 'K1', key: 'groupcreate:R2', message: { t: 'x' } }, { childId: 'K9', key: 'groupjoin:G2', message: { t: 'x' } }]));
    sweep('without devices', []);
    sweep('for K1', ['K1']);
    sweep('again, nothing left to go', ['K1']);
    sweep('for K9 too', ['K1', 'K9']);
    raw(KEYS.contacts, JSON.stringify([null]));
    sweep('over a card that is none', ['K1']);
    raw(KEYS.contacts, null);

    // ── The child's side ──
    st({ op: 'account', label: 'a child of 6' }, () => { L.noteServerAccountState({ level: 6, isChild: true }); });
    const m2 = (n: number, len: number) => Array.from({ length: n }, (_, i) => ({ deviceId: `D${i}`, displayName: 'ü'.repeat(len) }));
    const req = (id: string, members: unknown, extra: Record<string, unknown> = {}) => ({ requestId: id, groupName: `Gruppe ${id}`, members, ...extra });
    const fits = (label: string, r: unknown) => st({ op: 'fits', label, req: JSON.stringify(r) }, () => I.groupCreateWishFits(r as never));
    fits('a small wish', req('W1', m2(3, 5)));
    fits('nineteen long names', req('W2', m2(19, 40)));
    fits('long fields', req('W3', [{ deviceId: 'd'.repeat(100), displayName: 'x'.repeat(100) }], { requestId: 'r'.repeat(100), groupName: 'n'.repeat(300) }));
    ask('an ask', req('W1', m2(3, 5)));
    ask('an ask that does not fit', req('W2', m2(19, 40)));
    ask('long fields', req('W3', [{ deviceId: 'd'.repeat(100), displayName: 'x'.repeat(100) }], { groupName: 'n'.repeat(300) }));
    st({ op: 'withdrawal', label: 'the withdrawal', id: 'W1' }, () => I.sendGroupCreateWithdrawal('W1'));
    st({ op: 'withdrawal', label: 'a long withdrawal', id: 'w'.repeat(100) }, () => I.sendGroupCreateWithdrawal('w'.repeat(100)));
    st({ op: 'account', label: 'a child of 12' }, () => { L.noteServerAccountState({ level: 12, isChild: true }); });
    ask('at tier none', req('W4', m2(1, 3)));
    st({ op: 'withdrawal', label: 'a withdrawal at tier none', id: 'W4' }, () => I.sendGroupCreateWithdrawal('W4'));

    const strings = (v: unknown, out: Set<string>) => {
      if (typeof v === 'string') { out.add(v); if (v.startsWith('{') || v.startsWith('[')) { try { strings(JSON.parse(v), out); } catch { /* text */ } } }
      else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
      else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
    };
    void strings;
    // The relay queue drops a wish that no longer lies on this device
    // (`relayObjectGone`) — so what was queued is read off every write of it.
    const queued: unknown[] = [];
    const realSet = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (k: string, v: string) => {
      if (k === RELAYS) { try { for (const i of JSON.parse(v) as Array<{ payload: unknown }>) if (!queued.some((q) => JSON.stringify(q) === JSON.stringify(i.payload))) queued.push(i.payload); } catch { /* not a list */ } }
      realSet(k, v);
    };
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
      out.push({ ...step, now, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)), stores, relays: relays(), queued: queued.splice(0) });
    }
    localStorage.clear();
    return { about: 'a child who wants to create a group, and the sweep (cover 4456, 4456ad)', steps: out };
  } finally {
    Math.random = realRandom;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; relays: unknown[] }>;
  if (!steps.some((s) => s.op === 'add' && s.ret)) problems.push('parent-inbox-group-creates: no wish was added');
  if (!steps.some((s) => s.op === 'sweep' && typeof s.ret === 'number' && s.ret > 0)) problems.push('parent-inbox-group-creates: the sweep never took a card');
  if (!steps.some((s) => s.op === 'ask' && s.ret === true) || !steps.some((s) => s.op === 'ask' && s.ret === false)) problems.push('parent-inbox-group-creates: the ask never both went and failed');
  return problems;
}
