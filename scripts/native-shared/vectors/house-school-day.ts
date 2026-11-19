/**
 * House school day vectors (N2 follow-up 4459c; Spaces 6.40, 218c/219b/
 * 3404): the children's care configs (`aregoland_child_schedule_configs`)
 * and the holidays (`aregoland_school_holidays`) with their writers, the
 * house sync's replacement of one house's records (with the caller's
 * `keepLocal` rule), which care blocks count and a child's day plan over the
 * house timetable — written by the web app's own `school-schedule.ts`.
 *
 * Same harness as `people.ts`: every step is one web function with its
 * arguments as JSON text (absent = `undefined`) and its answer `ret` (JSON
 * text, or the error it threw); `seed` steps lay raw texts into the store;
 * `after.store` is what the store holds after the step. A step with `keep`
 * runs `replaceConfigsForSpace` with a rule that keeps the configs whose id
 * it lists; `asked` = the ids the rule was asked for, in order. Since 4459c
 * the file is an adapter over the core (card 11 part `school`), so writing
 * this file runs the core — the committed file is the web app's behaviour
 * from before the switch, which the core must keep
 * (`core/tests/vectors_house_school_day.rs`).
 */
import { type Scenario, type Step, give, j, play, problemsOf, text, throws, withRig } from './people';

const CONFIGS = 'aregoland_child_schedule_configs';
const HOLIDAYS = 'aregoland_school_holidays';
const LESSONS = 'aregoland_timetable_entries';
const KEYS = [CONFIGS, HOLIDAYS, LESSONS] as const;

const K1 = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const K2 = 'a7a7a7a7a7a7a7a7a7a7a7a7';

const step = (op: string, args: Record<string, unknown>): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
const seed = (key: string, raw: string | null): Step => ({ op: 'seed', key, raw: raw === null ? null : raw });

const cfg = (id: string, childId: string, spaceId: string, more: Record<string, unknown> = {}) => ({ id, childId, spaceId, ...more });

const CONFIG_CRUD: Scenario = {
  name: 'care configs: writers and readers',
  steps: [
    step('loadConfigs', {}),
    step('addConfig', { config: { childId: K1, spaceId: 's', ogsStart: '11:45', ogsEnd: '16:00', busArrival: '07:30' } }),
    step('addConfig', { config: { childId: K2, spaceId: 's', hortStart: '12:00' } }),
    step('addConfig', { config: { childId: K1, spaceId: 't', busDeparture: '13:10', notes: 'Oma holt ab' } }),
    step('addConfig', { config: { childId: K1, spaceId: 's', id: 'own', updatedAt: 'alt' } }),
    step('loadConfigs', {}),
    step('configByChild', { childId: K1, spaceId: 's' }),
    step('configByChild', { childId: K1, spaceId: 't' }),
    step('configByChild', { childId: K2, spaceId: 't' }),
    step('configByChild', { spaceId: 's' }),
    step('configsBySpace', { spaceId: 's' }),
    step('configsBySpace', { spaceId: 'x' }),
    step('configsBySpace', {}),
    { op: 'updateFirst', patch: j({ ogsEnd: '15:30', notes: 'neu', spaceId: 'u', id: 'neu-id' }) },
    step('updateConfig', { id: 'missing', patch: { ogsEnd: '1' } }),
    step('saveConfigs', { configs: [cfg('a', K1, 's'), null] }),
    step('loadConfigs', {}),
    step('configByChild', { childId: K1, spaceId: 's' }),
    step('configByChild', { childId: K2, spaceId: 's' }),
    step('configsBySpace', { spaceId: 's' }),
    step('updateConfig', { id: 'zz', patch: { notes: 'x' } }),
    seed(CONFIGS, '{"a":1}'),
    step('loadConfigs', {}),
    step('configByChild', { childId: K1, spaceId: 's' }),
    step('configsBySpace', { spaceId: 's' }),
    step('addConfig', { config: { childId: K1, spaceId: 's' } }),
    seed(CONFIGS, '[kaputt'),
    step('loadConfigs', {}),
    step('configsBySpace', { spaceId: 's' }),
    seed(CONFIGS, '"abc"'),
    step('configByChild', { childId: K1, spaceId: 's' }),
    seed(CONFIGS, 'null'),
    step('loadConfigs', {}),
    step('configsBySpace', { spaceId: 's' }),
    seed(CONFIGS, '["x",5,{"childId":"k","spaceId":"s","id":7}]'),
    step('configByChild', { spaceId: 's' }),
    step('configByChild', { childId: 'k', spaceId: 's' }),
    step('configsBySpace', {}),
    step('updateConfig', { id: 7, patch: { notes: 'sieben' } }),
    step('loadConfigs', {}),
    step('updateConfig', {}),
  ],
};

