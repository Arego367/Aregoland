/**
 * Day task-reward vectors (N2, card 5 part 2 „tasks", fourth piece, 3897ad;
 * card 5 5.60, 2944d #22, 2944q/z, 1979f, 3300c): the points for done tasks,
 * written by the web app's own functions (`task-rewards.ts`) —
 *
 *   * the reward settings `aregoland_reward_config`: reading every stored shape
 *     (named examples always canonical, a custom scheme clamped), saving and an
 *     incoming value from an own device (the frozen weeks merged, never lost);
 *   * the frozen weeks: cleaning what arrives (only Mondays, counts bounded,
 *     the same week from two devices merged), folding past 520 weeks into one
 *     sum, merging two states;
 *   * a guardian's value: read strictly (no unknown field, no ledger, nothing
 *     clamped, at most 512 characters), its payload, the child's current value,
 *     applying it (the child's weeks stay);
 *   * the activity per day from my own done tasks (my entry account-wide, a
 *     shared series and a called-off task give none), the Monday of a day, the
 *     points, bonus and streak, settling the past weeks.
 *
 * Each scenario starts on an empty store with its `seed`; each step is the
 * adapter's call — part `tasks`, act or question `k`, name `q`, the argument
 * text `a` (`day-core.ts` marks, `own` = the own device ids) — with the web
 * answer (`ret`), the platform's answers the core may ask for (`in`: the local
 * day of a stamp), the events and the stored text after.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_task_rewards.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = ['aregoland_reward_config'] as const;

interface Step { k: 'q' | 'a'; q: string; a: string; ret: string; in?: unknown; ev: string[]; after: { store: Record<string, string | null> } }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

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

const OWN2 = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const OWN3 = 'a3a3a3a3a3a3a3a3a3a3a3a3';
const PEER = 'b1b1b1b1b1b1b1b1b1b1b1b1';

/** Weeks of the ledger from `monday` on, one per week. */
function weeksFrom(monday: string, n: number, over: (i: number) => Record<string, unknown> = () => ({})): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const d = new Date(`${monday}T00:00:00Z`);
  for (let i = 0; i < n; i += 1) {
    out.push({ w: d.toISOString().slice(0, 10), tasks: 3, days: 6, bonus: 5, goal: 6, ...over(i) });
    d.setUTCDate(d.getUTCDate() + 7);
  }
  return out;
}

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-task-rewards-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { events.push(e.type); return true; },
    configurable: true, writable: true,
  });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  const quiet = [console.error, console.warn, console.info] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const { toDateStr } = await import('../../../src/app/lib/calendar-grid');
    const R = await import('../../../src/app/lib/task-rewards');

    const after = () => ({ store: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])) });
    const ownEvents = () => events.filter((e) => e === R.REWARD_EVENT);

    /** The platform's answer: the local day of every text in the call. */
    const clockIn = (extra: unknown[]) => {
      const texts = new Set<string>();
      const walk = (v: unknown) => {
        if (typeof v === 'string') { texts.add(v); return; }
        if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
      };
      for (const x of extra) walk(x);
      const days: Record<string, string | null> = {};
      for (const t of texts) { const d = new Date(t); days[t] = Number.isNaN(d.getTime()) ? null : toDateStr(d); }
      return { days };
    };

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, config?: string) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const seed: Record<string, string> = {};
      if (config !== undefined) seed.aregoland_reward_config = config;
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
      cur = { name, seed, steps: [] };
      scenarios.push(cur);
    };
    const step = (k: 'q' | 'a', q: string, args: Record<string, unknown>, call: () => unknown) => {
      events.length = 0;
      const inn = clockIn([args]);
      let ret: string;
      try {
        ret = dayText({ v: call() });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        ret = j({ throws: 'TypeError' });
      }
      cur.steps.push({ k, q, a: dayText(args), ret, in: inn, ev: ownEvents(), after: after() });
    };

    // ── the settings: reading every stored shape ────────────────────────────
    const configs: unknown[] = [
      undefined, null, 5, 'text', [], {},
      { enabled: false, preset: 'push', scheme: { weeklyBonus: 1, weeklyGoalDays: 1 } },
      { enabled: 'yes', preset: 'custom', scheme: { weeklyBonus: 12.5, weeklyGoalDays: 9 } },
      { preset: 'custom', scheme: { weeklyBonus: -2.5, weeklyGoalDays: 0.5 } },
      { preset: 'custom', scheme: { weeklyBonus: 900, weeklyGoalDays: '3' } },
      { preset: 'custom', scheme: null }, { preset: 'custom' }, { preset: 'pointsOnly' }, { preset: 'nope' },
      { preset: 'gentle', ledger: { weeks: weeksFrom('2026-09-28', 2) } },
    ];
    scenario('normalise');
    for (const c of configs) step('q', 'rwNormalize', { c }, () => R.normalizeRewardConfig(c as never));
    for (const text of [undefined, '', 'not json', 'null', '"x"', j({ enabled: false, preset: 'push' }), j({ preset: 'custom', scheme: { weeklyBonus: 7, weeklyGoalDays: 4 }, ledger: { weeks: weeksFrom('2026-10-05', 1) } })]) {
      scenario(`load ${text === undefined ? 'nothing' : text.slice(0, 20)}`, text);
      step('q', 'rwLoad', {}, () => R.loadRewardConfig());
      step('q', 'rwCurrentGuardian', {}, () => R.currentGuardianRewardSetting());
    }

    // ── the frozen weeks ─────────────────────────────────────────────────────
    scenario('ledger');
    const ledgers: unknown[] = [
      undefined, null, 'x', [], {}, { weeks: 'x' }, { weeks: [] },
      { weeks: [null, 5, { w: 7 }, { w: '2026-10-07' }, { w: '2026-10-5' }, { w: '0026-01-05' }, { w: '2026-10-05', tasks: -3, days: 9.7, bonus: 600, goal: 0 }, { w: '2026-10-05', tasks: 8, days: 2, bonus: 20, goal: 6 }, { w: '2026-09-28', tasks: 'many' }] },
      { weeks: [{ w: '2026-10-05', tasks: 1, days: 1, bonus: 5, goal: 6 }, { w: '2026-10-05', tasks: 1, days: 1, bonus: 5, goal: 7 }] },
      { weeks: weeksFrom('2026-09-21', 3), carry: { until: '2026-09-30', tasks: 40.9, bonusPoints: -1, weeksMet: 2 } },
      { carry: { until: '2026-09-30' } }, { carry: { until: 5 } }, { carry: 'x', weeks: weeksFrom('2026-09-21', 1) },
      { weeks: weeksFrom('2016-01-04', 523, (i) => (i % 2 ? { days: 2 } : { bonus: 0 })) },
      { weeks: weeksFrom('2016-01-04', 522), carry: { until: '2015-12-28', tasks: 10, bonusPoints: 5, weeksMet: 1 } },
    ];
    for (const raw of ledgers) step('q', 'rwNormalizeLedger', { raw }, () => R.normalizeLedger(raw));
    const la = { weeks: weeksFrom('2026-09-21', 2) };
    const lb = { weeks: weeksFrom('2026-09-28', 2, () => ({ tasks: 9, bonus: 20 })), carry: { until: '2026-09-07', tasks: 3, bonusPoints: 0, weeksMet: 0 } };
    for (const [a, b] of [[undefined, la], [la, undefined], [la, lb], [lb, la], [{ ...lb, carry: { until: '2026-09-07', tasks: 9, bonusPoints: 0, weeksMet: 0 } }, lb]] as Array<[unknown, unknown]>) {
      step('q', 'rwMerge', { a, b }, () => R.mergeRewardLedgers(a as never, b as never));
    }

    // ── saving, an incoming value, a guardian's value ───────────────────────
    const stored = j({ enabled: true, preset: 'gentle', scheme: { weeklyBonus: 5, weeklyGoalDays: 6 }, ledger: { weeks: weeksFrom('2026-09-21', 2) } });
    scenario('save and incoming', stored);
    step('a', 'rwSave', { config: { enabled: false, preset: 'custom', scheme: { weeklyBonus: 30, weeklyGoalDays: 3 } } }, () => R.saveRewardConfig({ enabled: false, preset: 'custom', scheme: { weeklyBonus: 30, weeklyGoalDays: 3 } }));
    step('a', 'rwSave', { config: { enabled: true, preset: 'push', scheme: { weeklyBonus: 1, weeklyGoalDays: 1 }, ledger: { weeks: weeksFrom('2026-10-05', 1) } } }, () => R.saveRewardConfig({ enabled: true, preset: 'push', scheme: { weeklyBonus: 1, weeklyGoalDays: 1 }, ledger: { weeks: weeksFrom('2026-10-05', 1) } } as never));
    for (const value of [null, 'x', 5, { enabled: false }, { preset: 'pointsOnly', ledger: { weeks: weeksFrom('2026-09-14', 1), carry: { until: '2026-08-31', tasks: 4, bonusPoints: 5, weeksMet: 1 } } }]) {
      // The incoming apply is the sync engine's; the adapter calls it through `rwApplyIncoming`.
      step('a', 'rwApplyIncoming', { value }, () => R.applyIncomingRewardConfig(value));
    }
    scenario('guardian', stored);
    const raws: unknown[] = [
      j({ enabled: true, preset: 'push' }), j({ enabled: false, preset: 'custom', scheme: { weeklyBonus: 50, weeklyGoalDays: 4 } }),
      j({ enabled: true, preset: 'gentle', scheme: null }), j({ enabled: true, preset: 'gentle', scheme: 3 }), j({ enabled: true, preset: 'gentle', scheme: [1] }),
      j({ enabled: true, preset: 'custom', scheme: { weeklyBonus: 501, weeklyGoalDays: 4 } }), j({ enabled: true, preset: 'custom', scheme: { weeklyBonus: 5.5, weeklyGoalDays: 4 } }),
      j({ enabled: true, preset: 'custom', scheme: { weeklyBonus: 5, weeklyGoalDays: 0 } }), j({ enabled: true, preset: 'custom', scheme: [] }), j({ enabled: true, preset: 'custom' }),
      j({ enabled: 1, preset: 'push' }), j({ enabled: true, preset: 'other' }), j({ enabled: true, preset: 'push', ledger: {} }), j({ enabled: true, preset: 'push', __proto__x: 1 }),
      `{"enabled":true,"preset":"push","x":"${'y'.repeat(500)}"}`, 'not json', '[]', 'null', '', { enabled: true, preset: 'push' }, null, 7,
    ];
    // 4456g: the named examples the settings screens offer, as the web exports them.
    step('q', 'rwPresets', {}, () => R.REWARD_PRESETS);
    for (const raw of raws) step('q', 'rwParseGuardian', { raw }, () => R.parseGuardianRewardSetting(raw));
    for (const s of [{ enabled: true, preset: 'push', scheme: { weeklyBonus: 20, weeklyGoalDays: 6 } }, { enabled: false, preset: 'custom', scheme: { weeklyBonus: 7, weeklyGoalDays: 2, extra: 1 } }]) {
      step('q', 'rwGuardianPayload', { s }, () => R.guardianRewardPayload(s as never));
    }
    for (const s of [{ enabled: true, preset: 'gentle', scheme: { weeklyBonus: 5, weeklyGoalDays: 6 } }, { enabled: true, preset: 'custom', scheme: { weeklyBonus: 8, weeklyGoalDays: 3 } }, { enabled: false, preset: 'custom', scheme: { weeklyBonus: 8, weeklyGoalDays: 3 } }]) {
      step('a', 'rwApplyGuardian', { s }, () => R.applyGuardianRewardSetting(s as never));
    }

    // ── activity, Monday, points, settling ──────────────────────────────────
    scenario('activity');
    const M = (deviceId: string, status: string) => ({ deviceId, name: 'N', status, updatedAt: '2026-10-10T08:00:00.000Z' });
    const tasks = [
      { id: 'a', status: 'done', completedAt: '2026-10-20T22:30:00.000Z' },
      { id: 'b', status: 'done', updatedAt: '2026-10-19T10:00:00.000Z' },
      { id: 'c', status: 'done', dueDate: '2026-10-18' },
      { id: 'd', status: 'done', completedAt: 'not a time', dueDate: '2026-10-17' },
      { id: 'e', status: 'done', parentTaskId: 'a', completedAt: '2026-10-20T08:00:00.000Z' },
      { id: 'f', status: 'done', cancelledAt: '2026-10-20T08:00:00.000Z', completedAt: '2026-10-20T08:00:00.000Z' },
      { id: 'g', status: 'open', recurrence: 'FREQ=DAILY', completedDates: { '2026-10-19': 2, '2026-10-20': 1, '2026-10-21': 0, '2026-10-22': -1, x: '3' } },
      { id: 'h', status: 'open', recurrence: 'FREQ=DAILY', invitedMembers: [M(PEER, 'open')], completedDates: { '2026-10-19': 5 } },
      { id: 'i', status: 'open', invitedMembers: [M(PEER, 'open'), M(OWN3, 'done')], completedAt: '2026-10-16T12:00:00.000Z' },
      { id: 'k', status: 'done', invitedMembers: [M(PEER, 'done')], completedAt: '2026-10-16T12:00:00.000Z' },
      { id: 'l', status: 'open', invitedMembers: [M(OWN2, 'done')], updatedAt: '2026-10-15T23:30:00.000Z' },
      { id: 'm', status: 'done' },
    ];
    const own = [OWN2, OWN3];
    step('q', 'rwActivity', { tasks, myDeviceId: OWN2, own }, () => R.rewardActivityByDay(tasks as never, OWN2, new Set(own)));
    step('q', 'rwActivity', { tasks: [], myDeviceId: OWN2, own }, () => R.rewardActivityByDay([], OWN2, new Set(own)));
    for (const day of ['2026-10-21', '2026-10-25', '2026-10-26', '2026-01-01', '2024-02-29', '2026-13-40', '0026-03-04', '2026-10', 'x', '']) {
      step('q', 'rwMonday', { day }, () => R.mondayOf(day));
    }
    const act = { '2026-10-05': 1, '2026-10-06': 2, '2026-10-07': 1, '2026-10-08': 1, '2026-10-09': 1, '2026-10-10': 1, '2026-10-12': 1, '2026-10-13': 1, '2026-10-14': 1, '2026-10-15': 1, '2026-10-16': 1, '2026-10-17': 1, '2026-10-19': 3, '2026-10-21': 1, '2026-10-30': 4, bad: 2, '2026-10-20': 0 };
    const scheme = { weeklyBonus: 5, weeklyGoalDays: 6 };
    const frozen = { weeks: [{ w: '2026-10-05', tasks: 2, days: 2, bonus: 20, goal: 2 }, { w: '2026-10-19', tasks: 9, days: 7, bonus: 50, goal: 1 }, { w: '2026-09-28', tasks: 4, days: 6, bonus: 5, goal: 6 }], carry: { until: '2026-09-21', tasks: 10, bonusPoints: 15, weeksMet: 3 } };
    for (const [a, s, today, ledger] of [
      [act, scheme, '2026-10-21', undefined], [act, scheme, '2026-10-21', frozen], [act, { weeklyBonus: 0, weeklyGoalDays: 6 }, '2026-10-21', undefined],
      [act, scheme, '2026-10-25', frozen], [{}, scheme, '2026-10-21', undefined], [act, scheme, '2026-10-21', { weeks: [], carry: { until: '2026-10-26', tasks: 99, bonusPoints: 9, weeksMet: 9 } }],
      [{ '2026-10-19': 1, '2026-10-20': 1, '2026-10-21': 1, '2026-10-22': 1, '2026-10-23': 1, '2026-10-24': 1 }, scheme, '2026-10-24', undefined],
    ] as Array<[Record<string, number>, Record<string, number>, string, unknown]>) {
      step('q', 'rwCompute', { activity: a, scheme: s, today, ledger }, () => R.computeReward(a, s as never, today, ledger as never));
      step('q', 'rwSettleLedger', { activity: a, scheme: s, today, ledger }, () => R.settleRewardLedger(a, s as never, today, ledger as never));
    }
    scenario('settle weeks', stored);
    step('a', 'rwSettleWeeks', { activity: act, today: '2026-10-21' }, () => R.settleRewardWeeks(act, '2026-10-21'));
    step('a', 'rwSettleWeeks', { activity: act, today: '2026-10-21' }, () => R.settleRewardWeeks(act, '2026-10-21'));
    scenario('settle weeks off', j({ enabled: false, preset: 'gentle' }));
    step('a', 'rwSettleWeeks', { activity: act, today: '2026-10-21' }, () => R.settleRewardWeeks(act, '2026-10-21'));

    return {
      note: 'Card 5 task rewards (3897ad): each scenario starts on an empty store with seed; each step is the adapter call (part tasks, k, q, argument text a with day-core.ts marks; own = the own device ids), the web answer ret, the platform answers the core may ask for (in: the local day of a stamp), the change events and the stored text after.',
      sources: ['src/app/lib/task-rewards.ts', 'src/app/lib/day-core.ts'],
      keys: [...KEYS],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (!hadWindow) delete g.window;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 100) problems.push('day-task-rewards: fewer steps than written');
  if (!steps.some((s) => s.q === 'rwParseGuardian' && s.ret === '{"v":null}' && s.a.includes('ledger'))) problems.push('day-task-rewards: a guardian value with a ledger is no longer refused');
  return problems;
}
