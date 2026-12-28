import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { addTask, removeTask } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { readAllReminders } from '@/app/lib/reminder-store';
import { rescheduleAllReminders } from '@/app/lib/reminder-replan';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6427 (card 5 5.40, 5.7): a task's reminder rows in the plan — „Am
 * Fälligkeitstag" at 10:00 and „1 Tag vorher" at 08:00 each at its time; the
 * app's whole replan (the one every start runs) keeps them, and keeps the
 * reminder of a task added while it runs (6427: the start replan wiped it);
 * deleting the tasks clears their reminders. Own test tasks, removed at the end.
 */
export default scenarioOf({
  id: 'calendar.task-reminder',
  texts: {
    title: 'Erinnerung einer Aufgabe',
    steps: {
      plan: 'Beide Erinnerungen stehen zur richtigen Uhrzeit im Plan',
      replan: 'Das Neuplanen beim Start lässt sie stehen, auch die einer neuen Aufgabe',
      gone: 'Gelöschte Aufgaben erinnern nicht mehr',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    type NewTask = Omit<Task, 'id' | 'createdAt' | 'status' | 'updatedAt'>;
    const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dueDay = new Date(Date.now() + 3 * 86_400_000);
    const due = dayKey(dueDay);
    const at = (d: Date, h: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, 0).getTime();
    const planned = async (taskId: string) => (await readAllReminders()).filter((r) => r.eventId.startsWith(`task-rem:${taskId}:`));
    const waitFor = async (taskId: string, want: (n: number) => boolean) => {
      const until = Date.now() + 5_000;
      let got = await planned(taskId);
      while (!want(got.length) && Date.now() < until) { await new Promise((r) => setTimeout(r, 100)); got = await planned(taskId); }
      return got;
    };
    const ids: string[] = [];
    try {
      const first = await ctx.step('plan', async () => {
        const t = addTask({
          title: 'Testlauf: Erinnerung', dueDate: due,
          reminder: { atMinutes: 600 },
          reminders: [{ atMinutes: 600 }, { leadDays: 1, atMinutes: 480 }],
        } as NewTask);
        ids.push(t.id);
        const got = await waitFor(t.id, (n) => n >= 2);
        if (got.length !== 2) throw new Error(`${got.length} reminders planned instead of 2`);
        const onDay = got.find((r) => r.eventId === `task-rem:${t.id}:${due}`);
        const before = got.find((r) => r.eventId === `task-rem:${t.id}:${due}:r1`);
        if (!onDay || Math.abs(onDay.fireAt - at(dueDay, 10)) > 60_000) throw new Error('the due-day reminder is not at 10:00');
        const dayBefore = new Date(dueDay.getFullYear(), dueDay.getMonth(), dueDay.getDate() - 1);
        if (!before || Math.abs(before.fireAt - at(dayBefore, 8)) > 60_000) throw new Error('the day-before reminder is not at 08:00');
        return t.id;
      });
      await ctx.step('replan', async () => {
        const run = rescheduleAllReminders();
        const second = addTask({ title: 'Testlauf: Erinnerung 2', dueDate: due, reminder: { atMinutes: 600 }, reminders: [{ atMinutes: 600 }] } as NewTask);
        ids.push(second.id);
        await run;
        const a = await waitFor(first, (n) => n >= 2);
        if (a.length !== 2) throw new Error(`after the whole replan the first task has ${a.length} of 2 reminders`);
        const b = await waitFor(second.id, (n) => n >= 1);
        if (b.length !== 1) throw new Error('the task added during the replan lost its reminder');
      });
      await ctx.step('gone', async () => {
        for (const id of ids.splice(0)) {
          removeTask(id);
          const left = await waitFor(id, (n) => n === 0);
          if (left.length) throw new Error(`${left.length} reminder(s) of a deleted task stay planned`);
        }
      });
    } finally {
      for (const id of ids) removeTask(id);
    }
  },
});
