/**
 * Day booking vectors (N2, card 5 part 8, cover 4025; card 6 6.12 „Buchungen",
 * 190b, 379c, 2943 C10, 3005q/x): the moderator-authoritative booking store,
 * written by the web app's own functions (`booking.ts`, `booking-sync.ts`,
 * `booking-pending.ts`) —
 *
 *   * the stores `aregoland_booking_templates` and `…_requests` read (past
 *     the shelf, anything unparsable is `[]`) and written (`JSON.stringify`);
 *   * the slot windows of a template (start, end, length, break; the times as
 *     `String(h).padStart(2, "0")` writes them, also for odd numbers);
 *   * the writers: a template with its slots, its patch, its removal with its
 *     requests, a slot's status (booked by whom and when, freed), a request,
 *     its status and counter slot, the 30-day purge;
 *   * the member's view (another member's booking anonymous, only the own
 *     requests), the distribution to every member, the answer to a member's
 *     `request_sync`;
 *   * the moderator's half of a member's action: book (free slot, the quota),
 *     cancel (only the own booking), a request once; a sync from a moderator
 *     replacing that moderator's templates and my own requests;
 *   * who a relay message speaks for, whether it came from that peer, and the
 *     outbox key of a message.
 *
 * Each scenario starts on an empty store with its `seed`; each step is the
 * adapter's call — part `bookings`, act or question `k`, name `q`, the
 * argument text `a` (`day-core.ts` marks; new ids and today handed in) — with
 * the web answer (`ret`, `{"throws":"TypeError"}` for a TypeError) and the
 * stored texts after.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_bookings.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = ['aregoland_booking_templates', 'aregoland_booking_requests'] as const;

interface Step { k: 'q' | 'a'; q: string; a: string; ret: string; after: { store: Record<string, string | null> } }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

type Rec = Record<string, unknown>;
const j = (v: unknown) => JSON.stringify(v);

function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now(): number { return FIXED_NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const MOD = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const M1 = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const M2 = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const OTHER_MOD = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const T0 = '2026-10-10T08:00:00.000Z';

const slot = (id: string, start: string, end: string, o: Rec = {}): Rec => ({ id, templateId: 'tp1', startTime: start, endTime: end, status: 'free', ...o });
const tmpl = (o: Rec = {}): Rec => ({
  id: 'tp1', spaceId: 's1', title: 'Elternsprechtag', createdBy: MOD, date: '2026-11-05', startTime: '14:00', endTime: '15:00',
  slotDuration: 20, slotFlex: 'fixed', breakBetween: 0, maxBookingsPerMember: 1,
  slots: [slot('sl1', '14:00', '14:20'), slot('sl2', '14:20', '14:40', { status: 'booked', bookedBy: M2, bookedAt: T0 }), slot('sl3', '14:40', '15:00', { status: 'blocked' })],
  createdAt: T0, ...o,
});
const req = (o: Rec = {}): Rec => ({ id: 'r1', templateId: 'tp1', requestedBy: M1, preferredTimes: ['14:00'], message: 'Hallo', status: 'pending', createdAt: T0, ...o });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-bookings-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', { value: () => true, configurable: true, writable: true });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  const hadCrypto = Object.getOwnPropertyDescriptor(g, 'crypto');
  let uuidN = 0;
  Object.defineProperty(g, 'crypto', { value: { ...(globalThis.crypto ?? {}), randomUUID: () => `uuid-${++uuidN}`, getRandomValues: globalThis.crypto?.getRandomValues?.bind(globalThis.crypto), subtle: globalThis.crypto?.subtle }, configurable: true, writable: true });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const B = await import('../../../src/app/lib/booking');
    const S = await import('../../../src/app/lib/booking-sync');
    const P = await import('../../../src/app/lib/booking-pending');
    const { toDateStr } = await import('../../../src/app/lib/calendar-grid');

    const after = () => ({ store: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])) });
    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, seed: Record<string, unknown> = {}) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const s: Record<string, string> = {};
      for (const [k, v] of Object.entries(seed)) s[k] = typeof v === 'string' ? v : j(v);
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
      cur = { name, seed: s, steps: [] };
      scenarios.push(cur);
    };
    const step = (k: 'q' | 'a', q: string, args: Rec, call: () => unknown) => {
      let ret: string;
      try {
        ret = dayText({ v: call() });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        ret = j({ throws: 'TypeError' });
      }
      cur.steps.push({ k, q, a: dayText(args), ret, after: after() });
    };
    const both = (o: Rec = {}) => ({ aregoland_booking_templates: [tmpl(), tmpl({ id: 'tp2', spaceId: 's2', slots: [] }), tmpl({ id: 'tp3', createdBy: OTHER_MOD, slots: [slot('x1', '09:00', '09:30', { templateId: 'tp3' })] })], aregoland_booking_requests: [req(), req({ id: 'r2', requestedBy: M2 }), req({ id: 'r3', templateId: 'tp3' })], ...o });

    // ── reading ─────────────────────────────────────────────────────────────
    for (const [name, raw] of [['empty', undefined], ['list', both()], ['not json', '{x'], ['object', '{"a":1}'], ['null', 'null'], ['number', '5'], ['string', '"x"']] as const) {
      const seed: Rec = raw === undefined ? {} : (raw as Rec).aregoland_booking_templates ? raw as Rec : { aregoland_booking_templates: raw, aregoland_booking_requests: raw };
      scenario(`read ${name}`, seed);
      step('q', 'templates', {}, () => B.loadTemplates());
      step('q', 'requests', {}, () => B.loadRequests());
      for (const id of ['tp1', 'tp3', 'nope', '']) {
        step('q', 'template', { id }, () => B.getTemplate(id));
        step('q', 'byTemplate', { templateId: id }, () => B.getRequestsByTemplate(id));
      }
      for (const sp of ['s1', 's2', 'none']) step('q', 'bySpace', { spaceId: sp }, () => B.getTemplatesBySpace(sp));
    }

    // ── slot windows ────────────────────────────────────────────────────────
    scenario('slot windows');
    const windows: [string, string, number, number][] = [
      ['14:00', '15:00', 20, 0], ['14:00', '15:00', 20, 5], ['08:00', '12:00', 15, 0], ['08:00', '08:10', 15, 0], ['08:00', '08:15', 15, 0],
      ['09:30', '11:45', 30, 10], ['23:00', '23:59', 10, 2], ['22:00', '26:00', 60, 0], ['14:00', '13:00', 10, 0], ['14:00', '14:00', 10, 0],
      ['8:5', '9:5', 30, 0], ['08:00', '09:00', 7.5, 0], ['08:00', '09:00', 25, 2.5], ['x', '09:00', 10, 0], ['08:00', 'y', 10, 0],
      ['08', '09', 10, 0], ['08:00:00', '09:00', 10, 0], ['00:00', '24:00', 60, 60], ['08:00', '09:00', NaN, 0],
      ['08:00', '09:00', 10, NaN], ['08:00', '09:00', 1e9, 0], [' 08:00', '09:00 ', 30, 0], ['', '', 10, 0], ['08:00', '09:00', 10, -5],
    ];
    for (const [ws, we, d, b] of windows) {
      step('q', 'slots', { windowStart: ws, windowEnd: we, durationMin: d, breakMin: b }, () => B.generateSlots(ws, we, d, b).map((s) => ({ startTime: s.startTime, endTime: s.endTime })));
    }

    // ── template writers ────────────────────────────────────────────────────
    const add = (t: Rec) => {
      const base = uuidN;
      const windows = B.generateSlots(t.startTime as string, t.endTime as string, t.slotDuration as number, t.breakBetween as number);
      uuidN = base;
      // The adapter makes the slot ids first, then the template's id (as `addTemplate` did).
      const slots = windows.map((w, i) => ({ id: `uuid-${base + i + 1}`, startTime: w.startTime, endTime: w.endTime, status: 'free' }));
      step('a', 'addTemplate', { tmpl: t, id: `uuid-${base + windows.length + 1}`, slots }, () => B.addTemplate(t as never));
    };
    scenario('templates', both());
    const newT = { spaceId: 's1', title: 'Sprechstunde', createdBy: MOD, date: '2026-11-20', startTime: '10:00', endTime: '11:00', slotDuration: 30, slotFlex: 'fixed', breakBetween: 0, maxBookingsPerMember: 2 };
    add(newT);
    add({ ...newT, title: 'Leer', startTime: '10:00', endTime: '10:10' });
    add({ ...newT, id: 'own', createdAt: 'x', slots: [1], title: 'Ids im Entwurf' });
    for (const [id, patch] of [['tp1', { title: 'Neu' }], ['tp1', { date: '2026-12-01', maxBookingsPerMember: 3 }], ['tp1', { slots: [] }], ['nope', { title: 'x' }], ['tp2', {}]] as const) {
      step('a', 'updateTemplate', { id, patch }, () => B.updateTemplate(id, patch as never));
    }
    for (const [tid, sid, status, by] of [['tp1', 'sl1', 'booked', M1], ['tp1', 'sl1', 'free', undefined], ['tp1', 'sl2', 'free', undefined], ['tp1', 'sl3', 'booked', undefined],
      ['tp1', 'sl3', 'blocked', M1], ['tp1', 'nope', 'booked', M1], ['nope', 'sl1', 'booked', M1], ['tp1', 'sl1', 'booked', '']] as const) {
      step('a', 'updateSlot', { templateId: tid, slotId: sid, status, bookedBy: by }, () => B.updateSlotStatus(tid, sid, status as never, by));
    }
    step('a', 'removeTemplate', { id: 'tp3' }, () => B.removeTemplate('tp3'));
    step('a', 'removeTemplate', { id: 'nope' }, () => B.removeTemplate('nope'));
    step('a', 'saveTemplates', { templates: [tmpl({ title: undefined })] }, () => B.saveTemplates([tmpl({ title: undefined })] as never));

    // ── request writers ─────────────────────────────────────────────────────
    scenario('requests', both());
    for (const r of [{ templateId: 'tp1', requestedBy: M1, message: 'Bitte' }, { templateId: 'tp1', requestedBy: M2, preferredTimes: [], status: 'accepted', id: 'mine' }]) {
      step('a', 'addRequest', { req: r, id: `uuid-${uuidN + 1}` }, () => B.addRequest(r as never));
    }
    for (const [id, status, counter] of [['r1', 'accepted', undefined], ['r2', 'counter', 'sl1'], ['r2', 'declined', ''], ['nope', 'accepted', 'x']] as const) {
      step('a', 'updateRequest', { id, status, counterSlotId: counter }, () => B.updateRequestStatus(id, status, counter));
    }
    step('a', 'saveRequests', { requests: [] }, () => B.saveRequests([]));

    // ── the purge ───────────────────────────────────────────────────────────
    for (const [name, dates, days] of [
      ['purge some', ['2026-09-01', '2026-09-21', '2026-09-20', '2027-01-01'], 30], ['purge none', ['2026-10-21'], 30], ['purge custom', ['2026-10-19', '2026-10-20'], 1],
      ['purge zero', ['2026-10-20', '2026-10-21'], 0], ['purge odd dates', [undefined, null, 5, '', 'x', '2026-9-1'], 30],
    ] as const) {
      scenario(name, {
        aregoland_booking_templates: dates.map((d, i) => tmpl({ id: `t${i}`, date: d, slots: [] })),
        aregoland_booking_requests: dates.map((_, i) => req({ id: `q${i}`, templateId: `t${i}` })),
      });
      step('a', 'purge', { retentionDays: days, today: toDateStr(new Date()) }, () => B.purgeExpiredTemplates(days));
    }

    // ── the member's view ───────────────────────────────────────────────────
    scenario('member view', both());
    const t1 = tmpl();
    step('q', 'memberSlots', { slots: t1.slots }, () => B.filterSlotsForMember(t1.slots as never));
    for (const m of [M1, M2, MOD, '']) step('q', 'memberView', { tmpl: t1, memberId: m }, () => S.filterTemplateForMember(t1 as never, m));
    step('q', 'memberView', { tmpl: tmpl({ slots: [slot('a', '1', '2', { status: 'booked' }), slot('b', '1', '2', { status: 'booked', bookedBy: undefined, bookedAt: 'x', extra: 1 })] }), memberId: M1 },
      () => S.filterTemplateForMember(tmpl({ slots: [slot('a', '1', '2', { status: 'booked' }), slot('b', '1', '2', { status: 'booked', bookedBy: undefined, bookedAt: 'x', extra: 1 })] }) as never, M1));
    for (const [sp, mod, members] of [['s1', MOD, [M1, M2]], ['s1', OTHER_MOD, [M1]], ['s2', MOD, [M1]], ['s1', MOD, []], ['none', MOD, [M1]]] as const) {
      step('q', 'distribute', { spaceId: sp, moderatorId: mod, memberIds: members }, () => S.distributionMessages(sp, mod, [...members]));
    }
    for (const [sp, who, me] of [['s1', M1, MOD], ['s1', M2, MOD], ['s1', M1, OTHER_MOD], ['s1', M1, M1], ['s2', M1, MOD], ['none', M1, MOD]] as const) {
      step('q', 'answerSync', { spaceId: sp, requesterId: who, myId: me }, () => S.answerRequestSync(sp, who, me));
    }

    // ── the moderator's half ────────────────────────────────────────────────
    scenario('book', both({ aregoland_booking_templates: [tmpl({ maxBookingsPerMember: 2, slots: [slot('sl1', '14:00', '14:20'), slot('sl2', '14:20', '14:40', { status: 'booked', bookedBy: M2, bookedAt: T0 }), slot('sl3', '14:40', '15:00'), slot('sl4', '15:00', '15:20'), slot('sl5', '15:20', '15:40', { status: 'blocked' })] }),
      tmpl({ id: 'tq', maxBookingsPerMember: undefined }), tmpl({ id: 'tz', maxBookingsPerMember: 0 })] }));
    for (const [tid, sid, m] of [['tp1', 'sl1', M1], ['tp1', 'sl1', M2], ['tp1', 'sl3', M1], ['tp1', 'sl4', M1], ['tp1', 'sl5', M2], ['tp1', 'nope', M1], ['nope', 'sl1', M1],
      ['tq', 'sl1', M1], ['tq', 'sl1', M1], ['tz', 'sl1', M1], ['tp1', 'sl4', M2]] as const) {
      step('a', 'book', { templateId: tid, slotId: sid, memberId: m }, () => S.applyBookSlot(tid, sid, m));
    }
    for (const [tid, sid, m] of [['tp1', 'sl2', M1], ['tp1', 'sl2', M2], ['tp1', 'sl1', M1], ['tp1', 'sl5', M1], ['tp1', 'nope', M1], ['nope', 'sl1', M1], ['tp1', 'sl1', M1]] as const) {
      step('a', 'cancel', { templateId: tid, slotId: sid, memberId: m }, () => S.applyCancelSlot(tid, sid, m));
    }
    scenario('request once', both());
    for (const r of [req({ id: 'r9' }), req({ id: 'r9', message: 'zweimal' }), req()]) step('a', 'upsertRequest', { request: r }, () => S.upsertRequest(r as never));

    scenario('relay actions', both());
    const relays: Rec[] = [
      { kind: 'book_slot', spaceId: 's1', templateId: 'tp1', slotId: 'sl1', memberId: M1 },
      { kind: 'book_slot', spaceId: 's1', templateId: 'tp3', slotId: 'x1', memberId: M1 },
      { kind: 'book_slot', spaceId: 's2', templateId: 'tp1', slotId: 'sl1', memberId: M1 },
      { kind: 'cancel_slot', spaceId: 's1', templateId: 'tp1', slotId: 'sl1', memberId: M1 },
      { kind: 'cancel_slot', spaceId: 's1', templateId: 'tp1', slotId: 'sl2', memberId: M1 },
      { kind: 'submit_request', spaceId: 's1', request: req({ id: 'r7', requestedBy: M2 }) },
      { kind: 'submit_request', spaceId: 's1', request: req({ id: 'r8', templateId: 'tp3' }) },
      { kind: 'something', spaceId: 's1', templateId: 'tp1' },
      { kind: 'sync', spaceId: 's1', senderId: M1, templates: [], requests: [] },
      { kind: 'request_sync', spaceId: 's1', requesterId: M1 },
    ];
    for (const msg of relays) step('a', 'relay', { msg, myId: MOD }, () => S.applyRelayAction(msg as never, MOD));
    step('a', 'relay', { msg: relays[0], myId: OTHER_MOD }, () => S.applyRelayAction(relays[0] as never, OTHER_MOD));

    const incoming = (name: string, spaceId: string, senderId: string, templates: unknown[], requests: unknown[], myId: string) => {
      scenario(`incoming ${name}`, both({ aregoland_booking_templates: [tmpl(), tmpl({ id: 'tp2', spaceId: 's2', slots: [] }), tmpl({ id: 'tp3', createdBy: OTHER_MOD, slots: [] })] }));
      step('a', 'incoming', { spaceId, senderId, templates, requests, myId }, () => S.applyIncomingSync(spaceId, senderId, templates as never, requests as never, myId));
    };
    incoming('replaces', 's1', MOD, [tmpl({ title: 'neu', slots: [] }), tmpl({ id: 'tp4', slots: [] })], [req({ status: 'accepted' }), req({ id: 'r5', templateId: 'tp4' })], M1);
    incoming('empty', 's1', MOD, [], [], M1);
    incoming('other moderator', 's1', OTHER_MOD, [], [], M1);
    incoming('other house kept', 's2', MOD, [], [], M2);
    incoming('forged moderator', 's1', MOD, [tmpl({ id: 'f1', createdBy: OTHER_MOD }), tmpl({ id: 'f2', createdBy: M2 })], [], M1);
    incoming('forged house', 's1', MOD, [tmpl({ id: 'f3', spaceId: 's9' })], [], M1);
    incoming('foreign requests', 's1', MOD, [tmpl()], [req({ id: 'x1', requestedBy: M2 }), req({ id: 'x2', templateId: 'tp3' }), req({ id: 'x3' })], M1);
    incoming('requests is a string', 's1', MOD, [], 'ab', M1);
    incoming('templates is no list', 's1', MOD, 5 as never, [], M1);

    // ── who speaks, the outbox key ──────────────────────────────────────────
    scenario('actor');
    const msgs: unknown[] = [...relays, { kind: 'sync', senderId: 5 }, { kind: 'book_slot' }, { kind: 'submit_request' }, { kind: 'submit_request', request: null },
      { kind: 'submit_request', request: { requestedBy: 7 } }, { kind: 'request_sync', requesterId: '' }, {}, null, undefined, 5, 'x', []];
    for (const m of msgs) {
      step('q', 'actor', { msg: m }, () => S.bookingRelayActor(m as never));
      for (const peer of [M1, MOD, '', null, undefined]) step('q', 'fromPeer', { msg: m, peerId: peer }, () => S.bookingRelayFromPeer(m as never, peer));
    }
    for (const m of [...relays, { kind: 'submit_request', request: {} }, { kind: 'sync' }]) step('q', 'pendingKey', { msg: m }, () => P.bookingPendingKey(m as never));

    return {
      note: 'Card 5 bookings (4025, card 6 6.12): each scenario starts on an empty store with its seed; each step is the adapter call (part bookings, act or question k, name q, argument text a with day-core.ts marks; new ids and today handed in) with the web answer ret ({"throws":"TypeError"}) and the stored texts after. The clock stands at now.',
      sources: ['src/app/lib/booking.ts', 'src/app/lib/booking-sync.ts', 'src/app/lib/booking-pending.ts', 'src/app/lib/day-core.ts'],
      now: FIXED_NOW,
      cases: scenarios,
    };
  } finally {
    if (hadCrypto) Object.defineProperty(g, 'crypto', hadCrypto); else delete g.crypto;
    if (hadWindow) Object.defineProperty(g, 'window', hadWindow); else delete g.window;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch); else delete g.dispatchEvent;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.cases.flatMap((c) => c.steps);
  if (steps.length < 300) problems.push('day-bookings: fewer steps than written');
  for (const name of ['templates', 'requests', 'slots', 'addTemplate', 'updateSlot', 'addRequest', 'purge', 'memberView', 'distribute', 'answerSync', 'book', 'cancel', 'relay', 'incoming', 'actor', 'fromPeer', 'pendingKey']) {
    if (!steps.some((st) => st.q === name)) problems.push(`day-bookings: no ${name} step`);
  }
  if (!steps.some((st) => st.ret === '{"throws":"TypeError"}')) problems.push('day-bookings: no TypeError step');
  return problems;
}
