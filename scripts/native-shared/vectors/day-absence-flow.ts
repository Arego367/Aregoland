/**
 * Day absence flow vectors (N2 follow-up 4460bg; card 6 6.11, 189f, 379d,
 * 3510ab, 4650, 4720c): what `absence-sync.ts` and `member-absence.ts`
 * decided on the web after the absence store moved (4026), written by the
 * web app's own functions — a member's pull and to whom it goes (never the
 * house's placeholder), a report (the „Krank" consent, the acting founder
 * device distributes, any other sends it to the founder's devices but
 * itself), a withdrawal (only with the stored record), every incoming relay
 * message (a sync from the founder, a sibling, a stranger, an unknown Haus;
 * a pull, a report, a withdrawal on a founder device and elsewhere; an
 * unknown kind) and the shown type with its label key.
 *
 * Each scenario starts on its `seed`; each step is the question `q` of part
 * `absence`, its argument text `a`, the answer text `r` the core gives (the
 * plans as the file decided them — `{"throws": "TypeError"}` where the web
 * threw), the events the web sent (`ev`, the web call that the step stands
 * for) and the store after (`after`). Since 4460bg both files are adapters
 * over the core (`core/src/cards/day/absence_flow.rs`,
 * `core/tests/vectors_day_absence_flow.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

interface Step { q: string; a: string; r: string; ev: string[]; after: Record<string, string | null> }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const FOUNDER = 'f1f1f1f1f1f1f1f1f1f1f1f1';
const F2 = 'f2f2f2f2f2f2f2f2f2f2f2f2';
const M1 = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const OUT = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const j = (v: unknown) => JSON.stringify(v);

const SPACE = {
  id: 's1', name: 'Schule', founderId: FOUNDER,
  members: [
    { deviceId: FOUNDER, role: 'founder', roles: ['founder'], memberDevices: { devices: [{ deviceId: F2 }] } },
    { deviceId: M1, role: 'member', roles: ['member'] },
    { deviceId: 'aregoland', role: 'member' },
  ],
};
const REC = (id: string, extra: Record<string, unknown> = {}) => ({ id, spaceId: 's1', memberId: M1, reportedBy: M1, type: 'vacation', startDate: '2026-10-20', endDate: '2026-10-23', reportedAt: '2026-10-19T08:00:00.000Z', ...extra });
const KEYS = ['aregoland_absence_statuses', 'aregoland_identity', 'aregoland_spaces'];

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-absence-flow-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { const d = (e as CustomEvent).detail; events.push(d === undefined || d === null ? e.type : `${e.type} ${JSON.stringify(d)}`); return true; },
    configurable: true, writable: true,
  });
  const quiet = [console.error, console.warn, console.info] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const AS = await import('../../../src/app/lib/absence-sync');
    const MA = await import('../../../src/app/lib/member-absence');
    const FA = await import('../../../src/app/lib/founder-acting');

    const after = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, me: string, main: boolean, absences: unknown[] = [], spaces: unknown[] = [SPACE]) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const seed = { aregoland_identity: j({ deviceId: me, displayName: 'Ich', isMainDevice: main }), aregoland_spaces: j(spaces), aregoland_absence_statuses: j(absences) };
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
      cur = { name, seed, steps: [] };
      scenarios.push(cur);
      events.length = 0;
    };
    const push = (q: string, args: Record<string, unknown>, r: string, ev: string[] = []) => {
      cur.steps.push({ q, a: dayText(args), r, ev, after: after() });
    };
    const v = (x: unknown) => dayText({ v: x });
    const thrown = (call: () => unknown) => {
      try { return v(call()); } catch (e) { if (!(e instanceof TypeError)) throw e; return j({ throws: 'TypeError' }); }
    };
    /** Runs the web call, returns the events it sent (the store's own change events left out). */
    const run = async (call: () => unknown) => {
      events.length = 0;
      try { await call(); } catch (e) { events.push(`throws ${(e as Error).message}`); }
      const ev = events.filter((e) => !e.startsWith('aregoland-local-'));
      events.length = 0;
      return ev;
    };
    const space = () => (JSON.parse(localStorage.getItem('aregoland_spaces') as string) as typeof SPACE[]).find((s) => s.id === 's1') ?? null;

    // ── a member's pull ─────────────────────────────────────────────────────
    const PULLS: [string, string | undefined, string, unknown[]][] = [
      ['no founder', undefined, M1, [SPACE]],
      ['I am the founder', FOUNDER, FOUNDER, [SPACE]],
      ['a member asks the founder devices', FOUNDER, M1, [SPACE]],
      ['the founder\'s second device asks the others', FOUNDER, F2, [SPACE]],
      ['the Haus not known here', FOUNDER, M1, []],
      ['the placeholder as founder, the Haus not known', 'aregoland', M1, []],
    ];
    for (const [name, founderId, requesterId, spaces] of PULLS) {
      scenario(`pull: ${name}`, requesterId, true, [], spaces);
      const sp = space();
      const founderDevices = sp ? FA.founderDeviceIds(sp) : null;
      const targets = !founderId || founderId === requesterId ? [] : (founderDevices ?? [founderId]).filter((t) => t !== requesterId);
      const ev = await run(() => AS.requestAbsenceSyncFrom(founderId, 's1', requesterId));
      push('pullTargets', { founderId, requesterId, founderDevices }, v(targets), ev);
      for (const t of targets) push('relayTo', { target: t }, v(t !== 'aregoland'));
    }

    // ── a report ────────────────────────────────────────────────────────────
    const REPORTS: [string, string, boolean, Record<string, unknown>, unknown[]][] = [
      ['the acting founder device', FOUNDER, true, { type: 'vacation' }, [SPACE]],
      ['a member', M1, true, { type: 'homeoffice', note: 'ab 10' }, [SPACE]],
      ['the founder\'s second device (no device order: it acts)', F2, false, { type: 'other' }, [SPACE]],
      ['sick without consent', M1, true, { type: 'sick' }, [SPACE]],
      ['sick with consent', M1, true, { type: 'sick', sickConsentAt: '2026-10-21T11:00:00.000Z' }, [SPACE]],
      ['the Haus not known here', M1, true, { type: 'vacation' }, []],
    ];
    for (const [name, me, main, extra, spaces] of REPORTS) {
      scenario(`report: ${name}`, me, main, [REC('a0')], spaces);
      const record = { spaceId: 's1', memberId: me, reportedBy: me, type: 'vacation', startDate: '2026-10-22', ...extra };
      const consented = !(record.type === 'sick' && !(record as { sickConsentAt?: string }).sickConsentAt);
      let full: Record<string, unknown> | undefined;
      const ev = await run(async () => { full = await AS.reportAbsence(record as never) as never; });
      push('sickConsented', { record }, v(consented), consented ? [] : ev);
      const sp = space();
      if (!consented || !sp) continue;
      const acts = FA.actsForFounder(sp);
      const founderDevices = FA.founderDeviceIds(sp);
      const plan = acts ? { do: 'distribute' } : { do: 'relay', to: founderDevices.filter((t) => t !== me), message: { kind: 'report', spaceId: 's1', absence: full } };
      push('route', { kind: 'report', spaceId: 's1', acts, founderDevices, me, absence: full }, v(plan), ev);
    }

    // ── a withdrawal ────────────────────────────────────────────────────────
    const WITHDRAWS: [string, string, boolean, string][] = [
      ['the acting founder device', FOUNDER, true, 'a0'],
      ['a member, the record stored', M1, true, 'a0'],
      ['a member, no record stored', M1, true, 'a9'],
      ['the founder\'s second device (no device order: it acts)', F2, false, 'a0'],
    ];
    for (const [name, me, main, absenceId] of WITHDRAWS) {
      scenario(`withdraw: ${name}`, me, main, [REC('a0'), REC('a1', { memberId: OUT, reportedBy: OUT })]);
      const existing = MA.findAbsenceStatus(absenceId);
      const sp = space()!;
      const acts = FA.actsForFounder(sp);
      const founderDevices = FA.founderDeviceIds(sp);
      const ev = await run(() => AS.withdrawAbsence('s1', absenceId));
      const plan = acts ? { do: 'distribute' } : existing ? { do: 'relay', to: founderDevices.filter((t) => t !== me), message: { kind: 'withdraw', spaceId: 's1', absenceId, reportedBy: existing.reportedBy } } : { do: 'none' };
      push('route', { kind: 'withdraw', spaceId: 's1', acts, founderDevices, me, absenceId, existing }, v(plan), ev);
    }

    // ── an incoming relay message ───────────────────────────────────────────
    const RELAYS: [string, string, Record<string, unknown>, unknown[]][] = [
      ['a sync from the founder', M1, { kind: 'sync', spaceId: 's1', senderId: FOUNDER, absences: [REC('a5')] }, [SPACE]],
      ['a sync from the founder\'s second device', M1, { kind: 'sync', spaceId: 's1', senderId: F2, absences: [REC('a6')] }, [SPACE]],
      ['a sync from a stranger', M1, { kind: 'sync', spaceId: 's1', senderId: OUT, absences: [] }, [SPACE]],
      ['a sync without its list', M1, { kind: 'sync', spaceId: 's1', senderId: FOUNDER }, [SPACE]],
      ['a sync for a Haus not known here', M1, { kind: 'sync', spaceId: 's1', senderId: OUT, absences: [REC('a7')] }, []],
      ['a member pulls at the founder', FOUNDER, { kind: 'request_sync', spaceId: 's1', requesterId: M1 }, [SPACE]],
      ['a stranger pulls at the founder', FOUNDER, { kind: 'request_sync', spaceId: 's1', requesterId: OUT }, [SPACE]],
      ['a pull at a member', M1, { kind: 'request_sync', spaceId: 's1', requesterId: OUT }, [SPACE]],
      ['a report at the founder', FOUNDER, { kind: 'report', spaceId: 's1', absence: REC('a8') }, [SPACE]],
      ['a report for somebody else', FOUNDER, { kind: 'report', spaceId: 's1', absence: REC('a8', { memberId: OUT }) }, [SPACE]],
      ['a report at the founder\'s second device', F2, { kind: 'report', spaceId: 's1', absence: REC('a8') }, [SPACE]],
      ['a report at a member', M1, { kind: 'report', spaceId: 's1', absence: REC('a8') }, [SPACE]],
      ['a report for a Haus not known here', FOUNDER, { kind: 'report', spaceId: 's1', absence: REC('a8') }, []],
      ['a withdrawal at the founder', FOUNDER, { kind: 'withdraw', spaceId: 's1', absenceId: 'a0', reportedBy: M1 }, [SPACE]],
      ['a withdrawal by somebody else', FOUNDER, { kind: 'withdraw', spaceId: 's1', absenceId: 'a0', reportedBy: OUT }, [SPACE]],
      ['an unknown kind at the founder', FOUNDER, { kind: 'other', spaceId: 's1' }, [SPACE]],
    ];
    for (const [name, me, msg, spaces] of RELAYS) {
      scenario(`relay: ${name}`, me, true, [REC('a0'), REC('a1', { memberId: OUT, reportedBy: OUT, spaceId: 's2' })], spaces);
      const sp = space();
      const sync = msg.kind === 'sync';
      const facts = sync
        ? { space: !!sp, founderSender: sp ? FA.isFounderSender(sp, msg.senderId as string) : false }
        : { space: !!sp, founderDevice: sp ? FA.isFounderDevice(sp, { deviceId: me }) : false };
      push('relayPlan', { msg }, v({ need: true, facts: sync ? ['space', 'founderSender'] : ['space', 'founderDevice'] }));
      const plan = sync
        ? (facts.space && !(facts as { founderSender: boolean }).founderSender ? 'none' : 'replace')
        : (!facts.space || !(facts as { founderDevice: boolean }).founderDevice ? 'none'
          : msg.kind === 'request_sync' ? 'answer' : msg.kind === 'report' ? 'accept' : msg.kind === 'withdraw' ? 'withdraw' : 'none');
      const ev = await run(() => AS.handleAbsenceRelay(msg as never));
      push('relayPlan', { msg, ...facts }, v({ do: plan }), ev);
    }

    // ── the shown type and its label key ───────────────────────────────────
    scenario('shown type', M1, true);
    const SHOWN: unknown[] = [
      { type: 'sick' }, { type: 'sick', sickConsentAt: '2026-10-21T11:00:00.000Z' }, { type: 'sick', sickConsentAt: '' },
      { type: 'vacation' }, { type: 'homeoffice' }, { type: 'other', sickConsentAt: 'x' }, { type: 'ßpecial' }, { type: '' },
      { type: '😀x' }, { type: 'éte' }, {}, { type: 7 }, { type: null },
    ];
    for (const a of SHOWN) {
      const shown = thrown(() => MA.shownAbsenceType(a as never));
      push('shownType', { absence: a }, shown);
      const t = JSON.parse(shown) as { v?: unknown };
      push('labelKey', { type: t.v }, thrown(() => MA.absenceTypeLabelKey(t.v as never)));
    }
    push('shownType', { absence: null }, thrown(() => MA.shownAbsenceType(null as never)));

    return {
      note: 'Card 5 absence flow (4460bg): each scenario starts on its seed; each step is question q of part absence, the argument text a and the answer text r the core must give (src/app/lib/day-core.ts marks undefined and non-finite numbers), the web events ev and the store after.',
      sources: ['src/app/lib/absence-sync.ts', 'src/app/lib/member-absence.ts', 'src/app/lib/day-core.ts'],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

/** The clock stands still. */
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

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 60) problems.push('day-absence-flow: fewer steps than written');
  if (!steps.some((s) => s.q === 'relayTo' && s.r === '{"v":false}')) problems.push('day-absence-flow: the placeholder is no longer skipped');
  if (!steps.some((s) => s.q === 'sickConsented' && s.r === '{"v":false}')) problems.push('day-absence-flow: „Krank" without consent no longer stops');
  if (!steps.some((s) => s.q === 'relayPlan' && s.r === '{"v":{"do":"none"}}' && s.a.includes('"founderSender":false'))) problems.push('day-absence-flow: a stranger\'s sync is no longer dropped');
  if (!steps.some((s) => s.q === 'shownType' && s.r === '{"v":"unstated"}')) problems.push('day-absence-flow: „Krank" without consent shows again');
  return problems;
}
