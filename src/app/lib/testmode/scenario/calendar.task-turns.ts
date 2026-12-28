import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { taskTurn } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5267x (card 0.1.119, Aras Q1097/Q1141/Q1142): „Abwechselnd erledigen" — who
 * is up follows from the done marks: the turn passes on only once the one up
 * did their day, a missed day keeps it with them, the creator's tick (an
 * approval mark) counts for the one up. Example tasks only: nothing is saved.
 */
export default scenarioOf({
  id: 'calendar.task-turns',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const A = 'tm-turn-emma';
    const B = 'tm-turn-mia';
    const task = (marks: Record<string, Record<string, unknown>>): Task => ({
      id: 'tm-turns', title: 'Testlauf: Bad', status: 'open', createdAt: '2026-11-01T08:00:00.000Z',
      dueDate: '2026-11-07', recurrence: 'FREQ=WEEKLY;BYDAY=SA', invitedBy: 'tm-turn-creator', turns: { order: [A, B] },
      invitedMembers: [A, B].map((id) => ({ deviceId: id, name: id, status: 'open', updatedAt: '2026-11-01T08:00:00.000Z', ...(marks[id] ?? {}) })),
    } as unknown as Task);
    await ctx.step('first', async () => {
      const t = taskTurn(task({}), '2026-11-07');
      if (t?.up !== A || t.next !== B || t.done) throw new Error(`the first day: ${JSON.stringify(t)}`);
      if (taskTurn(task({}), '2026-11-21')?.up !== A) throw new Error('a missed day passed the turn on');
    });
    await ctx.step('passes', async () => {
      const done = task({ [A]: { occurrences: { '2026-11-07': { status: 'done' } } } });
      if (taskTurn(done, '2026-11-07')?.done !== true) throw new Error('the done day does not read done');
      if (taskTurn(done, '2026-11-14')?.up !== B) throw new Error('the turn did not pass on after the done day');
    });
    await ctx.step('creator', async () => {
      const ticked = task({ [A]: { approvedDates: { '2026-11-07': '2026-11-07T18:00:00.000Z' } } });
      if (taskTurn(ticked, '2026-11-14')?.up !== B) throw new Error('the creator\'s tick did not count for the one up');
      const wrong = task({ [B]: { occurrences: { '2026-11-07': { status: 'done' } } } });
      if (taskTurn(wrong, '2026-11-14')?.up !== A) throw new Error('a tick by the one not up passed the turn');
    });
    await ctx.step('names', async () => {
      const keys = ['day.turnsSwitch', 'day.turnsSwitchHint', 'day.turnsFirst', 'day.turnsAfter', 'day.turnsNeedRepeat', 'day.turnUp', 'day.turnNext'];
      const missing = keys.filter((k) => i18n.t(k) === k);
      if (missing.length) throw new Error(`texts missing: ${missing.join()}`);
    });
  },
});
