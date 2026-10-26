/**
 * Day vectors (N2, card 5 part 1 „the occurrence model"; card 5 5.4.4, 5.5,
 * 5.5.1, 5.25, 5.26, 5.40): on which days an appointment or a recurring task
 * stands and how a series is cut, written by the web app's own functions —
 *
 *   * `rrule.ts`: parseRRule, buildRRule, isRRuleEditableInForm,
 *     truncateRRuleBefore, expandRecurrence (every FREQ with INTERVAL, COUNT,
 *     UNTIL, BYDAY with and without ordinals, BYMONTHDAY, BYMONTH, BYSETPOS,
 *     WKST, exdates, the parts it does not know, spellings JavaScript reads in
 *     its own way), nextOccurrenceAfter, rruleLabel (the i18n keys it asks);
 *   * `rrule-split.ts`: the part editing, sameRRule, occurrencesBefore,
 *     seriesHasOccurrences, shiftRRuleAnchors, splitSeriesAt and
 *     truncateSeriesBefore (the records they build, member order and members
 *     holding `undefined` included), occurrenceStartOf;
 *   * `event-span.ts`: the minute/date helpers (local calendar days across the
 *     clock change), resolveSpan, the day pieces with and without series and
 *     skipped days, the skip-day moves, the display copies.
 *
 * Each case is what the adapter sends — part `p`, question `q`, the argument
 * text `a` (`src/app/lib/day-core.ts`: members holding `undefined` and
 * non-finite numbers marked) — and the answer text `r` (`{"v": …}`, or
 * `{"throws": "TypeError"}`). Where the adapter composes the web answer from
 * the core's (rruleLabel's `t()`, the display copy's identity, the Set of
 * skippedDaySet), `r` is the core's half derived from the web answer and `w`
 * the web answer itself. No store, no clock: all of it is pure.
 *
 * Since this part runs in the core, writing this file runs the core through
 * the adapters — the committed file is the web app's behaviour from before the
 * switch, which the core must keep (`core/tests/vectors_day.rs`).
 */
import { installEnv } from './env';

type Fn = (...args: never[]) => unknown;
interface Case { p: 'rrule' | 'series' | 'span'; q: string; a: string; r: string; w?: string }

// ── inputs ───────────────────────────────────────────────────────────────────

