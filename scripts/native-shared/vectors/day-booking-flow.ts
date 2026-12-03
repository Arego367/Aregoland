/**
 * Day booking flow vectors (N2 follow-up 4460av; card 6 6.12, 190b, 379c,
 * 3005x, 4720c, 4882f, 4913e): what `booking-sync.ts` decided on the web
 * after the booking store moved, written by the web app's own functions —
 * a counter proposal settled, a cancelled booking's request ended, the
 * counter proposal taken, the views due after a member change, the Gast's
 * empty view, the member actions (book, cancel, request) as moderator and as
 * member, and every incoming relay message (sync, pull from a member, a
 * stranger or a Gast, a Gast's booking, a member's booking with its
 * follow-ups).
 *
 * Each scenario starts on its `seed`; each step is the question or act `q`
 * of part `bookings` (`k`), its argument text `a`, the answer text `r` the
 * core gives (where the web had no answer of that shape, the core's half as
 * the file has it — `loadSpaceMembers`' filter, `memberSignature`, the
 * plans), the events the web sent (`ev`, the web call that the step stands
 * for) and the store after (`after`). Since 4460av `booking-sync.ts` is an
 * adapter over the core (`core/src/cards/day/booking_flow.rs`,
 * `core/tests/vectors_day_booking_flow.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

interface Step { k: 'q' | 'a'; q: string; a: string; r: string; ev: string[]; after: Record<string, string> }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const MOD = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const MEM = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const GAST = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const OUT = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const j = (v: unknown) => JSON.stringify(v);

const SPACES = [{ id: 'h1', members: [
  { deviceId: MOD, role: 'founder', roles: ['founder'] },
  { deviceId: MEM, role: 'lehrer', roles: ['lehrer', 'eltern'] },
  { deviceId: GAST, role: 'guest', roles: ['guest'] },
  { deviceId: 'aregoland', role: 'member' },
  { deviceId: '' }, null, { name: 'no id' },
] }];
const slot = (id: string, extra: Record<string, unknown> = {}) => ({ id, templateId: 't1', startTime: '10:00', endTime: '10:15', status: 'free', ...extra });
const TMPL = (slots: unknown[], createdBy = MOD) => ({ id: 't1', spaceId: 'h1', title: 'Sprechtag', createdBy, date: '2026-11-20', startTime: '10:00', endTime: '11:00', slotDuration: 15, slotFlex: 'flexible', breakBetween: 0, maxBookingsPerMember: 2, slots });
const REQ = (id: string, extra: Record<string, unknown> = {}) => ({ id, templateId: 't1', spaceId: 'h1', requestedBy: MEM, message: 'bitte', status: 'pending', createdAt: '2026-11-01T10:00:00.000Z', ...extra });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-booking-flow-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { const d = (e as CustomEvent).detail; events.push(d === undefined || d === null ? e.type : `${e.type} ${JSON.stringify(d)}`); return true; },
    configurable: true, writable: true,
  });
  const quiet = [console.error, console.warn, console.info] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const BS = await import('../../../src/app/lib/booking-sync');

    const KEYS = ['aregoland_booking_requests', 'aregoland_booking_templates', 'aregoland_identity', 'aregoland_spaces'];
    const after = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k) as string]));
    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, templates: unknown[], requests: unknown[] = [], me = MOD) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const seed = { aregoland_identity: j({ deviceId: me, displayName: 'Ich' }), aregoland_spaces: j(SPACES), aregoland_booking_templates: j(templates), aregoland_booking_requests: j(requests) };
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
      cur = { name, seed, steps: [] };
      scenarios.push(cur);
      events.length = 0;
    };
    const push = (k: 'q' | 'a', q: string, args: Record<string, unknown>, r: unknown, ev: string[] = []) => {
      cur.steps.push({ k, q, a: dayText(args), r: dayText({ v: r }), ev, after: after() });
    };
    /** Runs the web call, returns the events it sent (the store's own change events left out). */
    const run = async (call: () => unknown) => {
      events.length = 0;
      await call();
      const ev = events.filter((e) => !e.startsWith('aregoland-local-'));
      events.length = 0;
      return ev;
    };

    // ── a counter proposal settled at the moderator ────────────────────────
    const SETTLE: [string, unknown[], unknown[], [string, string, string]][] = [
      ['the counter slot booked by the member', [TMPL([slot('s1'), slot('s2', { status: 'booked', bookedBy: MEM })])], [REQ('r1', { status: 'counter', counterSlotId: 's2' })], ['t1', 's2', MEM]],
      ['booked by someone else', [TMPL([slot('s2', { status: 'booked', bookedBy: GAST })])], [REQ('r1', { status: 'counter', counterSlotId: 's2' })], ['t1', 's2', MEM]],
      ['the slot still free', [TMPL([slot('s2')])], [REQ('r1', { status: 'counter', counterSlotId: 's2' })], ['t1', 's2', MEM]],
      ['another slot proposed', [TMPL([slot('s2', { status: 'booked', bookedBy: MEM })])], [REQ('r1', { status: 'counter', counterSlotId: 's3' })], ['t1', 's2', MEM]],
      ['the request already accepted', [TMPL([slot('s2', { status: 'booked', bookedBy: MEM })])], [REQ('r1', { status: 'accepted', counterSlotId: 's2' })], ['t1', 's2', MEM]],
      ['no such template', [TMPL([slot('s2', { status: 'booked', bookedBy: MEM })])], [REQ('r1', { status: 'counter', counterSlotId: 's2' })], ['t9', 's2', MEM]],
      ['the first of two requests', [TMPL([slot('s2', { status: 'booked', bookedBy: MEM })])], [REQ('r0', { status: 'pending' }), REQ('r1', { status: 'counter', counterSlotId: 's2' }), REQ('r2', { status: 'counter', counterSlotId: 's2' })], ['t1', 's2', MEM]],
    ];
    for (const [name, ts, rs, [templateId, slotId, memberId]] of SETTLE) {
      scenario(`settle: ${name}`, ts, rs);
      let r: unknown;
      const ev = await run(() => { r = BS.settleCounterRequest(templateId, slotId, memberId); });
      push('a', 'settleCounter', { templateId, slotId, memberId }, r, ev);
    }

    // ── a cancelled booking's request ───────────────────────────────────────
    const CANCEL: [string, unknown[], unknown[]][] = [
      ['the request bound to that slot', [TMPL([slot('s1'), slot('s2')])], [REQ('r1', { status: 'accepted', counterSlotId: 's1' }), REQ('r2', { status: 'accepted', counterSlotId: 's2' })]],
      ['an old one without a slot, no booking left', [TMPL([slot('s1'), slot('s2')])], [REQ('r1', { status: 'accepted' }), REQ('r2', { status: 'accepted' })]],
      ['an old one without a slot, a booking left', [TMPL([slot('s1'), slot('s3', { status: 'booked', bookedBy: MEM })])], [REQ('r1', { status: 'accepted' })]],
      ['nothing accepted', [TMPL([slot('s1')])], [REQ('r1', { status: 'counter', counterSlotId: 's2' }), REQ('r2', { status: 'pending' })]],
      ['another member', [TMPL([slot('s1')])], [REQ('r1', { status: 'accepted', counterSlotId: 's2', requestedBy: GAST })]],
      ['no template, an unbound one', [], [REQ('r1', { status: 'accepted' })]],
    ];
    for (const [name, ts, rs] of CANCEL) {
      scenario(`cancel request: ${name}`, ts, rs);
      let r: unknown;
      const ev = await run(() => { r = BS.cancelRequestOfSlot('t1', 's2', MEM); });
      push('a', 'cancelRequestOfSlot', { templateId: 't1', slotId: 's2', memberId: MEM }, r, ev);
    }

    // ── a counter proposal taken, a member's actions ────────────────────────
    for (const req of [REQ('r1', { status: 'counter', counterSlotId: 's2' }), REQ('r1', { status: 'counter' }), REQ('r1', { status: 'pending', counterSlotId: 's2' }), REQ('r1', { status: 'counter', counterSlotId: 's9' })]) {
      scenario(`take counter ${req.status} ${req.counterSlotId ?? '-'}`, [TMPL([slot('s1'), slot('s2')])], [req], MEM);
      push('q', 'counterSlot', { request: req }, req.status === 'counter' && req.counterSlotId ? req.counterSlotId : null);
      const tmpl = JSON.parse(localStorage.getItem('aregoland_booking_templates') as string)[0];
      let r: unknown;
      const ev = await run(async () => { r = await BS.takeCounterProposal('h1', tmpl, req as never, MEM); });
      push('q', 'moderates', { template: tmpl, memberId: MEM }, tmpl.createdBy === MEM, ev);
      void r;
    }
    for (const [who, createdBy] of [['member', MOD], ['moderator', MEM]] as const) {
      scenario(`member actions as ${who}`, [TMPL([slot('s1'), slot('s2', { status: 'booked', bookedBy: MEM })], createdBy)], [REQ('r1', { status: 'accepted', counterSlotId: 's2' })], MEM);
      const tmpl = () => JSON.parse(localStorage.getItem('aregoland_booking_templates') as string)[0];
      let ev = await run(() => BS.bookSlotAsMember('h1', tmpl(), 's1', MEM));
      push('q', 'moderates', { template: tmpl(), memberId: MEM }, createdBy === MEM, ev);
      ev = await run(() => BS.cancelSlotAsMember('h1', tmpl(), 's2', MEM));
      push('q', 'moderates', { template: tmpl(), memberId: MEM }, createdBy === MEM, ev);
      ev = await run(() => BS.submitRequestAsMember('h1', tmpl(), REQ('r2') as never, MEM));
      push('q', 'moderates', { template: tmpl(), memberId: MEM }, createdBy === MEM, ev);
    }
    scenario('a moderator template in the hand of aregoland', [TMPL([slot('s1')], 'aregoland')], [], MEM);
    {
      const ev = await run(() => BS.bookSlotAsMember('h1', TMPL([slot('s1')], 'aregoland') as never, 's1', MEM));
      push('q', 'relayTo', { target: 'aregoland' }, false, ev);
      push('q', 'relayTo', { target: MOD }, true);
      push('q', 'relayTo', { target: '' }, true);
    }

    // ── the members' views ──────────────────────────────────────────────────
    scenario('members with a device', [TMPL([slot('s1')])]);
    const sig = (m: { role?: unknown; roles?: unknown }) => `${String(m.role ?? '')}|${Array.isArray(m.roles) ? [...m.roles].map(String).sort().join(',') : ''}`;
    const sigs = (ms: unknown) => {
      const now = new Map<string, string>();
      for (const m of (Array.isArray(ms) ? ms : []) as any[]) if (typeof m?.deviceId === 'string' && m.deviceId) now.set(m.deviceId, sig(m));
      return [...now];
    };
    const MEMBER_SETS: unknown[] = [SPACES[0].members, [], null, undefined, [{ deviceId: MEM, role: null, roles: ['b', 'a', 'B', 'ä', 3] }, { deviceId: MEM, role: 'x' }, { deviceId: GAST, role: 7, roles: 'x' }]];
    for (const ms of MEMBER_SETS) {
      push('q', 'deviceMembers', { members: ms }, ((ms ?? []) as any[]).filter((m) => typeof m?.deviceId === 'string' && m.deviceId.length > 0));
      push('q', 'memberSigs', { members: ms }, sigs(ms));
    }
    const B0 = new Map(sigs(SPACES[0].members));
    const N1 = new Map([...B0, [OUT, 'member|'], [MEM, 'lehrer|eltern']]);
    for (const [before, now, my] of [[undefined, B0, MOD], [B0, B0, MOD], [B0, N1, MOD], [B0, N1, OUT], [new Map(), N1, MOD], [N1, B0, MOD]] as [Map<string, string> | undefined, Map<string, string>, string][]) {
      push('q', 'changed', { before: before ? [...before] : null, now: [...now], myId: my }, BS.changedMembers(before, now, my));
    }
    scenario('views for viewers', [TMPL([slot('s1')])]);
    for (const ids of [[MEM, GAST], [GAST, OUT, MEM], []]) {
      const msgs = BS.distributionMessages('h1', MOD, ids);
      const visible = msgs.map((m) => BS.bookingVisibleTo('h1', m.to));
      push('q', 'forViewers', { spaceId: 'h1', moderatorId: MOD, msgs, visible }, BS.forViewers('h1', MOD, msgs));
    }
    push('q', 'emptyView', { spaceId: 'h1', moderatorId: MOD }, { kind: 'sync', spaceId: 'h1', senderId: MOD, templates: [], requests: [] });
    scenario('views after a member change', [TMPL([slot('s1')])]);
    {
      const ev1 = await run(() => BS.distributeOnMemberChange());
      const moved = [{ ...SPACES[0], members: [...SPACES[0].members.slice(0, 2), { deviceId: GAST, role: 'lehrer', roles: ['lehrer'] }, { deviceId: OUT, role: 'guest' }] }];
      localStorage.setItem('aregoland_spaces', j(moved));
      const ev2 = await run(() => BS.distributeOnMemberChange());
      push('q', 'memberSigs', { members: SPACES[0].members }, sigs(SPACES[0].members), ev1);
      push('q', 'changed', { before: sigs(SPACES[0].members), now: sigs(moved[0].members), myId: MOD }, BS.changedMembers(new Map(sigs(SPACES[0].members)), new Map(sigs(moved[0].members)), MOD), ev2);
    }

    // ── an incoming relay message ───────────────────────────────────────────
    const RELAYS: [string, Record<string, unknown>, boolean | undefined, boolean | undefined][] = [
      ['a sync', { kind: 'sync', spaceId: 'h1', senderId: MEM, templates: [], requests: [] }, undefined, undefined],
      ['a member pulls', { kind: 'request_sync', spaceId: 'h1', requesterId: MEM }, true, true],
      ['a Gast pulls', { kind: 'request_sync', spaceId: 'h1', requesterId: GAST }, true, false],
      ['a stranger pulls', { kind: 'request_sync', spaceId: 'h1', requesterId: OUT }, false, false],
      ['a member books', { kind: 'book_slot', spaceId: 'h1', templateId: 't1', slotId: 's2', memberId: MEM }, undefined, true],
      ['a Gast books', { kind: 'book_slot', spaceId: 'h1', templateId: 't1', slotId: 's1', memberId: GAST }, undefined, false],
      ['a Gast asks', { kind: 'submit_request', spaceId: 'h1', request: REQ('r5', { requestedBy: GAST }) }, undefined, false],
      ['a member asks', { kind: 'submit_request', spaceId: 'h1', request: REQ('r5') }, undefined, true],
      ['a member cancels', { kind: 'cancel_slot', spaceId: 'h1', templateId: 't1', slotId: 's3', memberId: MEM }, undefined, undefined],
      ['a Gast cancels', { kind: 'cancel_slot', spaceId: 'h1', templateId: 't1', slotId: 's1', memberId: GAST }, undefined, undefined],
      ['an unknown kind', { kind: 'other', spaceId: 'h1' }, undefined, undefined],
    ];
    for (const [name, msg, member, visible] of RELAYS) {
      scenario(`relay: ${name}`, [TMPL([slot('s1'), slot('s2'), slot('s3', { status: 'booked', bookedBy: MEM })])], [REQ('r1', { status: 'counter', counterSlotId: 's2' }), REQ('r2', { status: 'accepted', counterSlotId: 's3' })]);
      const kind = msg.kind;
      const plan = (facts: Record<string, unknown>): Record<string, unknown> => {
        if (kind === 'sync') return { do: 'incoming' };
        if (kind === 'request_sync') {
          if (!('member' in facts)) return { need: msg.requesterId, facts: ['member', 'visible'] };
          if (!facts.member) return { do: 'none' };
          return { do: 'answer', empty: !facts.visible };
        }
        if ((kind === 'book_slot' || kind === 'submit_request') && !('visible' in facts)) return { need: BS.bookingRelayActor(msg as never), facts: ['visible'] };
        if ((kind === 'book_slot' || kind === 'submit_request') && !facts.visible) return { do: 'distribute' };
        return { do: 'apply', ...(kind === 'book_slot' ? { follow: 'settle' } : kind === 'cancel_slot' ? { follow: 'cancelRequest' } : {}) };
      };
      const first = plan({});
      if ('need' in first) push('q', 'relayPlan', { msg }, first);
      const facts = kind === 'request_sync' ? { member, visible } : (kind === 'book_slot' || kind === 'submit_request') ? { visible } : {};
      const ev = await run(() => BS.handleBookingRelay(msg as never));
      push('q', 'relayPlan', 'need' in first ? { msg, ...facts } : { msg }, plan(facts), ev);
    }

    return {
      note: 'Card 5 booking flow (4460av): each scenario starts on its seed; each step is act or question k, name q of part bookings, the argument text a and the answer text r the core must give (src/app/lib/day-core.ts marks undefined and non-finite numbers), the web events ev and the whole store after.',
      sources: ['src/app/lib/booking-sync.ts', 'src/app/lib/day-core.ts'],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

/** The clock stands still. */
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

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 60) problems.push('day-booking-flow: fewer steps than written');
  if (!steps.some((s) => s.q === 'settleCounter' && s.r === '{"v":true}')) problems.push('day-booking-flow: a counter proposal is no longer settled');
  if (!steps.some((s) => s.q === 'relayPlan' && s.r.includes('"do":"answer","empty":true'))) problems.push('day-booking-flow: a Gast\'s pull is no longer answered empty');
  if (!steps.some((s) => s.q === 'forViewers' && s.r.includes('"templates":[],"requests":[]'))) problems.push('day-booking-flow: a Gast no longer gets the empty view');
  return problems;
}
