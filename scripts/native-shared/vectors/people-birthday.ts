/**
 * People birthday vectors (cover 4458, piece 4458c; card 4 profile birthday,
 * Support #74/#87, 2943): the rules of `src/app/lib/birthday.ts`, written by
 * the web app's own code before they ran on the core:
 *
 *   * which parts of the date are shared (`readBirthdayParts`: the free
 *     choice, the old fixed levels translated — a prototype name like
 *     `toString` included, as JavaScript's `in` answers it —, else all on)
 *     and the old level an older own device gets (`legacyPrecisionFor`);
 *   * which age units are shown (`readAgeUnits`, `visibleAgeUnits`);
 *   * the ISO date read (`parseBirthday`), the shared form cut to the chosen
 *     parts (`reduceBirthday`), whether an age is possible (`hasAge`,
 *     `partsAllowAge`), the receive check (`sanitizeSharedBirthday`);
 *   * whether a calendar date exists (`sharedBirthdayDate`, and through it
 *     the formatters `formatBirthdayFull`/`formatBirthdayFragment`), and the
 *     age at a moment (`computeAge`).
 *
 * The device's zone is fixed to Europe/Berlin while writing. The date and
 * age steps also record what the adapter hands the core from the platform
 * (`local`: the local calendar fields of the two moments, the difference in
 * ms). Built in a process of its own (`isolated.ts`); the committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_people_birthday.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('people-birthday-vectors-4458c');
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const B = await import('../../../src/app/lib/birthday');
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const T = true, F = false;

    st({ op: 'consts' }, () => ({ units: B.AGE_UNITS, all: B.ALL_BIRTHDAY_PARTS }));

    // ── Which parts are shared ──
    const profiles: unknown[] = [null, {}, { birthdayParts: { day: T, month: F, year: T } }, { birthdayParts: { day: 'yes', month: 1, year: T } },
      { birthdayParts: {} }, { birthdayParts: [] }, { birthdayParts: null, birthdayPrecision: 'monthday' }, { birthdayParts: 'all', birthdayPrecision: 'month' },
      { birthdayParts: { day: T, month: T, year: T }, birthdayPrecision: 'none' }];
    for (const lvl of ['full', 'monthday', 'month', 'day', 'none', 'toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf', 'xyz', '', 5, null, ['full']]) profiles.push({ birthdayPrecision: lvl });
    for (const p of profiles) st({ op: 'parts', profile: p }, () => B.readBirthdayParts(p as Record<string, unknown>));
    st({ op: 'parts', label: 'undefined' }, () => B.readBirthdayParts(undefined));
    for (const d of [T, F]) for (const m of [T, F]) for (const y of [T, F]) st({ op: 'legacy', parts: { day: d, month: m, year: y } }, () => B.legacyPrecisionFor({ day: d, month: m, year: y }));
    st({ op: 'legacy', parts: {} }, () => B.legacyPrecisionFor({} as never));
    st({ op: 'legacy', parts: { day: 1, month: 'x', year: 0 } }, () => B.legacyPrecisionFor({ day: 1, month: 'x', year: 0 } as never));

    // ── Which units ──
    for (const u of [undefined, [], ['seconds', 'years', 'x', 'years'], 'years', [null], ['Years'], ['days', 'hours', 'months', 'minutes', 'seconds', 'years'], { 0: 'years' }]) {
      st({ op: 'units', raw: u === undefined ? null : u, absent: u === undefined }, () => B.readAgeUnits(u === undefined ? {} : { birthdayAgeUnits: u }));
    }
    st({ op: 'units', label: 'no profile', absent: true }, () => B.readAgeUnits(null));

    // ── The ISO date ──
    const isos = ['1985-03-15', '0000-01-01', '9999-12-31', '1985-13-01', '1985-00-10', '1985-01-00', '1985-02-31', '1985-01-32', '1985-3-15', ' 1985-03-15', '1985-03-15\n', '1985-03-15 ',
      '١٩٨٥-٠٣-١٥', '1985/03/15', '', '19850315', '+1985-03-15', '1985-03-15T00:00'];
    for (const iso of isos) st({ op: 'parse', iso }, () => B.parseBirthday(iso));

    // ── The shared form ──
    const parts = [ { day: T, month: T, year: T }, { day: T, month: T, year: F }, { day: F, month: T, year: F }, { day: T, month: F, year: F }, { day: F, month: F, year: T },
      { day: T, month: F, year: T }, { day: F, month: T, year: T }, { day: F, month: F, year: F } ];
    const unitSets = [['years', 'days'], [], ['seconds', 'x', 'years', 'years'], ['days', 'hours', 'months', 'minutes', 'seconds', 'years']];
    for (const iso of ['1985-03-15', '2000-02-29', '1985-13-01', '0000-01-01']) for (const p of parts) for (const u of iso === '1985-03-15' ? unitSets : [unitSets[0]]) {
      st({ op: 'reduce', iso, parts: p, units: u }, () => B.reduceBirthday(iso, p, u as never));
    }
    for (const p of parts) st({ op: 'allowAge', parts: p }, () => B.partsAllowAge(p));
    st({ op: 'allowAge', parts: {} }, () => B.partsAllowAge({} as never));
    st({ op: 'allowAge', parts: { day: 1, month: 'm', year: 0 } }, () => B.partsAllowAge({ day: 1, month: 'm', year: 0 } as never));

    // ── The receive check, the age units shown, whether an age exists ──
    const received: unknown[] = [null, 0, '', false, 5, 'x', [], [1985, 3, 15], {}, { year: 1985, month: 3, day: 15 }, { year: 1985.5, month: 3, day: 15 }, { year: 0, month: 3 },
      { year: 10000, month: 3, day: 15 }, { year: 9999, month: 12, day: 31 }, { month: 0, day: 32 }, { month: 12, day: 31 }, { year: '1985', month: 3 }, { day: 1e300 }, { day: -0, month: 1 },
      { year: 1985, month: 3, day: 15, ageUnits: 'x' }, { year: 1985, month: 3, day: 15, ageUnits: ['days', 'x', 'years', 'days'] }, { year: 1985, month: 3, ageUnits: ['days'] },
      { day: 15, month: 3, year: 1985, ageUnits: [], extra: { evil: true } }, { year: 1985, month: 3, day: 15, ageUnits: { 0: 'days' } }];
    for (const v of received) {
      st({ op: 'sanitize', value: v }, () => B.sanitizeSharedBirthday(v));
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        st({ op: 'visible', sb: v }, () => B.visibleAgeUnits(v as never));
        st({ op: 'hasAge', sb: v }, () => B.hasAge(v as never));
      }
    }
    st({ op: 'hasAge', sb: { year: null, month: 3, day: 1 } }, () => B.hasAge({ year: null, month: 3, day: 1 } as never));
    st({ op: 'visible', sb: { ageUnits: null } }, () => B.visibleAgeUnits({ ageUnits: null } as never));

    // ── Which dates exist, the formatters over them ──
    const local = (d: Date | null) => (d ? { y: d.getFullYear(), m: d.getMonth(), d: d.getDate(), ms: d.getTime() } : null);
    const dates: unknown[] = [{ year: 1985, month: 3, day: 15 }, { year: 2000, month: 2, day: 29 }, { year: 1900, month: 2, day: 29 }, { year: 2023, month: 2, day: 29 }, { year: 2024, month: 2, day: 29 },
      { year: 1985, month: 4, day: 31 }, { year: 1985, month: 2, day: 31 }, { year: 50, month: 6, day: 1 }, { year: 0, month: 1, day: 1 }, { year: 9999, month: 12, day: 31 },
      { year: 1985, month: 13, day: 1 }, { year: 1985, month: 3, day: 1.5 }, { year: 1985, month: 3 }, { month: 3, day: 15 }, { year: 1985 }, { day: 15 }, { year: 1985, day: 15 }, { month: 2, day: 29 },
      { month: 2, day: 30 }, { year: 1985, month: 10, day: 27 }, { year: 1985, month: 3, day: 31 }, {}];
    for (const sb of dates) {
      st({ op: 'date', sb }, () => local(B.sharedBirthdayDate(sb as never)));
      for (const loc of ['de', 'en', 'ar']) {
        st({ op: 'full', sb, locale: loc }, () => B.formatBirthdayFull(sb as never, loc));
        st({ op: 'fragment', sb, locale: loc }, () => B.formatBirthdayFragment(sb as never, loc));
      }
    }

    // ── The age at a moment ──
    const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0) => new Date(y, mo - 1, d, h, mi, s, ms).getTime();
    const births = [at(1985, 3, 15), at(2000, 2, 29), at(1990, 10, 27), at(2020, 1, 31), at(1985, 3, 31)];
    const nows = [at(2026, 11, 18, 12, 30, 15, 500), at(2026, 3, 15), at(2026, 3, 14, 23, 59, 59, 999), at(2025, 2, 28), at(2025, 3, 1), at(2024, 2, 29), at(1990, 10, 27, 1, 0, 0),
      at(1990, 10, 28, 2, 59), at(2020, 2, 29), at(2020, 3, 30), at(1985, 4, 30), at(1985, 3, 15), at(1985, 3, 14, 23)];
    for (const b of births) for (const n of nows) {
      const fields = (ms: number) => { const d = new Date(ms); return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() }; };
      st({ op: 'age', birth: b, now: n, local: { diff: n - b, birth: fields(b), now: fields(n) } }, () => B.computeAge(b, n));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 80)}`; }
      out.push({ ...step, error, ret });
    }
    return { about: 'people birthday: shared parts, age units, the shared form, the receive check, which dates exist, the age (cover 4458, 4458c)', steps: out };
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push(`people-birthday: a step threw (${steps.find((s) => s.error)?.op})`);
  if (!steps.some((s) => s.op === 'age' && s.ret === null) || !steps.some((s) => s.op === 'age' && s.ret !== null)) problems.push('people-birthday: the age never saw both a past and a future birthday');
  if (!steps.some((s) => s.op === 'date' && s.ret === null)) problems.push('people-birthday: no date was refused');
  return problems;
}
