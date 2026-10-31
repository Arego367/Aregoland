/**
 * Day invitation vectors (N2, card 5 part 6b, cover 4098; card 5 5.6, 5.32,
 * 817h, 1179, 1389, 1645a, 1831, 1834, 1874, 1975, 2076, 2944c, 3005, 3195f,
 * 3300g, 3301, 3382cg, 3785): the received appointment invitations and the
 * calendar's send queue, written by the web app's own functions
 * (`calendar-invitations.ts`) —
 *
 *   * the store `aregoland_calendar_invitations`: the loader (a broken entry
 *     is not shown — no date, no time, a span over its limit; read past the
 *     shelf), the writer, a received invitation added (merge keeps the answer,
 *     the banner state and the organizer; a tombstone blocks a new one), the
 *     own answer, the series a split piece belongs to (only a series this
 *     person took up, at most 30 pieces), a received cancellation (the banner
 *     state, a blocked one removed), „Behalten" and „Löschen";
 *   * the calendar entries of the invitations (the shield's „Geblockt" label,
 *     a declined one kept while its answer travels, an organizer who held his
 *     name back);
 *   * the queue's rules over the stored orders: an entry's key, its row, its
 *     ledger record, the entry an order is, what a new park drops, which
 *     orders a receipt clears, the kinds of before 3300g, what the flush does
 *     with an entry (dropped, ended, sent — which way, which receipt), what
 *     follows a send, the cap;
 *   * the shield: the stock case that withholds the delivery, the targets of
 *     a save, who is no longer invited, the wire form per
 *     recipient (full or the bare time window);
 *   * the viewers of a group entry (4115r): targets unless invited as well,
 *     their wire form marked `viewer`, a stored one shown `viewOnly`.
 *
 * Each scenario starts on an empty store with its `seed` (the stored text of
 * the invitations); each step is what the adapter sends — act or question
 * `k`, name `q`, the argument text `a` (`day-core.ts` marks) — and the answer
 * text `r` the core gives (`{"v": …}`, `{"throws":"TypeError"}`), and the
 * stored text after. Where the web needs an answer only it has (the line's
 * proof, a peer's label, whether a declined answer still travels, whether two
 * devices are one person) the first call answers `{need}` and the second
 * brings `ans`, one per need, in its order. Where the web's function composes
 * its result over effects (a write and a broadcast), `r` is the core's half
 * derived from what the web call did.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_invitations.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { k: 'q' | 'a'; q: string; a: string; r: string; full?: boolean; after: string | null }
interface Scenario { name: string; seed: string | null; steps: Step[] }

export const KEY = 'aregoland_calendar_invitations';
const ME = 'me0me0me0me0me0me0me0me0';
const PEER = 'f00df00df00df00df00df00d';
const OTHER = 'abcabcabcabcabcabcabcabc';
const ROOM = [ME, PEER].sort().join(':');

const j = (v: unknown) => JSON.stringify(v);
const D = '2026-10-05';

const INV = (eventId: string, more: Rec = {}): Rec => ({
  eventId, title: 'Zahnarzt', date: D, startTime: '09:30', duration: '1h', organizerDeviceId: PEER, organizerName: 'Ola',
  myStatus: 'pending', receivedAt: '2026-10-01T08:00:00.000Z', ...more,
});

/** Stored invitation texts: whole lists, broken entries, foreign junk. */
const STORED: Array<string | null> = [
  null, '', '[]', '{}', '5', 'null', 'not json', '[null]', '[1]', '["x"]', '[[]]',
  j([INV('a')]),
  j([INV('a'), INV('b', { myStatus: 'accepted' })]),
  j([INV('a', { date: undefined }), INV('b', { startTime: '25:00' }), INV('c', { date: '2026-02-30' }), INV('d', { eventId: '' })]),
  j([INV('a', { organizerDeviceId: 5 }), INV('b', { title: 5 }), INV('c', { title: undefined, organizerName: undefined }), INV('d', { organizerName: { x: 1 } })]),
  j([INV('a', { endDate: '2036-12-31' }), INV('b', { endDate: '2026-12-31', rrule: 'FREQ=YEARLY' }), INV('c', { endDate: '2026-10-07', rrule: 'FREQ=WEEKLY' })]),
  j([INV('a', { eventId: 'x'.repeat(201) }), INV('b', { organizerDeviceId: 'a\nb' }), INV('c', { date: '0050-01-01' })]),
  '[{"__proto__":{"eventId":"p"},"eventId":"q","date":"2026-10-05","startTime":"10:00","organizerDeviceId":"o"}]',
  '[{"eventId":"\\ud800","date":"2026-10-05","startTime":"10:00","organizerDeviceId":"o","title":"\\udc00"}]',
  '[{"eventId":"a","date":"2026-10-05","startTime":"10:00","organizerDeviceId":"o","n":1e400,"m":-0}]',
  '[{"eventId":"a","eventId":"b","date":"2026-10-05","startTime":"10:00","organizerDeviceId":"o"}]',
  '  [ {"eventId":"w","date":"2026-10-05","startTime":"10:00","organizerDeviceId":"o"} ]  ',
];

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-invitations-vectors');
  // `new Date()` without arguments reads the fixed clock too (the env fixes
  // only `Date.now`); the core reads its own clock, set to the same instant.
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now());
      else super(...(args as [number]));
    }
  }
  (globalThis as Rec).Date = FixedDate;
  const g = globalThis as Rec;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', { value: () => true, configurable: true, writable: true });
  const realWarn = console.warn;
  const realError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Ich' }));
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { dayText } = await import('../../../src/app/lib/day-core');
    const LS = await import('../../../src/app/lib/local-store');
    const CI = await import('../../../src/app/lib/calendar-invitations');
    const CS = await import('../../../src/app/lib/calendar-sync');
    const Q = await import('../../../src/app/lib/delivery-queue');
    const DT = await import('../../../src/app/lib/delivery-targets');
    const AH = await import('../../../src/app/lib/app-helpers');
    const { isSenderAccountProven } = await import('../../../src/app/lib/task-invitations');
    const { tombstonedAt } = await import('../../../src/app/lib/device-sync-tombstones');
    const DP = await import('../../../src/app/lib/delivery-pipeline');
    CS.initCalendarSync();

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const stored = () => localStorage.getItem(KEY);
    const scenario = (name: string, seed: string | null = null) => {
      localStorage.clear();
      LS.resetLocalWriteState();
      localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Ich' }));
      if (seed !== null) localStorage.setItem(KEY, seed);
      cur = { name, seed, steps: [] };
      scenarios.push(cur);
    };
    const tErr = j({ throws: 'TypeError' });
    const run = (call: () => unknown): string => {
      try {
        return dayText({ v: call() });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        return tErr;
      }
    };
    /** One adapter call whose answer is the web call's value. */
    const step = (k: 'q' | 'a', q: string, args: Rec, call: () => unknown) => {
      const r = run(call);
      cur.steps.push({ k, q, a: dayText(args), r, after: stored() });
    };
    /** One adapter call whose answer is given (derived from what the web call did). */
    const said = (k: 'q' | 'a', q: string, args: Rec, r: unknown, after: string | null = stored()) => {
      cur.steps.push({ k, q, a: dayText(args), r: dayText({ v: r }), after });
    };
    const find = (id: unknown) => CI.loadInvitations().find((i) => i.eventId === id);

    // ── the loader and the writer ───────────────────────────────────────────
    for (const text of STORED) {
      scenario(`load ${text === null ? '(none)' : text.slice(0, 50)}`, text);
      step('q', 'load', {}, () => CI.loadInvitations());
    }
    scenario('save and read back');
    for (const list of [[], [INV('a')], [INV('a', { revoked: { origin: 'deleted', at: 5 } }), INV('b', { blocked: true, title: '' })], [{ eventId: 'x' }], [INV('u', { note: undefined })]]) {
      step('a', 'save', { list }, () => CI.saveInvitations(list as never));
      step('q', 'load', {}, () => CI.loadInvitations());
    }
    scenario('save refused, read past the shelf', j([INV('old')]));
    {
      const realSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
      try { step('a', 'save', { list: [INV('new')] }, () => CI.saveInvitations([INV('new')] as never)); } finally { Storage.prototype.setItem = realSet; }
      cur.steps[cur.steps.length - 1].full = true;
      step('q', 'load', {}, () => CI.loadInvitations());
    }

    // ── a received invitation added ─────────────────────────────────────────
    const adds: Array<[string, string | null, Rec[]]> = [
      ['add to nothing', null, [{ eventId: 'a', title: 'T', date: D, startTime: '10:00', duration: '1h', organizerDeviceId: PEER, organizerName: 'Ola' }]],
      ['add merges', j([INV('a', { myStatus: 'accepted', revoked: { origin: 'removed', at: 7 } }), INV('b')]), [
        { eventId: 'a', title: 'Neu', date: '2026-10-06', startTime: '11:00', duration: '2h', organizerDeviceId: OTHER, organizerName: 'Fremd', note: 'n' },
        { eventId: 'b', title: 'B2', date: D, startTime: '08:00', duration: 'allday', organizerDeviceId: PEER, organizerName: '', revoked: { origin: 'deleted', at: 1 } },
        { eventId: 'c', title: 'C', date: D, startTime: '08:00', duration: '15min', organizerDeviceId: PEER, organizerName: 'Ola', blocked: true, rrule: 'FREQ=DAILY', exdates: ['2026-10-06'], toDeviceId: OTHER, splitFrom: 'a' },
      ]],
      ['add with odd members', j([INV('a')]), [
        { eventId: 'a', title: undefined, myStatus: 'declined', receivedAt: 'x', updatedAt: 'y', organizerDeviceId: undefined },
        { eventId: 'z', date: 'broken', startTime: '10:00', organizerDeviceId: PEER },
        { organizerDeviceId: PEER, eventId: 'k', __x: 1 },
      ]],
    ];
    for (const [name, seed, invs] of adds) {
      scenario(name, seed);
      for (const inv of invs) {
        const tombstoned = tombstonedAt(CS.POT_INVITATION, inv.eventId as string) > 0;
        const had = !!find(inv.eventId);
        const before = stored();
        const record = CI.addInvitation(inv as never);
        const saved = had || !tombstoned;
        said('a', 'add', { inv, tombstoned }, { record, saved }, saved ? stored() : before);
      }
    }
    scenario('add after a tombstone', j([INV('a'), INV('b')]));
    step('a', 'remove', { eventId: 'a' }, () => CI.removeInvitation('a'));
    for (const inv of [{ ...INV('a'), title: 'Spät' }, { ...INV('b'), title: 'B' }]) {
      const tombstoned = tombstonedAt(CS.POT_INVITATION, inv.eventId as string) > 0;
      const had = !!find(inv.eventId);
      const record = CI.addInvitation(inv as never);
      said('a', 'add', { inv, tombstoned }, { record, saved: had || !tombstoned });
    }

    // ── the own answer ──────────────────────────────────────────────────────
    scenario('rsvp', j([INV('a'), INV('b', { myStatus: 'accepted', updatedAt: '2020-01-01T00:00:00.000Z' })]));
    for (const [id, status] of [['a', 'accepted'], ['b', 'declined'], ['zz', 'maybe'], ['a', 'a-status-nobody-sends'], [5, 'accepted'], ['a', undefined]] as Array<[unknown, unknown]>) {
      const had = !!find(id);
      CI.updateRsvp(id as string, status as never);
      said('a', 'rsvp', { eventId: id, status }, had ? find(id)!.updatedAt : undefined);
    }

    // ── the series a split piece belongs to ─────────────────────────────────
    const seriesSeeds: Array<[string, Rec[]]> = [
      ['series taken up', [INV('s', { myStatus: 'accepted' }), INV('p1', { splitFrom: 's' })]],
      ['series maybe', [INV('s', { myStatus: 'maybe' })]],
      ['series pending', [INV('s')]],
      ['series declined', [INV('s', { myStatus: 'declined' })]],
      ['series revoked', [INV('s', { myStatus: 'accepted', revoked: { origin: 'deleted', at: 1 } })]],
      ['series foreign organizer', [INV('s', { myStatus: 'accepted', organizerDeviceId: OTHER })]],
      ['series two with one id', [INV('s', { myStatus: 'accepted', organizerDeviceId: OTHER }), INV('s', { myStatus: 'accepted' })]],
      ['series full', [INV('s', { myStatus: 'accepted' }), ...Array.from({ length: 30 }, (_, i) => INV(`p${i}`, { splitFrom: 's' }))]],
      ['series one short of full', [INV('s', { myStatus: 'accepted' }), ...Array.from({ length: 29 }, (_, i) => INV(`p${i}`, { splitFrom: 's' }))]],
    ];
    for (const [name, list] of seriesSeeds) {
      scenario(name, j(list));
      for (const [splitFrom, peerId] of [['s', PEER], ['s', OTHER], ['s', null], [undefined, PEER], ['', PEER], ['nope', PEER]] as Array<[string | undefined, string | null]>) {
        const args = { splitFrom, peerId };
        const r = CI.seriesInvitationOf(splitFrom, peerId);
        const need = splitFrom && peerId ? CI.loadInvitations().filter((i) => i.eventId === splitFrom).map((i) => ({ k: 'proven', t: i.organizerDeviceId })) : [];
        if (need.length === 0) { said('q', 'series', args, r); continue; }
        said('q', 'series', args, { need });
        said('q', 'series', { ...args, ans: need.map((n) => isSenderAccountProven(n.t, peerId)) }, r);
      }
    }

    // ── a received cancellation ─────────────────────────────────────────────
    scenario('cancel', j([INV('a'), INV('b', { blocked: true, title: '' }), INV('c', { revoked: { origin: 'deleted', at: 3 } }), INV('d', { myStatus: 'accepted' })]));
    for (const [id, origin, at] of [['zz', 'deleted', 1], ['a', 'deleted', 1000], ['a', 'deleted', 2000], ['a', 'removed', 3000], ['b', 'removed', 4], ['b', 'deleted', 4], ['c', 'deleted', 9], ['c', 'removed', 9], ['d', 'removed', 1.5]] as Array<[string, string, number]>) {
      const inv = find(id);
      const r = !inv ? 'none' : inv.blocked ? 'removed' : inv.revoked && inv.revoked.origin === origin ? 'same' : null;
      CI.applyRemoteCalendarCancel(id, origin as never, at);
      said('a', 'cancel', { eventId: id, origin, at }, r ?? { rec: find(id) });
    }

    // ── one invitation, „Behalten", „Löschen" ───────────────────────────────
    scenario('keep and delete', j([
      INV('a', { revoked: { origin: 'deleted', at: 1 }, address: 'Hauptstr. 1', note: 'mit Karte' }),
      INV('b', { blocked: true, title: '', revoked: { origin: 'removed', at: 2 } }),
      INV('c'), INV('d', { revoked: { origin: 'deleted', at: 3 } }),
    ]));
    for (const id of ['a', 'b', 'c', 'zz', 5, 'd']) {
      step('q', 'get', { eventId: id }, () => find(id));
      step('q', 'revoked', { eventId: id }, () => !!find(id)?.revoked);
    }
    for (const id of ['a', 'b', 'c', 'zz']) {
      const inv = find(id);
      const before = stored();
      const rawEvents = () => JSON.parse(localStorage.getItem('aregoland_calendar_events') ?? '[]') as Rec[];
      const eventsBefore = rawEvents().length;
      const newId = crypto.randomUUID();
      // The web's own call draws its id from the same stream: draw it back.
      const realUuid = crypto.randomUUID.bind(crypto);
      Object.defineProperty(crypto, 'randomUUID', { value: () => newId, configurable: true, writable: true });
      try { CI.keepRevokedInvitation(id); } finally { Object.defineProperty(crypto, 'randomUUID', { value: realUuid, configurable: true, writable: true }); }
      // As written (the loader would lift `reminders` into it).
      const added = rawEvents().slice(eventsBefore);
      const r = !inv?.revoked ? undefined : { own: inv.blocked ? undefined : added[0] };
      said('q', 'keep', { eventId: id, id: newId }, r, before);
      if (r) said('a', 'remove', { eventId: id }, undefined);
    }
    {
      const had = !!find('d')?.revoked;
      CI.deleteRevokedInvitation('d');
      if (had) said('a', 'remove', { eventId: 'd' }, undefined);
    }

    // ── the calendar entries ────────────────────────────────────────────────
    scenario('toEvents');
    const lists: Rec[][] = [
      [],
      [INV('a'), INV('b', { myStatus: 'declined' }), INV('c', { myStatus: 'accepted', organizerName: '' }), INV('d', { myStatus: 'declined', organizerName: '' })],
      [INV('a', { note: 'n', address: 'x', revoked: { origin: 'deleted', at: 1 } }), INV('b', { rrule: 'FREQ=DAILY', exdates: [], skipDays: ['2026-10-06'], endDate: '2026-10-07', spanMode: 'daily', customDurationMinutes: 0 })],
      ...(['15min', '30min', '1h', '2h', 'allday', 'custom', 'odd', undefined] as unknown[]).flatMap((duration) => [
        [INV('g', { blocked: true, title: '', duration, startTime: '23:30' })],
        [INV('g', { blocked: true, title: '', duration, startTime: '09:05', customDurationMinutes: 90 })],
      ]),
      [INV('g', { blocked: true, duration: 'custom', startTime: 'x:y' }), INV('h', { blocked: true, duration: '1h', startTime: '7:5' }), INV('i', { blocked: true, duration: 'custom', startTime: '22:00', customDurationMinutes: -5 })],
      [INV('g', { blocked: true, duration: '2h', startTime: ' 9:0x' }), INV('h', { blocked: true, duration: 'custom', startTime: '23:59', customDurationMinutes: 1500 }), INV('i', { blocked: true, duration: '15min', startTime: '+9:-3' })],
      [INV('t', { title: undefined, organizerName: undefined, note: '' }), INV('u', { title: 5, organizerName: 0, organizerDeviceId: OTHER })],
    ];
    for (const list of lists) {
      for (const keepAll of [false, true]) {
        const keep = (id: string) => keepAll && id !== 'd';
        const need = [
          ...list.filter((i) => i.myStatus === 'declined').map((i) => ({ k: 'keep', t: i.eventId })),
          ...list.filter((i) => !i.blocked && !i.organizerName).map((i) => ({ k: 'label', t: i.organizerDeviceId })),
        ];
        const r = CI.invitationsToEvents(list as never, keep);
        if (need.length === 0) { said('q', 'toEvents', { list }, r); continue; }
        said('q', 'toEvents', { list }, { need });
        said('q', 'toEvents', { list, ans: need.map((n) => (n.k === 'keep' ? keep(n.t as string) : AH.resolvePeerLabel(n.t as string))) }, r);
      }
    }

    // ── the queue's rules ───────────────────────────────────────────────────
    scenario('queue');
    const target = Q.targetOfRoom(ROOM)!;
    if (target !== PEER) throw new Error(`day-invitations: the pair room's target is ${target}`);
    const invMsg = (id: string, more: Rec = {}) => ({ _t: 'calendar_invite', eventId: id, date: D, startTime: '09:30', duration: '1h', organizerDeviceId: ME, organizerName: 'Ich', title: 'T', ...more });
    const items: Rec[] = [
      { kind: 'invite', eventId: 'e1', invite: invMsg('e1', { _ob: 'ob-1' }), ackId: 'ob-1' },
      { kind: 'invite', eventId: 'e2', invite: invMsg('e2') },
      { kind: 'invite_cancel', eventId: 'e1', cancel: { _t: 'calendar_invite_cancel', eventId: 'e1', senderDeviceId: ME, origin: 'removed', _ob: 'ob-2' }, ackId: 'ob-2' },
      { kind: 'rsvp', eventId: 'e3', rsvp: { _t: 'calendar_rsvp', eventId: 'e3', responderDeviceId: ME, responderName: 'Ich', status: 'accepted', _ob: 'ob-3' }, ackId: 'ob-3' },
      { kind: 'proposal', proposalId: 'p1', proposal: { _t: 'calendar_proposal', proposalId: 'p1', childDeviceId: ME, title: 'Kino', date: D, startTime: '15:00', duration: '2h', _ob: 'ob-4' }, ackId: 'ob-4' },
      { kind: 'proposal_response', proposalId: 'p2', response: { _t: 'calendar_proposal_response', proposalId: 'p2', parentDeviceId: ME, parentName: 'Ich', approved: false, _ob: 'ob-5' }, ackId: 'ob-5', attempts: 3, triesUntil: FIXED_NOW + 1000 },
      { kind: 'event_alternative_proposal', proposalId: 'p3', message: { _t: 'event_alternative_proposal', eventId: 'e4', proposalId: 'p3', fromDeviceId: ME, kind: 'decline', _ob: 'ob-6' }, ackId: 'ob-6' },
      { kind: 'rsvp', eventId: 'e5', rsvp: { _t: 'calendar_rsvp', eventId: 'e5', status: 'maybe' } },
      { kind: 'invite', eventId: 'e1', invite: invMsg('e1', { title: 'Neu', _ob: 'ob-7' }), ackId: 'ob-7', attempts: 2 },
    ];
    const orders = () => Q.loadOrdersOf(target, 'calendar');
    for (const item of items) {
      const before = orders();
      CI.addCalendarPending(ROOM, item as never);
      const afterOrders = orders();
      const drops = before.filter((o) => !afterOrders.some((x) => x.receipt === o.receipt)).map((o) => o.receipt);
      const parked = afterOrders.find((o) => !before.some((x) => x.receipt === o.receipt))!;
      const { attempts, triesUntil: _t, ...order } = item;
      void _t;
      const sending = CI.sendingOfCalendarItem(item as never);
      said('q', 'park', { orders: before, item }, {
        drops, order, attempts: attempts ?? 0, row: CI.deliveryKindOfPendingCalendar(item.kind as never) ?? null,
        receipt: typeof item.ackId === 'string' && item.ackId ? item.ackId : null, sending,
        first: item.kind === 'invite' ? `invite-first:${item.eventId}` : null,
      });
      void parked;
    }
    // The entries as the queue hands them out, their keys, rows, records.
    const now = orders();
    for (const o of now) {
      const item = CI.loadCalendarPending(ROOM).find((i) => i.ackId === (o.order as Rec).ackId && i.kind === (o.order as Rec).kind)!;
      said('q', 'item', { order: o }, item);
    }
    for (const kind of ['invite', 'invite_cancel', 'rsvp', 'proposal', 'proposal_response', 'event_alternative_proposal', 'slot_request', 'odd', undefined]) {
      step('q', 'row', { kind }, () => CI.deliveryKindOfPendingCalendar(kind as never));
      said('q', 'hist', { kind }, kind === 'invite' ? 'calendar_invite' : null);
    }
    for (const item of [...items, { kind: 'invite' }, { kind: 'rsvp', eventId: '' }, { kind: 'odd', eventId: 'x', proposalId: 'y' }, { kind: 'invite_cancel', eventId: 'w' }]) {
      step('q', 'sending', { item }, () => CI.sendingOfCalendarItem(item as never));
      const key = item.kind === 'invite' || item.kind === 'rsvp' || item.kind === 'invite_cancel' ? item.eventId : item.proposalId;
      said('q', 'key', { item }, key);
    }
    // What a receipt clears, kinds of before 3300g, the ask source.
    for (const ackIds of [['ob-7'], ['ob-2', 'ob-3', 'nope'], [], ['ob-1']]) {
      const before = orders();
      const removed = CI.removeCalendarPendingByAckIds(ROOM, ackIds);
      const forget = removed.filter((x) => x.item.kind === 'invite').map((x) => ['calendar_invite', (x.item as Rec).eventId]);
      said('q', 'byAck', { orders: before, ackIds }, { receipts: removed.map((x) => x.receipt), forget });
    }
    for (const [kind, key] of [['proposal', 'p1'], ['rsvp', 'e5'], ['rsvp', 'nope'], ['proposal_response', 'p2']] as Array<[string, string]>) {
      const before = orders();
      const n = CI.bumpCalendarPendingAttempts(ROOM, kind as never, key);
      const hit = before.filter((o) => (o.order as Rec).kind === kind && (kind === 'rsvp' ? (o.order as Rec).eventId : (o.order as Rec).proposalId) === key).map((o) => o.receipt);
      said('q', 'match', { orders: before, kind, key }, hit);
      void n;
    }
    {
      const items2 = CI.loadCalendarPending(ROOM).filter((i) => typeof i.ackId === 'string' && i.ackId.length > 0).map((i) => ({ kind: CI.deliveryKindOfPendingCalendar(i.kind), id: i.ackId }));
      said('q', 'askItems', { orders: orders() }, items2);
    }
    {
      const base = orders();
      const former = [
        ...base,
        { ...base[0], id: `${target}|old-1`, receipt: 'old-1', order: { kind: 'slot_request', requestId: 'r' } },
        { ...base[0], id: `${target}|old-2`, receipt: 'old-2', order: { kind: 'slot_withdraw' } },
        { ...base[0], id: `${target}|old-3`, receipt: 'old-3', order: null },
      ];
      said('q', 'former', { orders: former }, ['old-1', 'old-2']);
    }
    // The first invitation record learns the target.
    for (const [record, t] of [[undefined, PEER], [{ parked: { [PEER]: 'r1' }, reached: {} }, PEER], [{ parked: { [PEER]: 'r1' }, reached: { [PEER]: 'r1' } }, PEER], [{ parked: { [PEER]: 'r1' }, reached: { [PEER]: 'r0' } }, PEER], [{ parked: { [OTHER]: 'r1' }, reached: {} }, PEER], [{ parked: { [PEER]: '' }, reached: {} }, PEER]] as Array<[Rec | undefined, string]>) {
      const parked = record?.parked as Record<string, string> | undefined;
      const receipt = parked?.[t];
      const r = !receipt || (record?.reached as Record<string, string>)[t] === receipt ? null : receipt;
      said('q', 'firstReached', { record, target: t }, r);
    }

    // ── what the flush does with an entry ───────────────────────────────────
    const stepItems: Rec[] = [
      ...items,
      { kind: 'slot_request', requestId: 'r' },
      { kind: 'invite', eventId: 'e9', invite: invMsg('e9'), ackId: 'ob-9', triesUntil: FIXED_NOW },
      { kind: 'invite', eventId: 'e9', invite: invMsg('e9'), ackId: 'ob-9', triesUntil: FIXED_NOW + 1 },
      { kind: 'rsvp', eventId: 'e9', rsvp: {}, ackId: 'ob-9', triesUntil: FIXED_NOW - 1 },
      { kind: 'invite', eventId: 'e9', invite: invMsg('e9'), ackId: '', triesUntil: Infinity },
      { kind: 'odd', eventId: 'x' },
    ];
    const WAY: Rec = { invite: ['invite', 'invite'], invite_cancel: ['cancel', 'cancel'], rsvp: ['rsvp', 'rsvp'], proposal: ['proposal', 'proposal'], proposal_response: ['response', 'response'], event_alternative_proposal: ['alternative', 'message'] };
    for (const item of stepItems) {
      for (const acks of [true, false]) {
        const kind = item.kind as string;
        const key = kind === 'invite' || kind === 'rsvp' || kind === 'invite_cancel' ? item.eventId : item.proposalId;
        let r: unknown;
        if (['slot_request', 'slot_response', 'slot_withdraw'].includes(kind)) r = { do: 'former' };
        else if (DP.tryingEnded(item.triesUntil as number)) r = { do: 'ended', hist: kind === 'invite' ? 'calendar_invite' : null, key };
        else if (!WAY[kind]) r = { do: 'stop' };
        else {
          const row = CI.deliveryKindOfPendingCalendar(kind as never)!;
          const [way, member] = WAY[kind] as [string, string];
          r = { do: 'send', way, row, key, msg: item[member], receipt: DP.receiptIdToward(row, item.ackId as string, acks) };
        }
        said('q', 'step', { item, acks }, r);
        if ((r as Rec).do === 'send') {
          const row = (r as Rec).row as never;
          said('q', 'after', { item, acks }, DP.receiptIdToward(row, item.ackId as string, acks) ? 'bump' : 'remove');
          for (const n of [0, 1, 7, 8, 9]) {
            const cap = DP.quietAfterFor(row);
            said('q', 'capped', { item, n }, cap !== null && n >= cap ? { end: true, hist: kind === 'invite' ? 'calendar_invite' : null, key } : { end: false });
          }
        }
      }
    }

    // ── the shield ──────────────────────────────────────────────────────────
    scenario('shield');
    const evs: Rec[] = [
      { id: 'e', title: 'T', date: D, startTime: '09:00', duration: '1h', organizerDeviceId: ME, invitees: [{ deviceId: PEER }, { deviceId: OTHER }, { deviceId: ME }, { deviceId: '' }] },
      { id: 'e', title: 'T', date: D, startTime: '09:00', duration: '1h', shielded: true, invitees: [{ deviceId: PEER }] },
      { id: 'e', title: 'T', date: D, startTime: '09:00', duration: '1h', shielded: true, shieldedRecipients: [], invitees: [{ deviceId: PEER }] },
      { id: 'e', title: 'T', date: D, startTime: '09:00', duration: '1h', shielded: true, shieldedRecipients: [PEER], invitees: [{ deviceId: PEER }, { deviceId: OTHER }] },
      { id: 'e', title: 'T', date: D, startTime: '09:00', duration: '1h', shielded: false, shieldedRecipients: [], address: 'A', note: 'N' },
      { id: 'e', title: 'T', date: D, startTime: '09:00', duration: 'custom', customDurationMinutes: 45, rrule: 'FREQ=WEEKLY', exdates: ['2026-10-12'], endDate: '2026-10-07', skipDays: ['2026-10-06'], spanMode: 'daily', splitFrom: 's', shielded: true, shieldedRecipients: [OTHER] },
      { id: 'e', title: 'T', date: D, startTime: '09:00', duration: '1h', exdates: ['x'], endDate: D, skipDays: ['y'], spanMode: 'continuous', customDurationMinutes: 30, organizerDeviceId: PEER },
      { id: 'e', date: D, startTime: '09:00', duration: 'custom', customDurationMinutes: 0, rrule: '', endDate: '2026-10-04' },
      { shielded: 'yes', invitees: [] },
    ];
    for (const ev of evs) {
      step('q', 'withheld', { ev }, () => CI.shieldWithheldDelivery(ev as never));
      step('q', 'targets', { ev, me: ME }, () => CI.inviteTargets(ev as never, ME));
      for (const to of [PEER, OTHER]) {
        const name = 'Ich';
        const msg = CI.buildCalendarInviteMessage(ev as never, to, name as never, ME);
        const args = { ev, to, me: ME, name: msg.organizerName };
        const recips = ev.shielded && Array.isArray(ev.shieldedRecipients) && !(ev.shieldedRecipients as string[]).includes(to) ? ev.shieldedRecipients as string[] : [];
        const need = recips.map((id) => ({ k: 'same', t: [id, to] }));
        if (need.length === 0) { said('q', 'message', args, msg); continue; }
        said('q', 'message', args, { need });
        const index = DT.buildDeliveryIndex();
        said('q', 'message', { ...args, ans: need.map((n) => index.sameAccount(n.t[0], n.t[1])) }, msg);
      }
    }
    for (const [before, after, me] of [[[PEER, OTHER, ME], [PEER], ME], [[PEER], [], undefined], [[], [PEER], ME], [[PEER, PEER], [OTHER], ME], [[ME], [], ME]] as Array<[string[], string[], string | undefined]>) {
      const r = CI.uninvitedPersons(before, after, me);
      const need = before.filter((id) => id !== me).flatMap((id) => after.map((keep) => ({ k: 'same', t: [keep, id] })));
      if (need.length === 0) { said('q', 'uninvited', { before, after, me }, r); continue; }
      said('q', 'uninvited', { before, after, me }, { need });
      const index = DT.buildDeliveryIndex();
      said('q', 'uninvited', { before, after, me, ans: need.map((n) => index.sameAccount(n.t[0], n.t[1])) }, r);
    }

    // ── the viewers of a group entry (4115r) ────────────────────────────────
    scenario('viewers');
    const VIEWER = 'ee0ee0ee0ee0ee0ee0ee0ee0';
    const vevs: Rec[] = [
      { id: 'v', title: 'Elternabend', date: D, startTime: '19:30', duration: '1h', organizerDeviceId: ME, invitees: [{ deviceId: PEER }], viewers: [VIEWER, PEER] },
      { id: 'v', title: 'Elternabend', date: D, startTime: '19:30', duration: '1h', organizerDeviceId: ME, invitees: [], viewers: [VIEWER, ME, VIEWER] },
      { id: 'v', title: 'Elternabend', date: D, startTime: '19:30', duration: '1h', organizerDeviceId: ME, shielded: true, shieldedRecipients: [], invitees: [{ deviceId: PEER }], viewers: [VIEWER] },
      { id: 'v', title: 'Elternabend', date: D, startTime: '19:30', duration: '1h', viewers: 'x', invitees: [{ deviceId: PEER }] },
    ];
    const index = DT.buildDeliveryIndex();
    const sameAns = (need: Array<{ t: [string, string] }>) => need.map((n) => index.sameAccount(n.t[0], n.t[1]));
    for (const ev of vevs) {
      const invited = ((ev.invitees as Rec[] | undefined) ?? []).map((i) => i.deviceId as string).filter(Boolean);
      const viewers = Array.isArray(ev.viewers) ? (ev.viewers as unknown[]).filter((x): x is string => typeof x === 'string') : [];
      if (!CI.shieldWithheldDelivery(ev as never)) {
        const open = viewers.filter((v) => !invited.includes(v));
        const need = open.flatMap((v) => invited.map((i) => ({ k: 'same', t: [i, v] as [string, string] })));
        const r = CI.inviteTargets(ev as never, ME);
        if (need.length === 0) said('q', 'targets', { ev, me: ME }, r);
        else { said('q', 'targets', { ev, me: ME }, { need }); said('q', 'targets', { ev, me: ME, ans: sameAns(need) }, r); }
      }
      for (const to of [VIEWER, PEER, OTHER]) {
        const msg = CI.buildCalendarInviteMessage(ev as never, to, 'Ich' as never, ME);
        const args = { ev, to, me: ME, name: msg.organizerName };
        const recips = ev.shielded && Array.isArray(ev.shieldedRecipients) && !(ev.shieldedRecipients as string[]).includes(to) ? ev.shieldedRecipients as string[] : [];
        const need: Array<{ k: string; t: [string, string] }> = recips.map((id) => ({ k: 'same', t: [id, to] }));
        if (viewers.length > 0 && !invited.includes(to)) {
          if (!viewers.includes(to)) need.push(...viewers.map((v) => ({ k: 'same', t: [v, to] as [string, string] })));
          need.push(...invited.map((i) => ({ k: 'same', t: [i, to] as [string, string] })));
        }
        if (need.length === 0) { said('q', 'message', args, msg); continue; }
        said('q', 'message', args, { need });
        said('q', 'message', { ...args, ans: sameAns(need) }, msg);
      }
    }
    {
      const list = [INV('v', { viewer: true, myStatus: 'accepted' }), INV('w')];
      said('q', 'toEvents', { list }, CI.invitationsToEvents(list as never));
    }

    return {
      note: 'Card 5 invitations (4098): each scenario starts on its seed of aregoland_calendar_invitations; each step is the adapter call (k q|a, q, argument text a with day-core.ts marks), the answer text r ({"v":…} or {"throws":"TypeError"}; {"need":[{k,t}]} asks the web, the next call brings ans in need order) and the stored text after. The clock stands at 2026-10-21T12:00:00.000Z.',
      sources: ['src/app/lib/calendar-invitations.ts', 'src/app/lib/day-core.ts'],
      key: KEY,
      me: ME,
      scenarios,
    };
  } finally {
    (globalThis as Rec).Date = RealDate;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    console.warn = realWarn;
    console.error = realError;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const qs = new Set(doc.scenarios.flatMap((s) => s.steps.map((st) => st.q)));
  for (const q of ['load', 'save', 'add', 'rsvp', 'series', 'remove', 'cancel', 'get', 'revoked', 'keep', 'toEvents', 'park', 'item', 'row', 'hist', 'sending', 'key', 'byAck', 'match', 'askItems', 'former', 'firstReached', 'step', 'after', 'capped', 'withheld', 'targets', 'message', 'uninvited']) {
    if (!qs.has(q)) problems.push(`day-invitations: no ${q} step`);
  }
  if (!doc.scenarios.some((s) => s.steps.some((st) => st.r.startsWith('{"v":{"need"')))) problems.push('day-invitations: never asks the web');
  const n = doc.scenarios.reduce((a, s) => a + s.steps.length, 0);
  if (n < 400) problems.push(`day-invitations: only ${n} steps`);
  return problems;
}
