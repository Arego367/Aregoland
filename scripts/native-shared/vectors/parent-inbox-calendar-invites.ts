/**
 * Parent inbox vectors, part 6 (cover 4456, piece 4456ae): an appointment
 * invitation for a child under 12 in `parent-inbox.ts` (card 2 2.5; 4175,
 * Q517), written by the web app's own code before it ran on the core:
 *
 *   * the guardian's inbox of such invitations: read only as entries with a
 *     text child and appointment id; adding (the ids and the digest and the
 *     day must hold, else nothing; the same version stays as it is, a changed
 *     version replaces the card; the title capped at 120, the place at 120,
 *     the other fields at their bounds, a custom duration at most 31 days;
 *     the caps), marking answered, removing, the organizer's withdrawal;
 *   * the child's ask (the place and then the title give way when the
 *     envelope is too small — the day, the time and who invites never do;
 *     `false` where nothing fits or the tier says none) and the withdrawal's
 *     notice;
 *   * the sweep over the inboxes with broken calendar entries (they drop out).
 *
 * After every step: the answer or the error, the drawn ids, the tier, the
 * inboxes, the relay queue as payloads and every payload written to it during
 * the step. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_parent_inbox_calendar_invites.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 13, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('parent-inbox-calendar-invites-vectors-4456ae');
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
  let seed = 19;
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
    const KEYS = { inbox: 'aregoland_parent_calendar_invite_inbox', creates: 'aregoland_parent_group_create_inbox', contacts: 'aregoland_parent_inbox', spaces: 'aregoland_parent_space_join_inbox', groups: 'aregoland_parent_group_join_inbox', outbox: 'aregoland_pending_guardian_deliveries' } as const;
    const RELAYS = 'aregoland_pending_guardian_relays';

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const add = (label: string, child: string, msg: Record<string, unknown>) => st({ op: 'add', label, child, msg: JSON.stringify(msg) }, () => I.addPendingChildCalendarInviteRequest(child, msg));
    const load = (label: string) => st({ op: 'load', label }, () => I.loadPendingChildCalendarInviteRequests());
    const mark = (label: string, id: string, at?: number) => st({ op: 'mark', label, id, at: at ?? null }, () => { I.markPendingChildCalendarInviteRequestAnswered(id, at); return null; });
    const remove = (label: string, id: string) => st({ op: 'remove', label, id }, () => { I.removePendingChildCalendarInviteRequest(id); return null; });
    const ask = (label: string, inv: Record<string, unknown>) => st({ op: 'ask', label, inv: JSON.stringify(inv) }, () => I.requestCalendarInviteApproval(inv as never));
    const D = 'cd'.repeat(32);
    const msg = (ev: string, extra: Record<string, unknown> = {}) => ({ event_id: ev, inviter_id: 'ORG', inviter_name: 'Trainer', invite_digest: D, date: '2026-11-20', title: `Termin ${ev}`, ...extra });

    // ── The guardian's inbox ──
    load('empty');
    add('an invitation', 'K1', msg('E1', { start_time: '17:30', duration: '1h', address: 'Halle', group_name: 'Fussball' }));
    clock(1000);
    add('the same version again', 'K1', msg('E1', { title: 'anders' }));
    add('a changed version', 'K1', msg('E1', { invite_digest: 'ef'.repeat(32), title: 'neu' }));
    add('long fields', 'K1', msg('E2', { title: 't'.repeat(200), address: 'a'.repeat(200), group_name: 'g'.repeat(300), inviter_name: 'n'.repeat(100), start_time: '17:30:00', duration: 'd'.repeat(30), end_date: '2026-11-21T00:00', event_id: 'e'.repeat(100), inviter_id: 'i'.repeat(100) }));
    for (const [label, m] of [['minutes as text', { custom_duration_minutes: '90' }], ['minutes too many', { custom_duration_minutes: 99999999 }], ['minutes zero', { custom_duration_minutes: 0 }], ['minutes a list', { custom_duration_minutes: [45] }], ['minutes null', { custom_duration_minutes: null }], ['minutes a fraction', { custom_duration_minutes: 2.5 }], ['empty optionals', { start_time: '', address: '', group_name: '' }], ['optionals that are no text', { start_time: 9, address: true, inviter_name: 7, title: 5 }]] as const) add(label, 'K1', msg(`M-${label}`, m as Record<string, unknown>));
    for (const [label, child, m] of [['no child', '', msg('X1')], ['no appointment', 'K1', msg('')], ['no inviter', 'K1', msg('X2', { inviter_id: '' })], ['a digest in capitals', 'K1', msg('X3', { invite_digest: 'CD'.repeat(32) })], ['a day that is no day', 'K1', msg('X4', { date: '20.11.2026' })], ['a day with a time', 'K1', msg('X5', { date: '2026-11-20T10:00' })]] as const) add(label, child as string, m as Record<string, unknown>);
    add('another child', 'K2', msg('E1'));
    load('the inbox');
    st({ op: 'markFirst', label: 'mark E1', child: 'K1', event: 'E1' }, () => { const r = I.loadPendingChildCalendarInviteRequests().find((x) => x.childId === 'K1' && x.eventId === 'E1'); if (r) I.markPendingChildCalendarInviteRequestAnswered(r.id, 1_794_600_000_000); return r ? r.id : null; });
    add('E1 again, same version, answered', 'K1', msg('E1', { invite_digest: 'ef'.repeat(32) }));
    st({ op: 'withdraw', label: 'the organizer withdraws E2', child: 'K1', event: 'e'.repeat(64) }, () => { I.withdrawPendingChildCalendarInviteRequest('K1', 'e'.repeat(64)); return null; });
    st({ op: 'withdraw', label: 'an unknown withdrawal', child: 'K1', event: 'nope' }, () => { I.withdrawPendingChildCalendarInviteRequest('K1', 'nope'); return null; });
    mark('mark unknown', 'nope');
    remove('remove unknown', 'nope');
    load('after');
    raw(KEYS.inbox, JSON.stringify([null, 'x', { childId: 'K1' }, { childId: 'K1', eventId: 5 }, { id: 'ok', childId: 'K1', eventId: 'E9', inviteDigest: D, answeredAt: 5 }]));
    load('broken entries are not read');
    st({ op: 'sweep', label: 'the sweep over broken entries', devices: ['K1'] }, () => I.dropAnsweredChildRequests(['K1']));
    raw(KEYS.inbox, JSON.stringify([null, { id: 'ok', childId: 'K1', eventId: 'E9', inviteDigest: D }]));
    mark('mark over broken entries', 'ok', 7);
    raw(KEYS.inbox, JSON.stringify([null, { id: 'ok', childId: 'K1', eventId: 'E9', inviteDigest: D }]));
    remove('remove over broken entries', 'nope');
    raw(KEYS.inbox, JSON.stringify([null, { id: 'ok', childId: 'K1', eventId: 'E9', inviteDigest: D }]));
    st({ op: 'withdraw', label: 'withdraw over broken entries', child: 'K1', event: 'E9' }, () => { I.withdrawPendingChildCalendarInviteRequest('K1', 'E9'); return null; });
    raw(KEYS.inbox, JSON.stringify([null, { id: 'ok', childId: 'K1', eventId: 'E9', inviteDigest: D }]));
    add('add over broken entries', 'K1', msg('E10'));
    raw(KEYS.inbox, null);
    for (let i = 0; i < 53; i++) add(`flood ${i}`, 'K3', msg(`F${i}`));
    st({ op: 'count', label: 'how many are kept' }, () => I.loadPendingChildCalendarInviteRequests().length);

    // ── The child's side ──
    st({ op: 'account', label: 'a child of 6' }, () => { L.noteServerAccountState({ level: 6, isChild: true }); });
    const inv = (ev: string, extra: Record<string, unknown> = {}) => ({ eventId: ev, title: `Termin ${ev}`, date: '2026-11-20', organizerDeviceId: 'ORG', organizerName: 'Trainer', digest: D, ...extra });
    ask('an ask', inv('A1', { startTime: '17:30', duration: '1h', customDurationMinutes: 90, endDate: '2026-11-21', address: 'Halle', groupName: 'Fussball' }));
    ask('long fields', inv('A2', { title: 't'.repeat(300), address: 'a'.repeat(300), groupName: 'g'.repeat(300), organizerName: 'n'.repeat(100), startTime: '17:30:00', duration: 'd'.repeat(30), endDate: '2026-11-21T00', eventId: 'e'.repeat(100) }));
    ask('the place gives way', inv('A3', { title: 'ü'.repeat(120), address: 'ü'.repeat(120), groupName: 'ü'.repeat(200), organizerName: 'ü'.repeat(80) }));
    ask('the title gives way too', inv('A4', { title: 'ü'.repeat(120), groupName: 'ü'.repeat(200), organizerName: 'ü'.repeat(80), duration: 'ü'.repeat(16), organizerDeviceId: 'o'.repeat(64), digest: 'z'.repeat(150) }));
    ask('nothing fits', inv('A5', { digest: 'z'.repeat(3000) }));
    ask('empty optionals', inv('A6', { startTime: '', address: '', groupName: '', customDurationMinutes: 0 }));
    st({ op: 'withdrawal', label: 'the withdrawal', id: 'A1' }, () => I.sendCalendarInviteWithdrawal('A1'));
    st({ op: 'withdrawal', label: 'a long withdrawal', id: 'w'.repeat(100) }, () => I.sendCalendarInviteWithdrawal('w'.repeat(100)));
    st({ op: 'account', label: 'a child of 12' }, () => { L.noteServerAccountState({ level: 12, isChild: true }); });
    ask('at tier none', inv('A7'));
    st({ op: 'withdrawal', label: 'a withdrawal at tier none', id: 'A7' }, () => I.sendCalendarInviteWithdrawal('A7'));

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
    return { about: 'an appointment invitation for a child under 12 (cover 4456, 4456ae)', steps: out };
  } finally {
    Math.random = realRandom;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; relays: unknown[] }>;
  if (!steps.some((s) => s.op === 'add' && s.ret)) problems.push('parent-inbox-calendar-invites: no invitation was added');
  if (!steps.some((s) => s.op === 'ask' && s.ret === true) || !steps.some((s) => s.op === 'ask' && s.ret === false)) problems.push('parent-inbox-calendar-invites: the ask never both went and failed');
  return problems;
}
