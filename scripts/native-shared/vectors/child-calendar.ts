/**
 * Child calendar vectors (cover 4456, piece 4456c): an appointment
 * invitation for a child under 12 held for the guardian's yes
 * (`calendar-guardian-hold.ts`, 4175) and the child's proposals to its
 * guardians (`calendar-proposals.ts`, 1083), written by the web app's own code
 * before they ran on the core:
 *
 *   * the digest the guardian's yes is bound to, over odd values too;
 *   * holding: a new one, the same again (no second question), a changed one
 *     (asks again), another inviter under the same id (refused), a past day,
 *     a day the app did not write (the platform's `Date.parse`), an end day,
 *     the caps of 30 and of 10 per inviter, no id, a question that does not
 *     get into the relay queue (nothing stays held); the held list from every
 *     shape, the stale ones left out; released; one asked by id;
 *   * the outbox and inbox from every shape, an entry added, a status set with
 *     and without a note, an inbox entry replaced and removed, what throws on a
 *     store that is no list;
 *   * the guardian's house list in the child settings from every shape, none
 *     from 12 on, set and taken away; the display filter by house.
 *
 * After every step: the answer, the web's own flag (`selfDetermined`) and the
 * stores. The time zone is Europe/Berlin (local time is not UTC); every
 * `Date.parse` answer the web gave is in `dateParse` for the replay. Built in
 * a process of its own (`isolated.ts`). The committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_child_calendar.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 10, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('child-calendar-vectors-4456c');
  const RealDate = Date;
  const realParse = RealDate.parse.bind(RealDate);
  const parsed = new Map<string, number | null>();
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
    static parse(s: string) {
      const ms = realParse(s);
      parsed.set(String(s), Number.isNaN(ms) ? null : ms);
      return ms;
    }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const H = await import('../../../src/app/lib/calendar-guardian-hold');
    const P = await import('../../../src/app/lib/calendar-proposals');
    const LK = await import('../../../src/app/lib/child-lock');
    const SN = await import('../../../src/app/lib/shareable-name');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const KEYS = {
      held: 'aregoland_calendar_invites_held',
      outbox: 'aregoland_calendar_proposals_outbox',
      inbox: 'aregoland_calendar_proposals_inbox',
      settings: 'aregoland_child_settings',
    } as const;
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const child = (guardians: string[], level: number) => {
      raw('aregoland_identity', JSON.stringify({ deviceId: 'KID-1', displayName: 'Mia', publicKeyJwk: {}, privateKeyJwk: {}, is_child: true, guardians, guardian_confirmed: true }));
      raw('aregoland_fsk', JSON.stringify({ level, method: 'parent' }));
    };

    // ── The digest ──
    const digest = (label: string, facts: Record<string, unknown>) => st({ op: 'digest', label, facts: JSON.stringify(facts) }, () => H.calendarInviteDigest(facts as never));
    digest('plain', { eventId: 'e1', title: 'Schwimmen', date: '2026-11-20', organizerDeviceId: 'ORG' });
    digest('every member', { eventId: 'e1', title: 'Schwimmen', date: '2026-11-20', startTime: '10:00', duration: 'custom', customDurationMinutes: 90, endDate: '2026-11-21', address: 'Bad', organizerDeviceId: 'ORG' });
    digest('odd values', { eventId: 5, title: null, date: ['a'], startTime: 0, duration: false, customDurationMinutes: null, address: { a: 1 }, organizerDeviceId: 'ORG' });
    digest('umlauts and emoji', { eventId: 'e2', title: 'Übung 😀', date: '2026-11-20', organizerDeviceId: 'ÖRG' });

    // ── Holding ──
    const facts = (eventId: string, extra: Record<string, unknown> = {}, org = 'ORG') => ({ eventId, title: 'Schwimmen', date: '2026-11-20', startTime: '10:00', duration: '1h', address: 'Bad', organizerDeviceId: org, ...extra });
    const hold = (label: string, f: Record<string, unknown>, name: unknown = 'Mia') => st({ op: 'hold', label, facts: JSON.stringify(f), name }, () => H.holdCalendarInviteForGuardian({ facts: f as never, organizerName: name, record: { invite: { eventId: f.eventId, title: f.title } } }, now));
    child(['G1'], 6);
    hold('a new one', facts('e1'));
    hold('the same again', facts('e1'));
    hold('changed by its organizer', facts('e1', { title: 'Schwimmen (neu)' }));
    hold('another inviter under the same id', facts('e1', {}, 'EVIL'));
    hold('no id', facts(''));
    hold('no organizer', facts('e9', {}, ''));
    hold('a past day', facts('e2', { date: '2026-11-07' }));
    hold('yesterday is not stale yet', facts('e3', { date: '2026-11-09' }));
    hold('a past day with a future end', facts('e4', { date: '2026-10-01', endDate: '2026-11-12' }));
    hold('a day in another form', facts('e5', { date: '11/20/2026' }));
    hold('a day that does not read', facts('e6', { date: 'bald' }));
    hold('a day that is a number', facts('e7', { date: 20261120 }));
    hold('a name that is an object', facts('e8'), { first: 'Mia', last: 'X' });
    st({ op: 'hold', label: '12 from one inviter (10 kept)' }, () => { const r: boolean[] = []; for (let i = 0; i < 12; i++) r.push(H.holdCalendarInviteForGuardian({ facts: facts(`s${i}`, {}, 'MANY') as never, organizerName: 'Viel', record: {} }, now)); return r; });
    st({ op: 'hold', label: '30 in all' }, () => { const r: boolean[] = []; for (let i = 0; i < 25; i++) r.push(H.holdCalendarInviteForGuardian({ facts: facts(`t${i}`, {}, `O${i}`) as never, organizerName: 'x', record: {} }, now)); return r; });
    st({ op: 'held', label: 'the list' }, () => H.loadHeldCalendarInvites(now).map((h) => h.eventId));
    st({ op: 'heldOne', label: 'by id', event: 'e1' }, () => H.heldCalendarInvite('e1')?.digest ?? null);
    st({ op: 'heldOne', label: 'unknown', event: 'nope' }, () => H.heldCalendarInvite('nope'));
    st({ op: 'release', label: 'one goes', event: 'e1' }, () => H.releaseHeldCalendarInvite('e1'));
    st({ op: 'release', label: 'unknown', event: 'nope' }, () => H.releaseHeldCalendarInvite('nope'));
    clock(3 * 86_400_000);
    st({ op: 'held', label: 'three days on: the 20th still waits' }, () => H.loadHeldCalendarInvites(now).length);
    clock(9 * 86_400_000);
    st({ op: 'held', label: 'twelve days on: all stale' }, () => H.loadHeldCalendarInvites(now).length);
    st({ op: 'release', label: 'release on a stale list writes it away', event: 'nope' }, () => H.releaseHeldCalendarInvite('nope'));
    // The held list from every shape.
    for (const shape of [null, '', 'kaputt', '{}', '5', JSON.stringify([null, 5, { eventId: 'x' }, { eventId: 'x', digest: 7 }, { eventId: 'k', digest: 'd', date: '2026-12-01', extra: [1] }, { eventId: 'm', digest: 'd', date: 0, endDate: '2026-12-02' }])]) {
      raw(KEYS.held, shape);
      st({ op: 'held', label: `shape ${String(shape).slice(0, 12)}` }, () => H.loadHeldCalendarInvites(now).map((h) => h.eventId));
    }
    raw(KEYS.held, null);
    // A question that does not get into the relay queue (the store refuses it): nothing stays held.
    const R = await import('../../../src/app/lib/guardian-relay-outbox');
    const ls = localStorage as unknown as { setItem: (k: string, v: string) => void };
    const realSet = ls.setItem.bind(localStorage);
    const refusing = (run: () => unknown) => () => {
      ls.setItem = (k: string, v: string) => { if (k === R.GUARDIAN_RELAY_STORE_KEY) throw new Error('QuotaExceededError'); realSet(k, v); };
      try { return run(); } finally { ls.setItem = realSet; }
    };
    const holdRefused = (label: string, f: Record<string, unknown>) => st({ op: 'hold', label, facts: JSON.stringify(f), name: 'Mia', relayRefused: true }, refusing(() => H.holdCalendarInviteForGuardian({ facts: f as never, organizerName: 'Mia', record: { invite: { eventId: f.eventId, title: f.title } } }, now)));
    raw(KEYS.held, null);
    holdRefused('the relay refuses: nothing stays held', facts('n1', { date: '2026-12-20' }));
    raw(KEYS.held, JSON.stringify([{ ...facts('n2', { date: '2026-12-20' }), organizerName: 'Mia', record: {}, digest: 'old', heldAt: 1 }, { ...facts('n3', { date: '2026-12-20' }), organizerName: 'Mia', record: {}, digest: 'd3', heldAt: 1 }]));
    holdRefused('the relay refuses a changed one: the old one is put back', facts('n2', { date: '2026-12-20' }));
    raw(KEYS.held, null);

    // ── Proposals ──
    const proposal = (id: string, extra: Record<string, unknown> = {}) => ({ proposalId: id, proposalGroupId: 'grp', childDeviceId: 'KID-1', parentDeviceId: 'G1', title: 'Kino', date: '2026-11-21', startTime: '15:00', duration: '2h', createdAt: '2026-11-10T09:00:00.000Z', ...extra });
    for (const shape of [null, '', 'kaputt', 'null', '{}', JSON.stringify([proposal('p0')])]) {
      raw(KEYS.outbox, shape);
      st({ op: 'outbox', label: `outbox shape ${String(shape).slice(0, 10)}` }, () => P.loadOutbox());
      raw(KEYS.inbox, shape);
      st({ op: 'inbox', label: `inbox shape ${String(shape).slice(0, 10)}` }, () => P.loadInbox());
    }
    raw(KEYS.outbox, null);
    raw(KEYS.inbox, null);
    st({ op: 'addOutbox', label: 'a first proposal', proposal: JSON.stringify(proposal('p1')) }, () => P.addOutboxEntry(proposal('p1') as never));
    st({ op: 'addOutbox', label: 'a second with a note', proposal: JSON.stringify(proposal('p2', { note: 'bitte' })) }, () => P.addOutboxEntry(proposal('p2', { note: 'bitte' }) as never));
    clock(60_000);
    st({ op: 'setStatus', label: 'approved', id: 'p1', status: 'approved' }, () => P.setOutboxStatus('p1', 'approved'));
    st({ op: 'setStatus', label: 'declined with a note', id: 'p2', status: 'declined', note: 'nein' }, () => P.setOutboxStatus('p2', 'declined', 'nein'));
    st({ op: 'setStatus', label: 'declined again, no note: the note goes', id: 'p2', status: 'declined' }, () => P.setOutboxStatus('p2', 'declined'));
    st({ op: 'setStatus', label: 'unknown', id: 'nope', status: 'approved' }, () => P.setOutboxStatus('nope', 'approved'));
    st({ op: 'saveOutbox', label: 'saved as given', items: JSON.stringify([{ proposalId: 'z', status: 'pending', odd: [1, { b: 2 }] }]) }, () => P.saveOutbox([{ proposalId: 'z', status: 'pending', odd: [1, { b: 2 }] }] as never));
    for (const shape of ['{}', 'null', '"x"', JSON.stringify([null, { proposalId: 'q' }])]) {
      raw(KEYS.outbox, shape);
      st({ op: 'addOutbox', label: `add on ${shape.slice(0, 10)}`, proposal: JSON.stringify(proposal('p3')) }, () => P.addOutboxEntry(proposal('p3') as never));
      raw(KEYS.outbox, shape);
      st({ op: 'setStatus', label: `status on ${shape.slice(0, 10)}`, id: 'q', status: 'approved' }, () => P.setOutboxStatus('q', 'approved'));
    }
    raw(KEYS.outbox, JSON.stringify([5, { proposalId: 'q', status: 'pending', declineNote: 'alt' }]));
    st({ op: 'setStatus', label: 'past a number', id: 'q', status: 'approved' }, () => P.setOutboxStatus('q', 'approved'));
    raw(KEYS.outbox, null);
    st({ op: 'addInbox', label: 'received', proposal: JSON.stringify(proposal('p1')) }, () => P.addInboxEntry(proposal('p1') as never));
    clock(60_000);
    st({ op: 'addInbox', label: 'the same again replaces it', proposal: JSON.stringify(proposal('p1', { title: 'Kino 2' })) }, () => P.addInboxEntry(proposal('p1', { title: 'Kino 2' }) as never));
    st({ op: 'addInbox', label: 'another', proposal: JSON.stringify(proposal('p2')) }, () => P.addInboxEntry(proposal('p2') as never));
    st({ op: 'addInbox', label: 'no id', proposal: JSON.stringify({ title: 'ohne' }) }, () => P.addInboxEntry({ title: 'ohne' } as never));
    st({ op: 'addInbox', label: 'no id again replaces the first without one', proposal: JSON.stringify({ title: 'ohne 2' }) }, () => P.addInboxEntry({ title: 'ohne 2' } as never));
    st({ op: 'removeInbox', label: 'one goes', id: 'p1' }, () => P.removeInboxEntry('p1'));
    st({ op: 'removeInbox', label: 'unknown', id: 'nope' }, () => P.removeInboxEntry('nope'));
    st({ op: 'saveInbox', label: 'saved as given', items: JSON.stringify([]) }, () => P.saveInbox([]));
    for (const shape of ['{}', JSON.stringify([null])]) {
      raw(KEYS.inbox, shape);
      st({ op: 'addInbox', label: `add on ${shape}`, proposal: JSON.stringify(proposal('p5')) }, () => P.addInboxEntry(proposal('p5') as never));
      raw(KEYS.inbox, shape);
      st({ op: 'removeInbox', label: `remove on ${shape}`, id: 'p5' }, () => P.removeInboxEntry('p5'));
    }
    raw(KEYS.inbox, null);

    // ── The guardian's house list ──
    child(['G1'], 6);
    for (const shape of [null, '', 'kaputt', 'null', '5', '[1]', '{}', JSON.stringify({ visibleSpaceIds: ['h1', 5, 'h2'], other: 1 }), JSON.stringify({ visibleSpaceIds: 'h1' })]) {
      raw(KEYS.settings, shape);
      st({ op: 'visibleSpaces', label: `shape ${String(shape).slice(0, 12)}` }, () => P.loadVisibleSpaceIds());
    }
    for (const [shape, ids] of [[null, ['h1']], ['{"a":1,"visibleSpaceIds":["x"]}', ['h2', 'h3']], ['{"a":1,"visibleSpaceIds":["x"]}', null], ['kaputt', ['h1']], ['null', ['h1']], ['null', null], ['5', ['h1']], ['5', null], ['"txt"', null], ['[1,2]', ['h1']], ['[1,2]', null], ['true', ['h1']]] as const) {
      raw(KEYS.settings, shape);
      st({ op: 'saveVisibleSpaces', label: `save ${JSON.stringify(ids)} on ${String(shape).slice(0, 10)}`, ids: ids === null ? null : [...ids] }, () => P.saveVisibleSpaceIds(ids === null ? null : [...ids]));
    }
    raw(KEYS.settings, JSON.stringify({ visibleSpaceIds: ['h1'] }));
    child(['G1'], 12);
    st({ op: 'visibleSpaces', label: 'from 12 on: none' }, () => P.loadVisibleSpaceIds());
    child(['G1'], 6);
    const filter = (label: string, items: unknown[], f: string[] | null) => st({ op: 'spaceFilter', label, items, filter: f }, () => P.filterBySpaceFilter(items as never, f));
    filter('no filter', [{ spaceId: 'a' }, { spaceId: 'b' }], null);
    filter('a filter', [{ spaceId: 'a' }, { spaceId: 'b' }, { spaceId: 'a', n: 2 }], ['a']);
    filter('empty filter', [{ spaceId: 'a' }], []);
    filter('odd ids', [{ spaceId: 5 }, {}, { spaceId: '5' }], ['5']);

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      step.selfDetermined = LK.isChildSelfDetermined();
      // The inviter's name in its wire form (`wireName`, the web's), as the adapter hands it in.
      if (step.op === 'hold' && 'name' in step) step.wire = SN.wireName(step.name);
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret, stores });
    }
    localStorage.clear();
    const dateParse = Object.fromEntries([...parsed].filter(([k]) => k.endsWith('T23:59:59')).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return { about: 'a child\'s calendar on the guardian\'s terms: held invitations and proposals (cover 4456, 4456c)', dateParse, steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label: string; error: string | null; ret: unknown }>;
  const held = steps.filter((s) => s.op === 'hold');
  if (!held.some((s) => s.ret === true) || !held.some((s) => s.ret === false)) problems.push('child-calendar: holding never both held and refused');
  if (!steps.some((s) => s.error) ) problems.push('child-calendar: no store that is no list threw');
  if (!Object.values(doc.dateParse).some((v) => v === null)) problems.push('child-calendar: no day that does not read');
  return problems;
}
