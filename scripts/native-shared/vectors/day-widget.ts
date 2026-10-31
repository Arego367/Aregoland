/**
 * Day widget vectors (N2, card 5 part 10, cover 4027; 5.56, 697, 2944d,
 * 2944s, Forgejo #58/#63): the days and month grids of the Android home
 * screen widgets' snapshot, written by the web app's own `buildSnapshot()`
 * (`day-widget.ts`) —
 *
 *   * the rolling days of the widget (the „Tage" count of
 *     `aregoland_calendar_days_config` cut to 1..7, one day more than shown,
 *     the selected weekdays), per day in sections: appointments (series and
 *     spans per day, today's ended ones out, all-day first, then by start)
 *     with the birthdays of the day, the free-standing tasks (today the
 *     overdue and woken ones, other days what is due there, a series only
 *     its occurrence of that day, sub-tasks and trigger-locked ones out),
 *     one section per list in list order and one for tasks whose list is
 *     gone;
 *   * the month grid of this month and the next: per cell the day and the
 *     first entry's mark and title (appointment, then task, then birthday),
 *     titles cut to 40 and only with names allowed, ticked occurrences out;
 *   * the widget filter (appointments, tasks, lists), names allowed or the
 *     neutral words.
 *
 * Each scenario starts on an empty store with its `seed`, at its local time
 * `now` (Europe/Berlin); each step is the adapter's call — part `widget`,
 * question `snapshot`, the argument text `a` (`day-core.ts` marks; the local
 * day and minute, the month, whether names may show, the section titles
 * and neutral words in the app language, the birthdays Alltag shows —
 * gathered by the web) — with what the core answers: the web snapshot
 * without what only the web makes (the time stamp, the theme, the day and
 * month labels, the weekday names, the widget's sentences; a start time is
 * written in the app language by the adapter — here German, where it reads
 * as stored).
 *
 * Once the web switch lands `buildSnapshot()` is the adapter over the core,
 * so writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_widget.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

interface Step { q: string; a: string; ret: string; in: unknown }
interface Scenario { name: string; now: string; nowMs: number; seed: Record<string, string>; steps: Step[] }

type Rec = Record<string, unknown>;
const j = (v: unknown) => JSON.stringify(v);

const T0 = '2026-01-01T00:00:00.000Z';
const ev = (o: Rec): Rec => ({ id: 'e', title: 'Termin', date: '2026-10-21', startTime: '10:00', duration: '1h', color: 'violet', reminders: [], updatedAt: T0, ...o });
const task = (o: Rec): Rec => ({ id: 't', title: 'Aufgabe', status: 'open', createdAt: T0, updatedAt: T0, ...o });
const list = (o: Rec): Rec => ({ id: 'l', title: 'Liste', createdAt: T0, updatedAt: T0, ...o });
const bday = (o: Rec): Rec => ({ id: 'bd', name: 'Oma', date: '10-21', reminders: [], updatedAt: T0, ...o });

/** The appointments of the base world: around 21 October 2026. */
const EVENTS: Rec[] = [
  ev({ id: 'e1', title: 'Zahnarzt', startTime: '09:00', duration: '30min' }),
  ev({ id: 'e2', title: 'Ganztag', startTime: '00:00', duration: 'allday' }),
  ev({ id: 'e3', title: 'Später', startTime: '16:30', duration: '2h' }),
  ev({ id: 'e4', title: 'Läuft', startTime: '13:30', duration: 'custom', customDurationMinutes: 90 }),
  ev({ id: 'e5', title: 'Custom ohne Dauer', startTime: '08:00', duration: 'custom' }),
  ev({ id: 'e6', title: 'Viertel', startTime: '13:45', duration: '15min' }),
  ev({ id: 'e7', title: 'Wöchentlich', date: '2026-10-07', startTime: '18:00', duration: '1h', rrule: 'FREQ=WEEKLY;BYDAY=WE', exdates: ['2026-10-14'] }),
  ev({ id: 'e8', title: 'Mehrtägig', date: '2026-10-20', startTime: '20:00', duration: 'custom', customDurationMinutes: 2 * 1440, endDate: '2026-10-22' }),
  ev({ id: 'e9', title: 'Nur für andere', startTime: '11:00', organizerAttending: false }),
  ev({ id: 'e10', title: 'Morgen', date: '2026-10-22', startTime: '07:15', duration: '1h' }),
  ev({ id: 'e11', title: '  Ein sehr langer Titel, der im Monatsraster gekappt werden muss   ', date: '2026-11-03', startTime: '12:00' }),
  ev({ id: 'e12', title: 'Unbekannte Dauer', date: '2026-10-23', startTime: '09:00', duration: 'weird' }),
  ev({ id: 'e13', title: 'Monatlich', date: '2026-09-30', startTime: '10:00', rrule: 'FREQ=MONTHLY;BYMONTHDAY=-1' }),
  ev({ id: 'e14', title: 'Silvester', date: '2026-12-31', startTime: '23:00', duration: '2h' }),
];
const TASKS: Rec[] = [
  task({ id: 't1', title: 'Ohne Datum' }),
  task({ id: 't2', title: 'Überfällig', dueDate: '2026-10-19' }),
  task({ id: 't3', title: 'Morgen fällig', dueDate: '2026-10-22' }),
  task({ id: 't4', title: 'Erledigt', status: 'done', dueDate: '2026-10-21' }),
  task({ id: 't5', title: 'Geweckt', status: 'snoozed', snoozedUntil: '2026-10-21T08:00:00.000Z' }),
  task({ id: 't6', title: 'Noch im Schlaf', status: 'snoozed', snoozedUntil: '2026-10-23T08:00:00.000Z', dueDate: '2026-10-23' }),
  task({ id: 't7', title: 'Täglich', dueDate: '2026-10-01', recurrence: 'FREQ=DAILY', completedDates: { '2026-10-21': 1, '2026-10-30': 2 } }),
  task({ id: 't8', title: 'Montags', dueDate: '2026-10-05', recurrence: 'FREQ=WEEKLY;BYDAY=MO' }),
  task({ id: 't9', title: 'Unteraufgabe', parentTaskId: 't1' }),
  task({ id: 't10', title: 'Einkauf Milch', listId: 'l1' }),
  task({ id: 't11', title: 'Einkauf Brot', listId: 'l1', dueDate: '2026-10-22' }),
  task({ id: 't12', title: 'Waise', listId: 'gone' }),
  task({ id: 't13', title: 'Gesperrt', dependsOn: [{ sourceTaskId: 't3', threshold: 1 }] }),
  task({ id: 't18', title: 'Offen geschaltet', dependsOn: [{ sourceTaskId: 't4', threshold: 1 }] }),
  task({ id: 't19', title: 'Nach Termin', dependsOn: [{ sourceEventId: 'e1' }] }),
  task({ id: 't14', title: 'Liste zwei', listId: 'l2', dueDate: '2026-10-21' }),
  task({ id: 't15', title: 'Serie ohne Datum', recurrence: 'FREQ=DAILY' }),
  task({ id: 't16', title: 'November', dueDate: '2026-11-15' }),
  task({ id: 't17', title: 'Termin-Trigger', dependsOn: [{ sourceEventId: 'e10' }] }),
];
const LISTS: Rec[] = [list({ id: 'l2', title: 'Zweite Liste' }), list({ id: 'l1', title: 'Einkauf' })];
const BIRTHDAYS: Rec[] = [bday({ id: 'bd1' }), bday({ id: 'bd2', name: 'Opa', date: '11-02', year: 1940 }), bday({ id: 'bd3', name: 'Schalttag', date: '02-29' }), bday({ id: 'bd4', name: 'Zweite', date: '10-21' })];

