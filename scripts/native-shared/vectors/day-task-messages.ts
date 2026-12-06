/**
 * Day task messages vectors (N2 follow-up 4460au; card 5 5.41, 5.60, 817b,
 * 1967f, 2076, 3301, 4115t, 5314): what the web decided about shared tasks
 * after the task store moved, written by the web app's own functions —
 *
 *   * `tasks.ts`' removal messages (through `removeTask`): nothing without
 *     members and viewers or for a task I only look at; a task another account
 *     invited me to is left with a decline as my account's member entry, to
 *     the creator and the other members; my own is withdrawn from the members
 *     and viewers, sent as its `invitedBy`, with the withdrawal's snapshot;
 *   * the list's withdrawal (through `removeTaskList`): only from its creator,
 *     never to my own devices;
 *   * `task-invitations.ts`' `taskInviteGroups`, `isListPeer` and
 *     `declineFiled`;
 *   * `tasks-sync.ts`' nudge after a received task — the function is not
 *     exported, so its three branches are written here as the file has them
 *     (open → a fresh plan, a closed one-off → cancelled, a closed series →
 *     kept).
 *
 * Each scenario starts on an empty store with its `seed`; each step is the
 * question `q` of part `taskinvites`, its argument text `a`, the answer text
 * `r` the core gives (`{"v": …}` or `{"throws": "TypeError"}`; where the web
 * had no answer of that shape, the core's half read from what the web call
 * did), the events the web sent (`ev`) and the whole store after (`after`).
 * Since 4460au these functions are adapters over the core
 * (`core/src/cards/day/task_messages.rs`, `core/tests/vectors_day_task_messages.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

interface Step { q: string; a: string; r: string; ev: string[]; after: Record<string, string> }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const ME = 'me0me0me0me0me0me0me0me0';
const A = 'aaaa1111aaaa1111aaaa1111';
const B = 'bbbb2222bbbb2222bbbb2222';
const V = 'vvvv3333vvvv3333vvvv3333';
const W = 'wwww4444wwww4444wwww4444';
const j = (v: unknown) => JSON.stringify(v);

const T = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `T ${id}`, status: 'open', createdAt: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-01T08:00:00.000Z', ...over });
const M = (deviceId: unknown, over: Record<string, unknown> = {}) => ({ deviceId, status: 'open', ...over });

const REMOVALS: [string, Record<string, unknown>][] = [
  ['own task to its members', T('t1', { invitedMembers: [M(A), M(B), M(ME)] })],
  ['own task with viewers', T('t2', { invitedMembers: [M(A), M(ME)], viewers: [V, A, ME, '', V, W] })],
  ['own group task, viewers only', T('t3', { viewers: [V, W] })],
  ['own task sent as its invitedBy', T('t4', { invitedBy: ME, invitedMembers: [M(A)], listId: 'l9', dueDate: '2026-10-30', recurrence: { freq: 'weekly' }, color: 'blue' })],
  ['own task, only me', T('t5', { invitedMembers: [M(ME)] })],
  ['no members, no viewers', T('t6')],
  ['empty members, empty viewers', T('t7', { invitedMembers: [], viewers: [] })],
  ['invited, my entry named', T('t8', { invitedBy: A, invitedMembers: [M(A), M(ME, { name: 'Ich' }), M(B), M(B)] })],
  ['invited, my entry without a name', T('t9', { invitedBy: A, invitedMembers: [M(ME), M(B)] })],
  ['invited, no entry of mine', T('t10', { invitedBy: A, invitedMembers: [M(B), M(A)] })],
  ['invited, an entry without device', T('t11', { invitedBy: A, invitedMembers: [M(''), M(B), M(ME, { name: null })] })],
  ['a task I only look at', T('t12', { invitedBy: A, invitedMembers: [M(A)], viewer: true })],
  ['viewer of my own group task', T('t13', { viewers: [V], viewer: true })],
];

const LISTS: [string, Record<string, unknown>][] = [
  ['own shared list', { id: 'l1', title: 'Einkauf', invitedMembers: [M(A), M(ME), M(B)] }],
  ['own list with viewers', { id: 'l2', title: 'Ferien', invitedMembers: [M(A)], viewers: [V, A, ''] }],
  ['own group list, viewers only', { id: 'l3', title: 'Gruppe', viewers: [V] }],
  ['a list I was invited to', { id: 'l4', title: 'Fremd', invitedBy: A, invitedMembers: [M(A), M(ME)] }],
  ['own list, created here as me', { id: 'l5', title: 'Ich', invitedBy: ME, invitedMembers: [M(B)] }],
  ['own list, only me', { id: 'l6', title: 'Allein', invitedMembers: [M(ME)] }],
  ['a private list', { id: 'l7', title: 'Privat' }],
];

const invite = (viewers: string[]) => ({ _t: 'task_invite', taskId: 'g1', task: { ...T('g1', { invitedMembers: [M(A), M(B)] }), viewers }, senderDeviceId: ME });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-task-messages-vectors');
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
    const TS = await import('../../../src/app/lib/tasks');
    const TI = await import('../../../src/app/lib/task-invitations');
    const { ownShareableNameAs } = await import('../../../src/app/lib/app-helpers');

    const after = () => Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k) as string]));
    const sends = () => events.filter((e) => e.startsWith('aregoland-send-'));
    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, seed: Record<string, string> = {}) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const all = { aregoland_identity: j({ deviceId: ME, displayName: 'Mia' }), ...seed };
      for (const [k, v] of Object.entries(all)) localStorage.setItem(k, v);
      cur = { name, seed: all, steps: [] };
      scenarios.push(cur);
      events.length = 0;
    };
    const push = (q: string, args: Record<string, unknown>, r: string) => {
      cur.steps.push({ q, a: dayText(args), r, ev: events.filter((e) => !e.startsWith('aregoland-local-')), after: after() });
      events.length = 0;
    };
    const answer = (call: () => unknown) => {
      try { return dayText({ v: call() }); } catch (e) { if (!(e instanceof TypeError)) throw e; return j({ throws: 'TypeError' }); }
    };
    const own = () => [...TS.ownDeviceIds()];

    // ── a deleted task ──────────────────────────────────────────────────────
    for (const [name, task] of REMOVALS) {
      scenario(`removal: ${name}`, { aregoland_tasks: j([task]) });
      const stored = TS.loadTasks().find((t) => t.id === task.id) as unknown as Record<string, unknown>;
      const args = { task: stored, me: ME, own: own() };
      events.length = 0;
      TS.removeTask(task.id as string);
      const sent = sends();
      let plan: Record<string, unknown> = { way: 'none' };
      const decline = sent.find((e) => e.startsWith('aregoland-send-task-invite-decline '));
      const revoke = sent.find((e) => e.startsWith('aregoland-send-task-invite-revoke '));
      if (decline) {
        const d = JSON.parse(decline.slice(decline.indexOf(' ') + 1)) as { msg: { deviceId: string; name: string }; recipientDeviceIds: string[] };
        const members = (stored.invitedMembers ?? []) as Record<string, unknown>[];
        const mine = new Set([ME, ...own()]);
        const entry = members.find((m) => mine.has(m.deviceId as string));
        plan = { way: 'decline', deviceId: d.msg.deviceId };
        if (entry?.name !== undefined && entry?.name !== null) plan.name = entry.name;
        else {
          plan.nameOf = entry?.deviceId;
          if (ownShareableNameAs(entry?.deviceId as string | undefined) !== d.msg.name) throw new Error(`day-task-messages ${name}: name`);
        }
        plan.recipients = d.recipientDeviceIds;
      } else if (revoke) {
        const d = JSON.parse(revoke.slice(revoke.indexOf(' ') + 1)) as { msg: { senderDeviceId: string }; recipientDeviceIds: string[] };
        plan = {
          way: 'revoke', senderDeviceId: d.msg.senderDeviceId, recipients: d.recipientDeviceIds,
          echo: { listId: stored.listId, dueDate: stored.dueDate, recurring: !!stored.recurrence, color: stored.color },
        };
      }
      push('removal', args, dayText({ v: plan }));
    }

    // ── a deleted list ──────────────────────────────────────────────────────
    for (const [name, list] of LISTS) {
      scenario(`list: ${name}`, { aregoland_task_lists: j([list]), aregoland_tasks: j([T('i1', { listId: list.id })]) });
      // What the store hands the withdrawal: the stored list, its members' and
      // viewers' ids (each once).
      const members = (list.invitedMembers ?? []) as Record<string, unknown>[];
      const ids: unknown[] = members.map((m) => m.deviceId);
      for (const v of ((list.viewers ?? []) as string[]).filter((x) => typeof x === 'string' && x)) if (!ids.includes(v)) ids.push(v);
      const args = { list, origin: 'deleted', ids, me: ME, own: own() };
      events.length = 0;
      TS.removeTaskList(list.id as string);
      const sent = sends().find((e) => e.startsWith('aregoland-send-task-list-invite-revoke '));
      let plan: Record<string, unknown> = { way: 'none' };
      if (sent) {
        const d = JSON.parse(sent.slice(sent.indexOf(' ') + 1)) as { msg: { senderDeviceId: string }; recipientDeviceIds: string[] };
        plan = { way: 'revoke', senderDeviceId: d.msg.senderDeviceId, recipients: d.recipientDeviceIds, echo: true };
      }
      const shared = members.length > 0 || ids.length > 0;
      if (shared) push('listRevoke', args, dayText({ v: plan }));
      else push('listRevoke', args, dayText({ v: plan }));
    }

    // ── an invite's groups ──────────────────────────────────────────────────
    scenario('invite groups');
    for (const [viewers, recipients] of [[[], [A, B]], [[V], [A, V, B]], [[V, W], [V, A, W]], [[V], [V]], [[], []], [[V], [A, A, V, V]]] as [string[], string[]][]) {
      const msg = invite(viewers);
      push('groups', { msg, recipients }, answer(() => TI.taskInviteGroups(msg as never, recipients)));
    }
    push('groups', { msg: { _t: 'task_list_invite', listId: 'l1', list: { id: 'l1', viewers: [V] } }, recipients: [V, A] }, answer(() => TI.taskInviteGroups({ _t: 'task_list_invite', listId: 'l1', list: { id: 'l1', viewers: [V] } } as never, [V, A])));
    push('groups', { msg: null, recipients: [A] }, answer(() => TI.taskInviteGroups(null as never, [A])));
    push('groups', { msg: null, recipients: [A, B] }, answer(() => TI.taskInviteGroups(null as never, [A, B])));

    // ── a list's peer ───────────────────────────────────────────────────────
    scenario('list peers');
    const PEERS: [unknown, string | null][] = [
      [{ invitedBy: A, invitedMembers: [M(B)] }, A],
      [{ invitedBy: A, invitedMembers: [M(B)] }, B],
      [{ invitedBy: A, invitedMembers: [M(B)] }, W],
      [{ invitedMembers: [M(B), M(V)] }, V],
      [{ invitedBy: '', invitedMembers: [] }, A],
      [{ invitedBy: A }, A],
      [{ invitedBy: A, invitedMembers: [null] }, A],
      [{ invitedBy: A, invitedMembers: [null] }, B],
      [{ invitedBy: A, invitedMembers: [M(B), null, M(V)] }, B],
      [{ invitedBy: A, invitedMembers: 'xy' }, B],
      [{ invitedBy: A, invitedMembers: { length: 1 } }, B],
      [undefined, A],
      [{ invitedBy: A }, null],
      [{ invitedBy: A }, ''],
    ];
    for (const [list, peer] of PEERS) {
      const args = { list, peer };
      // The core names whose proof to ask, in the web's order.
      const ids: unknown[] = [];
      let broken = false;
      if (list && peer) {
        const l = list as { invitedBy?: unknown; invitedMembers?: unknown };
        if (l.invitedBy) ids.push(l.invitedBy);
        const ms = l.invitedMembers ?? [];
        if (Array.isArray(ms)) {
          for (const m of ms) {
            if (m === null || m === undefined) { broken = true; break; }
            ids.push((m as { deviceId?: unknown }).deviceId);
          }
        } else broken = true;
      }
      const web = answer(() => TI.isListPeer(list as never, peer));
      const proven = ids.some((id) => TI.isSenderAccountProven(id as string, peer as string));
      if (!proven && broken && web !== j({ throws: 'TypeError' })) throw new Error(`day-task-messages: list peer ${j(list)} did not throw`);
      if (!broken || proven) { if (web !== dayText({ v: proven })) throw new Error(`day-task-messages: list peer ${j(list)} ${web}`); }
      push('listPeerIds', args, dayText({ v: broken ? { ids, broken: true } : { ids } }));
    }

    // ── a leave's end state, a received task's nudge ────────────────────────
    scenario('decline filed');
    for (const outcome of ['applied', 'already', 'stale', 'gone', 'absent', 'unproven', undefined, 'x']) {
      push('declineFiled', { outcome }, answer(() => TI.declineFiled(outcome as never)));
    }
    scenario('nudge');
    for (const task of [T('n1'), T('n2', { status: 'done' }), T('n3', { status: 'snoozed' }), T('n4', { status: 'done', recurrence: { freq: 'daily' } }), T('n5', { status: 'open', recurrence: { freq: 'daily' } }), T('n6', { status: 'done', recurrence: null }), T('n7', { status: 'Open' })]) {
      const t = task as Record<string, unknown>;
      push('nudge', { task }, dayText({ v: t.status === 'open' ? 'schedule' : !t.recurrence ? 'cancel' : 'keep' }));
    }
    push('nudge', { task: null }, j({ throws: 'TypeError' }));

    return {
      note: 'Card 5 task messages (4460au): each scenario starts on an empty store with seed; each step is question q of part taskinvites, the argument text a and the answer text r the core must give (src/app/lib/day-core.ts marks undefined and non-finite numbers), the web events ev and the whole store after.',
      sources: ['src/app/lib/tasks.ts', 'src/app/lib/task-invitations.ts', 'src/app/lib/tasks-sync.ts', 'src/app/lib/day-core.ts'],
      me: ME,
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

/** The clock stands still: the messages' stamps. */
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
  if (steps.length < 50) problems.push('day-task-messages: fewer steps than written');
  if (!steps.some((s) => s.q === 'removal' && s.r.includes('"way":"decline"') && s.r.includes('"name":"Ich"'))) problems.push('day-task-messages: a leave no longer goes as my named entry');
  if (!steps.some((s) => s.q === 'removal' && s.r.includes('"way":"revoke"') && s.r.includes('vvvv3333vvvv3333vvvv3333'))) problems.push('day-task-messages: the viewers no longer hear of a deletion');
  if (steps.some((s) => (s.q === 'removal' || s.q === 'listRevoke') && /"recipients":\[[^\]]*me0me0me0me0me0me0me0me0/.test(s.r))) problems.push('day-task-messages: a message goes to myself');
  return problems;
}
