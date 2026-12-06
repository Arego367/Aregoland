/**
 * Contact absence vectors (cover 4458, piece 4458g; card 4, 1827): the rules
 * of `src/app/lib/contact-absence.ts` and its store side
 * `contact-absence-store.ts`, written by the web app's own code before they
 * ran on the core —
 *
 *   * a calendar day (`YYYY-MM-DD`, a day that exists, years below 100 not —
 *     JavaScript's `Date` reads them as 19xx), my own entries read raw, the
 *     audience cleaned, what a contact sent checked;
 *   * whether an audience includes a contact, what a contact gets from me
 *     today, the absence a contact sees (running, else the next), how long an
 *     absence holds a sending (chained absences);
 *   * my absences from the stored profile, a person's absences over his
 *     devices (the newest snapshot wins), the shown and running ones, the
 *     one-day „Hinweis ausblenden", the absence dropped when a contact
 *     blocked me.
 *
 * The zone is Europe/Berlin while writing. A step also records what the
 * adapter hands the core from the platform and other cards (`facts`: the
 * days' local midnights in ms, the delivery index's devices, the stored
 * snapshots' times as `Date.parse` reads them). Built in a process of its own
 * (`isolated.ts`); the committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_people_absence.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const now = Date.UTC(2026, 10, 18, 9, 0, 0);

export async function build() {
  const env = installEnv('people-absence-vectors-4458g');
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const g = globalThis as unknown as { fetch: unknown };
  const realFetch = g.fetch;
  let targets: unknown = null;
  g.fetch = async () => ({ ok: true, status: 200, json: async () => targets });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const A = await import('../../../src/app/lib/contact-absence');
    const S = await import('../../../src/app/lib/contact-absence-store');
    const GT = await import('../../../src/app/lib/signal/guardian-targets');
    const DT = await import('../../../src/app/lib/delivery-targets');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const KEYS = { profile: 'aregoland_profile', shared: 'aregoland_shared_contact_profiles', hidden: 'aregoland_absence_line_hidden' } as const;
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: unknown) => st({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : JSON.stringify(value) }, () => {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    });
    const family = (contact: string, ids: string[]) => st({ op: 'family', contact, targets: ids }, async () => {
      targets = { targets: ids };
      return GT.resolveGuardianTargets('ME', null as never, contact, {});
    });

    st({ op: 'consts' }, () => ({ text: A.ABSENCE_TEXT_MAX, entries: A.ABSENCE_MAX_ENTRIES, all: A.AUDIENCE_ALL }));
    for (const d of ['2026-11-18', '2024-02-29', '2023-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', '0099-01-01', '0100-01-01', '9999-12-31', '2026-1-01', ' 2026-11-18', '2026-11-18\n', '', null, 20261118, ['2026-11-18'], '٢٠٢٦-١١-١٨']) {
      st({ op: 'isIsoDay', s: d }, () => A.isIsoDay(d));
    }
    for (const d of ['2026-11-18', '2026-03-29', '2026-10-25', '2024-12-31']) st({ op: 'dayMs', iso: d }, () => [A.dayStartMs(d), A.dayEndMs(d)]);
    for (const a of [null, 5, 'x', {}, { mode: 'only', lists: ['Familie', '', 'Familie', 5, 'x'.repeat(201)], contacts: ['A1', 'A1', null] }, { mode: 'except', lists: 'Familie', contacts: ['B1'] }, { mode: 'ONLY' }, []]) {
      st({ op: 'cleanAudience', raw: a }, () => A.cleanAudience(a));
    }
    const own = (id: unknown, from: unknown, until: unknown, text?: unknown, audience?: unknown) => ({ id, from, until, ...(text === undefined ? {} : { text }), ...(audience === undefined ? {} : { audience }) });
    const ownLists: unknown[] = [null, 'x', {}, [null, 5, 'x', own('', '2026-11-20', '2026-11-22'), own('a1', '2026-11-20', '2026-11-19'), own('a2', '2026-11-20', '2026-11-22', '  Urlaub  '), own('a3', '2026-02-30', '2026-03-01'), own(5, '2026-11-20', '2026-11-22'),
      own('a4', '2026-11-10', '2026-11-25', 'x'.repeat(100) + '🦊', { mode: 'only', lists: ['Familie'], contacts: [] }), own('a5', '2026-12-24', '2026-12-26', 7, { mode: 'except', lists: [], contacts: ['B1'] })],
      Array.from({ length: 25 }, (_, i) => own(`n${i}`, '2026-11-20', '2026-11-21'))];
    for (const l of ownLists) st({ op: 'readOwn', raw: l }, () => A.readOwnAbsences(l));
    for (const l of ownLists) st({ op: 'sanitize', raw: l }, () => A.sanitizeSharedAbsences(l));
    st({ op: 'sanitize', label: 'a long id', raw: [own('x'.repeat(201), '2026-11-20', '2026-11-22')] }, () => A.sanitizeSharedAbsences([own('x'.repeat(201), '2026-11-20', '2026-11-22')]));
    st({ op: 'sanitize', label: 'empty text dropped', raw: [own('e', '2026-11-20', '2026-11-22', '   ')] }, () => A.sanitizeSharedAbsences([own('e', '2026-11-20', '2026-11-22', '   ')]));
    const AUDS = [A.AUDIENCE_ALL, { mode: 'only', lists: ['Familie'], contacts: ['C1'] }, { mode: 'except', lists: ['Arbeit'], contacts: ['B1'] }] as const;
    for (const aud of AUDS) for (const [id, cats] of [['A1', ['Familie']], ['B1', []], ['C1', ['Arbeit']], ['D1', ['Arbeit', 'Familie']]] as const) {
      st({ op: 'includes', audience: aud, deviceId: id, categories: cats }, () => A.audienceIncludes(aud as never, id, cats));
    }
    const mine = A.readOwnAbsences([own('r1', '2026-11-01', '2026-11-17', 'vorbei'), own('r2', '2026-11-18', '2026-11-18', 'heute'), own('r3', '2026-11-20', '2026-11-30', '', { mode: 'only', lists: ['Familie'], contacts: [] }), own('r4', '2026-12-01', '2026-12-03', 'später', { mode: 'except', lists: [], contacts: ['B1'] })]);
    for (const [id, cats] of [['A1', ['Familie']], ['B1', []], ['C1', []]] as const) for (const today of ['2026-11-18', '2026-11-19', '2026-12-04']) {
      st({ op: 'forRecipient', own: mine, deviceId: id, categories: cats, today }, () => A.absencesForRecipient(mine, id, cats, today));
    }
    const shared = [{ id: 's1', from: '2026-11-25', until: '2026-11-27' }, { id: 's2', from: '2026-11-10', until: '2026-11-19', text: 'krank' }, { id: 's3', from: '2026-11-19', until: '2026-11-22' }, { id: 's4', from: '2026-11-01', until: '2026-11-05' }];
    for (const today of ['2026-11-04', '2026-11-08', '2026-11-18', '2026-11-20', '2026-11-23', '2026-11-28']) st({ op: 'pick', list: shared, today }, () => A.pickShownAbsence(shared, today));
    st({ op: 'pick', list: [], today: '2026-11-18' }, () => A.pickShownAbsence([], '2026-11-18'));
    st({ op: 'pick', list: null, today: '2026-11-18' }, () => A.pickShownAbsence(undefined, '2026-11-18'));
    st({ op: 'pick', label: 'same first day', list: [{ id: 'x2', from: '2026-11-20', until: '2026-11-21' }, { id: 'x1', from: '2026-11-20', until: '2026-11-25' }], today: '2026-11-18' }, () => A.pickShownAbsence([{ id: 'x2', from: '2026-11-20', until: '2026-11-21' }, { id: 'x1', from: '2026-11-20', until: '2026-11-25' }], '2026-11-18'));
    const at = (y: number, mo: number, d: number, h = 0) => new Date(y, mo - 1, d, h).getTime();
    const chain = [{ id: 'c1', from: '2026-11-20', until: '2026-11-22' }, { id: 'c2', from: '2026-11-23', until: '2026-11-24' }, { id: 'c3', from: '2026-11-26', until: '2026-11-28' }];
    for (const t of [at(2026, 11, 19, 12), at(2026, 11, 20), at(2026, 11, 21, 15), at(2026, 11, 25, 12), at(2026, 11, 26, 1), at(2026, 11, 29)]) st({ op: 'hold', list: chain, triesUntil: t }, () => A.absenceHoldUntil(chain, t));
    st({ op: 'hold', list: [], triesUntil: at(2026, 11, 20) }, () => A.absenceHoldUntil([], at(2026, 11, 20)));
    st({ op: 'hold', label: 'across the clock change', list: [{ id: 'd', from: '2026-10-24', until: '2026-10-25' }], triesUntil: at(2026, 10, 24, 12) }, () => A.absenceHoldUntil([{ id: 'd', from: '2026-10-24', until: '2026-10-25' }], at(2026, 10, 24, 12)));
    for (const lang of ['de', 'en', undefined]) st({ op: 'format', iso: '2026-11-08', lang: lang ?? null }, () => [A.formatAbsenceDay('2026-11-08', lang), A.formatAbsenceDate('2026-11-08', lang)]);

    // ── The store side ──
    const mineSt = () => st({ op: 'loadOwn' }, () => S.loadOwnAbsences());
    mineSt();
    raw(KEYS.profile, 'kaputt');
    mineSt();
    raw(KEYS.profile, { name: 'Ich', absences: [own('p1', '2026-11-20', '2026-11-22', 'weg')] });
    mineSt();
    raw(KEYS.profile, { absences: 'x' });
    mineSt();
    const prof = (updatedAt: unknown, absences?: unknown, extra: Record<string, unknown> = {}) => ({ name: 'K', updatedAt, ...(absences === undefined ? {} : { absences }), ...extra });
    raw(KEYS.shared, {
      A1: prof('2026-11-10T08:00:00.000Z', [{ id: 'old', from: '2026-11-20', until: '2026-11-21' }]),
      A2: prof('2026-11-12T08:00:00.000Z', [{ id: 'new', from: '2026-11-18', until: '2026-11-19', text: 'krank' }]),
      B1: prof('kaputt', [{ id: 'b', from: '2026-11-17', until: '2026-11-30' }]),
      C1: prof('2026-11-12T08:00:00.000Z'),
      E1: prof('2026-11-12T08:00:00.000Z', [{ id: 'bad', from: '2026-11-30', until: '2026-11-01' }]),
    });
    const person = (id: string) => st({ op: 'ofPerson', deviceId: id }, () => S.absencesOfPerson(id));
    for (const id of ['A1', 'A2', 'B1', 'C1', 'E1', 'Z9', '']) person(id);
    family('A1', ['A2']);
    for (const id of ['A1', 'A2']) person(id);
    for (const today of ['2026-11-18', '2026-11-20']) {
      st({ op: 'shown', deviceId: 'A1', today }, () => S.shownAbsenceOf('A1', today));
      st({ op: 'shownMany', deviceIds: ['A1', 'B1', 'C1', 'Z9'], today }, () => [...S.shownAbsencesOf(['A1', 'B1', 'C1', 'Z9'], today).entries()]);
      st({ op: 'absentToday', deviceId: 'B1', today }, () => S.isAbsentToday('B1', today));
    }
    st({ op: 'shownMany', deviceIds: [], today: '2026-11-18' }, () => [...S.shownAbsencesOf([], '2026-11-18').entries()]);
    st({ op: 'shownDefault', label: 'today from the clock', deviceId: 'B1' }, () => S.shownAbsenceOf('B1'));
    const hidden = (id: string, today: string) => st({ op: 'hidden', deviceId: id, today }, () => S.isAbsenceLineHiddenToday(id, today));
    hidden('A1', '2026-11-18');
    st({ op: 'hide', deviceId: 'A1', today: '2026-11-18' }, () => S.hideAbsenceLineToday('A1', '2026-11-18'));
    st({ op: 'hide', deviceId: 'B1', today: '2026-11-18' }, () => S.hideAbsenceLineToday('B1', '2026-11-18'));
    hidden('A1', '2026-11-18');
    hidden('A1', '2026-11-19');
    st({ op: 'hide', label: 'the next day drops yesterday', deviceId: 'C1', today: '2026-11-19' }, () => S.hideAbsenceLineToday('C1', '2026-11-19'));
    raw(KEYS.hidden, '[1,2]');
    hidden('A1', '2026-11-18');
    st({ op: 'hide', label: 'over a broken store', deviceId: 'A1', today: '2026-11-18' }, () => S.hideAbsenceLineToday('A1', '2026-11-18'));
    raw(KEYS.hidden, 'kaputt');
    hidden('A1', '2026-11-18');
    st({ op: 'forget', deviceId: 'A1' }, () => S.forgetAbsenceOf('A1'));
    st({ op: 'forget', label: 'no absences to forget', deviceId: 'C1' }, () => S.forgetAbsenceOf('C1'));
    st({ op: 'forget', label: 'a broken stamp', deviceId: 'B1' }, () => S.forgetAbsenceOf('B1'));
    st({ op: 'forget', label: 'unknown', deviceId: 'Z9' }, () => S.forgetAbsenceOf('Z9'));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      // What the adapter hands the core from the platform and other cards, before the step.
      const facts: Record<string, unknown> = {};
      if (step.op === 'hold') facts.days = ((step.list as Array<{ from: string; until: string }>) ?? []).map((a) => [A.dayStartMs(a.from), A.dayEndMs(a.until)]);
      if (['ofPerson', 'shown', 'shownMany', 'absentToday', 'shownDefault', 'forget'].includes(step.op)) {
        const ids = (step.deviceIds as string[] | undefined) ?? [step.deviceId as string];
        let index: ReturnType<typeof DT.buildDeliveryIndex> | null = null;
        try { index = DT.buildDeliveryIndex(); } catch { index = null; }
        facts.devices = Object.fromEntries(ids.map((id) => [id, index ? index.devicesOf(id) : [id]]));
        let all: Record<string, { updatedAt?: unknown }> = {};
        try { all = JSON.parse(localStorage.getItem(KEYS.shared) ?? '{}') ?? {}; } catch { all = {}; }
        facts.at = Object.fromEntries(Object.entries(all).map(([id, p]) => [id, Date.parse(p?.updatedAt as string) || 0]));
        facts.today = (step.today as string | undefined) ?? new Date().toISOString().slice(0, 10);
      }
      if (Object.keys(facts).length) step.facts = facts;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 80)}`; }
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret, stores });
    }
    localStorage.clear();
    GT.clearServerVerbuende();
    return { about: 'contact absence: days, own entries, audience, what a contact gets and sees, the hold, the store side (cover 4458, 4458g)', steps: out };
  } finally {
    g.fetch = realFetch;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push(`people-absence: a step threw (${steps.find((s) => s.error)?.label ?? steps.find((s) => s.error)?.op})`);
  if (!steps.some((s) => s.op === 'hold' && typeof s.ret === 'number')) problems.push('people-absence: no absence held a sending');
  return problems;
}
