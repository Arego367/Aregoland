import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { addTask, answerTask, loadTasks, markTaskDone, putOffDays, removeTask } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';
import { NO_NAME } from '@/app/lib/shareable-name';

/**
 * 4477qy (card 5 5.37, 5.49, 5.50): what a tap does to an own task — the web's
 * and the native app's buttons are the same actions of the core. Its own test
 * tasks („Testlauf: …") are made, acted on and removed; nobody else is on them.
 */
export default scenarioOf({
  id: 'calendar.task-acts',
  texts: {
    title: 'Eigene Aufgabe erledigen, verschieben, absagen',
    steps: {
      days: 'Morgen, Wochenende und nächste Woche stimmen',
      tick: 'Haken setzt und nimmt zurück',
      counted: 'Mehrmals am Tag zählt und lässt sich leeren',
      putOff: 'Verschobene schläft, „Muss bis“ bekommt den neuen Tag',
      callOff: 'Abgesagt zählt nicht als erledigt und geht wieder auf',
    },
  },
  timeoutMs: 45_000,
  async run(ctx) {
    await whenCards();
    const made: string[] = [];
    const make = (title: string, more: Partial<Task> = {}): string => {
      const id = addTask({ title: `Testlauf: ${title}`, ...more } as Omit<Task, 'id' | 'createdAt' | 'status' | 'updatedAt'>).id;
      made.push(id);
      return id;
    };
    const stored = (id: string) => loadTasks().find((x) => x.id === id);
    const DAY = '2026-11-04';
    const ME = 'tm-acts-me';
    const answer = (what: Parameters<typeof answerTask>[0], id: string, until?: string) => {
      const said = answerTask(what, id, { deviceId: ME, name: NO_NAME, own: [ME] }, until);
      if (said.send.length) throw new Error(`an own task goes out: ${JSON.stringify(said.send)}`);
      return said;
    };
    try {
      await ctx.step('days', async () => {
        const said = ['2026-11-04', '2026-11-07', '2026-11-08', '2026-12-31'].map((d) => Object.values(putOffDays(d)).join('/')).join();
        const wanted = '2026-11-05/2026-11-07/2026-11-11,2026-11-08/2026-11-08/2026-11-14,2026-11-09/2026-11-14/2026-11-15,2027-01-01/2027-01-02/2027-01-07';
        if (said !== wanted) throw new Error(`the days are ${said}`);
      });
      await ctx.step('tick', async () => {
        const id = make('Haken');
        if (answer('tick', id).state !== 'done' || stored(id)?.status !== 'done') throw new Error(`the first tick leaves it ${stored(id)?.status}`);
        if (answer('tick', id).state !== 'open' || stored(id)?.status !== 'open') throw new Error(`the second tick leaves it ${stored(id)?.status}`);
        if (answer('tick', 'tm-nobody').state !== 'gone') throw new Error('a task that is gone was ticked');
      });
      await ctx.step('counted', async () => {
        const id = make('Zähler', { dueDate: '2026-11-01', recurrence: 'FREQ=DAILY', allowMultiTap: true, timesPerDay: 2 });
        const occ = `${id}@${DAY}`;
        answer('tick', occ);
        if (stored(id)?.completedDates?.[DAY] !== 1) throw new Error('the first tick does not count one');
        answer('tick', occ);
        if (stored(id)?.completedDates?.[DAY] !== 2) throw new Error('the second tick does not count two');
        markTaskDone(occ);
        if (answer('tick', occ).state !== 'open' || stored(id)?.completedDates?.[DAY]) throw new Error('the tick on a done day does not clear it');
      });
      await ctx.step('putOff', async () => {
        const plain = make('Später', { dueDate: DAY });
        if (answer('putOff', plain, '2026-11-07').state !== 'snoozed' || stored(plain)?.snoozedUntil !== '2026-11-07' || stored(plain)?.dueDate !== DAY) throw new Error('a plain task does not sleep until the day');
        const must = make('Muss bis', { dueDate: DAY, dueTime: '17:00' });
        const put = answer('putOff', must, '2026-11-07');
        if (put.state !== 'moved' || put.task?.dueDate !== '2026-11-07' || stored(must)?.status !== 'open') throw new Error('a „Muss bis" task does not move to its new day');
      });
      await ctx.step('callOff', async () => {
        const id = make('Absage');
        answer('callOff', id);
        if (!stored(id)?.cancelledAt || stored(id)?.completedAt) throw new Error('called off reads as done');
        answer('reopen', id);
        if (stored(id)?.status !== 'open' || stored(id)?.cancelledAt) throw new Error('it does not open again');
      });
    } finally {
      for (const id of made) removeTask(id);
    }
  },
});
