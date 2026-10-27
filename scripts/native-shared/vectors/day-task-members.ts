/**
 * Day task member vectors (N2, card 5 part 2 „tasks", second piece, 3897q;
 * card 5 5.60, 5.66, 1108d, 1967a/f, 2944 e4/e5/e6/e9, 11.24, P8-3): a shared
 * task's members and approvals in the task store, written by the web app's own
 * functions (`tasks.ts`) —
 *
 *   * which member entry is mine (account-wide over the own devices) and what
 *     a member's state is on a day; whether the content belongs to someone else;
 *   * my own status on a shared task, task-wide and per occurrence of a series
 *     (withdrawing a report of one day);
 *   * a member's status that arrives (the answering PERSON's entries, proven on
 *     the line; last-write-wins per entry and per occurrence; joining only from
 *     the task's list; a withdrawn report);
 *   * reporting a done approval task, a report that arrives (the creator's
 *     account bumps for its own devices, a late report stays withdrawn), the
 *     creator's decision with its stamp after the member's clock, a decision
 *     that arrives (only from the creator's account, read from the line).
 *
 * Each scenario starts on an empty store with its `seed` (the task store and
 * the own linked devices); each step is the adapter's call — part `tasks`,
 * act or question `k`, name `q`, the argument text `a` (`day-core.ts` marks,
 * `own` = the own device ids the adapter hands in) — with the web answer
 * (`ret`), the platform's answers the core may ask for (`in`: `Date.parse` of
 * stamps, whether a device is proven to be the line's person), the events, the
 * hand-overs to the own devices in order (`sync`) and the stored texts after.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_task_members.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = ['aregoland_tasks', 'aregoland_task_lists'] as const;

interface Step { k: 'q' | 'a'; q: string; a: string; ret: string; in?: unknown; ev: string[]; sync: string[]; after: { store: Record<string, string | null> } }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);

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

// The own devices (linked), a contact, the creator of a received task.
const OWN2 = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const OWN3 = 'a3a3a3a3a3a3a3a3a3a3a3a3';
const PEER = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const OTHER = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const T0 = '2026-10-10T08:00:00.000Z';
const LATER = '2026-10-20T08:00:00.000Z';
const FUTURE = '2026-10-21T12:30:00.000Z';

const M = (deviceId: string, over: Record<string, unknown> = {}) => ({ deviceId, name: `N ${deviceId.slice(0, 2)}`, status: 'open', updatedAt: T0, ...over });
const T = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `T ${id}`, status: 'open', createdAt: T0, updatedAt: T0, ...over });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-task-members-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  const sync: string[] = [];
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
    const TS = await import('../../../src/app/lib/tasks');
    const { isSenderAccountProven } = await import('../../../src/app/lib/task-invitations');
    (await import('../../../src/app/lib/tasks-sync')).initTasksSync();
    const ds = (await import('../../../src/app/lib/device-sync')).getDeviceSync() as unknown as { broadcast: (e: { op: string; pot: string; id: string }) => Promise<void> };
    ds.broadcast = async (e) => { sync.push(`${e.op} ${e.pot} ${e.id}`); };

    const after = () => ({ store: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])) });
    const ownEvents = () => events.filter((e) => !e.startsWith('aregoland-local-'));

    /** The platform's answers: `Date.parse` of every stamp in the store and the
     *  call, whether each device in sight is proven to be the line's person. */
    const clockIn = (peer: string | null, extra: unknown[] = []) => {
      const texts = new Set<string>();
      const ids = new Set<string>();
      const walk = (v: unknown) => {
        if (typeof v === 'string') { texts.add(v); if (/^[0-9a-f]{24}$/.test(v)) ids.add(v); return; }
        if (v === undefined) { texts.add('undefined'); return; }
        if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
      };
      try { walk(JSON.parse(localStorage.getItem('aregoland_tasks') ?? '[]')); } catch { /* none */ }
      try { walk(JSON.parse(localStorage.getItem('aregoland_task_lists') ?? '[]')); } catch { /* none */ }
      for (const x of extra) walk(x);
      const parses: Record<string, number | null> = {};
      for (const t of texts) { const ms = Date.parse(t); parses[t] = Number.isNaN(ms) ? null : ms; }
      const provens: Record<string, boolean> = {};
      for (const id of ids) provens[id] = isSenderAccountProven(id, peer);
      return { parses, provens };
    };

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, tasks: unknown[], lists: unknown[] = []) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const seed: Record<string, string> = { aregoland_device_sync_known_devices: j([OWN2, OWN3]), aregoland_tasks: j(tasks) };
      if (lists.length) seed.aregoland_task_lists = j(lists);
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
      cur = { name, seed, steps: [] };
      scenarios.push(cur);
    };
    const step = (k: 'q' | 'a', q: string, args: Record<string, unknown>, call: () => unknown, peer: string | null = null, extra: unknown[] = []) => {
      events.length = 0;
      sync.length = 0;
      const inn = clockIn(peer, [args, ...extra]);
      let ret: string;
      try {
        ret = dayText({ v: call() });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        ret = j({ throws: 'TypeError' });
      }
      cur.steps.push({ k, q, a: dayText(args), ret, in: inn, ev: ownEvents(), sync: [...sync], after: after() });
    };
    const own = () => [...TS.ownDeviceIds()];

    // ── which entry is mine, a member's day, whose content ─────────────────
    scenario('own entry and member state', []);
    const members = [M(PEER), M(OWN3), M(OWN2, { occurrences: { '2026-10-21': { status: 'done', updatedAt: T0 } } })];
    for (const [ms, me] of [[members, OWN2], [members, OWN3], [members, 'zzz'], [[M(PEER), M('')], 'zzz'], [undefined, OWN2], [[], OWN2]] as Array<[unknown, string]>) {
      step('q', 'ownMember', { members: ms, myDeviceId: me, own: own() }, () => TS.ownMemberIndex(ms as never, me));
    }
    for (const [m, d] of [
      [members[2], '2026-10-21'], [members[2], '2026-10-22'], [members[2], undefined], [M(PEER, { status: 'done' }), '2026-10-21'],
      [M(PEER, { occurrences: { '2026-10-21': { status: 'snoozed' } } }), '2026-10-21'], [M(PEER, { occurrences: { '2026-10-21': null } }), '2026-10-21'],
      [M(PEER, { occurrences: { '2026-10-21': { status: null } } }), '2026-10-21'], [M(PEER, { occurrences: {} }), ''],
    ] as Array<[unknown, string | undefined]>) {
      step('q', 'memberOn', { member: m, date: d }, () => TS.memberStatusOn(m as never, d));
    }
    for (const [item, me] of [[{ invitedBy: PEER }, OWN2], [{ invitedBy: OWN3 }, OWN2], [{ invitedBy: OWN2 }, OWN2], [{}, OWN2], [{ invitedBy: '' }, OWN2], [{ invitedBy: PEER }, PEER]] as Array<[Record<string, unknown>, string]>) {
      step('q', 'locked', { item, myDeviceId: me, own: own() }, () => TS.isContentLockedFor(item as never, me));
    }

    // ── my own status on a shared task ──────────────────────────────────────
    const shared = () => [
      T('one', { invitedBy: PEER, invitedMembers: [M(PEER), M(OWN3)] }),
      T('ser', { invitedBy: PEER, recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', invitedMembers: [M(PEER), M(OWN3, { occurrences: { '2026-10-20': { status: 'done', updatedAt: T0 } } })], completedDates: { '2026-10-21': 2 } }),
      T('apr', { invitedBy: PEER, requiresApproval: true, recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', invitedMembers: [M(OWN3, { pendingApprovals: { '2026-10-21': { reportedAt: T0 } } })] }),
      T('new', { invitedBy: PEER, invitedMembers: [M(PEER)], completedAt: '2026-09-01T00:00:00.000Z' }),
    ];
    scenario('my status', shared());
    for (const [id, status, until] of [
      ['one', 'done', undefined], ['one', 'snoozed', '2026-10-25'], ['one', 'snoozed', undefined], ['one', 'open', undefined],
      ['ser@2026-10-21', 'done', undefined], ['ser@2026-10-22', 'snoozed', '2026-10-23'], ['ser@2026-10-20', 'open', undefined], ['ser', 'done', undefined],
      ['ser@2026-10-22', 'done', undefined], ['ser@2026-10-22', 'open', undefined],
      ['apr@2026-10-21', 'open', undefined], ['apr@2026-10-22', 'done', undefined], ['new', 'done', undefined], ['nope', 'done', undefined],
    ] as Array<[string, string, string | undefined]>) {
      step('a', 'myStatus', { taskId: id, deviceId: OWN2, name: 'Ich', status, snoozedUntil: until, own: own() }, () => TS.setLocalMemberStatus(id, OWN2, 'Ich' as never, status as never, until));
    }

    // ── a member's status that arrives ──────────────────────────────────────
    const incoming = () => [
      T('one', { invitedBy: OWN2, invitedMembers: [M(PEER), M(OTHER, { updatedAt: LATER })] }),
      T('ser', { invitedBy: OWN2, recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', requiresApproval: true, invitedMembers: [M(PEER, { occurrences: { '2026-10-21': { status: 'done', updatedAt: LATER } }, pendingApprovals: { '2026-10-22': { reportedAt: T0 } } })] }),
      T('item', { invitedBy: OWN2, listId: 'L1', invitedMembers: [M(OTHER)] }),
      T('loose', { invitedBy: OWN2, invitedMembers: [M(OTHER)] }),
    ];
    const lists = [{ id: 'L1', title: 'Liste', createdAt: T0, updatedAt: T0, invitedBy: OWN2, invitedMembers: [{ deviceId: PEER, name: 'P' }] }];
    scenario('a status arrives', incoming(), lists);
    const arrive = (taskId: string, member: Record<string, unknown>, peer: string | null, occDate?: string, until?: string) =>
      step('a', 'remoteStatus', { taskId, member, peer, occDate, snoozedUntil: until }, () => TS.applyRemoteMemberStatus(taskId, member as never, peer, occDate, until), peer);
    arrive('one', M(PEER, { status: 'done', updatedAt: LATER }), PEER);
    arrive('one', M(PEER, { status: 'open', updatedAt: T0 }), PEER);
    arrive('one', M(OTHER, { status: 'done', updatedAt: T0 }), OTHER);
    arrive('one', M('dddddddddddddddddddddddd', { status: 'done', updatedAt: LATER }), PEER);
    arrive('ser', M(PEER, { status: 'open', updatedAt: T0 }), PEER, '2026-10-21');
    arrive('ser', M(PEER, { status: 'snoozed', updatedAt: FUTURE }), PEER, '2026-10-23', '2026-10-24T09:00');
    arrive('ser', M(PEER, { status: 'snoozed', updatedAt: FUTURE }), PEER, '2026-10-24', 'tomorrow');
    arrive('ser', M(PEER, { status: 'open', updatedAt: FUTURE }), PEER, '2026-10-22');
    arrive('ser', M(PEER, { status: 'done', updatedAt: FUTURE }), PEER, 'bad-date');
    arrive('item', M(PEER, { status: 'done', updatedAt: LATER }), PEER);
    arrive('loose', M(PEER, { status: 'done', updatedAt: LATER }), PEER);
    arrive('item', M(PEER, { status: 'done', updatedAt: LATER }), PEER, '2026-10-21');
    arrive('nope', M(PEER), PEER);

    // ── approval: report, a report arrives, decide, a decision arrives ──────
    const approvals = () => [
      T('plain', { invitedBy: PEER, invitedMembers: [M(OWN3)] }),
      T('a1', { invitedBy: PEER, requiresApproval: true, invitedMembers: [M(OWN3), M(OTHER)], status: 'snoozed', snoozedUntil: 'x', completedAt: 'y' }),
      T('as', { invitedBy: PEER, requiresApproval: true, recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', invitedMembers: [M(OWN3)] }),
      T('o1', { invitedBy: OWN3, requiresApproval: true, invitedMembers: [M(PEER, { updatedAt: FUTURE, pendingApproval: { reportedAt: FUTURE } })] }),
      T('os', { invitedBy: OWN3, requiresApproval: true, recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', invitedMembers: [M(PEER, { pendingApprovals: { '2026-10-21': { reportedAt: T0 } }, occurrences: { '2026-10-22': { status: 'open', updatedAt: FUTURE } } })] }),
      T('m1', { invitedBy: PEER, requiresApproval: true, invitedMembers: [M(OWN2, { pendingApproval: { reportedAt: T0 } })], completedAt: '2026-09-09T00:00:00.000Z' }),
    ];
    scenario('approvals', approvals());
    const report = { reportedAt: LATER, photoId: 'att-0123456789abcdef0123' };
    for (const [id, occ] of [['plain', undefined], ['a1', undefined], ['as', undefined], ['as', '2026-10-2'], ['as', '2026-10-21'], ['nope', undefined]] as Array<[string, string | undefined]>) {
      step('a', 'report', { taskId: id, deviceId: OWN2, name: 'Ich', report, occDate: occ, own: own() }, () => TS.reportLocalApproval(id, OWN2, 'Ich' as never, report as never, occ));
    }
    for (const [id, member, rep, peer, occ] of [
      ['o1', M(PEER, { updatedAt: LATER }), { reportedAt: LATER }, PEER, undefined],
      ['o1', M(PEER, { updatedAt: '2026-10-25T00:00:00.000Z' }), { reportedAt: '2026-10-25T00:00:00.000Z' }, PEER, undefined],
      ['os', M(PEER, { updatedAt: LATER }), { reportedAt: LATER }, PEER, '2026-10-21'],
      ['os', M(PEER, { updatedAt: LATER }), { reportedAt: LATER }, PEER, '2026-10-22'],
      ['os', M(PEER, { updatedAt: LATER }), { reportedAt: LATER }, PEER, 'x'],
      ['os', M(OTHER, { updatedAt: LATER }), { reportedAt: LATER }, OTHER, '2026-10-23'],
      ['a1', M(OTHER, { updatedAt: LATER }), { reportedAt: LATER }, OTHER, undefined],
      ['plain', M(OWN3, { updatedAt: LATER }), { reportedAt: LATER }, OWN3, undefined],
    ] as Array<[string, Record<string, unknown>, Record<string, unknown>, string, string | undefined]>) {
      step('a', 'remoteReport', { taskId: id, member, report: rep, peer, occDate: occ, own: own() }, () => TS.applyRemoteApprovalReport(id, member as never, rep as never, peer, occ), peer);
    }
    scenario('decisions', approvals());
    for (const [id, who, decision, occ] of [
      ['o1', PEER, 'approved', undefined], ['o1', PEER, 'approved', undefined], ['os', PEER, 'rejected', '2026-10-21'],
      ['os', PEER, 'approved', '2026-10-25'], ['a1', OTHER, 'approved', undefined], ['o1', 'nobody', 'approved', undefined],
    ] as Array<[string, string, string, string | undefined]>) {
      step('a', 'decide', { taskId: id, memberDeviceId: who, decision, occDate: occ, own: own() }, () => TS.decideLocalApproval(id, who, decision as never, occ));
    }
    scenario('a decision arrives', approvals());
    for (const [id, peer, who, decision, at, occ] of [
      ['m1', PEER, OWN2, 'approved', LATER, undefined], ['m1', PEER, OWN2, 'approved', T0, undefined], ['m1', OTHER, OWN2, 'approved', FUTURE, undefined],
      ['a1', PEER, OTHER, 'rejected', LATER, undefined], ['as', PEER, OWN3, 'approved', LATER, '2026-10-21'], ['as', PEER, OWN3, 'rejected', LATER, '2026-10-21'],
      ['as', PEER, OWN3, 'approved', LATER, 'no'], ['plain', PEER, OWN3, 'approved', LATER, undefined], ['a1', PEER, 'nobody', 'approved', LATER, undefined],
    ] as Array<[string, string, string, string, string, string | undefined]>) {
      step('a', 'remoteDecision', { taskId: id, peer, memberDeviceId: who, decision, updatedAt: at, occDate: occ, own: own() }, () => TS.applyRemoteApprovalDecision(id, peer, who, decision as never, at, occ), peer);
    }

    return {
      note: 'Card 5 task members and approvals (3897q): each scenario starts on an empty store with seed; each step is the adapter call (part tasks, k, q, argument text a with day-core.ts marks; own = the own device ids), the web answer ret, the platform answers the core may ask for (in: Date.parse of stamps, proven devices for the line), events, hand-overs to the own devices in order (sync) and the stored texts after.',
      sources: ['src/app/lib/tasks.ts', 'src/app/lib/day-core.ts'],
      keys: [...KEYS],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 60) problems.push('day-task-members: fewer steps than written');
  if (!steps.some((s) => s.q === 'remoteDecision' && s.ret === '{"v":false}' && s.a.includes('"peer":"c1c1c1c1c1c1c1c1c1c1c1c1"'))) problems.push('day-task-members: a decision from outside the creator account is no longer refused');
  return problems;
}
