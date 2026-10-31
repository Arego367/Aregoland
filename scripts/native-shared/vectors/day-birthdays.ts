/**
 * Day birthday and subscription vectors (N2, card 5 part 10, cover 4027;
 * 5.11, 5.31, 3240w, 3300f, 3791, 2944b #20): written by the web app's own
 * functions (`calendar-birthdays.ts`, `calendar-birthday-sources.ts`,
 * `calendar-subscriptions.ts`) —
 *
 *   * the date rules of a calendar birthday: the days of a month, whether a
 *     day exists, „TT.MM." / „TT.MM.JJJJ" read, the day a birthday stands on
 *     in a year (29 February on 28 February in a non-leap year), the age today
 *     and the next one, a reminder rule's day on the device's zone (days,
 *     weeks, calendar months back);
 *   * the hand-entered birthdays `aregoland_calendar_birthdays` (read past the
 *     shelf, anything that is no list is `[]`), one entered (only name and
 *     date, the id and the time handed in) and one removed;
 *   * the birthdays from contacts (my own note wins, else what the contact
 *     shares — foreign input, stored as it came) and what the Alltag shows
 *     (none while switched off, an old copy a contact covers stands back);
 *   * the one-time end of the in-app calendar subscriptions (the four old
 *     stores dropped, the notice marker) and its notice.
 *
 * Each scenario starts on an empty store with its `seed`; each step is the
 * adapter's call — part `birthdays` or `subs`, act or question `k`, name `q`,
 * the argument text `a` (`day-core.ts` marks; what the web gathers handed
 * in) — with the web answer (`ret`, `{"throws":"TypeError"}` for a
 * TypeError; for a removal and the subscriptions' end, whether it fired its
 * change event — the core says so and the adapter fires it) and the stored
 * text after.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_birthdays.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = [
  'aregoland_calendar_birthdays',
  'aregoland_calendar_subscriptions',
  'aregoland_calendar_subscribed_events',
  'aregoland_parent_calendar_inbox',
  'aregoland_guardian_child_calendar_subs',
  'aregoland_calendar_subs_ended',
] as const;

interface Step { p: 'birthdays' | 'subs'; k: 'q' | 'a'; q: string; a: string; ret: string; after: { store: Record<string, string | null> } }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

type Rec = Record<string, unknown>;
const j = (v: unknown) => JSON.stringify(v);
const DAY = 86_400_000;
const CHANGED = 'aregoland-calendar-birthdays-changed';

const C1 = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const C2 = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const C3 = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const C4 = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const C5 = 'e1e1e1e1e1e1e1e1e1e1e1e1';

const contact = (deviceId: string, displayName: string): Rec => ({ deviceId, displayName, publicKeyJwk: { kty: 'EC' }, addedAt: '2026-01-01T00:00:00.000Z' });
const own = (o: Rec = {}): Rec => ({ id: 'bd-1', name: 'Oma', date: '03-15', year: 1950, reminders: [], updatedAt: '2026-01-01T00:00:00.000Z', ...o });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-birthdays-vectors');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  // The change events a call fires: a writer that only says whether it
  // changed something answers with that (the adapter fires the event).
  const fired: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { fired.push(e.type); return true; }, configurable: true, writable: true });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  // A new entry's time is `new Date()`: the fixed clock (`Date.now` alone is not enough).
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(FIXED_NOW);
      else super(...(a as [number]));
    }
    static now() { return FIXED_NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = FixedDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const { localZoneTable } = await import('../../../src/app/lib/local-zone');
    const { toDateStr } = await import('../../../src/app/lib/calendar-grid');
    const B = await import('../../../src/app/lib/calendar-birthdays');
    const S = await import('../../../src/app/lib/calendar-birthday-sources');
    const U = await import('../../../src/app/lib/calendar-subscriptions');
    const { loadContacts } = await import('../../../src/app/auth/contacts');
    const { loadContactNotes } = await import('../../../src/app/lib/contact-notes');
    const { getSharedContactProfile } = await import('../../../src/app/lib/shared-contact-profiles');
    const { resolvePeerLabel } = await import('../../../src/app/lib/app-helpers');

    const after = () => ({ store: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])) });
    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, seed: Record<string, unknown> = {}) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const s: Record<string, string> = {};
      for (const [k, v] of Object.entries(seed)) s[k] = typeof v === 'string' ? v : j(v);
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
      cur = { name, seed: s, steps: [] };
      scenarios.push(cur);
    };
    const step = (p: Step['p'], k: 'q' | 'a', q: string, args: () => Rec, call: () => unknown, firedAnswer?: string) => {
      // The arguments as the adapter gathers them, before the call changes anything.
      const a = dayText(args());
      let ret: string;
      fired.length = 0;
      try {
        const v = call();
        ret = dayText({ v: firedAnswer ? fired.includes(firedAnswer) : v });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        ret = j({ throws: 'TypeError' });
      }
      cur.steps.push({ p, k, q, a, ret, after: after() });
    };
    const bq = (q: string, args: Rec, call: () => unknown) => step('birthdays', 'q', q, () => args, call);

    // What the adapter hands in for the contact birthdays: per contact its id,
    // its label (card 4), my note's birthday and what the contact shares.
    const gathered = () => {
      const notes = loadContactNotes();
      return loadContacts().map((c) => ({
        deviceId: c.deviceId,
        name: resolvePeerLabel(c.deviceId, c.displayName),
        note: notes[c.deviceId]?.birthday,
        shared: getSharedContactProfile(c.deviceId)?.birthday,
      }));
    };
    // The zone the adapter hands in for a reminder rule: from far enough back
    // for the rule to a day after.
    const ruleZone = (t: number, rule: Rec) => {
      const n = Math.min(Math.abs(Number(rule?.count)) || 0, 1200);
      return localZoneTable(t - (n * 31 + 2) * DAY, t + DAY, DAY);
    };

    // ── the date rules ──────────────────────────────────────────────────────
    scenario('date rules');
    for (const month of [1, 2, 3, 4, 6, 9, 11, 12, 0, 13, 2.5]) {
      for (const year of [undefined, 2024, 2023, 1900, 2000, 0, -4]) bq('daysInMonth', { month, year }, () => B.daysInMonth(month, year));
    }
    const dm: [unknown, unknown, unknown][] = [
      [15, 3, undefined], [29, 2, undefined], [29, 2, 2024], [29, 2, 2023], [29, 2, 1900], [29, 2, 2000], [30, 2, undefined], [31, 4, undefined], [31, 12, 2026],
      [0, 1, undefined], [1, 0, undefined], [1, 13, undefined], [32, 1, undefined], [1.5, 3, undefined], [3, 1.5, undefined], ['1', 3, undefined], [1, '3', undefined],
      [NaN, 3, undefined], [Infinity, 1, undefined], [-1, 1, undefined], [null, 1, undefined], [28, 2, 0], [29, 2, 4], [29, 2, 2024.5],
    ];
    for (const [day, month, year] of dm) bq('validDayMonth', { day, month, year }, () => B.isValidDayMonth(day as number, month as number, year as number));
    const texts: unknown[] = [
      '15.03.', '15.03.1985', '29.02.2023', '29.02.2024', '29.02.', '31.04.', '1.1', '1.1.', '01.01.0001', '15.03.0', '15.03.-5', '15.03.abc', '15.03.1985.', '5.6.7.8',
      '00.01.', '15', '', 'x', ' 5. 6.', '0x10.3.', '1e1.3.', '15.03.1e3', '１５.03.', '15.13.', '31.12.9999', '29.02.1900', '29.02.2000', '2.2.2', '15 .03.', '+5.+6.', '15.03.\ud800',
      5, undefined, null, ['15', '03'],
    ];
    for (const str of texts) bq('parseDE', { str }, () => B.parseBirthdayDE(str as string));
    const inYear: [unknown, unknown][] = [
      ['02-29', 2023], ['02-29', 2024], ['02-29', 1900], ['02-29', 2000], ['03-15', 2026], ['12-31', 5], ['01-01', 0], ['01-01', -1], ['01-01', 12345], ['01-01', 2024.5],
      ['13-01', 2026], ['00-10', 2026], ['02-30', 2026], ['2-3', 2026], ['x', 2026], ['', 2026], ['03-15-02', 2026], ['03', 2026], ['03-15', NaN], [5, 2026], [undefined, 2026],
    ];
    for (const [mmdd, year] of inYear) bq('dateInYear', { mmdd, year }, () => B.birthdayDateInYear(mmdd as string, year as number));
    const ages: [unknown, unknown, Date][] = [
      ['03-15', 1985, new Date(2026, 2, 14)], ['03-15', 1985, new Date(2026, 2, 15)], ['03-15', 1985, new Date(2026, 2, 16)], ['02-29', 2000, new Date(2026, 1, 28)],
      ['02-29', 2000, new Date(2026, 1, 27)], ['02-29', 2000, new Date(2028, 1, 28)], ['02-29', 2000, new Date(2028, 1, 29)], ['12-01', 2026, new Date(2026, 9, 5)],
      ['10-05', 2026, new Date(2026, 9, 5)], ['10-05', undefined, new Date(2026, 9, 5)], ['10-05', 0, new Date(2026, 9, 5)], ['13-05', 1990, new Date(2026, 9, 5)],
      ['10-05', '1990', new Date(2026, 9, 5)], ['10-05', 1990.5, new Date(2026, 9, 5)], ['10-05', 1990, new Date(NaN)], ['10-05', 1990, new Date(5, 0, 1)], [undefined, 1990, new Date(2026, 9, 5)],
    ];
    for (const [mmdd, birthYear, now] of ages) {
      bq('ages', { mmdd, birthYear, year: now.getFullYear(), today: toDateStr(now) }, () => B.birthdayAges(mmdd as string, birthYear as number, now));
    }
    const rules: Rec[] = [
      { count: 1, unit: 'days' }, { count: 7, unit: 'days' }, { count: 2, unit: 'weeks' }, { count: 1, unit: 'months' }, { count: 3, unit: 'months' }, { count: 13, unit: 'months' },
      { count: 99, unit: 'months' }, { count: 0, unit: 'days' }, { count: '2', unit: 'days' }, { count: '2', unit: 'weeks' }, { count: 1, unit: 'years' }, { unit: 'days' }, {},
    ];
    const births = [new Date(2027, 2, 31, 9, 0), new Date(2026, 9, 25, 9, 0), new Date(2026, 2, 29, 2, 30), new Date(2027, 0, 2, 9, 0), new Date(2028, 1, 29, 9, 0), new Date(2026, 4, 31, 23, 59, 59, 999), new Date(NaN)];
    for (const at of births) {
      for (const rule of rules) {
        const t = at.getTime();
        bq('reminderDate', { at: t, rule, zone: ruleZone(t, rule) }, () => B.birthdayReminderDate(at, rule as never).getTime());
      }
    }

    // ── the hand-entered birthdays ──────────────────────────────────────────
    for (const [name, raw] of [['empty', undefined], ['list', [own(), own({ id: 'bd-2', name: 'Opa', date: '02-29', year: undefined, contactId: C1 })]], ['not json', '{x'], ['object', '{"a":1}'],
      ['null', 'null'], ['number', '5'], ['odd records', [null, 5, 'x', {}, own({ id: undefined }), own({ date: 7 })]]] as const) {
      scenario(`own ${name}`, raw === undefined ? {} : { aregoland_calendar_birthdays: raw });
      bq('own', {}, () => S.loadOwnBirthdays());
    }
    scenario('own writers', { aregoland_calendar_birthdays: [own()] });
    const inputs: Rec[] = [
      { name: 'Tante Eva', date: '07-04' }, { name: '  Paul  ', date: '12-24', year: 1990 }, { name: 'Null', date: '01-01', year: 0 }, { name: 'Text', date: '01-02', year: '1985' },
      { name: 'NaN', date: '01-03', year: NaN }, { name: '   ', date: '01-04' }, { name: '', date: '01-05' }, { name: 'Ohne Datum' }, { name: 'Lone \ud800', date: '02-29' },
      { name: '__proto__', date: '05-05' },
    ];
    for (const input of inputs) {
      step('birthdays', 'a', 'add', () => ({ input }), () => S.addOwnBirthday(input as never));
      // The id and the time the adapter made are what was stored; they are part of the call.
      const last = cur.steps[cur.steps.length - 1];
      const stored = S.loadOwnBirthdays();
      const made = stored[stored.length - 1] as Rec | undefined;
      if (last.ret !== '{"v":null}' && made) last.a = dayText({ input, id: made.id, updatedAt: made.updatedAt });
      else last.a = dayText({ input, id: '-', updatedAt: '-' });
    }
    for (const id of ['bd-1', 'nope', '', '__proto__']) step('birthdays', 'a', 'remove', () => ({ id }), () => S.removeOwnBirthday(id), CHANGED);
    for (const raw of ['5', 'null', '{"a":1}', '{x']) {
      scenario(`add on ${raw}`, { aregoland_calendar_birthdays: raw });
      const input = { name: 'Eva', date: '07-04' };
      step('birthdays', 'a', 'add', () => ({ input }), () => S.addOwnBirthday(input as never));
      const last = cur.steps[cur.steps.length - 1];
      const made = S.loadOwnBirthdays().slice(-1)[0] as Rec | undefined;
      last.a = dayText({ input, id: made?.id ?? '-', updatedAt: made?.updatedAt ?? '-' });
      step('birthdays', 'a', 'remove', () => ({ id: 'x' }), () => S.removeOwnBirthday('x'), CHANGED);
    }

    // ── from contacts, and what the Alltag shows ────────────────────────────
    const people = {
      aregoland_contacts: [contact(C1, 'Anna'), contact(C2, 'Ben'), contact(C3, 'Cem'), contact(C4, 'Dora'), contact(C5, 'Emil')],
      aregoland_contact_notes: { [C1]: { birthday: '15.03.1985' }, [C2]: { birthday: '31.02.' }, [C4]: { birthday: '' }, [C5]: { nickname: 'Emi' } },
      aregoland_shared_contact_profiles: {
        [C1]: { birthday: { day: 1, month: 1, year: 2000 } },
        [C2]: { birthday: { day: 2, month: 2 } },
        [C3]: { birthday: { month: 3, year: 1999 } },
        [C4]: { birthday: { day: 4, month: 4, year: 1970, ageUnits: ['years'] } },
        [C5]: { birthday: { day: 29, month: 2, year: 2004 } },
      },
      aregoland_calendar_birthdays: [own(), own({ id: 'bd-2', name: 'Anna alt', date: '03-15', contactId: C1 }), own({ id: 'bd-3', name: 'Cem alt', date: '06-06', contactId: C3 })],
    };
    const shownSteps = () => {
      step('birthdays', 'q', 'contacts', () => ({ contacts: gathered() }), () => S.contactBirthdays());
      step('birthdays', 'q', 'shown', () => ({ contacts: gathered() }), () => S.shownBirthdays());
    };
    scenario('from contacts', people);
    shownSteps();
    scenario('switched off', { ...people, aregoland_day_layout: { birthdays: { show: false, reminders: [] } } });
    shownSteps();
    scenario('no contacts', { aregoland_calendar_birthdays: [own(), own({ id: 'bd-2', contactId: C1 })] });
    shownSteps();
    scenario('own store broken', { ...people, aregoland_calendar_birthdays: '{x' });
    shownSteps();
    // What a contact shares is foreign: it is stored as it came.
    const odd: [string, unknown][] = [
      ['texts', { day: '5', month: '6', year: '1990' }], ['zero', { day: 0, month: 3 }], ['no month', { day: 5 }], ['objects', { day: { a: 1 }, month: [1, 2], year: { y: 1 } }],
      ['booleans', { day: true, month: true, year: false }], ['negative', { day: -1, month: 13, year: -5 }], ['fraction', { day: 1.5, month: 2.25, year: 1999.5 }],
      ['huge', { day: 1e21, month: 1, year: 1e300 }], ['long text', { day: 'x'.repeat(5000), month: 1 }], ['lone surrogate', { day: '\udc00', month: '\ud800' }],
      ['proto keys', JSON.parse('{"__proto__":{"day":1},"day":7,"month":7,"constructor":5}')], ['null', null], ['a number', 5], ['a list', [1, 2]], ['text', '01.01.'],
      ['NaN-like', { day: 'NaN', month: 'Infinity' }],
    ];
    for (const [name, birthday] of odd) {
      scenario(`shared ${name}`, { aregoland_contacts: [contact(C1, 'Anna'), contact(C2, 'Ben')], aregoland_shared_contact_profiles: { [C1]: { birthday }, [C2]: { birthday: { day: 2, month: 2 } } } });
      shownSteps();
    }
    const oddNotes: [string, unknown][] = [['number', 5], ['object', { d: 1 }], ['impossible', '30.02.1990'], ['only day', '15'], ['text year', '15.03.abc'], ['list', ['15.03.']]];
    for (const [name, birthday] of oddNotes) {
      scenario(`note ${name}`, { aregoland_contacts: [contact(C1, 'Anna')], aregoland_contact_notes: { [C1]: { birthday } }, aregoland_shared_contact_profiles: { [C1]: { birthday: { day: 9, month: 9 } } } });
      shownSteps();
    }

    // ── the end of the in-app subscriptions ─────────────────────────────────
    const subsSeeds: [string, Rec][] = [
      ['nothing', {}],
      ['two subscriptions', { aregoland_calendar_subscriptions: [{ spaceId: 's1', token: 't1' }, { spaceId: 's2', token: 't2' }], aregoland_calendar_subscribed_events: [{ id: 'sub-1' }], aregoland_parent_calendar_inbox: [{ id: 'r1' }], aregoland_guardian_child_calendar_subs: { k1: [] } }],
      ['empty list', { aregoland_calendar_subscriptions: [], aregoland_calendar_subscribed_events: [] }],
      ['unreadable', { aregoland_calendar_subscriptions: '{x' }],
      ['an object', { aregoland_calendar_subscriptions: '{"a":1}' }],
      ['null', { aregoland_calendar_subscriptions: 'null' }],
      ['empty text', { aregoland_calendar_subscriptions: '' }],
      ['only old events', { aregoland_calendar_subscribed_events: '[1]', aregoland_guardian_child_calendar_subs: '' }],
      ['already seen', { aregoland_calendar_subscriptions: [{ spaceId: 's1' }], aregoland_calendar_subs_ended: 'seen' }],
      ['still pending', { aregoland_calendar_subscriptions: [1], aregoland_calendar_subs_ended: 'pending' }],
      ['odd marker', { aregoland_calendar_subs_ended: 'x' }],
    ];
    for (const [name, seed] of subsSeeds) {
      scenario(`subs ${name}`, seed);
      step('subs', 'q', 'pending', () => ({}), () => U.calendarSubsEndedNoticePending());
      step('subs', 'a', 'end', () => ({}), () => U.endInAppCalendarSubscriptions(), U.SUBS_ENDED_EVENT);
      step('subs', 'q', 'pending', () => ({}), () => U.calendarSubsEndedNoticePending());
      step('subs', 'a', 'end', () => ({}), () => U.endInAppCalendarSubscriptions(), U.SUBS_ENDED_EVENT);
      step('subs', 'a', 'ack', () => ({}), () => { U.acknowledgeCalendarSubsEnded(); return undefined; });
      step('subs', 'q', 'pending', () => ({}), () => U.calendarSubsEndedNoticePending());
    }

    return {
      note: 'Card 5 birthdays and subscriptions (4027, 5.11, 5.31): each scenario starts on an empty store with its seed; each step is the adapter call (part p, act or question k, name q, argument text a with day-core.ts marks; the contacts, the zone, the id and the time handed in) with the web answer ret ({"throws":"TypeError"}) and the stored text after.',
      sources: ['src/app/lib/calendar-birthdays.ts', 'src/app/lib/calendar-birthday-sources.ts', 'src/app/lib/calendar-subscriptions.ts', 'src/app/lib/day-core.ts'],
      now: FIXED_NOW,
      cases: scenarios,
    };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    if (hadWindow) Object.defineProperty(g, 'window', hadWindow); else delete g.window;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch); else delete g.dispatchEvent;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.cases.flatMap((c) => c.steps);
  if (steps.length < 400) problems.push('day-birthdays: fewer steps than written');
  for (const name of ['daysInMonth', 'validDayMonth', 'parseDE', 'dateInYear', 'ages', 'reminderDate', 'own', 'add', 'remove', 'contacts', 'shown', 'end', 'pending', 'ack']) {
    if (!steps.some((st) => st.q === name)) problems.push(`day-birthdays: no ${name} step`);
  }
  if (!steps.some((st) => st.ret === '{"throws":"TypeError"}')) problems.push('day-birthdays: no TypeError step');
  return problems;
}