const SYNC_BASE = [
  cfg('c1', K1, 's', { updatedAt: '2026-10-21T10:00:00.000Z', ogsStart: '11:45', ogsEnd: '16:00' }),
  cfg('c2', K2, 's', { updatedAt: '2026-10-21T10:00:00.000Z' }),
  cfg('c3', K1, 't', { updatedAt: '2026-10-21T10:00:00.000Z' }),
  cfg('c4', K1, 's'),
];

const CONFIG_SYNC: Scenario = {
  name: "care configs: a house sync's replacement",
  steps: [
    step('saveConfigs', { configs: SYNC_BASE }),
    step('replaceConfigs', { spaceId: 's', remote: [cfg('c1', K1, 's', { updatedAt: '2026-10-21T11:00:00.000Z' }), cfg('r1', K2, 's'), cfg('o1', K1, 'other')] }),
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [cfg('c1', K1, 's', { updatedAt: '2026-10-21T09:00:00.000Z', ogsEnd: 'alt' })] }), keep: j(['c1', 'c2', 'c4']) },
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [cfg('c1', K1, 's', { updatedAt: '2026-10-21T10:00:00.000Z', ogsEnd: 'gleich' }), cfg('c4', K1, 's', { ogsEnd: 'neu' })] }), keep: j(['c1', 'c4']) },
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [cfg('c2', K2, 's', { updatedAt: '2026-10-21T12:00:00.000Z', n: 1 }), cfg('c2', K2, 's', { updatedAt: '2026-10-21T08:00:00.000Z', n: 2 })] }), keep: j(['c2']) },
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [cfg('c2', K2, 's', { updatedAt: '2026-10-21T08:00:00.000Z', n: 2 }), cfg('c2', K2, 's', { updatedAt: '2026-10-21T12:00:00.000Z', n: 1 })] }), keep: j(['c2']) },
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [] }), keep: j([]) },
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [{ id: 'c1', spaceId: 's', updatedAt: 5 }, { id: 'c2', spaceId: 's', updatedAt: null }] }), keep: j(['c1', 'c2']) },
    step('saveConfigs', { configs: [...SYNC_BASE, { spaceId: 's', childId: K2 }] }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [{ spaceId: 's', childId: K2, x: 1 }] }), keep: j([null]) },
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [{ id: { o: 1 }, spaceId: 's' }, cfg('c3', K1, 's')] }), keep: j(['c3', 'c1']) },
    step('saveConfigs', { configs: SYNC_BASE }),
    step('replaceConfigs', { remote: [cfg('x', K1, undefined as unknown as string), { childId: 'none' }] }),
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [null] }), keep: j(['c1']) },
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: { length: 1 } }), keep: j(['c1']) },
    step('saveConfigs', { configs: SYNC_BASE }),
    { ...step('replaceConfigs', { spaceId: 's', remote: 'abc' }), keep: j(['c1']) },
    step('saveConfigs', { configs: [...SYNC_BASE, null] }),
    { ...step('replaceConfigs', { spaceId: 's', remote: [] }), keep: j(['c1']) },
    seed(CONFIGS, '{"a":1}'),
    { ...step('replaceConfigs', { spaceId: 's', remote: [cfg('c9', K1, 's')] }), keep: j([]) },
    seed(CONFIGS, null),
    { ...step('replaceConfigs', { spaceId: 's', remote: [cfg('c9', K1, 's')] }), keep: j(['c9']) },
    { op: 'full' },
    step('replaceConfigs', { spaceId: 's', remote: [cfg('c10', K1, 's')] }),
    step('loadConfigs', {}),
    { op: 'notFull' },
    step('loadConfigs', {}),
  ],
};

const hol = (id: string, spaceId: string, startDate: unknown, endDate: unknown, more: Record<string, unknown> = {}) => ({ id, spaceId, title: 'Ferien', startDate, endDate, type: 'holiday', ...more });

