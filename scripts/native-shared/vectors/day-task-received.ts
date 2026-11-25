/**
 * Day received-task vectors (N2, card 5 part 2 „tasks", third piece, 3897r;
 * card 5 5.41, 5.60, 817b, 817g, 1967f, 2944 e5/e7/e8, 3005, 3005x, P16): what
 * arrives from other members for the task store, written by the web app's own
 * functions (`tasks.ts`) —
 *
 *   * the received per-occurrence marks put to their form; who owns a task;
 *   * a task invite: first receipt (my entry account-wide, the creator the
 *     invite names), a task deleted here (only a re-invite that saw the
 *     deletion brings it back), a kept private copy, an approval task (no
 *     done or report from anyone but the creator's account, the duty not
 *     stripped), an established task (only the creator's account says who is
 *     in and what it says; my own ticks and anchors stay mine);
 *   * a withdrawal (only from the creator's account on the line), keeping or
 *     deleting a withdrawn task, a member's leave (the person, every entry);
 *   * lists: the owner, a withdrawal, keeping or deleting it with its items,
 *     setting the members (who left the list leaves its items), a list invite
 *     with its items (title and members only from the stored owner's account).
 *
 * Each scenario starts on an empty store with its `seed` (the task store, the
 * lists, the deletion notes, the own linked devices); each step is the
 * adapter's call — part `tasks`, act or question `k`, name `q`, the argument
 * text `a` (`day-core.ts` marks, `own` = the own device ids, `tomb`/`tombs` =
 * the deletion notes the adapter reads) — with the web answer (`ret`), the
 * platform's answers the core may ask for (`in`: `Date.parse` of stamps,
 * whether a device is proven to be the line's person), the events, the
 * hand-overs to the own devices in order (`sync`), the stored texts and the
 * deletion notes after.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_task_received.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = ['aregoland_tasks', 'aregoland_task_lists'] as const;

interface Step { k: 'q' | 'a'; q: string; a: string; ret: string; in?: unknown; ev: string[]; sync: string[]; after: { store: Record<string, string | null>; tombs: Record<string, Record<string, number>> } }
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
const STRANGER = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const T0 = '2026-10-10T08:00:00.000Z';
const LATER = '2026-10-20T08:00:00.000Z';
const FUTURE = '2026-10-21T12:30:00.000Z';

const M = (deviceId: string, over: Record<string, unknown> = {}) => ({ deviceId, name: `N ${deviceId.slice(0, 2)}`, status: 'open', updatedAt: T0, ...over });
const T = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `T ${id}`, status: 'open', createdAt: T0, updatedAt: T0, ...over });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-task-received-vectors');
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
    const { loadIdentity } = await import('../../../src/app/auth/identity');
    const TB = await import('../../../src/app/lib/device-sync-tombstones');
    (await import('../../../src/app/lib/tasks-sync')).initTasksSync();
    const ds = (await import('../../../src/app/lib/device-sync')).getDeviceSync() as unknown as { broadcast: (e: { op: string; pot: string; id: string }) => Promise<void> };
    ds.broadcast = async (e) => { sync.push(`${e.op} ${e.pot} ${e.id}`); };

    const after = () => ({ store: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])), tombs: JSON.parse(localStorage.getItem('aregoland_sync_tombstones') ?? '{}') as Record<string, Record<string, number>> });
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
    const scenario = (name: string, tasks: unknown[], lists: unknown[] = [], tombs: Record<string, Record<string, number>> = {}) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const seed: Record<string, string> = { aregoland_device_sync_known_devices: j([OWN2, OWN3]), aregoland_tasks: j(tasks) };
      if (lists.length) seed.aregoland_task_lists = j(lists);
      if (Object.keys(tombs).length) seed.aregoland_sync_tombstones = j(tombs);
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
    const me = () => (loadIdentity()?.deviceId ?? '');
    const tomb = (pot: 'task' | 'task_list', id: unknown) => TB.tombstonedAt(pot, id as string);

    // ── the received marks, who owns a task ────────────────────────────────
    scenario('marks and owner', [T('mine'), T('theirs', { invitedBy: PEER }), T('blank', { invitedBy: '' })]);
    for (const raw of [
      { '2026-10-21': { status: 'done', updatedAt: T0 }, '2026-10-22': { status: 'snoozed', updatedAt: T0, snoozedUntil: '2026-10-23' } },
      { '2026-10-21': null, '2026-10-2': { status: 'done', updatedAt: T0 }, '2026-10-23': { status: 'gone', updatedAt: T0 }, '2026-10-24': { status: 'open' }, '2026-10-25': { status: 'open', updatedAt: T0, snoozedUntil: 7 } },
      { x: 1 }, [], 'text', null, undefined, 5, { '2026-10-21': [] },
    ] as unknown[]) {
      step('q', 'sanitizeMarks', { raw }, () => TS.sanitizeOccurrenceMarks(raw));
    }
    for (const [id, claimed] of [['mine', PEER], ['theirs', OTHER], ['blank', PEER], ['nope', PEER], ['nope', undefined]] as Array<[string, string | undefined]>) {
      step('q', 'establishedOwner', { taskId: id, claimedOwner: claimed, myDeviceId: OWN2 }, () => TS.establishedTaskOwner(id, claimed, OWN2));
    }

    // ── a task invite arrives ───────────────────────────────────────────────
    const invite = (incoming: Record<string, unknown>, sender: string, senderIsOwner: boolean, name = 'Ich') =>
      step('a', 'receivedInvite', { incoming, myDeviceId: OWN2, myName: name, senderDeviceId: sender, senderIsOwner, own: own(), tomb: tomb('task', incoming.id) },
        () => TS.applyReceivedInvite(incoming as never, OWN2, name as never, sender, senderIsOwner), sender);
    scenario('first receipt', []);
    invite(T('n1', { invitedBy: PEER, invitedMembers: [M(PEER), M(OWN3)] }), PEER, true);
    invite(T('n2', { invitedBy: PEER, invitedMembers: [M(PEER)] }), PEER, true);
    invite(T('n3', { invitedMembers: [M(PEER)], recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', status: 'done', completedDates: { '2026-10-20': 1 } }), PEER, false);
    invite(T('n4', { invitedBy: PEER, invitedMembers: [M(PEER), M(OWN2, { status: 'done', occurrences: { '2026-10-21': { status: 'done', updatedAt: T0 }, bad: null } })], completedAt: '2026-10-19T00:00:00.000Z' }), PEER, true);
    invite(T('n5', { invitedBy: PEER, updatedAt: undefined }), PEER, true);
    invite(T('n6', { invitedBy: PEER, invitedMembers: [null] }), PEER, true);
    invite(T('n7', { invitedBy: PEER, invitedMembers: [M(PEER, { updatedAt: 'later' })], updatedAt: 'not a time' }), PEER, true);

    scenario('deleted here', [], [], { task: { gone: Date.parse(LATER), back: Date.parse(T0), left: Date.parse(LATER) } });
    invite(T('gone', { invitedBy: PEER, invitedMembers: [M(PEER), M(OWN2)] }), PEER, true);
    invite(T('gone', { invitedBy: PEER, updatedAt: FUTURE, invitedMembers: [M(PEER), M(OWN2, { updatedAt: FUTURE })] }), PEER, true);
    invite(T('back', { invitedBy: PEER, updatedAt: LATER, invitedMembers: [M(PEER), M(OWN3, { updatedAt: LATER })] }), PEER, true);
    invite(T('left', { invitedBy: PEER, updatedAt: FUTURE, invitedMembers: [M(PEER), M(OWN2, { updatedAt: T0 })] }), PEER, true);

    const established = () => [
      T('kept', { updatedAt: LATER, listId: 'L1' }),
      T('apr', { invitedBy: PEER, requiresApproval: true, invitedMembers: [M(PEER), M(OWN2), M(OTHER)] }),
      T('shr', { invitedBy: PEER, invitedMembers: [M(PEER), M(OWN2, { status: 'snoozed', occurrences: { '2026-10-20': { status: 'done', updatedAt: T0 } } }), M(OTHER)], status: 'snoozed', snoozedUntil: '2026-10-22', completedDates: { '2026-10-01': 1 }, arrivedAs: OWN3 }),
      T('ser', { invitedBy: PEER, recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', invitedMembers: [M(PEER, { pendingApprovals: { '2026-10-20': { reportedAt: T0 } }, approvedDates: { '2026-10-19': T0 } }), M(OWN2)], snoozedDates: { '2026-10-22': '2026-10-23' }, occStamps: { '2026-10-22': T0 } }),
      T('own', { invitedMembers: [M(PEER), M(OWN2, { status: 'done' })], status: 'done', completedAt: '2026-10-18T00:00:00.000Z' }),
    ];
    scenario('established', established());
    invite(T('kept', { updatedAt: T0, invitedBy: PEER, invitedMembers: [M(PEER)] }), PEER, true);
    invite(T('kept', { updatedAt: FUTURE, invitedBy: PEER, invitedMembers: [M(PEER)] }), PEER, true);
    invite(T('apr', { updatedAt: LATER, invitedBy: OTHER, requiresApproval: false, invitedMembers: [M(PEER, { status: 'done', updatedAt: LATER }), M(OTHER, { status: 'done', updatedAt: LATER, pendingApproval: { reportedAt: LATER } }), M(STRANGER)] }), OTHER, false);
    invite(T('apr', { updatedAt: LATER, title: 'neu', invitedBy: PEER, invitedMembers: [M(PEER, { status: 'done', updatedAt: LATER, pendingApprovals: { '2026-10-20': { reportedAt: LATER }, '2026-10-21': null } }), M(OWN2)] }), PEER, true);
    invite(T('shr', { updatedAt: LATER, title: 'neu', invitedBy: PEER, invitedMembers: [M(PEER, { updatedAt: LATER, occurrences: { '2026-10-21': { status: 'done', updatedAt: LATER } } }), M(OWN2, { updatedAt: T0, occurrences: { '2026-10-20': { status: 'open', updatedAt: LATER }, '2026-10-21': 'x' } })], completedDates: { '2026-10-20': 9 } }), PEER, true);
    invite(T('shr', { updatedAt: FUTURE, invitedBy: PEER, invitedMembers: [M(PEER, { updatedAt: FUTURE }), M(OWN2, { status: 'done', updatedAt: FUTURE })], completedAt: '2026-10-21T10:00:00.000Z' }), PEER, true);
    invite(T('ser', { updatedAt: LATER, invitedBy: PEER, recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', status: 'done', invitedMembers: [M(PEER, { updatedAt: LATER, pendingApprovals: { '2026-10-20': { reportedAt: LATER } }, approvedDates: { '2026-10-19': LATER, '2026-10-20': LATER } })] }), PEER, true);
    invite(T('ser', { updatedAt: FUTURE, invitedBy: OTHER, recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', invitedMembers: [M(OTHER, { updatedAt: FUTURE, approvedDates: { '2026-10-21': FUTURE } })] }), OTHER, false);
    invite(T('own', { updatedAt: FUTURE, invitedBy: PEER, invitedMembers: [M(PEER, { updatedAt: FUTURE })] }), PEER, false);
    invite(T('own', { updatedAt: FUTURE, invitedMembers: [M(PEER, { updatedAt: FUTURE }), M(OWN2, { updatedAt: FUTURE, status: 'open' })] }), PEER, true);

    // ── a withdrawal, keep or delete, a leave ───────────────────────────────
    const revocable = () => [
      T('r1', { invitedBy: PEER, invitedMembers: [M(PEER), M(OWN2)], requiresApproval: true }),
      T('r2', { invitedBy: PEER, invitedMembers: [M(PEER), M(OWN2)], revoked: { origin: 'removed', at: 5 } }),
      T('r3', { invitedMembers: [M(PEER)] }),
      T('d1', { invitedBy: OWN2, invitedMembers: [M(PEER), M(OWN3), M(OTHER, { updatedAt: LATER })] }),
      T('d2', { invitedBy: OWN2, invitedMembers: [M(PEER), M(OWN3)] }),
    ];
    scenario('withdrawals', revocable());
    const revoke = (taskId: string, peer: string | null, origin: string, at: number) =>
      step('a', 'inviteRevoke', { taskId, peer, origin, deletedAtMs: at }, () => TS.applyRemoteInviteRevoke(taskId, peer, origin as never, at), peer);
    revoke('r1', OTHER, 'deleted', 7);
    revoke('r1', PEER, 'deleted', 7);
    revoke('r1', PEER, 'deleted', 8);
    revoke('r1', PEER, 'removed', 9);
    revoke('r3', PEER, 'deleted', 7);
    revoke('nope', PEER, 'deleted', 7);
    for (const id of ['r3', 'r1', 'nope']) step('a', 'keepRevoked', { taskId: id }, () => TS.keepRevokedTask(id));
    for (const id of ['r3', 'r2', 'nope']) step('a', 'deleteRevoked', { taskId: id }, () => TS.deleteRevokedTask(id));
    const decline = (taskId: string, deviceId: string, at: string, peer: string | null) =>
      step('a', 'inviteDecline', { taskId, deviceId, updatedAt: at, peer, me: me(), own: own(), tomb: tomb('task', taskId) }, () => TS.applyRemoteInviteDecline(taskId, deviceId, at, peer), peer);
    decline('d1', OTHER, T0, OTHER);
    decline('d1', OTHER, FUTURE, OTHER);
    decline('d1', STRANGER, FUTURE, STRANGER);
    decline('d2', PEER, LATER, PEER);
    decline('d2', OWN3, LATER, null);
    decline('nope', PEER, LATER, PEER);
    // 5314: the leave answers what held — again after it went (its receipt lost), and for a task deleted here (`r2`, its note stands).
    decline('d2', PEER, FUTURE, PEER);
    decline('r2', PEER, LATER, PEER);

    // ── lists: owner, withdrawal, keep, delete, members ─────────────────────
    const lists = () => [
      { id: 'L1', title: 'Fremd', createdAt: T0, updatedAt: T0, invitedBy: PEER, invitedMembers: [{ deviceId: PEER, name: 'P' }, { deviceId: OWN2, name: 'Ich' }] },
      { id: 'L2', title: 'Meine', createdAt: T0, updatedAt: T0, invitedMembers: [{ deviceId: PEER, name: 'P' }, { deviceId: OTHER, name: 'O' }] },
      { id: 'L3', title: 'Weg', createdAt: T0, updatedAt: T0, invitedBy: PEER, invitedMembers: [{ deviceId: PEER, name: 'P' }], revoked: { origin: 'deleted', at: 3 } },
    ];
    const listItems = () => [
      T('i1', { listId: 'L1', invitedBy: PEER, invitedMembers: [M(PEER), M(OWN2)] }),
      T('i2', { listId: 'L1' }),
      T('i3', { listId: 'L2', invitedBy: OWN2, invitedMembers: [M(PEER), M(OTHER, { status: 'done' })], requiresApproval: true }),
      T('i4', { listId: 'L3', invitedBy: PEER, invitedMembers: [M(PEER)] }),
      T('i5', { listId: 'L2' }),
    ];
    scenario('list withdrawals', listItems(), lists());
    for (const id of ['L1', 'L2', 'L3', 'nope']) step('q', 'listOwner', { listId: id }, () => TS.getTaskListOwner(id));
    for (const [id, origin] of [['L2', 'deleted'], ['L1', 'removed'], ['L1', 'removed'], ['L1', 'deleted'], ['nope', 'deleted']] as Array<[string, string]>) {
      step('a', 'listInviteRevoke', { listId: id, origin, deletedAtMs: 11 }, () => TS.applyRemoteListInviteRevoke(id, origin as never, 11));
    }
    for (const id of ['L2', 'L1', 'nope']) step('a', 'keepRevokedList', { listId: id }, () => TS.keepRevokedList(id));
    for (const id of ['L3', 'nope']) step('a', 'deleteRevokedList', { listId: id }, () => TS.deleteRevokedList(id));
    scenario('list members', listItems(), lists());
    const members = (listId: string, ms: unknown[]) =>
      step('a', 'setListMembers', { listId, members: ms, me: me(), own: own() }, () => TS.setListMembers(listId, ms as never));
    members('L2', [{ deviceId: PEER, name: 'P' }, { deviceId: OTHER, name: 'O' }, { deviceId: STRANGER, name: 'S' }]);
    members('L2', [{ deviceId: PEER, name: 'P' }]);
    members('L2', [{ deviceId: OWN3, name: 'Ich 3' }]);
    members('L2', []);
    members('L1', [{ deviceId: PEER, name: 'P' }, { deviceId: OWN2, name: 'Ich' }, { deviceId: OTHER, name: 'O' }]);
    members('nope', [{ deviceId: PEER, name: 'P' }]);

    // ── a list invite arrives ───────────────────────────────────────────────
    const listInvite = (incoming: Record<string, unknown>, sender: string, peer: string) => {
      const tombs: Record<string, number> = {};
      for (const it of (incoming.items as Array<Record<string, unknown> | null> | undefined) ?? []) tombs[String(it?.id)] = tomb('task', it?.id);
      step('a', 'receivedListInvite', { incoming, myDeviceId: OWN2, myName: 'Ich', senderDeviceId: sender, peer, own: own(), tomb: tomb('task_list', incoming.id), tombs },
        () => TS.applyReceivedListInvite(incoming as never, OWN2, 'Ich' as never, sender, (ref) => isSenderAccountProven(ref, peer)), peer);
    };
    const L = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `L ${id}`, createdAt: T0, updatedAt: LATER, invitedMembers: [{ deviceId: PEER, name: 'P', role: 'owner' }], ...over });
    scenario('list invites', listItems(), lists(), { task_list: { LG: Date.parse(LATER) }, task: { j2: Date.parse(LATER) } });
    listInvite(L('LN', { items: [T('j1', { listId: 'LN', invitedBy: PEER, invitedMembers: [M(PEER)] }), T('j2', { listId: 'LN', invitedBy: PEER }), T('j3', { listId: 'other' }), T('j1', { listId: 'LN', updatedAt: LATER, invitedBy: PEER, title: 'zweimal' })] }), PEER, PEER);
    listInvite(L('LO', { invitedMembers: [{ deviceId: PEER, name: 'P' }, { deviceId: OWN3, name: 'Ich 3' }] }), PEER, PEER);
    listInvite(L('LG'), PEER, PEER);
    listInvite(L('LG', { updatedAt: FUTURE }), PEER, PEER);
    listInvite(L('L1', { title: 'Von P', updatedAt: FUTURE, items: [T('i1', { listId: 'L1', updatedAt: FUTURE, invitedBy: PEER, title: 'i1 neu', invitedMembers: [M(PEER, { updatedAt: FUTURE })] })] }), PEER, PEER);
    listInvite(L('L1', { title: 'Von O', updatedAt: '2026-10-30T00:00:00.000Z', invitedMembers: [{ deviceId: OTHER, name: 'O' }] }), OTHER, OTHER);
    listInvite(L('L2', { title: 'Von P', updatedAt: FUTURE }), PEER, PEER);
    listInvite(L('L1', { title: 'alt', updatedAt: T0 }), PEER, PEER);
    listInvite(L('LX', { items: [null] }), PEER, PEER);
    listInvite(L('LY', { updatedAt: undefined, invitedMembers: undefined }), PEER, PEER);

    return {
      note: 'Card 5 received tasks and lists (3897r): each scenario starts on an empty store with seed; each step is the adapter call (part tasks, k, q, argument text a with day-core.ts marks; own = the own device ids, tomb/tombs = the deletion notes the adapter reads), the web answer ret, the platform answers the core may ask for (in: Date.parse of stamps, proven devices for the line), events, hand-overs to the own devices in order (sync), the stored texts and the deletion notes after.',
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
  if (steps.length < 70) problems.push('day-task-received: fewer steps than written');
  const leaves = steps.filter((s) => s.q === 'inviteDecline').map((s) => JSON.parse(s.ret).v as string);
  for (const want of ['applied', 'already', 'stale', 'gone', 'absent']) if (!leaves.includes(want)) problems.push(`day-task-received: no leave answers \`${want}\` (5314)`);
  if (!steps.some((s) => s.q === 'inviteRevoke' && s.ret === '{"v":false}' && s.a.includes('"peer":"c1c1c1c1c1c1c1c1c1c1c1c1"'))) problems.push('day-task-received: a withdrawal from outside the creator account is no longer refused');
  return problems;
}
