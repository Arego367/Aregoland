import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { addTask, answerTask, dayTaskRows, loadTasks, removeTask, taskDoneBy, updateTask } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';
import { handleTaskStatusUpdate, pendingItemKey, type PendingTaskItem } from '@/app/lib/task-invitations';
import { NO_NAME } from '@/app/lib/shareable-name';

/**
 * 6659l (card 5 5.39, 5.41, 5.50): who did a group task is named to the others,
 * and with „Eine Person reicht" the first done finishes it for everybody — of
 * a series that day alone — until somebody opens it again for everybody.
 * Three made-up people, own test records only, nothing is sent.
 */
export default scenarioOf({
  id: 'calendar.task-one-enough',
  texts: {
    title: 'Gruppen-Aufgabe: Eine Person reicht',
    steps: {
      note: 'Die Karte nennt, wer von den anderen erledigt hat, bei einer Serie nur an diesem Tag',
      enough: 'Reicht eine Person, ist die Aufgabe für alle erledigt, von einer Serie nur dieser Tag',
      reopen: 'Wieder öffnen öffnet sie für alle, ein verspätetes „erledigt“ ändert nichts',
      confirm: 'Muss ich bestätigen, zählt erst die bestätigte Erledigung',
      queue: 'Zwei offline erledigte Tage warten beide auf den Versand',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const ME = 'tm-one-me';
    const P = 'tm-one-partner';
    const Q = 'tm-one-third';
    const [D1, D2, D3] = ['2026-11-04', '2026-11-05', '2026-11-06'];
    const T0 = '2026-11-01T08:00:00.000Z';
    const own = new Set([ME]);
    const made: string[] = [];
    const people = (...ids: string[]) => ids.map((deviceId) => ({ deviceId, name: NO_NAME, status: 'open' as const, updatedAt: T0 }));
    const make = (title: string, more: Partial<Task>): string => {
      const id = addTask({ title: `Testlauf: ${title}`, groupId: 'tm-one-group', invitedBy: P, invitedMembers: people(P, ME, Q), ...more } as Omit<Task, 'id' | 'createdAt' | 'status' | 'updatedAt'>).id;
      made.push(id);
      return id;
    };
    const series = { dueDate: D1, recurrence: 'FREQ=DAILY' };
    const stored = (id: string) => {
      const task = loadTasks().find((x) => x.id === id);
      if (!task) throw new Error('the task is gone');
      return task;
    };
    const days = (id: string) => [D1, D2, D3].map((day) => {
      const row = dayTaskRows({ allTasks: loadTasks(), day, today: D1, myDeviceId: ME, own }).find((r) => r.item.id === `${id}@${day}`);
      return row ? row.status : 'missing';
    }).join();
    const marks = (id: string) => (stored(id).invitedMembers ?? []).map((m) => m.status).join();
    const note = (id: string, date?: string) => taskDoneBy(stored(id), date, { deviceId: ME, own }).map((m) => m.id).join();
    const answer = (what: Parameters<typeof answerTask>[0], id: string, member?: string) => answerTask(what, id, { deviceId: ME, name: NO_NAME, own: [ME] }, undefined, undefined, member);
    /** What `from` says over its line, stamped `at`. */
    const said = (id: string, from: string, at: string, more: object = {}) => {
      const msg = { _t: 'task_status_update', taskId: id, deviceId: from, name: '', status: 'done', updatedAt: at, ...more };
      return handleTaskStatusUpdate(msg as unknown as Parameters<typeof handleTaskStatusUpdate>[0], from);
    };
    const at = (hour: number) => `${D1}T${String(hour).padStart(2, '0')}:00:00.000Z`;
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const expect = (what: string, is: string | undefined, should: string) => { if (is !== should) throw new Error(`${what}: ${is} instead of ${should}`); };
    try {
      await ctx.step('note', async () => {
        const one = make('mit Hinweis', {});
        expect('nobody yet', note(one), '');
        said(one, Q, at(12));
        said(one, P, at(13));
        expect('who did it, the first one first', note(one), `${Q},${P}`);
        expect('mine', stored(one).status, 'open');
        answer('tick', one);
        expect('never I myself', note(one), `${Q},${P}`);
        const each = make('Serie mit Hinweis', series);
        said(each, Q, at(12), { date: D1 });
        expect('the note of the day', note(each, D1), Q);
        expect('the note of the next day', note(each, D2), '');
        expect('my days', days(each), 'open,open,open');
        const alone = make('ohne Gruppe', { groupId: undefined });
        said(alone, Q, at(12));
        expect('outside a group', note(alone), '');
      });
      await ctx.step('enough', async () => {
        const one = make('eine reicht', { oneEnough: true });
        said(one, Q, at(12));
        expect('for me', stored(one).status, 'done');
        expect('when', stored(one).completedAt, at(12));
        expect('the note', note(one), Q);
        const each = make('Serie, eine reicht', { ...series, oneEnough: true });
        said(each, Q, at(12), { date: D1 });
        expect('the days for me', days(each), 'done,open,open');
        expect('the note of the day', note(each, D1), Q);
        const turns = make('abwechselnd', { ...series, oneEnough: true, turns: { order: [ME, P, Q] } });
        said(turns, Q, at(12), { date: D1 });
        expect('in turns it has no effect', days(turns).split(',')[0], 'open');
      });
      await ctx.step('reopen', async () => {
        const one = make('wieder öffnen', { oneEnough: true });
        said(one, Q, at(12));
        said(one, P, at(13));
        const back = answer('reopen', one);
        const packet = back.send[0];
        expect('opened', `${back.state} ${stored(one).status} ${marks(one)}`, 'open open open,open,open');
        if (packet?.way !== 'status' || packet.msg.everyone !== true || packet.msg.status !== 'open' || [...packet.to].sort().join() !== [P, Q].sort().join()) throw new Error(`the packet says ${JSON.stringify(packet)}`);
        said(one, Q, at(14));
        expect('a done from before, come late', stored(one).status, 'open');
        said(one, Q, later(1));
        expect('done anew', `${stored(one).status} ${note(one)}`, `done ${Q}`);
        said(one, P, later(2), { status: 'open', everyone: true });
        expect('opened by another', `${stored(one).status} ${marks(one)}`, 'open open,open,open');
        const each = make('Serie, wieder öffnen', { ...series, oneEnough: true });
        said(each, Q, at(12), { date: D1 });
        said(each, Q, at(12), { date: D2 });
        answer('reopen', `${each}@${D1}`);
        expect('one day opened', days(each), 'open,done,open');
      });
      await ctx.step('confirm', async () => {
        const pendingApproval = { reportedAt: T0 };
        const id = make('bestätigen', { oneEnough: true, requiresApproval: true, invitedBy: ME, invitedMembers: people(ME, P, Q).map((m) => (m.deviceId === P ? { ...m, pendingApproval } : m)) });
        expect('only reported', `${stored(id).status} ${note(id)}`, 'open ');
        expect('confirmed', answer('approve', id, P).state, 'approved');
        expect('after it', `${stored(id).status} ${note(id)}`, `done ${P}`);
        const each = make('Serie bestätigen', { ...series, oneEnough: true, requiresApproval: true, invitedBy: ME, invitedMembers: people(ME, P, Q).map((m) => (m.deviceId === P ? { ...m, pendingApprovals: { [D1]: pendingApproval } } : m)) });
        expect('a day only reported', `${days(each)} ${note(each, D1)}`, 'open,open,open ');
        answer('approve', `${each}@${D1}`, P);
        expect('the day confirmed', `${days(each)} ${note(each, D1)}`, `done,open,open ${P}`);
      });
      await ctx.step('queue', async () => {
        // Two days done offline: the second must not take the first out of the queue.
        const key = (date: string) => pendingItemKey({ kind: 'task_status_update', taskId: 'tm-one-task', msg: { _t: 'task_status_update', taskId: 'tm-one-task', date } } as unknown as PendingTaskItem);
        if (key(D1) === key(D2)) throw new Error('two days of a series wait under one key');
      });
    } finally {
      // Nobody of these people exists: the tasks go without a word to them.
      for (const id of made) {
        updateTask(id, { invitedMembers: undefined, invitedBy: undefined });
        removeTask(id);
      }
    }
  },
});
