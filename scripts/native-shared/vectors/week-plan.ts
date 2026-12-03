/**
 * Week plan vectors (N2 follow-up 4460v; card 5 5.63): the Wochenplan
 * helper, written by the web app's own `week-plan.ts` —
 *
 *   * the week: its Monday, its seven days and the seven days before, over
 *     ordinary days, month, year and clock-change weeks, small and large
 *     years and dates that cannot be read (a value that is no string throws);
 *   * the handled-weeks marker `aregoland_week_plan_handled`: read (only its
 *     strings), asked for a week, marked (no doubles, the weeks from eight
 *     before the CURRENT week on, sorted; also with today left to the clock
 *     and on a full store);
 *   * when the weekly impulse is due (the current and the next week only,
 *     while not handled);
 *   * last week's meals copied onto this week (same weekday, a meal with the
 *     same name — trimmed, case aside —, time block and slot on the target
 *     day skipped, also among those added in the same run; a meal the full
 *     store refused not counted; broken plans that make the web throw).
 *
 * Same harness as `people.ts`: arguments as JSON text in the day border's
 * form (absent = `undefined`), the answer, the events, the store after.
 * Since 4460v the file is an adapter over the core, so writing this file
 * runs the core (`core/tests/vectors_week_plan.rs`).
 */
import { type Scenario, type Step, play, problemsOf, text, withRig } from './people';
import { dayText, dayValue } from '../../../src/app/lib/day-core';

const HANDLED = 'aregoland_week_plan_handled';
const PLAN = 'aregoland_meal_plan';
const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) out[k] = dayText(v);
  return out;
};
const put = (key: string, raw: string | null): Step => ({ op: 'put', key, raw });
const j = JSON.stringify;

const DAYS: unknown[] = [
  '2026-07-13', '2026-07-15', '2026-07-19', '2026-07-20', '2027-01-01', '2026-12-31', '2024-02-29', '2025-03-02',
  '2026-03-29', '2026-03-30', '2026-10-25', '2026-10-26', '2026-01-01', '2026-02-30', '2026-13-01', '2026-7-5',
  '0099-01-07', '0001-01-01', '10000-01-01', '-001-01-01', '2026-07-13T10:00', '2026-07', 'x', '', ' 2026-07-13',
  5, null, undefined, ['2026-07-13'],
];

const WEEKS: Scenario = { name: 'the week', steps: DAYS.flatMap((day) => [step('weekStart', { day }), step('weekDays', { day }), step('previousWeekDays', { day })]) };

const RAW_HANDLED: (string | null)[] = [null, '', 'x', '{}', '"2026-07-13"', '5', '[]', j(['2026-07-13', 5, null, 'x', { a: 1 }, '2026-07-06'])];

const MARKER: Scenario[] = [
  { name: 'the marker read', steps: RAW_HANDLED.flatMap((raw) => [put(HANDLED, raw), step('handled'), step('isHandled', { day: '2026-07-15' }), step('isHandled', { day: '2026-07-06' })]) },
  {
    name: 'marking weeks',
    steps: [
      step('mark', { day: '2026-07-15', today: '2026-07-15' }), step('handled'), step('isHandled', { day: '2026-07-19' }),
      step('mark', { day: '2026-07-13', today: '2026-07-15' }),
      step('mark', { day: '2026-05-20', today: '2026-07-15' }),
      step('mark', { day: '2026-05-17', today: '2026-07-15' }),
      step('mark', { day: '2027-03-01', today: '2026-07-15' }), step('isHandled', { day: '2026-07-15' }),
      step('mark', { day: '2026-07-20', today: '2026-09-15' }),
      step('mark', { day: '2026-12-30', today: '2026-12-30' }),
      step('mark', { day: '2026-07-15' }),
      step('mark', { day: 'x', today: '2026-07-15' }),
      step('mark', { day: '2026-07-15', today: 'x' }),
      step('mark', { day: 5, today: '2026-07-15' }),
      step('mark', { day: '2026-07-15', today: null }),
    ],
  },
  {
    name: 'marking over odd lists',
    steps: [
      put(HANDLED, j(['x', '2026-07-06', 5, '2026-07-06', '2025-01-06', '2026-05-18', '2026-05-11', '2026-05-25', 'A', ''])),
      step('mark', { day: '2026-07-15', today: '2026-07-15' }),
      put(HANDLED, '{"a":1}'), step('mark', { day: '2026-07-15', today: '2026-07-15' }),
    ],
  },
  {
    name: 'a refusing store',
    steps: [
      put(HANDLED, j(['2026-07-06'])), { op: 'full', on: true },
      step('mark', { day: '2026-07-15', today: '2026-07-15' }), step('isHandled', { day: '2026-07-15' }), step('due', { day: '2026-07-15', today: '2026-07-15' }),
      { op: 'full', on: false }, step('handled'),
    ],
  },
];