const HOLIDAY_STEPS: Scenario = {
  name: 'holidays: writers, readers and the house sync',
  steps: [
    step('loadHolidays', {}),
    step('addHoliday', { holiday: { spaceId: 's', title: 'Herbstferien', startDate: '2026-10-26', endDate: '2026-11-06', type: 'holiday' } }),
    step('addHoliday', { holiday: { spaceId: 's', title: 'Brückentag', startDate: '2026-11-20', endDate: '2026-11-20', type: 'closure' } }),
    step('addHoliday', { holiday: { spaceId: 't', title: 'Andere', startDate: '2026-11-01', endDate: '2026-11-30', id: 'eigen' } }),
    ...['2026-10-25', '2026-10-26', '2026-11-01', '2026-11-06', '2026-11-07', '2026-11-20', '2026-11-21', '2026-11-6', ''].map((date) => step('holidayForDate', { spaceId: 's', date })),
    step('holidayForDate', { spaceId: 't', date: '2026-11-20' }),
    step('holidayForDate', { spaceId: 's' }),
    step('holidayForDate', { date: '2026-11-20' }),
    step('holidaysBySpace', { spaceId: 's' }),
    { op: 'updateFirstHoliday', patch: j({ title: 'Lange Ferien', endDate: '2026-11-10', spaceId: 'u' }) },
    step('updateHoliday', { id: 'nope', patch: { title: 'x' } }),
    step('holidayForDate', { spaceId: 's', date: '2026-11-09' }),
    step('holidayForDate', { spaceId: 'u', date: '2026-11-09' }),
    step('deleteHoliday', { id: 'eigen' }),
    step('deleteHoliday', { id: 'nope' }),
    step('deleteHoliday', {}),
    step('saveHolidays', { holidays: [hol('h1', 's', 20261101, 20261105), hol('h2', 's', '2026-11-01', null), hol('h3', 's', null, '2026-11-30'), hol('h4', 's', ['2026-11-01'], { e: 1 }), 'roh', 7] }),
    ...['2026-11-03', 20261103, '20261103', null, 0].map((date) => step('holidayForDate', { spaceId: 's', date })),
    step('holidayForDate', { date: '2026-11-03' }),
    step('saveHolidays', { holidays: [hol('a', 's', '2026-11-01', '2026-11-02'), hol('b', 't', '2026-11-01', '2026-11-02'), null] }),
    step('holidayForDate', { spaceId: 's', date: '2026-11-01' }),
    step('holidaysBySpace', { spaceId: 's' }),
    step('deleteHoliday', { id: 'a' }),
    step('saveHolidays', { holidays: [hol('a', 's', '2026-11-01', '2026-11-02'), hol('b', 't', '2026-11-01', '2026-11-02')] }),
    step('replaceHolidays', { spaceId: 's', remote: [hol('n1', 's', '2026-12-21', '2027-01-06'), hol('n2', 'other', '2026-12-21', '2027-01-06'), hol('n3', 's', '2026-12-24', '2026-12-24')] }),
    step('replaceHolidays', { spaceId: 't', remote: [] }),
    step('replaceHolidays', { spaceId: 's', remote: [null] }),
    step('replaceHolidays', { spaceId: 's', remote: 'abc' }),
    step('replaceHolidays', { remote: [{ id: 'u1' }, { id: 'u2', spaceId: 's' }] }),
    seed(HOLIDAYS, '{"x":1}'),
    step('loadHolidays', {}),
    step('holidayForDate', { spaceId: 's', date: '2026-11-01' }),
    step('replaceHolidays', { spaceId: 's', remote: [] }),
    step('addHoliday', { holiday: { spaceId: 's' } }),
    seed(HOLIDAYS, '[kaputt'),
    step('holidaysBySpace', { spaceId: 's' }),
    step('addHoliday', { holiday: { spaceId: 's', startDate: '2026-01-01', endDate: '2026-01-01' } }),
  ],
};

const SUMMARY: Scenario = {
  name: 'which care blocks count',
  steps: [
    { ogsStart: '11:45', ogsEnd: '16:00' },
    { ogsStart: '11:45' },
    { ogsEnd: '16:00', hortStart: '12:00', hortEnd: '17:00' },
    { busArrival: '07:30' },
    { busDeparture: '13:00' },
    { busArrival: '', busDeparture: 0, ogsStart: 0, ogsEnd: '1', hortStart: 'a', hortEnd: null },
    { ogsStart: 'x', ogsEnd: 'y', hortStart: 1, hortEnd: true, busArrival: [], busDeparture: {} },
    {},
    'text',
    7,
    null,
    undefined,
  ].map((config) => step('summary', { config })),
};

const lesson = (id: string, weekday: number, startTime: unknown, endTime: unknown, more: Record<string, unknown> = {}) =>
  ({ id, spaceId: 's', subject: `Fach ${id}`, teacherId: 't', teacherName: 'Frau Berg', room: 'R1', weekday, startTime, endTime, status: 'normal', ...more });

