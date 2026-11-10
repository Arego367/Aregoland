/**
 * Pocket money credit vectors (cover 4456, piece 4456h): the credit half of
 * `pocket-money.ts` (11.14) — written by the web app's own code before it
 * asked the core:
 *
 *   * the credit dates of a rule (weekly on a weekday, monthly on a day,
 *     bounds, a rule that is none, days the app did not write);
 *   * the due dates of a schedule and the credits it carries (carried ones
 *     first, closed periods, the running one; one per day; the caller's id);
 *   * closing a schedule at a change, where its history begins, the first
 *     start after it, lifting stored credits into `carried`, the union of two
 *     `carried` lists, the merge of a received schedule;
 *   * the shape a received history must have; the credit id.
 *
 * Each step: its arguments, the answer (or that it threw), and the platform's
 * `Date.parse` of every text in the arguments, plain and with `T00:00:00Z`
 * (taken from the inputs, whoever parses). Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_pocket_money_credit.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('pocket-money-credit-vectors-4456h');
  const RealDate = Date;
  const NOW = Date.UTC(2026, 10, 10, 12, 0, 0);
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(NOW);
      else super(...(a as [number]));
    }
    static now() { return NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const P = await import('../../../src/app/lib/pocket-money');
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (op: string, label: string, args: Record<string, unknown>, run: () => unknown) => steps.push({ step: { op, label, args }, run });

    const W = (weekday: unknown) => ({ rhythm: 'weekly', weekday });
    const M = (dayOfMonth: unknown) => ({ rhythm: 'monthly', dayOfMonth });

    // ── The credit dates of a rule ──
    for (const [label, rule, from, until] of [
      ['weekly Monday, a month', W(1), '2026-03-01', '2026-03-31'],
      ['weekly Sunday from a Sunday', W(0), '2026-03-01', '2026-03-15'],
      ['weekly Saturday', W(6), '2026-03-01', '2026-03-07'],
      ['monthly 15th, half a year', M(15), '2026-01-20', '2026-07-01'],
      ['monthly 28th over the year end', M(28), '2026-11-01', '2027-02-28'],
      ['monthly 1st from the 1st', M(1), '2026-04-01', '2026-04-01'],
      ['from after until', W(1), '2026-04-10', '2026-04-01'],
      ['weekday not whole', W(1.5), '2026-03-01', '2026-03-31'],
      ['weekday missing', { rhythm: 'weekly' }, '2026-03-01', '2026-03-31'],
      ['day missing', { rhythm: 'monthly' }, '2026-03-01', '2026-03-31'],
      ['day 31', M(31), '2026-01-01', '2026-05-01'],
      ['a rhythm that is none', { rhythm: 'daily', dayOfMonth: 3 }, '2026-03-01', '2026-04-30'],
      ['a day the app did not write', W(2), '2026-3-1', '2026-03-31'],
      ['a day that does not read', W(2), 'bald', '2026-03-31'],
      ['a day 31 of February', M(5), '2026-02-31', '2026-04-30'],
      ['many years', W(3), '2026-01-01', '2126-01-01'],
      ['until a number', W(3), '2026-01-01', 20260301],
    ] as const) st('datesBetween', label, { rule, from, until }, () => P.creditDatesBetween(rule as never, from as never, until as never));

    // ── Due dates and the credits a schedule carries ──
    const sched = (extra: Record<string, unknown> = {}) => ({ active: true, rhythm: 'weekly', weekday: 1, startDate: '2026-03-02', amountCents: 500, ...extra });
    st('dueDates', 'active', { config: sched(), today: '2026-03-30' }, () => P.computeDueCreditDates(sched() as never, '2026-03-30'));
    st('dueDates', 'not active', { config: sched({ active: false }), today: '2026-03-30' }, () => P.computeDueCreditDates(sched({ active: false }) as never, '2026-03-30'));
    const full = sched({
      startDate: '2026-04-06', amountCents: 700,
      history: [{ from: '2026-03-02', until: '2026-03-23', amountCents: 500, rhythm: 'weekly', weekday: 1 }, { from: '2026-03-23', until: '2026-04-06', amountCents: 600, rhythm: 'monthly', dayOfMonth: 1 }],
      carried: [{ id: 'old-1', date: '2026-03-02', amountCents: 999 }, { id: 'old-0', date: '2026-02-23', amountCents: 300 }],
    });
    for (const today of ['2026-04-20', '2026-03-10', '2026-02-01']) {
      st('scheduled', `a full schedule to ${today}`, { schedule: full, today, child: 'K1' }, () => P.scheduledCredits(full as never, (d) => P.creditIdFor('K1', d), today));
    }
    st('scheduled', 'nothing carried or past', { schedule: sched(), today: '2026-03-16', child: 'K2' }, () => P.scheduledCredits(sched() as never, (d) => P.creditIdFor('K2', d), '2026-03-16'));
    st('scheduled', 'history not a list', { schedule: sched({ history: 5 }), today: '2026-03-16', child: 'K2' }, () => P.scheduledCredits(sched({ history: 5 }) as never, (d) => P.creditIdFor('K2', d), '2026-03-16'));

    // ── Closing, the history's root, lifting, the union ──
    const closeOf = (label: string, prev: Record<string, unknown>, today: string, legacy: unknown[]) => st('close', label, { prev, today, legacy }, () => P.closeCreditSchedule(prev as never, today, legacy as never));
    closeOf('an active weekly schedule', full, '2026-04-20', [{ id: 'leg-1', date: '2026-02-16', amountCents: 200 }]);
    closeOf('a monthly one', sched({ rhythm: 'monthly', dayOfMonth: 3, weekday: undefined }), '2026-04-20', []);
    closeOf('not active', sched({ active: false }), '2026-04-20', []);
    closeOf('starting later', sched({ startDate: '2026-05-01' }), '2026-04-20', []);
    closeOf('a legacy credit on a carried day', full, '2026-04-20', [{ id: 'aaa', date: '2026-03-02', amountCents: 1 }]);
    st('historyRoot', 'the oldest from', { schedule: full }, () => P.creditHistoryRoot(full as never));
    st('historyRoot', 'no history', { schedule: sched() }, () => P.creditHistoryRoot(sched() as never));
    st('startAfter', 'after a later until', { history: [{ until: '2026-05-01' }], today: '2026-04-20' }, () => P.startAfterHistory([{ until: '2026-05-01' }] as never, '2026-04-20'));
    st('startAfter', 'today', { history: [{ until: '2026-04-01' }], today: '2026-04-20' }, () => P.startAfterHistory([{ until: '2026-04-01' }] as never, '2026-04-20'));
    st('startAfter', 'no history', { history: [], today: '2026-04-20' }, () => P.startAfterHistory([], '2026-04-20'));
    const stored = [{ id: 'c2', kind: 'credit', date: '2026-03-09', amountCents: 500 }, { id: 'c1', kind: 'credit', date: '2026-03-02', amountCents: 500 }, { id: 'e1', kind: 'expense', date: '2026-03-01', amountCents: 50 }, { id: 'c0', kind: 'credit', date: '2026-04-01', amountCents: 500 }, { id: 'a', kind: 'credit', date: '2026-03-02', amountCents: 400 }];
    st('legacyCarried', 'credits up to the root', { stored, root: '2026-03-10' }, () => P.legacyCarriedCredits(stored as never, '2026-03-10'));
    const ca = [{ id: 'b', date: '2026-03-02', amountCents: 100 }, { id: 'x', date: '2026-03-09', amountCents: 5, extra: 1 }];
    const cb = [{ id: 'a', date: '2026-03-02', amountCents: 50 }, { id: 'x', date: '2026-03-09', amountCents: 9 }, { id: 'z', date: '2026-01-05', amountCents: 1 }];
    st('mergeCarried', 'the smaller id wins, then the larger amount', { a: ca, b: cb }, () => P.mergeCarriedCredits(ca as never, cb as never));
    st('mergeCarried', 'empty', { a: [], b: [] }, () => P.mergeCarriedCredits([], []));

    // ── A received schedule ──
    const inc = (label: string, local: unknown, remote: unknown) => st('mergeIncoming', label, { local, remote }, () => P.mergeIncomingSchedule(local as never, remote as never));
    const r1 = { ...full, updatedAt: '2026-04-20T10:00:00.000Z' };
    inc('nothing local', undefined, r1);
    inc('a newer remote', { ...full, updatedAt: '2026-04-19T10:00:00.000Z' }, r1);
    inc('an older remote with nothing new', r1, { ...full, updatedAt: '2026-04-19T10:00:00.000Z' });
    inc('an older remote with a new carried credit', r1, { ...full, updatedAt: '2026-04-19T10:00:00.000Z', carried: [{ id: 'new', date: '2026-01-05', amountCents: 1 }] });
    inc('a newer remote without a history', r1, { ...sched(), updatedAt: '2026-04-21T10:00:00.000Z' });
    inc('an older local winner without a history', { ...sched(), updatedAt: '2026-04-21T10:00:00.000Z' }, r1);
    inc('a stamp in another form', r1, { ...full, updatedAt: 'Tue, 21 Apr 2026 10:00:00 GMT' });

    // ── The shape a received history must have ──
    const valid = (label: string, c: Record<string, unknown>, prefix = 'pm-K1-') => st('validHistory', label, { c, prefix }, () => P.isValidCreditHistory(c, prefix));
    valid('a full schedule', { ...full, carried: [{ id: 'pm-K1-x', date: '2026-03-02', amountCents: 5 }] });
    valid('a carried id with another prefix', full);
    valid('no start', { history: [] });
    valid('a start before 2026', { startDate: '2025-12-31' });
    valid('a start that is no day', { startDate: '2026-02-30' });
    valid('history not a list', { startDate: '2026-04-06', history: {} });
    valid('periods out of order', { startDate: '2026-05-01', history: [{ from: '2026-03-02', until: '2026-03-23', amountCents: 5, rhythm: 'weekly', weekday: 1 }, { from: '2026-03-01', until: '2026-03-02', amountCents: 5, rhythm: 'weekly', weekday: 1 }] });
    valid('a start before the last until', { startDate: '2026-03-10', history: [{ from: '2026-03-02', until: '2026-03-23', amountCents: 5, rhythm: 'weekly', weekday: 1 }] });
    valid('cents over the cap', { startDate: '2026-04-06', history: [{ from: '2026-03-02', until: '2026-03-23', amountCents: 100001, rhythm: 'weekly', weekday: 1 }] });
    valid('a weekday 7', { startDate: '2026-04-06', history: [{ from: '2026-03-02', until: '2026-03-23', amountCents: 5, rhythm: 'weekly', weekday: 7 }] });
    valid('a day 29', { startDate: '2026-04-06', history: [{ from: '2026-03-02', until: '2026-03-23', amountCents: 5, rhythm: 'monthly', dayOfMonth: 29 }] });
    valid('too many dates', { startDate: '2126-01-01', history: [{ from: '2026-01-01', until: '2126-01-01', amountCents: 5, rhythm: 'weekly', weekday: 1 }] });
    valid('a carried day before 2026', { startDate: '2026-04-06', carried: [{ id: 'pm-K1-y', date: '2025-12-01', amountCents: 5 }] });
    valid('a carried entry that is none', { startDate: '2026-04-06', carried: [null] });
    st('creditId', 'the id of a credit', { child: 'K1', date: '2026-03-02' }, () => P.creditIdFor('K1', '2026-03-02'));

    const strings = (v: unknown, out: Set<string>) => {
      if (typeof v === 'string') out.add(v);
      else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
      else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
      else if (typeof v === 'number') out.add(String(v));
    };
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      const texts = new Set<string>();
      strings(step.args, texts);
      const parsed: Record<string, number | null> = {};
      for (const t of texts) for (const x of [t, `${t}T00:00:00Z`]) { const ms = RealDate.parse(x); parsed[x] = Number.isNaN(ms) ? null : ms; }
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      // `undefined` arguments cross as missing members: the step keeps their JSON texts.
      const argText: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(step.args as Record<string, unknown>)) argText[k] = v === undefined ? null : JSON.stringify(v);
      out.push({ op: step.op, label: step.label, args: argText, error, ret, dateParse: parsed });
    }
    return { about: 'the credit half of pocket money (cover 4456, 4456h)', now: NOW, steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown }>;
  if (!steps.some((s) => s.op === 'scheduled' && Array.isArray(s.ret) && s.ret.length > 3)) problems.push('pocket-money-credit: no schedule carried credits');
  if (!steps.some((s) => s.op === 'validHistory' && s.ret === true) || !steps.some((s) => s.op === 'validHistory' && s.ret === false)) problems.push('pocket-money-credit: the history check never both held and refused');
  return problems;
}
