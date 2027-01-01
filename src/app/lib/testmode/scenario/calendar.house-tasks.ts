import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { houseTaskRows, type HouseTaskIn } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4477rd (card 6 6.34b, card 5 5.37): which tasks of my houses stand in
 * Alltag, on web and native by the same rule. `stage` — „Nur meine" those
 * assigned to me, „Alle" every one, none without a stage, a done one never;
 * `held` — my own „Wartet auf …" holds one back until it is met; `list` — one
 * put into an own list stands there, back in the house once the list is gone,
 * and keeps its time block; `presses` (4477xr) — the buttons: only on a task
 * that is mine to do, as far as it is, a report where its creator confirms and
 * nothing where a proof is asked for. Made-up tasks only, nothing read or
 * written.
 */
export default scenarioOf({
  id: 'calendar.house-tasks',
  texts: {
    title: 'Haus-Aufgaben im Alltag',
    steps: {
      stage: 'Es stehen die Aufgaben der gewählten Stufe',
      held: 'Was noch auf etwas wartet, steht nicht da',
      list: 'In eine eigene Liste gelegt, steht sie dort',
      presses: 'Nur meine eigene Aufgabe hat Knöpfe',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const day = '2026-03-12';
    const mine: HouseTaskIn[] = [{ id: 'müll', status: 'open' }, { id: 'rasen', status: 'in_progress' }];
    const all: HouseTaskIn[] = [...mine, { id: 'keller', status: 'rejected' }, { id: 'flur', status: 'done' }];
    const own = { müll: { dependsOn: [{ sourceTaskId: 'eimer', threshold: 1 }] }, rasen: { listId: 'garten', timeBlockId: 'block' } };
    const source = (status: string) => [{ id: 'eimer', title: 'Testlauf Eimer', status, createdAt: '2026-03-01T08:00:00.000Z' }] as unknown as Task[];
    const shown = (stage: string, choices: typeof own | Record<string, never>, tasks: Task[], lists: string[]) =>
      houseTaskRows({ houses: [{ id: 'testlauf-haus', stage, me: [], mine, all, own: choices as typeof own }], allTasks: tasks, lists: lists.map((id) => ({ id })), day, events: [] });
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
    await ctx.step('presses', async () => {
      const [me, other] = ['testlauf-ich', 'testlauf-andere'];
      const running = { status: 'in_progress', createdBy: other } as const;
      const tasks: HouseTaskIn[] = [
        { id: 'offen', status: 'open', assignedTo: [me], createdBy: other },
        { id: 'fremd', status: 'open', assignedTo: [other], createdBy: me },
        { id: 'läuft', ...running, assignedTo: [other, me] },
        { id: 'bestätigt', ...running, assignedTo: [other, me], requiresApproval: true },
        { id: 'gemeldet', ...running, assignedTo: [other, me], requiresApproval: true, reportedAt: '2026-03-11T08:00:00.000Z' },
        { id: 'selbst', ...running, assignedTo: [other, me], createdBy: me, requiresApproval: true },
        { id: 'nachweis', ...running, assignedTo: [other, me], proofRequired: true },
        { id: 'abgelehnt', status: 'rejected', assignedTo: [me], createdBy: other },
      ];
      const got = houseTaskRows({ houses: [{ id: 'testlauf-haus', stage: 'all', me: [me], mine: [], all: tasks, own: {} }], allTasks: [], lists: [], day, events: [] });
      const said = got.map((r) => `${r.id}: ${r.presses.join('+')}`).join(', ');
      const want = 'offen: accept+decline, fremd: , läuft: done, bestätigt: report, gemeldet: withdraw, selbst: done, nachweis: , abgelehnt: ';
      if (said !== want) throw new Error(`Knöpfe: „${said}“ statt „${want}“`);
    });
  },
});
