import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { addTask, expandTaskOccurrences, isMultiTapTask, loadTasks, markTaskDone, removeTask, taskTicksNeeded, unmarkTaskDone } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { previewTaskReminders } from '@/app/lib/reminder-scheduler';
import { readAllReminders } from '@/app/lib/reminder-store';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5267v (card 5 5.34/5.49, 0.1.119): „Mehrmals am Tag erledigen" with „Wie
 * oft am Tag" — a day counts as done once it was ticked that many times, on a
 * series and on a one-off task; without a count a multi-tap series is done
 * from its first tick. The series part reads example tasks only; the one-off
 * part makes one own test task „Testlauf: Mehrmals", ticks it and removes it
 * at the end (it is nobody else's, so nothing is sent to anybody).
 * `cascade` (6251av, card 5 P10): an own test task „Testlauf: Eltern" with a
 * sub-task due tomorrow and a reminder at 10:00; deleting the parent takes the
 * sub-task and its planned reminder along.
 */
export default scenarioOf({
  id: 'calendar.times-per-day',
  timeoutMs: 45_000,
  async run(ctx) {
    await whenCards();
    const day = '2026-11-04';
    const series = (count: number, extra: Partial<Task>): string =>
      expandTaskOccurrences([{
        id: 'tm-mehrmals-serie', title: 'Serie', status: 'open', createdAt: `${day}T06:00:00.000Z`,
        dueDate: '2026-11-01', recurrence: 'FREQ=DAILY', allowMultiTap: true, completedDates: { [day]: count }, ...extra,
      } as Task], day, day)[0]?.status ?? 'none';
    await ctx.step('rule', async () => {
      if (taskTicksNeeded({ allowMultiTap: true, timesPerDay: 3 }) !== 3) throw new Error('a count of 3 does not need 3 ticks');
      if (taskTicksNeeded({ allowMultiTap: false, timesPerDay: 3 }) !== 1) throw new Error('a count without the switch counts');
      if (taskTicksNeeded({ allowMultiTap: true }) !== 1) throw new Error('the switch without a count needs more than one tick');
      if (!isMultiTapTask({ id: 'x', title: 'x', status: 'open', allowMultiTap: true, timesPerDay: 2 } as Task)) throw new Error('a one-off task with a count does not count on the card');
    });
    await ctx.step('series', async () => {
      if (series(1, { timesPerDay: 2 }) !== 'open') throw new Error('1 of 2 ticks already done');
      if (series(2, { timesPerDay: 2 }) !== 'done') throw new Error('2 of 2 ticks not done');
      if (series(1, {}) !== 'done') throw new Error('a multi-tap series without a count is not done at its first tick');
    });
    let id: string | null = null;
    try {
      await ctx.step('one-off', async () => {
        id = addTask({ title: 'Testlauf: Mehrmals', allowMultiTap: true, timesPerDay: 2 } as Omit<Task, 'id' | 'createdAt' | 'status' | 'updatedAt'>).id;
        const first = markTaskDone(id);
        if (first?.status !== 'open') throw new Error(`after 1 of 2 ticks the task is ${first?.status}`);
        const second = markTaskDone(id);
        if (second?.status !== 'done') throw new Error(`after 2 of 2 ticks the task is ${second?.status}`);
        const back = unmarkTaskDone(id);
        if (back?.status !== 'open') throw new Error(`one tick back leaves it ${back?.status}`);
      });
    } finally {
      if (id) removeTask(id);
    }
    // 6251av (card 5 P10, 5.34/5.49): deleting a parent task takes its
    // sub-task along — out of the store, open or done, and its reminder out of
    // the plan. The parent goes as DayView's „Löschen" removes it (removeTask
    // of the master id).
    let parentId: string | null = null;
    let childId: string | null = null;
    try {
      await ctx.step('cascade', async () => {
        const tomorrow = new Date(Date.now() + 86_400_000);
        const due = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
        type NewTask = Omit<Task, 'id' | 'createdAt' | 'status' | 'updatedAt'>;
        parentId = addTask({ title: 'Testlauf: Eltern' } as NewTask).id;
        const child = addTask({ title: 'Testlauf: Kind', parentTaskId: parentId, dueDate: due, reminder: { atMinutes: 600 } } as NewTask);
        childId = child.id;
        if (child.parentTaskId !== parentId) throw new Error('the sub-task does not hang under its parent');
        const prefix = `task-rem:${child.id}:`;
        const planned = async () => (await readAllReminders()).filter((r) => r.eventId.startsWith(prefix)).length;
        // 6399e: 15 s, not 5 — on kind the boot after a build switch (page
        // 70 % blocked, the start's whole replan ahead in the plan line) let a
        // sub-task's plan land after 5 s; a red then names late from lost.
        const wait = async (want: (n: number) => boolean) => {
          const until = Date.now() + 15_000;
          let n = await planned();
          while (!want(n) && Date.now() < until) { await new Promise((r) => setTimeout(r, 100)); n = await planned(); }
          return n;
        };
        if (await wait((n) => n > 0) === 0) {
          const would = (await previewTaskReminders([child])).filter((r) => r.eventId.startsWith(prefix)).length;
          throw new Error(`the sub-task's reminder at 10:00 was never planned within 15 s (the planner would put ${would}: ${would ? 'lost or still queued' : 'the plan itself has none'})`);
        }
        removeTask(parentId);
        const left = loadTasks().filter((t) => t.id === parentId || t.id === childId);
        if (left.length) throw new Error(`after deleting the parent still stands: ${left.map((t) => `${t.title} (${t.status})`).join(', ')}`);
        const n = await wait((k) => k === 0);
        if (n !== 0) throw new Error(`${n} reminder(s) of the sub-task stay planned`);
        parentId = null;
        childId = null;
      });
    } finally {
      if (childId) removeTask(childId);
      if (parentId) removeTask(parentId);
    }
    await ctx.step('names', async () => {
      const keys = ['day.editorMultiDay', 'day.editorMultiDayHint', 'day.editorTimesPerDay'];
      const missing = keys.filter((k) => i18n.t(k) === k);
      if (missing.length) throw new Error(`texts missing: ${missing.join()}`);
    });
  },
});