const RULES: unknown[] = [
  'FREQ=DAILY', 'FREQ=DAILY;INTERVAL=3', 'FREQ=DAILY;COUNT=5', 'FREQ=DAILY;UNTIL=20261105', 'FREQ=DAILY;UNTIL=2026-11-05',
  'FREQ=DAILY;UNTIL=20261105T235959Z', 'FREQ=DAILY;BYDAY=MO,WE', 'FREQ=DAILY;BYMONTH=2', 'FREQ=DAILY;BYMONTHDAY=1,-1',
  'FREQ=DAILY;BYDAY=MO;BYSETPOS=1', 'FREQ=DAILY;INTERVAL=2;COUNT=10',
  'FREQ=WEEKLY', 'FREQ=WEEKLY;BYDAY=MO,WE,FR', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU;WKST=SU',
  'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU;WKST=MO', 'FREQ=WEEKLY;BYDAY=MO;COUNT=4', 'FREQ=WEEKLY;BYDAY=2MO', 'FREQ=WEEKLY;BYDAY=XX',
  'FREQ=WEEKLY;BYDAY=MO,TU;BYSETPOS=-1', 'FREQ=WEEKLY;BYMONTH=12', 'FREQ=WEEKLY;BYDAY=SA,SU;UNTIL=20261231', 'FREQ=WEEKLY;BYMONTHDAY=13',
  'FREQ=MONTHLY', 'FREQ=MONTHLY;BYMONTHDAY=15', 'FREQ=MONTHLY;BYMONTHDAY=-1', 'FREQ=MONTHLY;BYMONTHDAY=31',
  'FREQ=MONTHLY;BYMONTHDAY=1,15,-1;COUNT=7', 'FREQ=MONTHLY;BYDAY=2TH', 'FREQ=MONTHLY;BYDAY=-1FR',
  'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1,2', 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13',
  'FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=10', 'FREQ=MONTHLY;BYMONTH=1,7', 'FREQ=MONTHLY;BYDAY=5MO', 'FREQ=MONTHLY;BYDAY=-5SU',
  'FREQ=MONTHLY;BYDAY=1MO,-1MO', 'FREQ=MONTHLY;BYDAY=TU', 'FREQ=MONTHLY;BYMONTHDAY=-31,31;BYSETPOS=2,-2', 'FREQ=MONTHLY;BYDAY=2TH,0FR,9MO,+1SA',
  'FREQ=YEARLY', 'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'FREQ=YEARLY;BYDAY=2SU', 'FREQ=YEARLY;BYMONTHDAY=1',
  'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30', 'FREQ=YEARLY;INTERVAL=4', 'FREQ=YEARLY;BYMONTH=6,12;BYSETPOS=-1',
  'FREQ=YEARLY;BYYEARDAY=100', 'FREQ=YEARLY;BYWEEKNO=20', 'FREQ=YEARLY;BYMONTH=11,1;BYMONTHDAY=5', 'FREQ=YEARLY;COUNT=3',
  // Spellings JavaScript reads in its own way.
  'RRULE:FREQ=DAILY', 'rrule:freq=daily;count=2', ' FREQ = WEEKLY ; BYDAY = mo , we ', 'FREQ=HOURLY', 'FREQ=', '', 'INTERVAL=2',
  'FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;INTERVAL=-2', 'FREQ=DAILY;INTERVAL=abc', 'FREQ=DAILY;INTERVAL=2x', 'FREQ=DAILY;INTERVAL= 3',
  'FREQ=DAILY;COUNT=0', 'FREQ=DAILY;COUNT=1.9', 'FREQ=DAILY;COUNT=1e3', 'FREQ=DAILY;COUNT=-4', 'FREQ=DAILY;UNTIL=garbage', 'FREQ=DAILY;UNTIL=20260230',
  'FREQ=DAILY;BYMONTH=13,0,-1,a,10,10', 'FREQ=DAILY;BYMONTHDAY=+05,05,5,-0,32', 'FREQ=WEEKLY;WKST=XX', 'FREQ=WEEKLY;WKST=su;BYDAY=MO',
  'FREQ=DAILY;;;COUNT=3;', 'FREQ=DAILY;=x;COUNT', 'FREQ=DAILY;FREQ=WEEKLY', 'FREQ=WEEKLY;BYDAY=,,MO,', 'FREQ=DAILY;BYHOUR=9',
  'FREQ=daıly;COUNT=2', 'FREQ=DAILY;COUNT=99999999999999999999', 'FREQ=YEARLY;INTERVAL=99999999999999999999', 'FREQ=MONTHLY;INTERVAL=1000000',
  'FREQ=DAILY;COUNT=3\n', 'FREQ=DAILY;UNTIL=20261105\nX', 'FREQ=DAILY;UNTIL=2026-11-05t10', 'FREQ=DAILY;UNTIL=2026-11-05T10\nT3',
  'FREQ=DAILY;UNTIL=1', 'FREQ=WEEKLY;BYDAY=ſU', 'FREQ=WEEKLY;BYDAY=mo\ud800', 'FREQ=DAILY;X-NAME=a\ud800', 'FREQ=MONTHLY;BYSETPOS=0,367,-366',
  'FREQ=DAILY;UNTIL=0099-12-31', 'FREQ=WEEKLY;COUNT=2;UNTIL=20261231',
];
const NON_STRING_RULES: unknown[] = [null, undefined, 5, 0, true, ['FREQ=DAILY'], {}];

