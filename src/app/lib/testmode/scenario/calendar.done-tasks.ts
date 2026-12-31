import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { TASKS_KEY } from '@/app/lib/tasks';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { toDateStr } from '@/app/lib/calendar-grid';
import { buildDoneTaskCalendarEvents, isDoneTaskEventId, parseDoneTaskEventId } from '@/app/lib/calendar-done-tasks-bridge';

/**
 * 4460do (card 5 5.57): done tasks stand in the calendar on the day they were
 * done — a one-off task on the local day of `completedAt` (else `updatedAt`),
 * never on its due date; a series once per ticked occurrence; sub-tasks, list
 * tasks, open tasks and a done task without any stamp not at all. The id the
 * core builds reads back in the views. Example tasks in March 2020 only: the
 * stored task list is swapped for them and put back within one synchronous
 * turn, so nothing is rendered, saved or sent in between.
 */
export default scenarioOf({
  id: 'calendar.done-tasks',
  texts: {
    title: 'Alltag: Erledigte Aufgaben am Tag der Erledigung',
    steps: {
      day: 'Eine erledigte Aufgabe steht am Tag, an dem sie erledigt wurde, nicht am Fälligkeitstag',
      series: 'Eine Serie steht einmal je abgehaktem Vorkommen',
      'left-out': 'Unter-, Listen- und offene Aufgaben und solche ohne Zeitstempel stehen nicht im Kalender',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const n = `testlauf-${newNonce()}`;
    const noon = (d: number) => new Date(2020, 2, d, 12, 0).toISOString();
    const day = (d: number) => toDateStr(new Date(2020, 2, d));
    const OLD = new Date(2020, 0, 1, 12, 0).toISOString();
    /** The bridge's answer over these tasks; the stored list comes back before anything else runs. */
    const doneOver = (tasks: Record<string, unknown>[]) => {
      const before = readLocal(TASKS_KEY);
      try {
        writeLocal(TASKS_KEY, JSON.stringify(tasks));
        return buildDoneTaskCalendarEvents(day(1), day(31));
      } finally {
        if (before === null) dropLocal(TASKS_KEY);
        else writeLocal(TASKS_KEY, before);
      }
    };
    await ctx.step('day', async () => {
      const evs = doneOver([
        { id: `${n}-a`, title: 'Steuer', status: 'done', dueDate: day(3), completedAt: noon(10), createdAt: OLD, updatedAt: OLD },
        { id: `${n}-b`, title: 'Alt', status: 'done', createdAt: OLD, updatedAt: noon(12) },
      ]);
      const a = evs.find((e) => e.id.endsWith(`:${n}-a`));
      const b = evs.find((e) => e.id.endsWith(`:${n}-b`));
      if (!a || a.date !== day(10)) throw new Error(`a done task stands on ${a?.date ?? 'no day'}, not on the day it was done (${day(10)})`);
      if (!b || b.date !== day(12)) throw new Error('without completedAt the task does not stand on its last change');
      if (a.duration !== 'allday' || a.reminder !== 'none') throw new Error('the done task is no all-day entry without reminder');
      const back = parseDoneTaskEventId(a.id);
      if (!isDoneTaskEventId(a.id) || back?.taskId !== `${n}-a` || back.date !== day(10)) throw new Error(`the id ${a.id} does not read back`);
      if (parseDoneTaskEventId(`room-task:${n}:x`) !== null) throw new Error('a foreign id was read as a done task');
    });
    await ctx.step('series', async () => {
      const evs = doneOver([
        { id: `${n}-s`, title: 'Tabletten', status: 'open', dueDate: day(1), recurrence: 'FREQ=DAILY', createdAt: OLD, updatedAt: OLD, completedDates: { [day(5)]: 1, [day(6)]: 0, [day(9)]: 2 } },
      ]);
      const days = evs.map((e) => e.date).sort().join(',');
      if (days !== `${day(5)},${day(9)}`) throw new Error(`a series stands on ${days || 'no day'}, not once per ticked occurrence`);
    });
    await ctx.step('left-out', async () => {
      const evs = doneOver([
        { id: `${n}-sub`, title: 'Sub', status: 'done', parentTaskId: `${n}-p`, completedAt: noon(10), createdAt: OLD, updatedAt: OLD },
        { id: `${n}-list`, title: 'Milch', status: 'done', listId: `${n}-l`, completedAt: noon(10), createdAt: OLD, updatedAt: OLD },
        { id: `${n}-open`, title: 'Offen', status: 'open', createdAt: OLD, updatedAt: noon(10) },
        { id: `${n}-none`, title: 'Ohne', status: 'done', dueDate: day(10) },
        { id: `${n}-out`, title: 'Draußen', status: 'done', completedAt: new Date(2020, 4, 2, 12, 0).toISOString(), createdAt: OLD, updatedAt: OLD },
      ]);
      if (evs.length) throw new Error(`${evs.map((e) => e.title).join(', ')} stood in the calendar`);
    });
  },
});