const LESSON_SET = [
  lesson('l3', 1, '10:00', '10:45'),
  lesson('l1', 1, '08:00', '08:45'),
  lesson('l2', 1, '08:45', '09:30', { status: 'substitution', substituteTeacherName: 'Herr Ast', substituteRoom: 'R9' }),
  lesson('l4', 1, '11:00', '11:30', { status: 'substitution' }),
  lesson('l5', 1, '10:30', '11:15', { status: 'cancelled', room: undefined }),
  lesson('l6', 2, '09:00', '09:45', { teacherName: null, room: 7 }),
  lesson('l7', 2, '09:00', '09:45', { subject: 'Zweite' }),
  lesson('l8', 3, '08:00', '08:45', { status: 'substitution', substituteTeacherName: null, substituteRoom: null, room: 'R3' }),
  { ...lesson('l9', 1, '09:00', '09:15'), spaceId: 'other' },
];

// 2026-11-16 is a Monday; 2026-11-20 a Friday (a closure day below).
const DAY = (date: string, childId: string = K1, spaceId: string | undefined = 's') => step('dayPlan', { childId, date, spaceId });

const DAY_PLAN: Scenario = {
  name: "a child's day plan",
  steps: [
    step('saveLessons', { lessons: LESSON_SET }),
    step('saveConfigs', { configs: [cfg('c1', K1, 's', { busArrival: '07:30', ogsStart: '11:45', ogsEnd: '16:00', hortStart: '12:00', busDeparture: '16:15' }), cfg('c2', K2, 's', { ogsStart: '11:45', hortStart: '12:00', hortEnd: '17:00', busDeparture: '' })] }),
    step('saveHolidays', { holidays: [hol('h1', 's', '2026-11-20', '2026-11-20', { type: 'closure' })] }),
    ...['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23'].map((d) => DAY(d)),
    DAY('2026-11-16', K2),
    DAY('2026-11-16', 'unbekannt'),
    DAY('2026-11-16', K1, 't'),
    DAY('2026-11-16', K1, undefined),
    DAY('kaputt'),
    DAY(''),
    // The care blocks alone, an evening bus before the lessons' end.
    step('saveLessons', { lessons: [] }),
    DAY('2026-11-16'),
    // Gaps, overlaps and doubles: a break only where one lesson ends before the next starts.
    step('saveLessons', { lessons: [lesson('a', 1, '08:00', '09:00'), lesson('b', 1, '08:30', '09:15'), lesson('c', 1, '09:15', '10:00'), lesson('d', 1, '09:15', '09:45'), lesson('e', 1, '11:00', '10:00'), lesson('f', 1, '7:00', '07:30')] }),
    DAY('2026-11-16'),
    // Times beyond printable ASCII sort as the platform collates them.
    step('saveLessons', { lessons: [lesson('u1', 1, 'Ä 10', 'Ä 11'), lesson('u2', 1, 'A 10', 'A 11'), lesson('u3', 1, 'a 09', 'a 10'), lesson('u4', 1, 'Z 01', 'Z 02')] }),
    DAY('2026-11-16'),
    // A start time that is no text: alone it is never compared; in a list it throws.
    step('saveLessons', { lessons: [lesson('n1', 1, 800, 845)] }),
    DAY('2026-11-16'),
    step('saveLessons', { lessons: [lesson('n1', 1, '08:00', '08:45'), lesson('n2', 1, 900, 945)] }),
    DAY('2026-11-16'),
    step('saveLessons', { lessons: [lesson('n1', 1, null, '08:45'), lesson('n2', 1, '09:00', '09:45')] }),
    DAY('2026-11-16'),
    step('saveLessons', { lessons: [lesson('n1', 1, '08:00', '08:45'), null] }),
    DAY('2026-11-16'),
    DAY('2026-11-21'),
    DAY('kaputt'),
    step('saveLessons', { lessons: [lesson('n1', 1, '08:00', '08:45')] }),
    step('saveConfigs', { configs: [cfg('c1', K1, 's', { busArrival: 730, ogsStart: '11:45', ogsEnd: '16:00' })] }),
    DAY('2026-11-16'),
    step('saveConfigs', { configs: [cfg('c1', K1, 's', { busArrival: '07:30' }), null] }),
    DAY('2026-11-16'),
    DAY('2026-11-16', K2),
    step('saveConfigs', { configs: ['roh', cfg('c1', K1, 's')] }),
    DAY('2026-11-16', undefined),
    step('saveHolidays', { holidays: [null] }),
    DAY('2026-11-16'),
    seed(HOLIDAYS, '{"x":1}'),
    DAY('2026-11-21'),
  ],
};

