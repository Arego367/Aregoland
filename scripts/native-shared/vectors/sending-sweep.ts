/**
 * The sending ledger's sweep at start (4454ac, card 0 part `delivery`, card
 * 0.89 R6): written by the web's own `sending-sweep.ts` —
 *
 *   * a world where every source the sweep reads holds something: my and a
 *     contact's messages in a history, an appointment, an answered
 *     invitation, a withdrawal's Nachklang, a withdrawal order of each kind
 *     still waiting (appointment, task, list) and one of another kind, a task
 *     and a list, a moment, one object of each Kreis area in a group, a
 *     budget config and entry, and an entry waiting in a Kreis queue;
 *   * a ledger with a record for every id form those stand for — and one for
 *     each form whose object is gone — some of them reached by every target,
 *     some not, some done;
 *   * the sweep: what it returns, which records stay, which are folded to done.
 *
 * Also how many entries each source yielded (a seed that does not load would
 * otherwise go unseen), and what stands as the other cards answer it — the
 * ids the platform hands the core with the question (`stands`). Since 4454ac which ids count as shown is the core's;
 * the committed file is the web's behaviour from before
 * (`core/tests/vectors_sending_sweep.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const ME = 'AL-ME-0001';
const P2 = 'AL-PEER-0002';
const P3 = 'AL-PEER-0003';
const ROOM = `${ME}:${P2}`;
const T0 = FIXED_NOW;
const U = new Date(T0 - 3_600_000).toISOString();
const j = JSON.stringify;

const AREAS: Record<string, (id: string) => Record<string, unknown>> = {
  aregoland_pinboard: (id) => ({ id, groupId: 'g1', authorDeviceId: 'a1', authorName: 'Anna', text: 'T', order: 1, createdAt: U, updatedAt: U }),
  aregoland_bring_lists: (id) => ({ id, groupId: 'g1', title: 'L', titleUpdatedAt: U, items: [], createdBy: 'a1', createdAt: U }),
  aregoland_food_offers: (id) => ({ id, groupId: 'g1', title: 'E', day: '2026-10-25', contentUpdatedAt: U, cookUpdatedAt: U, eaters: [], createdBy: 'a1', createdByName: 'Anna', createdAt: U }),
  aregoland_polls: (id) => ({ id, groupId: 'g1', question: 'F', options: [{ id: 'o1', label: 'Ja' }, { id: 'o2', label: 'Nein' }], multi: false, votes: [], createdBy: 'a1', createdAt: U, updatedAt: U }),
  aregoland_group_timetable: (id) => ({ id, groupId: 'g1', name: 'P', nameUpdatedAt: U, source: 'own', alternating: false, settingsUpdatedAt: U, slots: [], lessons: [], createdBy: 'a1', createdAt: U }),
  aregoland_cost_expenses: (id) => ({ id, groupId: 'g1', note: 'N', amountCents: 3000, payerDeviceId: 'a1', payerName: 'Anna', participants: [], splitMode: 'equal', createdBy: 'a1', createdAt: U, updatedAt: U }),
};

export async function build() {
  const env = installEnv('sending-sweep-vectors-4454');
  const g = globalThis as Record<string, any>;
  const RealDate = Date;
  const clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  try {
    g.Date = ClockDate;
    // The stores announce their changes; nobody listens here.
    const win = (g.window ??= {}) as Record<string, unknown>;
    if (typeof win.dispatchEvent !== 'function') win.dispatchEvent = () => true;
    if (typeof win.addEventListener !== 'function') win.addEventListener = () => {};
    if (typeof win.removeEventListener !== 'function') win.removeEventListener = () => {};
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Ich' }));
    localStorage.setItem('aregoland_chats', j([{ id: 'g1', name: 'G', isGroup: true, members: [], updatedAt: U }, { id: ROOM, name: 'P', isGroup: false }]));
    for (const [k, mk] of Object.entries(AREAS)) localStorage.setItem(k, j([mk(`${k.slice(10)}-1`)]));
    localStorage.setItem('aregoland_moments', j([{ id: 'mo1', authorDeviceId: ME, authorName: 'Ich', text: 'M', createdAt: U, updatedAt: U, audience: { mode: 'all' } }]));

    const chats = await import('../../../src/app/lib/chats');
    const ev = await import('../../../src/app/lib/calendar-events-store');
    const inv = await import('../../../src/app/lib/calendar-invitations');
    const echo = await import('../../../src/app/lib/withdrawal-echo');
    const tasks = await import('../../../src/app/lib/tasks');
    const q = await import('../../../src/app/lib/delivery-queue');
    const budget = await import('../../../src/app/lib/group-budget');
    const poll = await import('../../../src/app/lib/poll');
    const moments = await import('../../../src/app/lib/moments');
    const crq = await import('../../../src/app/lib/circle-receipt-queues');
    const l = await import('../../../src/app/lib/sending-ledger');
    const sweep = await import('../../../src/app/lib/sending-sweep');
    const pin = await import('../../../src/app/lib/pinboard');
    const bring = await import('../../../src/app/lib/bring-list');
    const food = await import('../../../src/app/lib/food-offers');
    const tt = await import('../../../src/app/lib/group-timetable');
    const cost = await import('../../../src/app/lib/cost-split');

    chats.saveHistory(ROOM, [
      { id: 'm1', text: 'a', sender: 'me', timestamp: U },
      { id: 'm2', text: 'b', sender: 'me', timestamp: U },
      { id: 'm3', text: 'c', sender: 'them', timestamp: U },
    ] as never);
    ev.saveCalendarEvents([{ id: 'e1', title: 'Termin', date: '2026-10-25', startTime: '10:00', endTime: '11:00', createdAt: U } as never]);
    inv.addInvitation({ eventId: 'e9', title: 'Fest', date: '2026-10-26', startTime: '10:00', duration: 60, organizerDeviceId: P2, organizerName: 'P' } as never);
    echo.noteWithdrawalEcho({ object: 'event', id: 'e5', title: 'Weg', at: T0 - 1000 } as never);
    q.enqueueOrder('calendar', 'calendar-revoke', P2, 'ob-r1', { kind: 'invite_cancel', eventId: 'e6' }, 0);
    q.enqueueOrder('task', 'task-revoke', P2, 'ob-r2', { kind: 'task_invite_revoke', taskId: 't6' }, 0);
    q.enqueueOrder('task', 'task-list-revoke', P2, 'ob-r3', { kind: 'task_list_invite_revoke', listId: 'l6' }, 0);
    q.enqueueOrder('task', 'task', P2, 'ob-r4', { kind: 'task_invite', taskId: 't7' }, 0);
    q.enqueueOrder('calendar', 'calendar-revoke', P2, 'ob-r5', { kind: 'invite_cancel', eventId: 42 }, 0);
    tasks.saveTasks([{ id: 't1', title: 'Aufgabe', createdAt: U, updatedAt: U, completed: false } as never]);
    // A fixed id for the list: the store draws one at random.
    const realUuid = crypto.randomUUID.bind(crypto);
    (crypto as { randomUUID: () => string }).randomUUID = () => 'l1-0000-4000-8000-000000000001';
    const list = tasks.addTaskList({ name: 'Liste', members: [] } as never);
    (crypto as { randomUUID: () => string }).randomUUID = realUuid;
    budget.setBudgetConfig({ groupId: 'g1', memberDeviceId: P3, memberName: 'Kind', mode: 'monthly', amountCents: 1000 } as never);
    poll.addPollPending(`${ME}:${P3}`, AREAS.aregoland_polls('pp1') as never, 'ob-pp1');
    void moments;

    const cfgs = budget.listAllBudgetConfigs();
    const budgetKeys = [
      ...cfgs.map((c) => budget.budgetSendingKey({ kind: 'config', item: c })),
      ...cfgs.flatMap((c) => budget.loadBudgetLedger(c.groupId, c.memberDeviceId).map((e) => budget.budgetSendingKey({ kind: 'entry', item: e }))),
    ];
    const pending = crq.readCirclePending().map((e) => e.key);
    const sources = {
      historyMine: chats.listHistoryRoomIds().flatMap((r) => chats.loadHistory(r).filter((m) => m.sender === 'me')).length,
      events: ev.loadCalendarEvents().length,
      invitations: inv.loadInvitations().length,
      echoes: echo.loadWithdrawalEchoes().length,
      taskOrders: q.loadOrdersOfFamily('task').length,
      calendarOrders: q.loadOrdersOfFamily('calendar').length,
      tasks: tasks.loadTasks().length,
      lists: tasks.loadTaskLists().length,
      moments: moments.loadMoments().length,
      groups: chats.loadPersistedChats().filter((c) => c.isGroup).length,
      areas: [pin.loadPinboardEntries('g1'), bring.loadBringLists('g1'), food.loadFoodOffers('g1'), poll.loadPolls('g1'), tt.loadTimetablePlans('g1'), cost.loadExpenses('g1')].map((x) => x.length),
      budgetKeys: budgetKeys.length,
      pending: pending.length,
    };

    // Every id form, for a thing that stands and for one that is gone.
    const listId = list.id;
    const ids = [
      'chat:m1', 'chat:m2', 'chat:m3', 'chat:gone',
      'invite:e1', l.firstInvitationSending('e1'), l.withdrawalSending('event', 'e1'), 'invite:gone',
      'answer:e9', 'answer:gone',
      l.withdrawalSending('event', 'e5'), l.withdrawalSending('event', 'e6'), l.withdrawalSending('task', 't6'), l.withdrawalSending('task-list', 'l6'),
      l.withdrawalSending('task', 't7'), l.withdrawalSending('event', '42'), l.withdrawalSending('event', 'gone'),
      l.withdrawalSending('task', 't1'), l.taskInvitationSending('task', 't1'), l.firstTaskInvitationSending('task', 't1'), l.taskStatusSending('t1'),
      l.taskStatusSending('gone'), l.taskInvitationSending('task', 'gone'),
      l.withdrawalSending('task-list', listId), l.taskInvitationSending('task-list', listId), l.firstTaskInvitationSending('task-list', listId),
      `${l.listItemStatusPrefix(listId)}i1`, `${l.listItemStatusPrefix(listId)}i2`, `${l.listItemStatusPrefix('gone')}i1`,
      l.taskStatusSending(listId),
      l.circleSending('moment', 'mo1'), l.circleSending('moment', 'gone'),
      l.circleSending('pinboard', 'pinboard-1'), l.circleSending('bring', 'bring_lists-1'), l.circleSending('food', 'food_offers-1'),
      l.circleSending('poll', 'polls-1'), l.circleSending('timetable', 'group_timetable-1'), l.circleSending('cost', 'cost_expenses-1'),
      l.circleSending('poll', 'gone'), l.circleSending('pinboard', 'polls-1'),
      ...budgetKeys.map((k) => l.circleSending('budget', k)), l.circleSending('budget', 'gone'),
      ...pending, 'circle:poll:pp-gone',
    ];
    for (const id of ids) l.noteSendingParked(id, P2, `r-${id}`);
    // Reached by every target, by some, or a record already done.
    for (const id of ['chat:m1', 'chat:gone', 'invite:e1']) l.noteSendingReached(id, P2, `r-${id}`);
    l.noteSendingParked('chat:m2', P3, 'r-chat:m2');
    l.noteSendingReached('chat:m2', P2, 'r-chat:m2');
    l.flushSendingLedger();
    const stands = {
      mine: chats.listHistoryRoomIds().flatMap((r) => chats.loadHistory(r).filter((m) => m.sender === 'me').map((m) => m.id)),
      events: ev.loadCalendarEvents().map((e) => e.id),
      echoes: echo.loadWithdrawalEchoes().map((e) => [e.object, e.id]),
      orders: (['calendar', 'task'] as const).flatMap((family) => q.loadOrdersOfFamily(family).map((o) => ({ family, order: j(o.order ?? null) }))),
      tasks: tasks.loadTasks().map((t) => t.id),
      lists: tasks.loadTaskLists().map((x) => x.id),
      answers: inv.loadInvitations().map((i) => i.eventId),
      moments: moments.loadMoments().map((m) => m.id),
      areas: [
        ...pin.loadPinboardEntries('g1').map((x) => ['pinboard', x.id]), ...bring.loadBringLists('g1').map((x) => ['bring', x.id]),
        ...food.loadFoodOffers('g1').map((x) => ['food', x.id]), ...poll.loadPolls('g1').map((x) => ['poll', x.id]),
        ...tt.loadTimetablePlans('g1').map((x) => ['timetable', x.id]), ...cost.loadExpenses('g1').map((x) => ['cost', x.id]),
      ],
      budget: budgetKeys,
      pending,
    };
    const before = [...l.readSendingLedger().values()].map((r) => r.id).sort();
    const result = sweep.sweepSendingLedgerAtStart();
    l.flushSendingLedger();
    const after = [...l.readSendingLedger().values()].map((r) => ({ id: r.id, done: r.done === true })).sort((a, b) => (a.id < b.id ? -1 : 1));
    return { about: 'the sending ledger sweep at start (4454ac, card 0 part `delivery`): every id form, standing and gone', sources, stands, ids, before, result, after };
  } finally {
    g.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  for (const [k, n] of Object.entries(doc.sources)) {
    if ((Array.isArray(n) ? n.some((x) => x === 0) : n === 0)) bad.push(`sending-sweep: the source ${k} yielded nothing — its seed did not load`);
  }
  if (doc.result.removed === 0 || doc.result.folded === 0) bad.push('sending-sweep: nothing was removed or folded');
  return bad;
}
