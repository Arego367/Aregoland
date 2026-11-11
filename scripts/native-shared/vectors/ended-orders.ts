/**
 * The ended-order sweep beyond `delivery-store.json` (4454s, card 0 part
 * `delivery`): written by the web's own `ended-orders.ts` (ceo 3644t) —
 *
 *   * every family it sweeps (`text`, `task`, `calendar`, `chat`, `house`)
 *     and one it leaves alone (`circle`);
 *   * the held end: a contact's shared absence that holds a text's deadline
 *     past its end (the sweep waits for the held end plus the keep time), a
 *     row that is not held by an absence, and the cap after which an absence
 *     holds nothing any more;
 *   * orders without a deadline and without a kind;
 *   * both keep times (7 days, 24 h in the test world).
 *
 * Each sweep's result, what stays in the queue per target and which targets
 * the ledger names as ended afterwards (the time zone pinned to
 * Europe/Berlin: an absence's days end at local midnight); at a sweep also what the contact
 * card answers for each waiting order (`absenceHoldUntil` over the person's
 * shared absences — the answer the platform hands the core with the order). The clock is set per step; the
 * absence days lie well away from every sweep, so the local time zone does
 * not move a result. Since 4454s the sweep's rule is the core's; the
 * committed file is the web's behaviour from before
 * (`core/tests/vectors_ended_orders.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const ME = 'AL-ME-0001';
const P2 = 'AL-PEER-0002';
const P3 = 'AL-PEER-0003';
const P4 = 'AL-PEER-0004';
const T0 = FIXED_NOW; // 2026-10-21T12:00:00Z
const DAY = 86_400_000;

type Step = Record<string, unknown> & { op: string; now: number };

const SCENARIOS: Array<{ name: string; steps: Step[] }> = [
  {
    name: 'every family',
    steps: [
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: { msgId: 'm1', text: 'a' } },
      { op: 'enqueue', now: T0, family: 'task', kind: 'task', target: P2, receipt: 'ob-t', order: { taskId: 't1' } },
      { op: 'enqueue', now: T0, family: 'calendar', kind: 'calendar', target: P3, receipt: 'ob-c', order: { eventId: 'e1' } },
      { op: 'enqueue', now: T0, family: 'chat', kind: 'message-edit', target: P3, receipt: 'ob-e', order: { msgId: 'm9' } },
      { op: 'enqueue', now: T0, family: 'house', kind: 'booking', target: P4, receipt: 'ob-b', order: { bookingId: 'b1' } },
      { op: 'enqueue', now: T0, family: 'circle', kind: 'group-message', target: P4, receipt: 'ob-g', order: { msgId: 'g1' } },
      { op: 'enqueue', now: T0, family: 'text', kind: null, target: P4, receipt: 'm0', order: {} },
      { op: 'parked', now: T0, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'parked', now: T0, id: 'task-invite:t1', target: P2, receipt: 'ob-t' },
      { op: 'deadlines', now: T0 + 1, target: P2, until: T0 + 1 },
      { op: 'deadlines', now: T0 + 1, target: P3, until: T0 + 1 },
      { op: 'deadlines', now: T0 + 1, target: P4, until: T0 + 1 },
      { op: 'sweep', now: T0 + 2, keepMs: DAY },
      { op: 'sweep', now: T0 + DAY, keepMs: DAY },
      { op: 'sweep', now: T0 + 1 + DAY, keepMs: DAY },
      { op: 'sweep', now: T0 + 1 + DAY, keepMs: DAY },
      { op: 'sweep', now: T0 + 30 * DAY, keepMs: 7 * DAY },
    ],
  },
  {
    name: 'held by an absence',
    steps: [
      // P2 is away from the 22nd to the 30th: a text's deadline inside it waits for its end.
      { op: 'absence', now: T0, target: P2, from: '2026-10-22', until: '2026-10-30' },
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: { msgId: 'm1', text: 'a' } },
      { op: 'enqueue', now: T0, family: 'text', kind: 'file', target: P2, receipt: 'f1', order: { msgId: 'f1' } },
      { op: 'enqueue', now: T0, family: 'task', kind: 'task', target: P2, receipt: 'ob-t', order: { taskId: 't1' } },
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm8', order: { msgId: 'm8', text: 'b' } },
      { op: 'attempts', now: T0, target: P2, receipt: 'm8', n: 8 },
      { op: 'deadlines', now: T0 + 2 * DAY, target: P2, until: T0 + 2 * DAY },
      // the task (no hold) and the capped text leave a day after the deadline …
      { op: 'sweep', now: T0 + 3 * DAY + 1000, keepMs: DAY },
      // … the held ones only a day after the absence ended (30th + 1 day)
      { op: 'sweep', now: T0 + 8 * DAY, keepMs: DAY },
      { op: 'sweep', now: T0 + 12 * DAY, keepMs: DAY },
    ],
  },
  {
    name: 'no deadline',
    steps: [
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P3, receipt: 'm1', order: { msgId: 'm1', text: 'a' } },
      { op: 'update', now: T0 + 1, target: P3, receipt: 'm1', set: { triesUntil: null } },
      { op: 'enqueue', now: T0, family: 'house', kind: 'absence', target: P3, receipt: 'ob-a', order: { absenceId: 'a1' } },
      { op: 'sweep', now: T0 + 400 * DAY, keepMs: 7 * DAY },
    ],
  },
];

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('ended-orders-vectors-4454');
  const g = globalThis as Record<string, any>;
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  try {
    g.Date = ClockDate;
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const q = await import('../../../src/app/lib/delivery-queue');
    const l = await import('../../../src/app/lib/sending-ledger');
    const e = await import('../../../src/app/lib/ended-orders');
    const shared = await import('../../../src/app/lib/shared-contact-profiles');
    const { absenceHoldUntil } = await import('../../../src/app/lib/contact-absence');
    const { absencesOfPerson } = await import('../../../src/app/lib/contact-absence-store');
    // What the contact card holds each waiting order's deadline to, before the sweep.
    const holdsNow = () => (['text', 'task', 'calendar', 'chat', 'house', 'circle'] as const).flatMap((f) =>
      q.loadOrdersOfFamily(f).map((o) => [o.target, o.receipt,
        o.target && typeof o.triesUntil === 'number' && Number.isFinite(o.triesUntil) ? absenceHoldUntil(absencesOfPerson(o.target), o.triesUntil) : null]));
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich' }));
      q.flushDeliveryAttempts();
      l.flushSendingLedger();
      const steps = [];
      for (const s of sc.steps) {
        clock = s.now;
        const a = s as Record<string, any>;
        let result: unknown = null;
        const holds = s.op === 'sweep' ? holdsNow() : undefined;
        switch (s.op) {
          case 'enqueue': result = q.enqueueOrder(a.family, a.kind, a.target, a.receipt, a.order, 0); break;
          case 'parked': l.noteSendingParked(a.id, a.target, a.receipt); break;
          case 'deadlines': q.setOrderDeadlines(a.target, a.until, a.receipt); break;
          case 'update': q.updateOrder(a.target, a.receipt, (o) => ({ ...o, ...a.set })); break;
          case 'attempts': for (let i = 0; i < a.n; i++) result = q.noteAttempt(a.target, a.receipt); break;
          case 'absence':
            shared.saveSharedContactProfile(a.target, { displayName: 'X', absences: [{ id: 'a', from: a.from, until: a.until, text: 'Weg' }] } as never,
              new RealDate(s.now).toISOString());
            break;
          case 'sweep': result = e.sweepEndedOrders(s.now, a.keepMs); break;
          default: throw new Error(`ended-orders: unknown op ${s.op}`);
        }
        q.flushDeliveryAttempts();
        l.flushSendingLedger();
        const queue = Object.fromEntries([P2, P3, P4].map((t) => [t, q.loadOrders(t).map((o) => o.receipt).sort()]));
        const ended = Object.fromEntries(['chat:m1', 'task-invite:t1'].map((id) => [id, l.endedTargetsOf(l.readSending(id))]));
        steps.push({ args: JSON.stringify(s), result, queue, ended, ...(holds ? { holds } : {}) });
      }
      scenarios.push({ name: sc.name, steps });
    }
    return { about: 'the ended-order sweep beyond delivery-store.json (4454s, card 0 part `delivery`): every family, the held end, the cap, no deadline, both keep times', keepMs: e.endedOrderKeepMs(false), keepTestMs: e.endedOrderKeepMs(true), scenarios };
  } finally {
    g.Date = RealDate;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const all = doc.scenarios.flatMap((s) => s.steps).filter((s) => JSON.parse(s.args).op === 'sweep');
  if (!all.some((s) => (s.result as number) > 0)) bad.push('ended-orders: no sweep ever removed an order');
  return bad;
}
