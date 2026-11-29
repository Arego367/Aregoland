/**
 * German public holiday vectors (N2 follow-up 4460d; card 11 11.31, the
 * timetable's free days, 4234): written by the web app's own
 * `german-holidays.ts` —
 *
 *   * the 16 states by their short code;
 *   * Easter Sunday by the Gregorian anonymous algorithm;
 *   * the public holidays of a state in a year, by date: the nine of every
 *     state, the ones of single states (Epiphany, Women's Day, Corpus Christi,
 *     Assumption, Children's Day, Reformation, All Saints, Buß- und Bettag),
 *     none for an unknown state or a year that is no whole number.
 *
 * JavaScript's own ways are part of it: `new Date(y, …)` reads a year from 0
 * to 99 as 1900 + y, a day outside the Date range writes `NaN`, the list is
 * sorted with `localeCompare`. (A year whose 22 November has no weekday —
 * outside the Date range — never ends Buß- und Bettag's loop on the web; that
 * case is not written.)
 *
 * Same harness as `people.ts`. Since 4460d `german-holidays.ts` is an adapter
 * over the core, so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_german_holidays.rs`).
 */
import { type Scenario, type Step, play, problemsOf, text, withRig } from './people';
import { dayText, dayValue } from '../../../src/app/lib/day-core';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = dayText(v);
  return out;
};

const STATES = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'];
const YEARS = [1583, 1700, 1800, 1899, 1900, 1954, 1981, 2000, 2008, 2011, 2019, 2024, 2025, 2026, 2027, 2028, 2038, 2049, 2076, 2100, 2200, 2400, 2999, 9999];
const ODD_YEARS: unknown[] = [0, 1, 50, 99, 100, 101, 999, -1, -500, 12345, 275759, 2.5, NaN, Infinity, -Infinity, '2026', null, undefined, true];

const TABLE: Scenario = { name: 'the states', steps: [step('states')] };
const EASTER: Scenario = {
  name: 'Easter Sunday',
  steps: [...Array.from({ length: 140 }, (_, i) => 1960 + i), ...YEARS, 0, 1, 99, -1, -500, 12345, 2.5].map((year) => step('easter', { year })),
};
const BY_STATE: Scenario = {
  name: 'the holidays per state and year',
  steps: STATES.flatMap((state) => YEARS.map((year) => step('holidays', { state, year }))),
};
const ODD: Scenario = {
  name: 'odd states and years',
  steps: [
    ...['', 'bw', 'XX', 'BW ', 'toString', '__proto__', 5, null, undefined, ['BW']].map((state) => step('holidays', { state, year: 2026 })),
    ...['BY', 'SN', 'BE'].flatMap((state) => ODD_YEARS.map((year) => step('holidays', { state, year }))),
  ],
};

export const SCENARIOS = [TABLE, EASTER, BY_STATE, ODD];

const val = (t: unknown): unknown => (t === undefined ? undefined : dayValue(JSON.parse(t as string)));

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const H = await import('../../../src/app/lib/german-holidays');
  return async (st: Step): Promise<{ ret: unknown }> => {
    const v = (k: string) => val((st as Record<string, unknown>)[k]) as never;
    switch (st.op) {
      case 'states': return { ret: text(H.GERMAN_STATES) };
      case 'easter': return { ret: text(H.easterSunday(v('year'))) };
      case 'holidays': return { ret: text(H.publicHolidays(v('state'), v('year'))) };
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('german-holidays-4460d', [], async (rig) => {
    const op = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: 'Card 11 German public holidays (4460d): every step is one web function of german-holidays.ts with its arguments as JSON text in the day border form (absent = undefined) and its answer ret (JSON text, or the error it threw).',
      sources: ['src/app/lib/german-holidays.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'german-holidays', [
    ['no Saxon Buß- und Bettag', (s) => s.op === 'holidays' && typeof s.ret === 'string' && s.ret.includes('"Repentance"')],
    ['no year read as 1900 + y', (s) => s.op === 'holidays' && typeof s.ret === 'string' && s.ret.includes('"1950-') && s.ret.includes('"50-01-01"')],
    ['no unknown state answered none', (s) => s.op === 'holidays' && s.ret === '[]'],
  ]);
}