const DUE: Scenario = {
  name: 'the weekly impulse',
  steps: [
    ...['2026-07-13', '2026-07-19', '2026-07-20', '2026-07-26', '2026-07-27', '2026-07-12', '2026-06-01', 'x'].map((day) => step('due', { day, today: '2026-07-15' })),
    step('due', { day: '2026-12-28', today: '2026-12-31' }), step('due', { day: '2027-01-04', today: '2026-12-31' }),
    step('due', { day: 'x', today: 'x' }), step('due', { day: '2026-07-15', today: 'x' }),
    put(HANDLED, j(['2026-07-13'])), step('due', { day: '2026-07-15', today: '2026-07-15' }), step('due', { day: '2026-07-21', today: '2026-07-15' }),
    put(HANDLED, j(['2026-07-20'])), step('due', { day: '2026-07-15', today: '2026-07-15' }), step('due', { day: '2026-07-21', today: '2026-07-15' }),
    step('due', { day: 5, today: '2026-07-15' }), step('due', { day: '2026-07-15', today: 5 }),
  ],
};

const M = (date: string, title: unknown, o: Record<string, unknown> = {}) => ({ id: `m-${date}-${String(title)}`, date, title, createdAt: 'c', updatedAt: 'u', ...o });

const copyScenario = (name: string, plan: string | null, days: unknown[], full = false): Scenario => ({
  name,
  steps: [put(PLAN, plan), ...(full ? [{ op: 'full', on: true }] : []), ...days.map((day) => step('copy', { day }))],
});

const COPY: Scenario[] = [
  copyScenario('copied, then not again', j([
    M('2026-07-06', 'Spaghetti', { meal: 'lunch', recipeId: 'r1' }), M('2026-07-06', 'Brot', { meal: 'dinner' }),
    M('2026-07-08', 'Suppe', { timeBlockId: 'tb1' }), M('2026-07-12', 'Pizza', { meal: '' }), M('2026-07-13', 'heute'), M('2026-07-01', 'älter'),
  ]), ['2026-07-15', '2026-07-15', '2026-07-19', '2026-07-22']),
  copyScenario('doubles by name, block and slot', j([
    M('2026-07-06', 'Spaghetti', { meal: 'lunch' }), M('2026-07-06', ' spaghetti ', { meal: 'lunch' }), M('2026-07-06', 'SPAGHETTI', { meal: 'dinner' }),
    M('2026-07-06', 'Spaghetti', { meal: 'lunch', timeBlockId: 'tb' }), M('2026-07-06', 'Spaghetti', { meal: 'lunch', timeBlockId: null }),
    M('2026-07-13', 'spaghetti', { meal: 'lunch', timeBlockId: '' }), M('2026-07-07', 'ÄPFEL'), M('2026-07-14', 'äpfel'),
    M('2026-07-08', 'Reis', { meal: 0 }), M('2026-07-15', 'Reis', { meal: '' }), M('2026-07-09', 'Nudeln', { meal: 1 }), M('2026-07-16', 'Nudeln', { meal: '1' }),
    M('2026-07-10', 'Tee', { timeBlockId: { a: 1 } }), M('2026-07-17', 'Tee', { timeBlockId: { a: 1 } }), M('2026-07-10', 'Tee', { timeBlockId: { a: 1 } }),
    M('2026-07-11', 'Kaffee', { timeBlockId: 5 }), M('2026-07-11', 'Kaffee', { timeBlockId: 5 }), M('2026-07-12', 'ﬀ '), M('2026-07-12', 'FF'),
  ]), ['2026-07-13', '2026-07-13']),
  copyScenario('odd plans', null, ['2026-07-15']),
  copyScenario('a plan that is no list', '{"a":1}', ['2026-07-15']),
  copyScenario('odd members', j([
    5, 'x', [1], { date: '2026-07-06' }, M('2026-07-06', 'A', { extra: { z: 1 }, recipeId: null }), M('2026-07-07', 'B', { meal: 'snack', recipeId: 7 }),
  ]), ['2026-07-15']),
  copyScenario('a null in the plan', j([M('2026-07-06', 'A'), null]), ['2026-07-15']),
  copyScenario('a name that is no text on the target day', j([
    M('2026-07-06', 'A'), M('2026-07-06', 'B'), M('2026-07-07', 'C'), M('2026-07-14', 7),
  ]), ['2026-07-15']),
  copyScenario('a source name that is no text', j([M('2026-07-06', 'A'), M('2026-07-06', 5), M('2026-07-06', 5)]), ['2026-07-15', '2026-07-15']),
  copyScenario('a source name that is no text, target taken', j([M('2026-07-06', 5), M('2026-07-13', 'X')]), ['2026-07-15']),
  copyScenario('unreadable days', j([M('0NaN-NaN-NaN', 'A', { timeBlockId: { a: 1 } }), M('0NaN-NaN-NaN', 'B', { timeBlockId: [1] }), M('0NaN-NaN-NaN', 'B', { timeBlockId: [1] })]), ['x', 'x']),
  copyScenario('a day that is no text', j([M('2026-07-06', 'A')]), [5, null]),
  copyScenario('a refusing store', j([M('2026-07-06', 'A'), M('2026-07-06', 'A'), M('2026-07-07', 'B')]), ['2026-07-15'], true),
  {
    name: 'a store that refuses, then takes',
    steps: [put(PLAN, j([M('2026-07-06', 'A'), M('2026-07-07', 'B')])), { op: 'full', on: true }, step('copy', { day: '2026-07-15' }), { op: 'full', on: false }, step('copy', { day: '2026-07-15' }), step('copy', { day: '2026-07-15' })],
  },
];

