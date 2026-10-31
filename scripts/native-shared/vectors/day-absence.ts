/**
 * Day absence vectors (N2, card 5 part 9, cover 4026; card 6 6.11 „Status /
 * Abwesenheit", 189f, 379d, 2943 C10, 3005q/x, 3510ab): the founder-
 * authoritative absence state of a Haus, written by the web app's own
 * functions (`member-absence.ts`, `absence-sync.ts`, `absence-pending.ts`) —
 *
 *   * the store `aregoland_absence_statuses` read (past the shelf, anything
 *     unparsable is `[]`) and written (`JSON.stringify`): by Haus, the ones
 *     running on a day, one by id; one record in by id, one out, one Haus's
 *     set replaced by the founder's;
 *   * which absences still go out (not ended before today), the view of one
 *     member (a moderator — founder, admin or a role with
 *     `viewAbsenceDetails` — everything, everybody else only their own; a
 *     member found by a sibling device too), the distribution to every member
 *     with a device id, the answer to a member's `request_sync`;
 *   * the founder's half of a member's action: a report (Haus, type, start,
 *     a member reporting for themselves or their child, the id not somebody
 *     else's — 4026), a withdrawal (only by the one who reported it);
 *   * who a relay message speaks for, whether it came from that peer, and the
 *     outbox key of a message.
 *
 * Each scenario starts on an empty store with its `seed`; each step is the
 * adapter's call — part `absence`, act or question `k`, name `q`, the
 * argument text `a` (`day-core.ts` marks; today handed in) — with the web
 * answer (`ret`, `{"throws":"TypeError"}` for a TypeError) and the stored
 * text after.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_absence.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = ['aregoland_absence_statuses'] as const;

interface Step { k: 'q' | 'a'; q: string; a: string; ret: string; after: { store: Record<string, string | null> } }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

type Rec = Record<string, unknown>;
const j = (v: unknown) => JSON.stringify(v);

const FOUNDER = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const F2 = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const M1 = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const M1B = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const M2 = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const MOD = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const ADMIN = 'e1e1e1e1e1e1e1e1e1e1e1e1';
const KID = 'f1f1f1f1f1f1f1f1f1f1f1f1';
const STRANGER = '0909090909090909090909aa';
const T0 = '2026-10-10T08:00:00.000Z';
const TODAY = '2026-10-21';

const abs = (o: Rec = {}): Rec => ({ id: 'a1', memberId: M1, spaceId: 's1', type: 'sick', startDate: '2026-10-20', endDate: '2026-10-22', reportedAt: T0, reportedBy: M1, ...o });
const seedList = (): Rec[] => [
  abs(),
  abs({ id: 'a2', memberId: M2, reportedBy: M2, type: 'vacation', startDate: '2026-10-25', endDate: undefined, note: 'Ostsee' }),
  abs({ id: 'a3', memberId: KID, childId: KID, reportedBy: M1, type: 'other', label: 'Arzt', startDate: '2026-10-01', endDate: '2026-10-05' }),
  abs({ id: 'a4', spaceId: 's2', memberId: M2, reportedBy: M2, startDate: '2026-10-21', endDate: '' }),
  abs({ id: 'a5', memberId: MOD, reportedBy: MOD, type: 'homeoffice', startDate: '2026-10-21', endDate: '2026-10-21', displayName: { name: 'Mo' } }),
];
const space = (o: Rec = {}): Rec => ({
  id: 's1', name: 'Schule', founderId: FOUNDER,
  members: [
    { deviceId: FOUNDER, role: 'founder', memberDevices: { devices: [{ deviceId: F2 }] } },
    { deviceId: M1, role: 'member', memberDevices: { devices: [{ deviceId: M1B }, null] } },
    { deviceId: M2, roles: ['member'] },
    { deviceId: MOD, roles: ['member', 'Lehrkraft'] },
    { deviceId: ADMIN, roles: ['admin'] },
    { deviceId: '', role: 'member' },
    { role: 'member' },
  ],
  customRoles: [{ name: 'Lehrkraft', permissions: { viewAbsenceDetails: true } }, { name: 'Gast', permissions: { viewAbsenceDetails: false } }],
  ...o,
});

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-absence-vectors');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', { value: () => true, configurable: true, writable: true });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const A = await import('../../../src/app/lib/member-absence');
    const S = await import('../../../src/app/lib/absence-sync');
    const P = await import('../../../src/app/lib/absence-pending');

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
    const step = (k: 'q' | 'a', q: string, args: Rec, call: () => unknown) => {
      let ret: string;
      try {
        ret = dayText({ v: call() });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        ret = j({ throws: 'TypeError' });
      }
      cur.steps.push({ k, q, a: dayText(args), ret, after: after() });
    };
    const listed = { aregoland_absence_statuses: seedList() };

    // ── reading ─────────────────────────────────────────────────────────────
    for (const [name, raw] of [['empty', undefined], ['list', seedList()], ['not json', '{x'], ['object', '{"a":1}'], ['null', 'null'], ['number', '5'], ['string', '"x"'],
      ['odd records', [null, 5, 'x', {}, abs({ startDate: undefined }), abs({ id: 'n', startDate: 7, endDate: 3 })]]] as const) {
      scenario(`read ${name}`, raw === undefined ? {} : { aregoland_absence_statuses: raw });
      step('q', 'load', {}, () => A.loadAbsenceStatuses());
      for (const id of ['a1', 'a4', 'nope', '']) step('q', 'find', { id }, () => A.findAbsenceStatus(id));
      for (const sp of ['s1', 's2', 'none']) step('q', 'bySpace', { spaceId: sp }, () => A.getAbsencesBySpace(sp));
      for (const [sp, date] of [['s1', TODAY], ['s1', '2026-10-25'], ['s1', '2026-10-03'], ['s1', '2026-10-06'], ['s2', TODAY], ['s1', ''], ['s1', '2026-10-2']] as const) {
        step('q', 'active', { spaceId: sp, date }, () => A.getActiveAbsences(sp, date));
      }
      for (const [sp, today] of [['s1', TODAY], ['s1', '2026-10-23'], ['s1', '2027-01-01'], ['s2', TODAY], ['s1', '']] as const) {
        step('q', 'relevant', { spaceId: sp, today }, () => S.relevantAbsences(sp, today));
      }
    }

    // ── writers ─────────────────────────────────────────────────────────────
    scenario('writers', listed);
    for (const r of [abs({ id: 'a9', memberId: M2, reportedBy: M2 }), abs({ note: 'neu' }), abs({ id: 'a2', type: undefined }), abs({ id: undefined })]) {
      step('a', 'put', { record: r }, () => A.putAbsenceStatus(r as never));
    }
    step('a', 'put', { record: undefined }, () => A.putAbsenceStatus(undefined as never));
    for (const id of ['a3', 'nope', '']) step('a', 'drop', { id }, () => A.dropAbsenceStatus(id));
    for (const [sp, recs] of [['s1', [abs({ id: 'f1' }), abs({ id: 'f2', spaceId: 's2' })]], ['s2', []], ['s9', [abs({ id: 'f3', spaceId: 's9' })]], ['s1', 'ab'], ['s1', 5], ['s1', [null]]] as const) {
      step('a', 'replace', { spaceId: sp, records: recs }, () => A.placeAbsencesForSpace(sp, recs as never));
    }
    step('a', 'save', { statuses: [abs({ label: undefined })] }, () => A.writeAbsenceStatuses([abs({ label: undefined })] as never));
    step('a', 'save', { statuses: [] }, () => A.writeAbsenceStatuses([]));
    for (const raw of ['5', 'null', '{"a":1}']) {
      scenario(`writers on ${raw}`, { aregoland_absence_statuses: raw });
      step('a', 'put', { record: abs() }, () => A.putAbsenceStatus(abs() as never));
      scenario(`replace on ${raw}`, { aregoland_absence_statuses: raw });
      step('a', 'replace', { spaceId: 's1', records: [abs()] }, () => A.placeAbsencesForSpace('s1', [abs()] as never));
    }

    // ── the views ───────────────────────────────────────────────────────────
    scenario('views', listed);
    const all = S.relevantAbsences('s1', TODAY);
    for (const m of [FOUNDER, F2, M1, M1B, M2, MOD, ADMIN, KID, STRANGER, '']) {
      step('q', 'view', { space: space(), all, memberId: m }, () => S.absenceViewForMember(space() as never, all, m));
    }
    const oddSpaces: [string, Rec][] = [
      ['no members', space({ members: undefined })],
      ['no custom roles', space({ customRoles: undefined })],
      ['roles as text', space({ members: [{ deviceId: M1, roles: 'cofounder' }] })],
      ['empty roles', space({ members: [{ deviceId: M1, roles: [], role: 'admin' }] })],
      ['role without permissions', space({ members: [{ deviceId: M1, roles: ['Gast2'] }], customRoles: [{ name: 'Gast2' }] })],
      ['other role without permissions', space({ members: [{ deviceId: M1, roles: ['member'] }], customRoles: [{ name: 'Gast2' }] })],
      ['devices not a list', space({ members: [{ deviceId: M2, memberDevices: { devices: 'x' } }, { deviceId: M1 }] })],
      ['devices null', space({ members: [{ deviceId: M2, memberDevices: null }, { deviceId: M1, role: 'admin' }] })],
      ['member null', space({ members: [null, { deviceId: M1 }] })],
      ['member a text', space({ members: ['x', { deviceId: M1, role: 'founder' }] })],
    ];
    for (const [name, sp] of oddSpaces) step('q', 'view', { space: sp, all, memberId: M1, at: name }, () => S.absenceViewForMember(sp as never, all, M1));
    for (const [sp, s, sender] of [['s1', space(), FOUNDER], ['s1', space(), F2], ['s2', space({ id: 's2' }), FOUNDER], ['s1', space({ members: [] }), FOUNDER], ['s1', space({ members: undefined }), FOUNDER],
      ['s1', space({ members: [{ deviceId: 5 }, { deviceId: M1 }, { deviceId: '' }, { deviceId: null }] }), FOUNDER]] as const) {
      step('q', 'distribute', { spaceId: sp, space: s, senderId: sender, today: TODAY }, () => S.absenceDistribution(sp, s as never, sender, TODAY));
    }
    step('q', 'distribute', { spaceId: 's1', space: space(), senderId: FOUNDER, today: '2026-11-01' }, () => S.absenceDistribution('s1', space() as never, FOUNDER, '2026-11-01'));
    for (const [who, me] of [[M1, FOUNDER], [M1B, FOUNDER], [MOD, F2], [M2, FOUNDER], [STRANGER, FOUNDER], ['', FOUNDER]] as const) {
      step('q', 'answerSync', { spaceId: 's1', space: space(), requesterId: who, myId: me, today: TODAY }, () => S.answerAbsenceSync('s1', space() as never, who, me, TODAY));
    }
    step('q', 'answerSync', { spaceId: 's1', space: space({ members: null }), requesterId: M1, myId: FOUNDER, today: TODAY }, () => S.answerAbsenceSync('s1', space({ members: null }) as never, M1, FOUNDER, TODAY));

    // ── the founder's half ──────────────────────────────────────────────────
    scenario('reports', listed);
    const reports: [string, unknown][] = [
      ['own', abs({ id: 'r1', memberId: M2, reportedBy: M2 })],
      ['own again', abs({ id: 'r1', memberId: M2, reportedBy: M2, note: 'länger' })],
      ['sibling device', abs({ id: 'r2', memberId: M1B, reportedBy: M1B })],
      ['for the child', abs({ id: 'r3', memberId: KID, childId: KID, reportedBy: M1 })],
      ['for another', abs({ id: 'r4', memberId: M2, reportedBy: M1 })],
      ['child mismatch', abs({ id: 'r5', memberId: M2, childId: KID, reportedBy: M1 })],
      ['other house', abs({ id: 'r6', spaceId: 's2', memberId: M1 })],
      ['bad type', abs({ id: 'r7', type: 'party' })],
      ['no start', abs({ id: 'r8', startDate: '' })],
      ['stranger', abs({ id: 'r9', memberId: STRANGER, reportedBy: STRANGER })],
      ['empty reporter', abs({ id: 'r10', memberId: '', reportedBy: '' })],
      ['another id', abs({ id: 'a2', memberId: M1, reportedBy: M1 })],
      ['own id', abs({ id: 'a1', memberId: M1, reportedBy: M1, type: 'vacation' })],
      ['id of other house', abs({ id: 'a4', memberId: M2, reportedBy: M2 })],
      ['no record', undefined],
      ['null', null],
    ];
    for (const [name, r] of reports) step('a', 'acceptReport', { space: space(), absence: r, at: name }, () => S.acceptAbsenceReport(space() as never, r as never));
    scenario('withdrawals', listed);
    const withdrawals: Rec[] = [
      { kind: 'withdraw', spaceId: 's1', absenceId: 'a2', reportedBy: M1 },
      { kind: 'withdraw', spaceId: 's2', absenceId: 'a1', reportedBy: M1 },
      { kind: 'withdraw', spaceId: 's1', absenceId: 'nope', reportedBy: M1 },
      { kind: 'withdraw', spaceId: 's1', absenceId: 'a3', reportedBy: M1 },
      { kind: 'withdraw', spaceId: 's1', absenceId: 'a3', reportedBy: M1 },
      { kind: 'withdraw', spaceId: 's1', absenceId: 'a1' },
    ];
    for (const msg of withdrawals) step('a', 'withdraw', { msg }, () => S.applyAbsenceWithdraw(msg as never));

    // ── who speaks, the outbox key ──────────────────────────────────────────
    scenario('actor');
    const relays: unknown[] = [
      { kind: 'sync', spaceId: 's1', senderId: FOUNDER, absences: [] },
      { kind: 'report', spaceId: 's1', absence: abs() },
      { kind: 'withdraw', spaceId: 's1', absenceId: 'a1', reportedBy: M1 },
      { kind: 'request_sync', spaceId: 's1', requesterId: M2 },
    ];
    const msgs: unknown[] = [...relays, { kind: 'sync', senderId: 5 }, { kind: 'report' }, { kind: 'report', absence: null }, { kind: 'report', absence: { reportedBy: 7 } },
      { kind: 'withdraw', reportedBy: [M1] }, { kind: 'request_sync', requesterId: '' }, { kind: 'nope', senderId: M1 }, {}, null, undefined, 5, 'x', []];
    for (const m of msgs) {
      step('q', 'actor', { msg: m }, () => S.absenceRelayActor(m as never));
      for (const peer of [M1, FOUNDER, '', null, undefined]) step('q', 'fromPeer', { msg: m, peerId: peer }, () => S.absenceRelayFromPeer(m as never, peer));
    }
    for (const m of [...relays, { kind: 'report', absence: {} }, { kind: 'sync' }, { kind: 'withdraw', absenceId: 5 }, { kind: 'nope' }, {}]) step('q', 'pendingKey', { msg: m }, () => P.absencePendingKey(m as never));
    for (const m of [{ kind: 'report' }, null]) step('q', 'pendingKey', { msg: m }, () => P.absencePendingKey(m as never));

    return {
      note: 'Card 5 absence (4026, card 6 6.11): each scenario starts on an empty store with its seed; each step is the adapter call (part absence, act or question k, name q, argument text a with day-core.ts marks; today handed in) with the web answer ret ({"throws":"TypeError"}) and the stored text after.',
      sources: ['src/app/lib/member-absence.ts', 'src/app/lib/absence-sync.ts', 'src/app/lib/absence-pending.ts', 'src/app/lib/day-core.ts'],
      now: FIXED_NOW,
      cases: scenarios,
    };
  } finally {
    if (hadWindow) Object.defineProperty(g, 'window', hadWindow); else delete g.window;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch); else delete g.dispatchEvent;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.cases.flatMap((c) => c.steps);
  if (steps.length < 300) problems.push('day-absence: fewer steps than written');
  for (const name of ['load', 'find', 'bySpace', 'active', 'relevant', 'put', 'drop', 'replace', 'save', 'view', 'distribute', 'answerSync', 'acceptReport', 'withdraw', 'actor', 'fromPeer', 'pendingKey']) {
    if (!steps.some((st) => st.q === name)) problems.push(`day-absence: no ${name} step`);
  }
  if (!steps.some((st) => st.ret === '{"throws":"TypeError"}')) problems.push('day-absence: no TypeError step');
  return problems;
}
