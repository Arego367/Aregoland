import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { taskDeadlinePassed } from '@/app/lib/tasks';
import { renderReminderText } from '@/app/lib/reminder-text';
import type { Task } from '@/app/types';
import { previewTaskReminders } from '@/app/lib/reminder-scheduler';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5267w (card 5 5.36, 0.1.119): „Muss bis zu einer Uhrzeit erledigt sein" —
 * when the due day + „Bis" passed undone, the creator's card says „Nicht bis
 * {Uhrzeit} erledigt" and the creator gets one notice at that time; nothing
 * ends by itself, a series gets the notice only. Example tasks only: the
 * planner is asked what it would put, nothing is scheduled or saved.
 */
export default scenarioOf({
  id: 'calendar.task-deadline',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const base = { id: 'tm-bis', title: 'Testlauf: Bis', status: 'open', createdAt: '2026-11-01T08:00:00.000Z', dueTime: '18:00' } as Task;
    await ctx.step('line', async () => {
      const at = new Date(2026, 10, 4, 18, 1);
      if (!taskDeadlinePassed({ ...base, dueDate: '2026-11-04' }, at)) throw new Error('18:01 on its day: no line');
      if (taskDeadlinePassed({ ...base, dueDate: '2026-11-04' }, new Date(2026, 10, 4, 17, 59))) throw new Error('17:59: a line already');
      if (taskDeadlinePassed({ ...base, dueDate: '2026-11-04', status: 'done' }, at)) throw new Error('done: still a line');
      if (taskDeadlinePassed({ ...base, dueDate: '2026-11-04', recurrence: 'FREQ=DAILY' }, at)) throw new Error('a series got the line');
      if (taskDeadlinePassed({ ...base, dueDate: '2026-11-04', status: 'snoozed', snoozedUntil: '2026-11-05' }, at)) throw new Error('moved to the next day: still a line');
    });
    await ctx.step('notice', async () => {
      const tomorrow = new Date(Date.now() + 86_400_000);
      const day = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
      const put = await previewTaskReminders([{ ...base, dueDate: day }]);
      const due = put.filter((p) => p.eventId.endsWith(':due'));
      if (due.length !== 1 || due[0].eventId !== `task-rem:tm-bis:${day}:due`) throw new Error(`notices ${JSON.stringify(due.map((p) => p.eventId))}`);
      const want = new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), 18, 0).getTime();
      if (due[0].fireAt !== want) throw new Error(`fires at ${new Date(due[0].fireAt).toISOString()}`);
      const text = renderReminderText(due[0].msg).title;
      if (!text.includes('Testlauf: Bis') || !text.includes('18:00')) throw new Error(`text „${text}“`);
      const none = await previewTaskReminders([{ ...base, dueDate: day, status: 'done' }]);
      if (none.some((p) => p.eventId.endsWith(':due'))) throw new Error('a done task still notices');
    });
    await ctx.step('names', async () => {
      const keys = ['day.taskDeadlineMissed', 'day.reminderText.taskDueTitle', 'day.editorDueTimeSwitch', 'day.editorDueTimeField'];
      const missing = keys.filter((k) => i18n.t(k) === k);
      if (missing.length) throw new Error(`texts missing: ${missing.join()}`);
    });
  },
});