export const SCENARIOS = [CONFIG_CRUD, CONFIG_SYNC, HOLIDAY_STEPS, SUMMARY, DAY_PLAN];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps(full: (on: boolean) => void) {
  const S = await import('../../../src/app/lib/school-schedule');
  const T = await import('../../../src/app/lib/timetable');
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'seed':
        if (a.raw === null) localStorage.removeItem(a.key as string);
        else localStorage.setItem(a.key as string, a.raw as string);
        return { ret: null };
      case 'full': full(true); return { ret: null };
      case 'notFull': full(false); return { ret: null };
      case 'loadConfigs': return { ret: text(S.loadScheduleConfigs()) };
      case 'saveConfigs': return { ret: text(S.saveScheduleConfigs(val(a.configs) as never)) };
      case 'addConfig': return { ret: text(S.addScheduleConfig(val(a.config) as never)) };
      case 'updateConfig': return { ret: text(S.updateScheduleConfig(val(a.id) as never, val(a.patch) as never)) };
      case 'updateFirst': return { ret: text(S.updateScheduleConfig(S.loadScheduleConfigs()[0].id, val(a.patch) as never)) };
      case 'configByChild': return { ret: text(S.getConfigByChild(val(a.childId) as never, val(a.spaceId) as never)) };
      case 'configsBySpace': return { ret: text(S.getConfigsBySpace(val(a.spaceId) as never)) };
      case 'replaceConfigs': {
        if (a.keep === undefined) return { ret: text(S.replaceConfigsForSpace(val(a.spaceId) as never, val(a.remote) as never)) };
        const keep = val(a.keep) as unknown[];
        const asked: unknown[] = [];
        try {
          const ret = text(S.replaceConfigsForSpace(val(a.spaceId) as never, val(a.remote) as never, (c) => { asked.push(c.id ?? null); return keep.includes(c.id ?? null); }));
          return { ret, extra: { asked } };
        } catch (e) {
          // A throw records what the rule was asked before it (`in`).
          give({ asked });
          throw e;
        }
      }
      case 'loadHolidays': return { ret: text(S.loadHolidays()) };
      case 'saveHolidays': return { ret: text(S.saveHolidays(val(a.holidays) as never)) };
      case 'addHoliday': return { ret: text(S.addHoliday(val(a.holiday) as never)) };
      case 'updateHoliday': return { ret: text(S.updateHoliday(val(a.id) as never, val(a.patch) as never)) };
      case 'updateFirstHoliday': return { ret: text(S.updateHoliday(S.loadHolidays()[0].id, val(a.patch) as never)) };
      case 'deleteHoliday': return { ret: text(S.deleteHoliday(val(a.id) as never)) };
      case 'holidaysBySpace': return { ret: text(S.getHolidaysBySpace(val(a.spaceId) as never)) };
      case 'holidayForDate': return { ret: text(S.getHolidayForDate(val(a.spaceId) as never, val(a.date) as never)) };
      case 'replaceHolidays': return { ret: text(S.replaceHolidaysForSpace(val(a.spaceId) as never, val(a.remote) as never)) };
      case 'summary': return { ret: text(S.getScheduleSummary(val(a.config) as never)) };
      case 'saveLessons': return { ret: text(T.saveTimetableEntries(val(a.lessons) as never)) };
      case 'dayPlan': return { ret: text(S.buildDayPlan(val(a.childId) as never, val(a.date) as never, val(a.spaceId) as never)) };
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('house-school-day-4459c', KEYS, async (rig) => {
    const op = await rigOps((on) => rig.setFull(on));
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: 'Card 6 house school day (4459c, core part `school` of card 11): every step is one web function of school-schedule.ts with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or the error it threw); seed = a raw text laid into the store; keep = the ids the keepLocal rule keeps, asked = the ids it was asked for; after.store = what the store holds after the step.',
      sources: ['src/app/lib/school-schedule.ts', 'src/app/lib/timetable.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-school-day', [
    ['no day plan had a break', (s) => s.op === 'dayPlan' && typeof s.ret === 'string' && s.ret.includes('"Pause"')],
    ['no holiday emptied a day', (s) => s.op === 'dayPlan' && s.ret === '[]'],
    ['no broken record threw', (s) => throws(s)],
    ['no kept config survived a sync', (s) => s.op === 'replaceConfigs' && Array.isArray((s as Record<string, unknown>).asked)],
  ]);
}
