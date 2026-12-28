import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { askInTaskSession, dayTaskRows, taskWaitingOn } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4477rk (card 5 5.37, 5.50, 5.57, 5.59): what the cards „Aufgaben" and
 * „Listen" of the view „Tag" list — one question of the core for the web and
 * the native app. The selection of a day, the order, a task held back by its
 * trigger with what it waits for, my own state on a shared task, a list's
 * entries. Example tasks only; nothing is stored.
 */
export default scenarioOf({
  id: 'calendar.day-rows',
  texts: {
    title: 'Aufgaben des Tages in Alltag',
    steps: {
      day: 'Nur die Aufgaben dieses Tages',
      order: 'Wichtigste zuerst, Erledigte am Ende',
      held: 'Gesperrte sagt, worauf sie wartet',
      own: 'Bei geteilten zählt der eigene Stand',
      card: 'Karte sagt Uhrzeit, Zähler und wer absagte',
      list: 'Liste zeigt alle ihre Einträge',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const DAY = '2026-11-10';
    const NEXT = '2026-11-11';
    const [ME, OTHER] = ['tm-rows-me', 'tm-rows-other'];
    const noon = (day: string) => new Date(`${day}T12:00:00`).toISOString();
    const make = (id: string, more: Record<string, unknown> = {}): Task => ({
      id, title: `Testlauf ${id}`, status: 'open', createdAt: noon('2026-11-01'), updatedAt: noon('2026-11-01'), ...more,
    } as unknown as Task);
    const rows = (allTasks: Task[], day = DAY, listId?: string) =>
      dayTaskRows({ allTasks, day, today: DAY, myDeviceId: ME, own: new Set([ME]), listId });
    const ids = (r: Array<{ item: Task }>) => r.map((x) => x.item.id).join();
    await ctx.step('day', async () => {
      const all = [
        make('late', { dueDate: '2026-11-08' }), make('free'), make('next', { dueDate: NEXT }),
        make('done', { status: 'done', dueDate: '2026-11-02', completedAt: noon(DAY) }),
        make('before', { status: 'done', dueDate: DAY, completedAt: noon('2026-11-09') }),
        make('put-off', { status: 'snoozed', snoozedUntil: DAY }), make('sleeps', { status: 'snoozed', snoozedUntil: NEXT }),
        make('series', { dueDate: '2026-11-03', recurrence: 'FREQ=WEEKLY;BYDAY=TU' }),
        make('sub', { parentTaskId: 'free' }), make('listed', { listId: 'tm-rows-list' }),
      ];
      const today = rows(all).map((x) => x.item.id).sort().join();
      if (today !== `done,free,late,put-off,series@${DAY}`) throw new Error(`today lists ${today}`);
      if (ids(rows(all, NEXT)) !== 'next') throw new Error(`tomorrow lists ${ids(rows(all, NEXT))}`);
    });
    await ctx.step('order', async () => {
      const all = [
        make('done', { status: 'done', priority: 10, completedAt: noon(DAY) }),
        make('low', { priority: 2 }), make('plain'), make('high', { priority: 9 }), make('plain-2'),
      ];
      const got = rows(all);
      if (ids(got) !== 'high,plain,plain-2,low,done') throw new Error(`the order is ${ids(got)}`);
      if (got.map((x) => x.finished).join() !== 'false,false,false,false,true') throw new Error('finished ones are marked wrong');
    });
    await ctx.step('held', async () => {
      const source = make('source', { dueDate: DAY, recurrence: 'FREQ=DAILY', completedDates: { '2026-11-09': 1 } });
      const held = make('held', { dependsOn: [{ sourceTaskId: 'source', threshold: 3 }] });
      const all = [source, held];
      if (rows(all).find((x) => x.item.id === 'held')?.visible !== false) throw new Error('the held-back task counts as open');
      const waits = taskWaitingOn(held, all, DAY, []);
      if (waits.length !== 1 || waits[0].k !== 'times' || waits[0].count !== 2 || waits[0].title !== source.title) throw new Error(`it waits for ${JSON.stringify(waits)}`);
      const free = [{ ...source, completedDates: { '2026-11-07': 1, '2026-11-08': 1, '2026-11-09': 1 } } as Task, held];
      if (rows(free).find((x) => x.item.id === 'held')?.visible !== true) throw new Error('the lifted trigger still holds it back');
      if (taskWaitingOn(held, free, DAY, []).length !== 0) throw new Error('a free task still names what it waits for');
    });
    await ctx.step('own', async () => {
      const member = (id: string, status: string) => ({ deviceId: id, name: id, status, updatedAt: noon(DAY) });
      const mine = make('mine', { invitedBy: OTHER, invitedMembers: [member(ME, 'done'), member(OTHER, 'open')], completedAt: noon(DAY), status: 'done' });
      const set = make('set', { invitedBy: ME, invitedMembers: [member(OTHER, 'open')] });
      const got = new Map(rows([mine, set]).map((x) => [x.item.id, x] as const));
      if (got.get('mine')?.status !== 'done' || got.get('mine')?.takesPart !== true) throw new Error(`my own part reads ${JSON.stringify(got.get('mine')?.status)}`);
      if (got.get('set')?.status !== 'open' || got.get('set')?.takesPart !== false) throw new Error('a task I only set reads as mine');
    });
    // 4477qx: what a task's card says, as the native app asks it.
    await ctx.step('card', async () => {
      type Facts = { series: boolean; count: number; locked: boolean; onlySet: boolean; shared: boolean; acts: boolean; pending: boolean; isNew: boolean; turn: { up: string; next: string } | null; late: boolean; stamp?: string; calledOffBy: { id: string; name?: string } | null; subs: Task[]; subsDone: number };
      const facts = (item: Task, allTasks: Task[], now = `${DAY}T18:00`) =>
        askInTaskSession<Facts>('tasks', 'cardFacts', { item, allTasks, day: DAY, today: DAY, localToday: DAY, now, events: [], myDeviceId: ME, own: [ME] });
      const late = make('late-one', { dueDate: DAY, dueTime: '17:30' });
      if (!facts(late, [late]).late || facts(late, [late], `${DAY}T17:29`).late) throw new Error('„Bis" is not read by the clock');
      const habit = make('habit', { dueDate: DAY, recurrence: 'FREQ=DAILY', allowMultiTap: true, completedDates: { [DAY]: 2 } });
      const shown = rows([habit])[0]?.item;
      const h = shown && facts(shown, [habit]);
      if (!h?.series || h.count !== 2) throw new Error(`the counted habit reads ${JSON.stringify(h)}`);
      const members = [ME, OTHER].map((id) => ({ deviceId: id, name: id, status: 'open', updatedAt: noon(DAY) }));
      const off = make('off', { invitedBy: OTHER, invitedMembers: members, cancelledAt: noon(DAY), cancelMarks: { '*': { at: noon(DAY), by: OTHER, name: 'Testperson' } } });
      const o = facts(off, [off]);
      if (o.calledOffBy?.id !== OTHER || o.stamp !== noon(DAY) || !o.locked) throw new Error(`called off by another reads ${JSON.stringify(o)}`);
      const report = make('report', { invitedBy: OTHER, requiresApproval: true, invitedMembers: [{ ...members[0], pendingApproval: { reportedAt: noon(DAY) } }] });
      if (!facts(report, [report]).pending) throw new Error('my waiting report is not named');
      // 4477qy: whose buttons stand on the card.
      const set = make('set', { invitedBy: ME, invitedMembers: [members[1]] });
      const look = make('look', { invitedBy: OTHER, invitedMembers: members, viewer: true });
      if (!facts(late, [late]).acts || facts(late, [late]).shared) throw new Error('an own task has no buttons');
      if (!facts(off, [off]).acts || !facts(off, [off]).shared) throw new Error('a shared task reads as unshared');
      if (facts(set, [set]).acts || facts(look, [look]).acts) throw new Error('buttons on a task that is not mine to act on');
      const parent = make('parent');
      const p = facts(parent, [parent, make('s1', { parentTaskId: 'parent' }), make('s2', { parentTaskId: 'parent', status: 'done' })]);
      if (p.subs.map((s) => s.id).join() !== 's1' || p.subsDone !== 1) throw new Error(`the sub-tasks read ${JSON.stringify(p)}`);
    });
    await ctx.step('list', async () => {
      const LIST = 'tm-rows-list';
      const all = [
        make('a', { listId: LIST, dueDate: '2026-12-24' }), make('elsewhere'),
        make('b', { listId: LIST, status: 'done', completedAt: noon('2026-11-01') }), make('c', { listId: LIST, priority: 9 }),
      ];
      if (ids(rows(all, DAY, LIST)) !== 'a,b,c') throw new Error(`the list holds ${ids(rows(all, DAY, LIST))}`);
      // 4477rl: the whole list in one answer, as the native app asks it — done sub-entries stay, a shared entry shows my own state.
      type Entry = { item: Task; state: string; until?: string; onlySet: boolean; members: Array<{ id: string; status: string }> };
      const listRows = (allTasks: Task[]) =>
        askInTaskSession<Array<{ entry: Entry; subs: Entry[] }>>('tasks', 'listRows', { allTasks, listId: LIST, day: DAY, today: DAY, localToday: DAY, now: `${DAY}T18:00`, events: [], myDeviceId: ME, own: [ME] });
      const member = (id: string, status: string) => ({ deviceId: id, name: id, status, updatedAt: noon(DAY) });
      const got = listRows([
        ...all, make('a1', { parentTaskId: 'a' }), make('a2', { parentTaskId: 'a', status: 'done' }),
        make('mine', { listId: LIST, status: 'done', invitedBy: OTHER, invitedMembers: [member(ME, 'open'), member(OTHER, 'done')] }),
        make('set', { listId: LIST, status: 'done', invitedBy: ME, invitedMembers: [member(OTHER, 'open')] }),
        make('later', { listId: LIST, status: 'snoozed', snoozedUntil: '2026-12-01' }),
      ]);
      const said = got.map((r) => `${r.entry.item.id}:${r.entry.state}`).join();
      if (said !== 'a:open,b:done,c:open,mine:open,set:open,later:snoozed') throw new Error(`the rows say ${said}`);
      if (got[0].subs.map((x) => `${x.item.id}:${x.state}`).join() !== 'a1:open,a2:done') throw new Error('the sub-entries are wrong');
      if (got[3].entry.members.map((m) => m.status).join() !== 'open,done' || !got[4].entry.onlySet) throw new Error('the members are wrong');
      if (got[5].entry.until !== '2026-12-01' || got[0].entry.until) throw new Error('the put-off day is wrong');
    });
  },
});
