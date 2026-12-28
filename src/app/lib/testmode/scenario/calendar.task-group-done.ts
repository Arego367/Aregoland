import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { addTask, changeTask, dayTaskRows, expandTaskOccurrences, loadTasks, removeTask, updateTask, doneTaskDeletable } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';
import { askDay } from '@/app/lib/day-core';
import { handleTaskInviteDecline, handleTaskStatusUpdate } from '@/app/lib/task-invitations';
import { NO_NAME } from '@/app/lib/shareable-name';

/**
 * 6659 (card 5 5.41, card 0 0.1.119): a group task somebody has done stays for
 * the others, and a series keeps its later days — after the tick itself, after
 * a finished one-off became a series, and in what „Erledigt" lets be deleted.
 * Its own test records only, nothing is sent.
 */
export default scenarioOf({
  id: 'calendar.task-group-done',
  texts: {
    title: 'Gruppen-Aufgabe erledigt',
    steps: {
      others: 'Hakt einer ab, bleibt sie für mich offen, eine Serie an jedem Tag',
      later: 'Haben alle einen Tag erledigt, bleiben die nächsten Tage offen',
      turned: 'Wird eine erledigte Aufgabe zur Serie, sind die nächsten Tage offen',
      trash: 'Unter „Erledigt“ lässt sich keine eigene laufende Serie löschen, und „Alle“ nimmt nichts, was andere noch offen haben',
      leave: 'Löscht ein Mitglied eine Serie, geht sie nur bei ihm weg',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const ME = 'tm-gdone-me';
    const P = 'tm-gdone-partner';
    const Q = 'tm-gdone-third';
    const [D1, D2, D3] = ['2026-11-04', '2026-11-05', '2026-11-06'];
    const T0 = '2026-11-01T08:00:00.000Z';
    const own = new Set([ME]);
    const made: string[] = [];
    const people = (...ids: string[]) => ids.map((deviceId) => ({ deviceId, name: NO_NAME, status: 'open' as const, updatedAt: T0 }));
    const make = (title: string, more: Partial<Task>): string => {
      const id = addTask({ title: `Testlauf: ${title}`, groupId: 'tm-gdone-group', ...more } as Omit<Task, 'id' | 'createdAt' | 'status' | 'updatedAt'>).id;
      made.push(id);
      return id;
    };
    const stored = (id: string) => {
      const task = loadTasks().find((x) => x.id === id);
      if (!task) throw new Error('the task is gone');
      return task;
    };
    /** My state on the days, as the cards read it. */
    const days = (id: string) => [D1, D2, D3].map((day) => {
      const row = dayTaskRows({ allTasks: loadTasks(), day, today: D1, myDeviceId: ME, own }).find((r) => r.item.id === `${id}@${day}`);
      return row ? row.status : 'missing';
    }).join();
    const said = (id: string, from: string, date?: string) => handleTaskStatusUpdate({
      _t: 'task_status_update', taskId: id, deviceId: from, name: '', status: 'done', updatedAt: `${D1}T12:00:00.000Z`, ...(date ? { date } : {}),
    } as unknown as Parameters<typeof handleTaskStatusUpdate>[0], from);
    const may = (id: string, date?: string) => {
      const master = stored(id);
      const item = date ? expandTaskOccurrences([master], date, date)[0] : master;
      const can = doneTaskDeletable(item, master, ME, own);
      return `${can.one ? 'trash' : '-'}/${can.all ? 'all' : '-'}`;
    };
    const expect = (what: string, is: string, should: string) => { if (is !== should) throw new Error(`${what}: ${is} instead of ${should}`); };
    try {
      await ctx.step('others', async () => {
        const one = make('einmalig', { invitedBy: P, invitedMembers: people(P, ME, Q) });
        const series = make('Serie', { dueDate: D1, recurrence: 'FREQ=DAILY', invitedBy: P, invitedMembers: people(P, ME, Q) });
        if (!said(one, Q) || !said(series, Q, D1)) throw new Error('the third one\'s „done" was refused');
        expect('my part of the one-off', stored(one).status, 'open');
        expect('my days of the series', days(series), 'open,open,open');
      });
      await ctx.step('later', async () => {
        // I only set it: a day is done once everybody did it, that day alone.
        const series = make('gestellt', { dueDate: D1, recurrence: 'FREQ=DAILY', invitedBy: ME, invitedMembers: people(P, Q) });
        said(series, Q, D1);
        expect('after one of two', days(series), 'open,open,open');
        said(series, P, D1);
        expect('after both', days(series), 'done,open,open');
      });
      await ctx.step('turned', async () => {
        const id = make('wird Serie', { dueDate: D1, invitedBy: ME, invitedMembers: people(P) });
        said(id, P);
        changeTask(id, { recurrence: 'FREQ=DAILY' }, ME, [ME]);
        expect('a done one-off made a series', days(id), 'done,open,open');
      });
      await ctx.step('trash', async () => {
        const series = make('Serie im Erledigt', { dueDate: D1, recurrence: 'FREQ=DAILY', invitedBy: ME, invitedMembers: people(P) });
        said(series, P, D1);
        expect('a done day of my series', may(series, D1), '-/-');
        const theirs = make('fremde Serie', { dueDate: D1, recurrence: 'FREQ=DAILY', invitedBy: P, invitedMembers: people(P, ME) });
        // A member's only way out of it, and it goes from them alone (6659s).
        expect('a done day of somebody else\'s series', may(theirs, D1), 'trash/-');
        const over = make('Serie zu Ende', { dueDate: D1, recurrence: 'FREQ=DAILY;COUNT=2', invitedBy: ME, invitedMembers: people(P) });
        said(over, P, D2);
        expect('the last day of a series', may(over, D2), 'trash/all');
        const open = make('noch offen', { invitedBy: ME, invitedMembers: people(P, Q) });
        said(open, P);
        expect('my task one still has open', may(open), 'trash/-');
        said(open, Q);
        expect('my task everybody did', may(open), 'trash/all');
      });
      await ctx.step('leave', async () => {
        // The member's trash is a leave, never a withdrawal …
        const theirs = make('fremde Serie verlassen', { dueDate: D1, recurrence: 'FREQ=DAILY', invitedBy: P, invitedMembers: people(P, ME, Q) });
        const plan = askDay<{ way: string; deviceId?: string }>('taskinvites', 'removal', { task: stored(theirs), me: ME, own: [ME] });
        expect('what the others hear', `${plan.way}:${plan.deviceId}`, `decline:${ME}`);
        // … and with the one who made it the leave takes that member alone.
        const mine = make('meine Serie, einer geht', { dueDate: D1, recurrence: 'FREQ=DAILY', invitedBy: ME, invitedMembers: people(ME, P, Q) });
        const left = handleTaskInviteDecline({ _t: 'task_invite_decline', taskId: mine, deviceId: P, name: '', updatedAt: `${D1}T12:00:00.000Z` } as unknown as Parameters<typeof handleTaskInviteDecline>[0], P);
        expect('the leave', String(left), 'applied');
        expect('who is left', (stored(mine).invitedMembers ?? []).map((m) => m.deviceId).join(), `${ME},${Q}`);
        expect('the days of the series', days(mine), 'open,open,open');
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