const STARTS = ['2026-01-31', '2024-02-29', '2026-10-25', '2026-10-05'];
const RANGES: Array<[string, string]> = [['2026-10-20', '2026-11-30'], ['2027-02-20', '2027-03-10'], ['2020-01-01', '2020-01-31']];
const ODD_DATES: unknown[] = ['2026-02-29', '2026-1-5', '0099-12-31', '0000-01-01', '999999-12-31', '2026-13-01', '2026-00-10', ' 2026-01-01', '2026-01-01T10:00', null, undefined, 20260101, ['2026-01-05']];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (date: string, n: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

const base = { id: 'm1', title: 'Kurs', startTime: '18:00', duration: '1h', reminder: 'none', color: 'blue' };

/** Appointments of every span form, with and without series. */
const EVENTS: Array<Record<string, unknown>> = [
  { ...base, date: '2026-10-05' },
  { ...base, date: '2026-10-05', rrule: 'FREQ=WEEKLY;BYDAY=MO', exdates: ['2026-10-19'] },
  { ...base, date: '2026-10-05', endDate: '2026-10-07' },
  { ...base, date: '2026-10-05', endDate: '2026-10-07', startTime: '20:00', duration: 'custom', customDurationMinutes: 600 },
  { ...base, date: '2026-10-05', endDate: '2026-10-05', startTime: '22:00', duration: 'custom', customDurationMinutes: 240 },
  { ...base, date: '2026-10-05', endDate: '2026-10-08', spanMode: 'continuous', startTime: '09:00', duration: '2h' },
  { ...base, date: '2026-10-05', endDate: '2026-10-08', duration: 'allday' },
  { ...base, date: '2026-10-05', duration: 'allday' },
  { ...base, date: '2026-10-05', startTime: '10:00', duration: 'custom', customDurationMinutes: 3360 },
  { ...base, date: '2026-10-05', startTime: '22:00', duration: 'custom', customDurationMinutes: 120 },
  { ...base, date: '2026-10-05', startTime: '00:00', duration: 'custom', customDurationMinutes: 2880 },
  { ...base, date: '2026-10-05', startTime: '22:00', duration: 'custom', customDurationMinutes: 240, spanMode: 'continuous' },
  { ...base, date: '2026-10-05', endDate: '2026-10-09', rrule: 'FREQ=WEEKLY;COUNT=4', exdates: ['2026-10-12', '2026-10-07'], skipDays: ['2026-10-06', '2026-10-21'] },
  { ...base, date: '2026-10-24', endDate: '2026-10-26', startTime: '01:30', duration: '2h' },
  { ...base, date: '2026-10-05', startTime: '23:45', duration: '30min', rrule: 'FREQ=DAILY;COUNT=3' },
  { ...base, date: '2026-10-05', duration: 'custom' },
  { ...base, date: '2026-10-05', duration: 'custom', customDurationMinutes: 0 },
  { ...base, date: '2026-10-05', duration: 'weird' },
  { ...base, date: '2026-10-05', startTime: undefined },
  { ...base, date: '2026-10-05', startTime: '7', endDate: '2027-01-01' },
  { ...base, date: '2026-10-05', endDate: '2040-01-01', duration: 'allday' },
  { ...base, date: '2026-10-05', endDate: '2026-10-01' },
  { ...base, date: '2026-10-05', endDate: '', rrule: '' },
  { ...base, date: '2026-10-05', rrule: 'FREQ=MONTHLY;BYDAY=-1FR', endDate: '2026-10-06', skipDays: ['2026-10-31'] },
  { ...base, date: '2026-10-05', exdates: ['2026-10-06'], skipDays: [], endDate: '2026-10-07' },
  { ...base, date: '2026-10-05', endDate: '2026-10-07', exdates: 'x', skipDays: null },
  { ...base, date: '2026-10-05', customDurationMinutes: 45, duration: 'custom', startTime: '12:5' },
  { ...base, date: '2026-10-05', startTime: '23:00', duration: '2h', endDate: '2026-10-06' },
];

// Records with members holding `undefined`, a numeric key and an unknown member.
const MASTERS: Array<Record<string, unknown>> = [
  { ...base, date: '2026-10-05', rrule: 'FREQ=WEEKLY;COUNT=10', exdates: ['2026-10-12', '2026-11-02'] },
  { ...base, date: '2026-10-05', rrule: 'FREQ=WEEKLY;BYDAY=MO', exdates: undefined, skipDays: undefined, note: 'n' },
  { 2: 'zwei', ...base, date: '2026-10-07', rrule: 'FREQ=MONTHLY;BYDAY=1WE;UNTIL=20270331', endDate: '2026-10-09', skipDays: ['2026-10-08', '2026-11-05'], exdates: ['2026-12-02'], x: { b: 1, a: [1.5, null] } },
  { ...base, date: '2026-10-05', rrule: 'FREQ=DAILY;COUNT=3' },
  { ...base, date: '2026-10-31', rrule: 'FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=6', exdates: ['2026-11-30'] },
  { ...base, date: '2026-10-05', rrule: undefined, endDate: '2026-10-08', exdates: ['2026-10-06'], skipDays: ['2026-10-07'] },
  { ...base, date: '2026-10-05', rrule: 'FREQ=YEARLY;BYMONTH=10;BYDAY=1MO', id: 'y1' },
];

// ── the run ──────────────────────────────────────────────────────────────────

export async function build() {
  const env = installEnv('day-vectors');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards().catch(() => undefined);
    const { dayText, spanFields } = await import('../../../src/app/lib/day-core');
    const R = await import('../../../src/app/lib/rrule');
    const S = await import('../../../src/app/lib/rrule-split');
    const E = await import('../../../src/app/lib/event-span');

    const cases: Case[] = [];
    const run = (fn: Fn, args: unknown[]): { ok: true; v: unknown } | { ok: false; e: string } => {
      try {
        return { ok: true, v: (fn as (...a: unknown[]) => unknown)(...args) };
      } catch (e) {
        return { ok: false, e: (e as Error).name };
      }
    };
    const answer = (res: ReturnType<typeof run>, map: (v: unknown) => unknown = (v) => v) =>
      res.ok ? dayText({ v: map(res.v) }) : JSON.stringify({ throws: res.e });
    const add = (p: Case['p'], q: string, fn: Fn, names: string[], args: unknown[], sent: unknown[] = args) => {
      const a: Record<string, unknown> = {};
      names.forEach((n, i) => { a[n] = sent[i]; });
      cases.push({ p, q, a: dayText(a), r: answer(run(fn, args)) });
    };
    const pick = (ev: unknown) => (ev && typeof ev === 'object' ? spanFields(ev) : ev);

    // rrule.ts
    for (const r of [...RULES, ...NON_STRING_RULES]) {
      add('rrule', 'parse', R.parseRRule as Fn, ['rrule'], [r]);
      add('rrule', 'editable', R.isRRuleEditableInForm as Fn, ['rrule'], [r]);
      // rruleLabel: the core answers the keys it asks `t` for.
      const asked: unknown[][] = [];
      const t = (key: string, opts?: Record<string, unknown>) => {
        asked.push(opts === undefined ? [key] : [key, opts]);
        return `<${asked.length}>`;
      };
      const res = run(R.rruleLabel as Fn, [r, t]);
      if (res.ok && res.v !== asked.map((_, i) => `<${i + 1}>`).join(' · ')) throw new Error(`rruleLabel composes differently for ${String(r)}`);
      cases.push({ p: 'rrule', q: 'label', a: dayText({ rrule: r }), r: answer(res, () => asked) });
    }
    RULES.forEach((r, i) => {
      // Every rule from one start over three windows; the first rules from every start.
      const starts = i < 16 ? STARTS : [STARTS[i % STARTS.length]];
      for (const s of starts) {
        for (const [rs, re] of RANGES) add('rrule', 'expand', R.expandRecurrence as Fn, ['startDate', 'rrule', 'rangeStart', 'rangeEnd', 'exdates'], [s, r, rs, re, undefined]);
      }
      add('rrule', 'expand', R.expandRecurrence as Fn, ['startDate', 'rrule', 'rangeStart', 'rangeEnd', 'exdates'], ['1990-03-15', r, '2026-10-20', '2026-11-20', undefined]);
      if (i < 16) add('rrule', 'expand', R.expandRecurrence as Fn, ['startDate', 'rrule', 'rangeStart', 'rangeEnd', 'exdates'], ['0099-12-30', r, '0099-12-01', '0100-01-15', undefined]);
      for (const after of ['2026-10-05', '2026-12-31', '2031-01-01']) add('rrule', 'next', R.nextOccurrenceAfter as Fn, ['startDate', 'rrule', 'afterDate'], ['2026-10-05', r, after]);
      for (const [inst, start] of [['2026-11-02', '2026-10-05'], ['2026-10-05', '2026-10-05'], ['2026-10-01', '2026-10-05'], ['2027-03-01', undefined], ['2026-11-02', null], ['bad', '2026-10-05'], ['2026-11-02', 'bad']]) {
        add('rrule', 'truncate', R.truncateRRuleBefore as Fn, ['rrule', 'instanceDate', 'startDate'], [r, inst, start]);
      }
    });
    for (const r of NON_STRING_RULES) {
      add('rrule', 'expand', R.expandRecurrence as Fn, ['startDate', 'rrule', 'rangeStart', 'rangeEnd', 'exdates'], ['2026-10-05', r, '2026-10-01', '2026-10-31', undefined]);
      add('rrule', 'next', R.nextOccurrenceAfter as Fn, ['startDate', 'rrule', 'afterDate'], ['2026-10-05', r, '2026-10-06']);
      add('rrule', 'truncate', R.truncateRRuleBefore as Fn, ['rrule', 'instanceDate', 'startDate'], [r, '2026-11-02', '2026-10-05']);
    }
    for (const d of ODD_DATES) {
      add('rrule', 'expand', R.expandRecurrence as Fn, ['startDate', 'rrule', 'rangeStart', 'rangeEnd', 'exdates'], [d, 'FREQ=YEARLY;INTERVAL=25', '0001-01-01', '2026-12-31', undefined]);
      add('rrule', 'expand', R.expandRecurrence as Fn, ['startDate', 'rrule', 'rangeStart', 'rangeEnd', 'exdates'], ['2026-10-05', 'FREQ=WEEKLY', d, '2026-11-30', undefined]);
      add('rrule', 'expand', R.expandRecurrence as Fn, ['startDate', 'rrule', 'rangeStart', 'rangeEnd', 'exdates'], ['2026-10-05', 'nonsense', '2026-10-01', d, undefined]);
      add('rrule', 'next', R.nextOccurrenceAfter as Fn, ['startDate', 'rrule', 'afterDate'], ['2026-10-05', 'FREQ=DAILY', d]);
      add('rrule', 'truncate', R.truncateRRuleBefore as Fn, ['rrule', 'instanceDate', 'startDate'], ['FREQ=DAILY;COUNT=9', d, '2026-10-05']);
    }
    for (const ex of [['2026-10-12', '2026-10-26', 'x'], [], 'abc', '2026-10-12', null, [5, null, '2026-10-19'], { 0: '2026-10-12' }, 7]) {
      add('rrule', 'expand', R.expandRecurrence as Fn, ['startDate', 'rrule', 'rangeStart', 'rangeEnd', 'exdates'], ['2026-10-05', 'FREQ=WEEKLY;COUNT=5', '2026-10-01', '2026-12-31', ex]);
      add('rrule', 'expand', R.expandRecurrence as Fn, ['startDate', 'rrule', 'rangeStart', 'rangeEnd', 'exdates'], ['2026-10-05', 'not a rule', '2026-10-01', '2026-12-31', ex]);
    }
    for (const opts of [
      { freq: 'DAILY' }, { freq: 'WEEKLY', interval: 2, byday: ['MO', 'FR'] }, { freq: 'MONTHLY', interval: 1, count: 6 },
      { freq: 'YEARLY', until: '2030-12-31' }, { freq: 'WEEKLY', interval: 0, count: 0, until: '', byday: [] },
      { freq: 'DAILY', interval: 2.5, count: 3.25 }, { freq: 'DAILY', interval: '3' }, { freq: undefined }, {},
      { freq: 'WEEKLY', byday: [null, 'MO', undefined, 5] }, { freq: 'WEEKLY', byday: 'MO' }, { freq: 'DAILY', until: 20301231 },
      { freq: 'DAILY', until: '2030-12-31', count: 4, interval: 7, byday: ['SU'] }, { freq: 'DAILY', interval: NaN, count: Infinity },
      { freq: 'DAILY', interval: 1e21, count: -1 }, { freq: ['W', 'X'], interval: true }, null,
    ]) add('rrule', 'build', R.buildRRule as Fn, ['opts'], [opts]);

    // rrule-split.ts
    const someRules = ['FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=5', 'FREQ=WEEKLY;BYDAY=MO', ' freq=daily ; count = 3 ;', 'COUNT=2;;FREQ=DAILY;COUNT=4', '', ';', 'X;=1;COUNT=1=2'];
    for (const r of someRules) {
      for (const k of ['COUNT', 'count', 'FREQ', 'UNTIL', 'X', '']) {
        add('series', 'part', S.rrulePart as Fn, ['rrule', 'key'], [r, k]);
        for (const v of ['3', undefined, '']) add('series', 'withPart', S.withRRulePart as Fn, ['rrule', 'key', 'value'], [r, k, v]);
      }
    }
    for (const [a, b] of [
      ['FREQ=WEEKLY;BYDAY=MO', 'byday=MO;freq=weekly'], ['FREQ=WEEKLY;COUNT=3', 'FREQ=WEEKLY;COUNT=4'], ['RRULE:FREQ=DAILY;INTERVAL=1', 'FREQ=DAILY'],
      ['FREQ=WEEKLY;WKST=MO;BYDAY=FR,MO', 'FREQ=WEEKLY;BYDAY=MO,FR'], ['FREQ=DAILY;UNTIL=20261231T000000Z', 'FREQ=DAILY;UNTIL=2026-12-31'],
      ['FREQ=DAILY;INTERVAL=+001', 'FREQ=DAILY'], ['FREQ=DAILY;INTERVAL=2', 'FREQ=DAILY'], [undefined, ''], [undefined, undefined], ['FREQ', 'freq'],
      ['FREQ=DAILY;;', 'FREQ=DAILY'], ['FREQ=WEEKLY;BYDAY=mo, ,we', 'FREQ=WEEKLY;BYDAY=WE,MO'], ['FREQ=DAILY;UNTIL=2026-12-31t1\n', 'FREQ=DAILY;UNTIL=20261231'],
      [5, 'x'], [null, ''],
    ]) add('series', 'same', S.sameRRule as Fn, ['a', 'b'], [a, b]);
    for (const r of ['FREQ=WEEKLY;COUNT=10', 'FREQ=DAILY', 'FREQ=MONTHLY;BYDAY=-1FR', 'junk']) {
      for (const d of ['2026-10-05', '2026-10-26', '2026-10-04', '2027-06-01', '2026-03-29', 'x']) add('series', 'before', S.occurrencesBefore as Fn, ['start', 'rrule', 'date'], ['2026-10-05', r, d]);
    }
    for (const ev of [...EVENTS, ...MASTERS, { date: '2026-10-05', rrule: 'FREQ=DAILY;COUNT=2', exdates: ['2026-10-05', '2026-10-06'] }, { date: '2026-10-05', rrule: 'FREQ=DAILY;UNTIL=20261001' }, { date: '2026-10-05', rrule: 'FREQ=DAILY;UNTIL=20261007', exdates: ['2026-10-05', '2026-10-06', '2026-10-07'] }]) {
      add('series', 'hasOccurrences', S.seriesHasOccurrences as Fn, ['ev'], [ev], [pick(ev)]);
    }
    for (const r of [
      'FREQ=WEEKLY;BYDAY=MO', 'FREQ=WEEKLY;BYDAY=MO,WE,SU', 'FREQ=WEEKLY;BYDAY=SU,MO', 'FREQ=MONTHLY;BYDAY=2TH', 'FREQ=MONTHLY;BYDAY=-1FR',
      'FREQ=MONTHLY;BYDAY=1MO,-1MO', 'FREQ=MONTHLY;BYMONTHDAY=15', 'FREQ=MONTHLY;BYMONTHDAY=-1', 'FREQ=YEARLY;BYMONTH=10;BYMONTHDAY=5',
      'FREQ=DAILY;UNTIL=20261231', 'FREQ=DAILY;UNTIL=2026-12-31T10:00', 'FREQ=WEEKLY;BYDAY=XX,MO', 'FREQ=MONTHLY;BYMONTHDAY=1,15', 'FREQ=YEARLY;BYMONTH=1,2',
      'FREQ=WEEKLY;BYDAY=mo,MO,tu', 'FREQ=DAILY;UNTIL=garbage', 'FREQ=MONTHLY;BYDAY=+2TH',
    ]) {
      for (const [from, to] of [['2026-10-05', '2026-10-06'], ['2026-10-05', '2026-10-05'], ['2026-10-05', '2026-09-28'], ['2026-10-31', '2026-11-30'], ['2026-10-05', '2026-10-30'], ['2026-03-28', '2026-03-30'], ['2026-10-05', 'x']]) {
        add('series', 'shiftAnchors', S.shiftRRuleAnchors as Fn, ['rrule', 'fromDate', 'toDate'], [r, from, to]);
      }
    }
    for (const m of MASTERS) {
      for (const inst of [m.date as string, addDays(m.date as string, 7), addDays(m.date as string, 28), addDays(m.date as string, 31), '2027-02-01']) {
        add('series', 'truncate', S.truncateSeriesBefore as Fn, ['master', 'instanceDate'], [m, inst]);
        const edits: Array<Record<string, unknown>> = [
          { ...m, date: inst, title: 'Neu' },
          { ...m, date: addDays(inst, 1) },
          { ...m, date: inst, rrule: 'FREQ=DAILY;COUNT=2' },
          { ...m, date: inst, rrule: undefined },
          { title: 'Nur', date: inst, rrule: m.rrule, exdates: undefined },
        ];
        for (const ed of edits) add('series', 'split', S.splitSeriesAt as Fn, ['master', 'instanceDate', 'edited', 'newId'], [m, inst, ed, 'new1']);
      }
    }
    for (const ev of EVENTS) {
      for (const d of ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-13', '2026-10-25', '2026-11-02']) add('series', 'occurrenceStart', S.occurrenceStartOf as Fn, ['ev', 'pieceDate'], [ev, d], [pick(ev), d]);
    }

    // event-span.ts
    for (const t of ['09:30', '9:5', '24:00', '23:59', '-1:00', 'ab', '', undefined, '12', '12:xx', '7:30:15', ' 8:00', '0x10:00', '1e1:00', '08:-5', '23:75', null]) {
      add('span', 'toMinutes', E.toMinutes as Fn, ['time'], [t]);
    }
    for (const m of [0, 59.5, 1440, 1500, -5, NaN, 61.4, 90.5, 1439.6, Infinity, -Infinity, '75', null]) add('span', 'fromMinutes', E.fromMinutes as Fn, ['min'], [m]);
    for (const d of ['2026-10-25', '2026-03-29', '2026-03-28', '2024-02-29', '0099-12-31', '0001-01-01', '2026-02-31', '2026-13-01', '2026-3-5', '2026--05', '2026-03', 'x', '', ' 2026-01-01 ', '2026-01-01-09', '9999-12-31']) {
      for (const n of [1, -1, 0, 7, 400, -36500, 1.5, -1.5, NaN]) add('span', 'shift', E.shiftDate as Fn, ['date', 'offset'], [d, n]);
      for (const to of ['2026-10-26', '2026-03-30', '2025-12-31', 'x', '0001-01-01']) add('span', 'between', E.daysBetween as Fn, ['from', 'to'], [d, to]);
    }
    for (const d of [null, undefined, 5]) {
      add('span', 'shift', E.shiftDate as Fn, ['date', 'offset'], [d, 1]);
      add('span', 'between', E.daysBetween as Fn, ['from', 'to'], ['2026-10-05', d]);
    }
    for (const dur of ['15min', '30min', '1h', '2h', 'allday', 'custom', 'weird', undefined]) {
      for (const c of [undefined, 90, 0, '45', null]) add('span', 'durationMinutes', E.durationMinutesOf as Fn, ['duration', 'customMinutes'], [dur, c]);
    }
    for (const m of [15, 30, 60, 120, 45, 0, 1440, 90.5]) add('span', 'durationFrom', E.durationFromMinutes as Fn, ['mins'], [m]);
    for (const ev of EVENTS) {
      const p = pick(ev);
      add('span', 'hasSpan', E.hasSpan as Fn, ['ev'], [ev], [p]);
      add('span', 'skipped', ((e: never) => [...E.skippedDaySet(e)]) as Fn, ['ev'], [ev], [p]);
      for (const inst of [undefined, '2026-10-12', '2026-10-25', '']) {
        add('span', 'resolve', E.resolveSpan as Fn, ['ev', 'instanceDate'], [ev, inst], [p, inst]);
        // Long spans give one piece per day: their pieces are read through windows below.
        const long = typeof ev.endDate === 'string' && ev.endDate > '2026-11-01';
        if (!long && (inst === undefined || inst === '2026-10-25')) add('span', 'segments', E.eventSegments as Fn, ['ev', 'instanceDate'], [ev, inst], [p, inst]);
      }
      for (const [rs, re] of [['2026-10-05', '2026-10-05'], ['2026-10-06', '2026-10-06'], ['2026-10-01', '2026-11-15'], ['2026-10-24', '2026-10-27'], ['2026-12-01', '2026-12-31']]) {
        add('span', 'expand', E.expandEventSegments as Fn, ['ev', 'rangeStart', 'rangeEnd'], [ev, rs, re], [p, rs, re]);
        add('span', 'starts', E.instanceStartsInRange as Fn, ['ev', 'rangeStart', 'rangeEnd'], [ev, rs, re], [p, rs, re]);
        add('span', 'dates', E.eventDatesInRange as Fn, ['ev', 'rangeStart', 'rangeEnd'], [ev, rs, re], [p, rs, re]);
        // The display copies: the core answers per piece what changes.
        if (rs === '2026-10-01' || rs === '2026-12-01') continue;
        const res = run(E.expandEventDisplay as Fn, [ev, rs, re]);
        const segs = run(E.expandEventSegments as Fn, [ev, rs, re]);
        cases.push({
          p: 'span', q: 'display', a: dayText({ ev: p, rangeStart: rs, rangeEnd: re }),
          r: answer(res, (v) => (v as Record<string, unknown>[]).map((d, i) => [(segs as { v: unknown[] }).v[i], displayPatch(ev, d)])),
          w: answer(res, (v) => (v as unknown[]).map((d) => (d === ev ? 'same' : d))),
        });
      }
      for (const d of ['2026-10-05', '2026-10-06', '2026-10-09', '2026-10-12', '2026-10-19']) add('span', 'occursOn', E.occursOn as Fn, ['ev', 'date'], [ev, d], [p, d]);
      for (const [inst, nd] of [['2026-10-05', '2026-10-05'], ['2026-10-05', '2026-10-08'], ['2026-10-12', '2026-10-10'], ['2026-10-19', '2026-10-19']]) {
        add('span', 'occurrenceSkip', E.occurrenceSkipDays as Fn, ['master', 'instanceDate', 'newDate'], [ev, inst, nd], [p, inst, nd]);
      }
    }
    for (const sk of [undefined, [], ['2026-10-06', '2026-10-08'], ['2026-10-31']]) {
      for (const delta of [0, 1, -3, 31]) add('span', 'shiftSkip', E.shiftSkipDays as Fn, ['skipDays', 'delta'], [sk, delta]);
    }
    const befores = [EVENTS[2], EVENTS[12], EVENTS[24], MASTERS[2], MASTERS[5], { date: '2026-10-05', skipDays: ['2026-10-06', '2026-10-06'], exdates: ['2026-10-07'] }];
    for (const before of befores) {
      for (const after of [
        { ...before, date: '2026-10-07' }, { ...before, date: '2026-10-04', rrule: undefined }, { ...before, date: '2026-10-05', rrule: 'FREQ=DAILY', endDate: undefined },
        { ...base, date: '2026-10-10', endDate: '2026-10-12', exdates: ['x'] }, { title: 'T', date: '2026-10-06', duration: 'allday', endDate: '2026-10-09', skipDays: undefined },
      ]) add('span', 'withMoved', E.withMovedSkipDays as Fn, ['before', 'after'], [before, after], [pick(before), after]);
    }
    for (const [ev, seg] of [
      [EVENTS[0], { date: '2026-10-05', instanceDate: '2026-10-05', startMin: 1080, endMin: 1140, allDay: false, startsHere: true, endsHere: true }],
      [EVENTS[0], { date: '2026-10-06', instanceDate: '2026-10-05', startMin: 0, endMin: 30, allDay: false, startsHere: false, endsHere: true }],
      [EVENTS[3], { date: '2026-10-05', instanceDate: '2026-10-05', startMin: 1200, endMin: 1440, allDay: false, startsHere: true, endsHere: false }],
      [EVENTS[7], { date: '2026-10-05', instanceDate: '2026-10-05', startMin: 0, endMin: 1440, allDay: true, startsHere: true, endsHere: true }],
      [EVENTS[6], { date: '2026-10-06', instanceDate: '2026-10-05', startMin: 0, endMin: 1440, allDay: true, startsHere: false, endsHere: false }],
      [EVENTS[26], { date: '2026-10-05', instanceDate: '2026-10-05', startMin: 725, endMin: 770, allDay: false, startsHere: true, endsHere: true }],
      [EVENTS[26], { date: '2026-10-05', instanceDate: '2026-10-05', startMin: 725, endMin: 845, allDay: false, startsHere: true, endsHere: true }],
      [EVENTS[0], { date: '2026-10-05', instanceDate: '2026-10-05', startMin: 0, endMin: 15, allDay: false, startsHere: true, endsHere: true }],
    ] as Array<[Record<string, unknown>, Record<string, unknown>]>) {
      const res = run(E.segmentToDisplayEvent as Fn, [ev, seg]);
      cases.push({
        p: 'span', q: 'displayOne', a: dayText({ ev: pick(ev), seg }),
        r: answer(res, (d) => displayPatch(ev, d)),
        w: answer(res, (d) => (d === ev ? 'same' : d)),
      });
    }
    return {
      note: 'Card 5 occurrence model (rrule.ts, rrule-split.ts, event-span.ts): each case is part p, question q, the argument text a and the answer text r the core must give (src/app/lib/day-core.ts marks undefined and non-finite numbers); w is the web answer where the adapter composes it.',
      sources: ['src/app/lib/rrule.ts', 'src/app/lib/rrule-split.ts', 'src/app/lib/event-span.ts', 'src/app/lib/day-core.ts'],
      cases,
    };
  } finally {
    env.restore();
  }
}

/**
 * The core's half of a display copy (`segmentToDisplayEvent`): `null` when
 * the appointment itself is shown, `{allDay: true}` for an all-day piece
 * (date and segment put on), else the clock and the duration members the
 * copy gets.
 */
function displayPatch(ev: Record<string, unknown>, d: unknown): unknown {
  if (d === ev) return null;
  const c = d as Record<string, unknown>;
  const seg = c.segment as { allDay: boolean };
  if (seg.allDay) return { allDay: true };
  return {
    startTime: c.startTime,
    dur: c.duration === 'custom' ? { duration: 'custom', customDurationMinutes: c.customDurationMinutes } : { duration: c.duration },
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 3000) problems.push('day: fewer cases than written');
  const expand = doc.cases.find((c) => c.q === 'expand' && c.a.includes('"FREQ=WEEKLY;BYDAY=MO,WE,FR"') && c.a.includes('"startDate":"2026-10-05"') && c.a.includes('"rangeStart":"2026-10-20"'));
  if (!expand || !expand.r.startsWith('{"v":["2026-10-21","2026-10-23","2026-10-26"')) problems.push('day: the weekly series no longer starts on its own days');
  return problems;
}
