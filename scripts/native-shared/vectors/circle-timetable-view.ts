/**
 * Circle timetable view vectors (N2, 4013g; card 6 part 6g for card 11.31):
 * written by the web app's own functions in `group-timetable.ts` around the
 * device's view per plan (`aregoland_timetable_view`: pictures, week or —
 * stored as nothing — the timeline): reading it, setting it, and forgetting
 * the views of plans that went. Only `pictures` and `week` count when read; a
 * plan id that names a member of `Object.prototype` reads as the plain object
 * reads it.
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step, every step records its
 * answer (`ret`, JSON text, or the error's name), the events fired and the
 * stored texts after. Arguments are JSON text (absent = `undefined`).
 *
 * Since 4013g these functions are adapters over the core
 * (`core/src/cards/circle/group_timetable.rs`, card 11's part
 * `groupTimetable`), so writing this file runs the core — the committed file
 * is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_timetable_view.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig } from './people';

const VIEW = 'aregoland_timetable_view';
export const KEYS = [VIEW] as const;

const raw = (value: unknown): Step => ({ op: 'raw', key: VIEW, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const args = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
const st = (op: string, o: Record<string, unknown> = {}): Step => ({ op, ...args(o) });
const view = (planId: unknown) => st('view', { planId });
const set = (planId: unknown, v: unknown) => st('setView', { planId, view: v });
const forget = (ids: unknown) => st('forget', { ids });

const VIEWS: Scenario = {
  name: 'the view per plan',
  steps: [
    view('p-1'),
    set('p-1', 'pictures'), view('p-1'), set('p-2', 'week'), view('p-2'),
    set('p-1', 'timeline'), view('p-1'), set('p-1', 'timeline'),
    set('p-3', 'wild'), view('p-3'), set('p-4', 'week'),
    set('constructor', 'week'), view('constructor'), view('toString'),
    set('__proto__', 'week'), view('__proto__'), set('hasOwnProperty', 'pictures'), view('hasOwnProperty'),
    forget(['p-2', 'nope', 'constructor']), view('p-2'), view('constructor'),
    forget([]), forget(['p-4', 'hasOwnProperty']), view('p-4'),
    { op: 'full', on: true }, set('p-5', 'week'), view('p-5'), forget(['p-1']), { op: 'full', on: false },
  ],
};

const STORED: Scenario = {
  name: 'the views as they lie',
  steps: ['', 'kaputt', '[]', j(['week']), 'null', '"week"', '5',
    j({ a: 'week', b: 'pictures', c: 'timeline', d: 5, e: null, f: 'WEEK', __proto__: 'week' }),
    j({ 10: 'week', 2: 'pictures', z: 'week' }),
  ].flatMap((v) => [
    raw(v), view('a'), view('b'), view('c'), view('10'), view('__proto__'),
    raw(v), set('c', 'week'), raw(v), set('a', 'timeline'), raw(v), forget(['a', 'z', '2']),
  ]),
};

export const SCENARIOS = [VIEWS, STORED];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards?.();
  const T = await import('../../../src/app/lib/group-timetable');
  return async (s: Step): Promise<{ ret: unknown }> => {
    const v = (k: string) => val((s as Record<string, unknown>)[k]) as never;
    try {
      switch (s.op) {
        case 'view': return { ret: text(T.timetableView(v('planId'))) };
        case 'setView': return { ret: text(T.setTimetableView(v('planId'), v('view'))) };
        case 'forget': T.forgetViews(v('ids')); return { ret: null };
        default: throw new Error(`timetable view vectors: no op ${s.op}`);
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('timetable view vectors:')) throw e;
      return { ret: { throws: (e as Error).name } };
    }
  };
}

export async function build() {
  const scenarios = await withRig('circle-timetable-view-4013g', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    return play(rig, SCENARIOS, common, op);
  });
  return {
    note: 'Card 11 timetable view per plan (4013g, card 6 part 6g). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), the events and the stored texts after (store = committed, shelf = waiting writes).',
    sources: ['src/app/lib/group-timetable.ts'],
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc as never, 'circle-timetable-view', [
    ['a view read back', (s) => s.op === 'view' && s.ret === '"week"'],
    ['the default', (s) => s.op === 'view' && s.ret === '"timeline"'],
    ['a refused write', (s) => s.op === 'setView' && s.ret === 'false'],
  ]);
}