export const SCENARIOS = [WEEKS, ...MARKER, DUE, ...COPY];

const val = (t: unknown): unknown => (t === undefined ? undefined : dayValue(JSON.parse(t as string)));

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const W = await import('../../../src/app/lib/week-plan');
  return async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    const day = val(a.day) as string;
    switch (st.op) {
      case 'put':
        if (a.raw === null) localStorage.removeItem(a.key as string);
        else localStorage.setItem(a.key as string, a.raw as string);
        return { ret: null };
      case 'weekStart': return { ret: text(W.weekStartIso(day)) };
      case 'weekDays': return { ret: text(W.weekDayIsos(day)) };
      case 'previousWeekDays': return { ret: text(W.previousWeekDayIsos(day)) };
      case 'handled': return { ret: text(W.loadHandledWeeks()) };
      case 'isHandled': return { ret: text(W.isWeekHandled(day)) };
      case 'mark':
        if (a.today === undefined) W.markWeekHandled(day);
        else W.markWeekHandled(day, val(a.today) as string);
        return { ret: null };
      case 'due': return { ret: text(W.isWeekPlanImpulseDue(day, val(a.today) as string)) };
      case 'copy': return { ret: text(W.copyPreviousWeekMeals(day)) };
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('week-plan-4460v', [HANDLED, PLAN], async (rig) => {
    const op = await rigOps();
    const full = async (st: Step) => {
      if (st.op !== 'full') return false;
      rig.setFull(st.on === true);
      return true;
    };
    const played = await play(rig, SCENARIOS, full, op);
    return {
      note: 'Card 5 Wochenplan helper (4460v): every step is one web function of week-plan.ts with its arguments as JSON text in the day border form (absent = undefined), its answer ret (JSON text, or the error it threw), the events it fired and the two store keys after it (put: a raw store text; full: the store refuses writes). mark without today takes the step clock\'s day; copy adds through meal-plan.ts (ids from the seeded crypto).',
      sources: ['src/app/lib/week-plan.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  type S = { op: string; ret: unknown };
  return problemsOf(doc, 'week-plan', [
    ['no week started on a Monday', (s) => s.op === 'weekStart' && s.ret === '"2026-07-13"'],
    ['no impulse was due', (s) => s.op === 'due' && s.ret === 'true'],
    ['no meal was copied', (s) => (s as S).op === 'copy' && typeof s.ret === 'string' && Number(s.ret) > 0],
    ['no copy threw', (s) => (s as S).op === 'copy' && typeof s.ret === 'object' && s.ret !== null],
  ]);
}
