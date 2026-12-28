import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { houseTaskRows } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4477rd (card 6 6.34b, card 5 5.37): which tasks of my houses stand in
 * Alltag, on web and native by the same rule. `stage` — „Nur meine" those
 * assigned to me, „Alle" every one, none without a stage, a done one never;
 * `held` — my own „Wartet auf …" holds one back until it is met; `list` — one
 * put into an own list stands there, back in the house once the list is gone,
 * and keeps its time block. Made-up tasks only, nothing read or written.
 */
export default scenarioOf({
  id: 'calendar.house-tasks',
  texts: {
    title: 'Haus-Aufgaben im Alltag',
    steps: {
      stage: 'Es stehen die Aufgaben der gewählten Stufe',
      held: 'Was noch auf etwas wartet, steht nicht da',
      list: 'In eine eigene Liste gelegt, steht sie dort',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const day = '2026-03-12';
    const mine = [{ id: 'müll', status: 'open' }, { id: 'rasen', status: 'in_progress' }];
    const all = [...mine, { id: 'keller', status: 'rejected' }, { id: 'flur', status: 'done' }];
    const own = { müll: { dependsOn: [{ sourceTaskId: 'eimer', threshold: 1 }] }, rasen: { listId: 'garten', timeBlockId: 'block' } };
    const source = (status: string) => [{ id: 'eimer', title: 'Testlauf Eimer', status, createdAt: '2026-03-01T08:00:00.000Z' }] as unknown as Task[];
    const shown = (stage: string, choices: typeof own | Record<string, never>, tasks: Task[], lists: string[]) =>
      houseTaskRows({ houses: [{ id: 'testlauf-haus', stage, mine, all, own: choices as typeof own }], allTasks: tasks, lists: lists.map((id) => ({ id })), day, events: [] });
    const is = (what: string, got: ReturnType<typeof shown>, want: string) => {
      const said = got.map((r) => [r.id, r.listId, r.timeBlockId].filter(Boolean).join('/')).join(', ');
      if (said !== want) throw new Error(`${what}: „${said}“ statt „${want}“`);
    };
    await ctx.step('stage', async () => {
      is('Nur meine', shown('mine', {}, [], []), 'müll, rasen');
      is('Alle', shown('all', {}, [], []), 'müll, rasen, keller');
      is('Keine', shown('none', {}, [], []), '');
    });
    await ctx.step('held', async () => {
      const waits = { müll: own.müll } as typeof own;
      is('Eimer noch offen', shown('mine', waits, source('open'), []), 'rasen');
      is('Eimer erledigt', shown('mine', waits, source('done'), []), 'müll, rasen');
    });
    await ctx.step('list', async () => {
      const put = { rasen: own.rasen } as typeof own;
      is('in einer Liste', shown('mine', put, [], ['garten']), 'müll, rasen/garten/block');
      is('die Liste ist weg', shown('mine', put, [], []), 'müll, rasen/block');
    });
  },
});