const world = (o: Rec = {}): Rec => ({
  aregoland_calendar_events: EVENTS,
  aregoland_tasks: TASKS,
  aregoland_task_lists: LISTS,
  aregoland_calendar_birthdays: BIRTHDAYS,
  aregoland_notifications: { widgetTitles: true },
  ...o,
});

/** Local times (Europe/Berlin) the scenarios run at. */
const AT = {
  afternoon: [2026, 9, 21, 14, 0],
  morning: [2026, 9, 21, 0, 0],
  lateEvening: [2026, 9, 21, 23, 59],
  monthEnd: [2026, 9, 31, 10, 0],
  yearEnd: [2026, 11, 31, 22, 30],
  leap: [2028, 1, 28, 9, 0],
  march: [2027, 2, 28, 12, 0],
} as const;

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-widget-vectors');
  const g = globalThis as Record<string, unknown>;
  const saved: Array<[string, PropertyDescriptor | undefined]> = [];
  const put = (name: string, value: unknown) => {
    saved.push([name, Object.getOwnPropertyDescriptor(g, name)]);
    Object.defineProperty(g, name, { value, configurable: true, writable: true });
  };
  put('dispatchEvent', () => true);
  put('addEventListener', () => {});
  put('removeEventListener', () => {});
  if (!Object.getOwnPropertyDescriptor(g, 'window')) put('window', g);
  // The theme is not applied: `resolveThemeColors` answers null (the widget's own colours).
  put('document', { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} });
  put('getComputedStyle', () => ({ getPropertyValue: () => '', color: '' }));
  put('navigator', { userAgent: 'node', language: 'de', languages: ['de'], onLine: true });
  // `buildSnapshot` reads the clock with `new Date()`: the scenario's time.
  const RealDate = Date;
  let nowMs = FIXED_NOW;
  class ScenarioDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(nowMs);
      else super(...(a as [number]));
    }
    static now() { return nowMs; }
  }
  put('Date', ScenarioDate);
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const { toDateStr } = await import('../../../src/app/lib/calendar-grid');
    const { formatClockStamp } = await import('../../../src/app/lib/clock-format');
    const { default: i18n } = await import('../../../src/i18n/i18n');
    const W = await import('../../../src/app/lib/day-widget');
    const { shownBirthdays } = await import('../../../src/app/lib/calendar-birthday-sources');

    const t = (key: string) => i18n.t(key, { interpolation: { escapeValue: false } }) as string;

    /** What the adapter's task session hands in about the device's clock, as
     *  the tasks vectors carry it (`day-tasks.ts`): the local instants of the
     *  stored appointments' wall-clock starts, the local days of task stamps,
     *  `Date.parse` of cancel marks. */
    const clockIn = () => {
      const localMs: Record<string, number | null> = {};
      let stored: unknown[] = [];
      try { stored = JSON.parse(localStorage.getItem('aregoland_calendar_events') ?? '[]'); } catch { stored = []; }
      for (const e0 of Array.isArray(stored) ? stored : []) {
        const e = e0 as { date?: unknown; startTime?: unknown } | null;
        if (!e || typeof e !== 'object') continue;
        const wall = `${String(e.date)}T${(e.startTime as string) || '00:00'}:00`;
        const ms = Date.parse(wall);
        localMs[wall] = Number.isNaN(ms) ? null : ms;
      }
      const localDays: Record<string, string | null> = {};
      const parses: Record<string, number | null> = {};
      let tasks: unknown[] = [];
      try { tasks = JSON.parse(localStorage.getItem('aregoland_tasks') ?? '[]'); } catch { tasks = []; }
      for (const t0 of Array.isArray(tasks) ? tasks : []) {
        const x = t0 as { completedAt?: unknown; updatedAt?: unknown; cancelMarks?: Record<string, { at?: unknown }> } | null;
        for (const st of [x?.completedAt, x?.updatedAt]) {
          if (typeof st !== 'string' || !st) continue;
          const d = new RealDate(st);
          localDays[st] = Number.isNaN(d.getTime()) ? null : toDateStr(d);
        }
        for (const m of Object.values(x?.cancelMarks ?? {})) { const ms = Date.parse(String(m?.at)); parses[String(m?.at)] = Number.isNaN(ms) ? null : ms; }
      }
      return { localMs, localDays, parses };
    };
    const scenarios: Scenario[] = [];
    const run = (name: string, at: readonly number[], seed: Rec) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const s: Record<string, string> = {};
      for (const [k, v] of Object.entries(seed)) s[k] = typeof v === 'string' ? v : j(v);
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
      const now = new RealDate(at[0], at[1], at[2], at[3], at[4]);
      nowMs = now.getTime();
      // The adapter's arguments, gathered as it gathers them.
      let birthdays: unknown[];
      try { birthdays = shownBirthdays(); } catch { birthdays = []; }
      const args = {
        today: toDateStr(now),
        nowMin: now.getHours() * 60 + now.getMinutes(),
        year: now.getFullYear(),
        month: now.getMonth(),
        named: W.widgetTitlesAllowed(),
        texts: {
          events: t('day.eventsTitle'),
          tasks: t('day.freestandingTasksTitle'),
          lists: t('day.listsTitle'),
          neutralEvent: t('day.widget.neutralEvent'),
          neutralBirthday: t('day.widget.neutralBirthday'),
          neutralTask: t('day.widget.neutralTask'),
          neutralList: t('day.widget.neutralList'),
        },
        birthdays,
      };
      let ret: string;
      try {
        const snap = JSON.parse(W.buildSnapshot());
        const block = (m: Rec, y: number, mo: number) => ({ year: y, month: mo, cells: m.cells });
        const next = new RealDate(now.getFullYear(), now.getMonth() + 1, 1);
        ret = dayText({
          v: {
            showDays: snap.showDays,
            days: (snap.days as Rec[]).map((d) => ({ date: d.date, items: d.items })),
            month: block(snap.month, now.getFullYear(), now.getMonth()),
            nextMonth: block(snap.nextMonth, next.getFullYear(), next.getMonth()),
          },
        });
        // A start time must read as stored here, or the core's raw time is no
        // longer what the old snapshot shows.
        for (const d of snap.days as Array<{ items: Rec[] }>) {
          for (const it of d.items) if (it.kind === 'event' && it.lead && formatClockStamp(it.lead as string) !== it.lead) throw new Error(`day-widget: start ${it.lead} is not written as stored`);
        }
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        ret = j({ throws: 'TypeError' });
      }
      scenarios.push({ name, now: toDateStr(now) + ' ' + String(at[3]).padStart(2, '0') + ':' + String(at[4]).padStart(2, '0'), nowMs, seed: s, steps: [{ q: 'snapshot', a: dayText(args), ret, in: clockIn() }] });
    };

    for (const [name, at] of Object.entries(AT)) run(`world ${name}`, at, world());
    run('names off', AT.afternoon, world({ aregoland_notifications: { widgetTitles: false } }));
    run('nothing stored', AT.afternoon, {});
    for (const [name, filter] of [['only events', { events: true, tasks: false, lists: false }], ['only tasks', { events: false, tasks: true, lists: false }],
      ['only lists', { events: false, tasks: false, lists: true }], ['none', { events: false, tasks: false, lists: false }]] as const) {
      run(`filter ${name}`, AT.afternoon, world({ aregoland_day_widget_filter: filter }));
    }
    const configs: [string, unknown][] = [
      ['one day', { count: 1, selectedDays: [0, 1, 2, 3, 4, 5, 6] }], ['five days', { count: 5 }], ['ten days cut to seven', { count: 10 }], ['count as text', { count: '4' }],
      ['count zero', { count: 0 }], ['count null', { count: null }], ['count negative', { count: -3 }], ['count fraction', { count: 2.5 }], ['count a list', { count: [2] }],
      ['count true', { count: true }], ['count an object', { count: { a: 1 } }], ['weekdays only Mo We Fr', { count: 3, selectedDays: [0, 2, 4] }], ['no weekdays', { count: 3, selectedDays: [] }],
      ['weekdays junk', { count: 3, selectedDays: ['x', 9, 1.5, null] }], ['weekdays a text', { count: 2, selectedDays: '135' }], ['unreadable', '{x'], ['null', 'null'], ['a number', '7'], ['a list', '[1,2]'], ['a text', '"abc"'],
    ];
    for (const [name, cfg] of configs) run(`days ${name}`, AT.afternoon, world({ aregoland_calendar_days_config: cfg }));
    run('birthdays switched off', AT.afternoon, world({ aregoland_day_layout: { birthdays: { show: false, reminders: [] } } }));
    run('leap birthdays', AT.leap, world({ aregoland_calendar_birthdays: [bday({ id: 'b1', name: 'Schalttag', date: '02-29' }), bday({ id: 'b2', name: 'Achtundzwanzig', date: '02-28' })] }));
    const oddEvents: [string, unknown[]][] = [
      ['title not a text', [ev({ id: 'o1', title: 5 }), ev({ id: 'o2', date: '2026-10-25', title: { a: 1 } })]],
      ['no title', [ev({ id: 'o1', title: undefined })]],
      ['two at one start', [ev({ id: 'o1', title: 'B' }), ev({ id: 'o2', title: 'A' }), ev({ id: 'o3', title: 'C', startTime: '09:59' })]],
      ['start not a time', [ev({ id: 'o1', startTime: 'abc', duration: '15min' }), ev({ id: 'o2', startTime: '99:99', duration: '1h' })]],
      ['an entry null', [ev({ id: 'o1' }), null]],
      ['an entry a number', [5]],
      ['custom minutes as text', [ev({ id: 'o1', startTime: '13:00', duration: 'custom', customDurationMinutes: '30' }), ev({ id: 'o2', startTime: '13:00', duration: 'custom', customDurationMinutes: -20 })]],
      ['a long series', [ev({ id: 'o1', date: '2020-01-01', startTime: '06:00', rrule: 'FREQ=DAILY' })]],
      ['lone surrogate', [ev({ id: 'o1', title: 'a\ud800b' })]],
      ['proto title', [ev({ id: '__proto__', title: '__proto__' })]],
    ];
    for (const [name, events] of oddEvents) run(`events ${name}`, AT.afternoon, world({ aregoland_calendar_events: events }));
    const oddTasks: [string, unknown[]][] = [
      ['title not a text', [task({ id: 'o1', title: 7 }), task({ id: 'o2', title: null, listId: 'l1' })]],
      ['due not a text', [task({ id: 'o1', dueDate: 20261021 })]],
      ['completed a text', [task({ id: 'o1', dueDate: '2026-10-01', recurrence: 'FREQ=DAILY', completedDates: { '2026-10-22': '1', '2026-10-23': 0 } })]],
      ['completed null', [task({ id: 'o1', dueDate: '2026-10-01', recurrence: 'FREQ=DAILY', completedDates: null })]],
      ['list id empty', [task({ id: 'o1', listId: '' })]],
      ['status odd', [task({ id: 'o1', status: 'weird', dueDate: '2026-10-21' }), task({ id: 'o2', status: 'weird', dueDate: '2026-10-22' })]],
    ];
    for (const [name, tasks] of oddTasks) run(`tasks ${name}`, AT.afternoon, world({ aregoland_tasks: tasks }));
    run('birthday name not a text', AT.afternoon, world({ aregoland_calendar_birthdays: [bday({ id: 'b1', name: 5 }), bday({ id: 'b2', date: 1021 })] }));
    run('birthday name not a text, names off', AT.afternoon, world({ aregoland_notifications: { widgetTitles: false }, aregoland_calendar_birthdays: [bday({ id: 'b1', name: 5 })] }));

    return {
      note: 'Card 5 widget (4027, 5.56): each scenario starts on an empty store with its seed at its local time now (Europe/Berlin); its step is the adapter call (part widget, question snapshot, argument text a with day-core.ts marks: local day and minute, month, names allowed, texts, the shown birthdays) with what the core answers ({"throws":"TypeError"} for a TypeError): the web snapshot without the time stamp, theme, labels, weekday names and sentences.',
      sources: ['src/app/lib/day-widget.ts', 'src/app/lib/day-core.ts'],
      now: FIXED_NOW,
      cases: scenarios,
    };
  } finally {
    for (const [name, had] of saved.reverse()) {
      if (had) Object.defineProperty(g, name, had); else delete g[name];
    }
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.cases.length < 50) problems.push('day-widget: fewer scenarios than written');
  const rets = doc.cases.flatMap((c) => c.steps.map((s) => s.ret));
  if (!rets.some((r) => r === '{"throws":"TypeError"}')) problems.push('day-widget: no TypeError step');
  for (const kind of ['"header"', '"event"', '"birthday"', '"task"', '"list"', '"mark":"event"', '"mark":"task"', '"mark":"birthday"']) {
    if (!rets.some((r) => r.includes(kind))) problems.push(`day-widget: no ${kind}`);
  }
  return problems;
}
