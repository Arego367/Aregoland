import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { includesTask, splitAtCap } from '@/app/lib/day-task-cap';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 3576 (card 5.59): a task behind the cap of the „Aufgaben" card is reachable —
 * the „+N weitere" row names how many stand behind it, and a task just made
 * that falls behind it is found there, so the row opens by itself (Support
 * #115: a fourth task was saved and showed nowhere). Example tasks only:
 * nothing is saved, nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.task-behind-cap',
  texts: {
    title: 'Aufgabe hinter „weitere“',
    steps: {
      split: 'Drei Aufgaben stehen, eine dahinter',
      reveal: 'Neue Aufgabe wird hinter der Zeile gefunden',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    // 3897b: the cap's rule runs in the core's cards module.
    await whenCards();
    const open = ['alt-a', 'alt-b', 'alt-c', 'neu'].map((id) => ({ id }));
    const { shown, behind } = splitAtCap(open, 3);
    await ctx.step('split', async () => {
      if (shown.map((t) => t.id).join() !== 'alt-a,alt-b,alt-c' || behind.map((t) => t.id).join() !== 'neu') {
        throw new Error(`shown ${shown.map((t) => t.id).join()} · behind ${behind.map((t) => t.id).join()}`);
      }
      const row = i18n.t('day.bubbleMoreOpen', { count: behind.length });
      if (row.startsWith('day.') || !row.includes('1')) throw new Error(`row: ${row}`);
    });
    await ctx.step('reveal', async () => {
      if (!includesTask(behind, 'neu')) throw new Error('the new task is not found behind the row');
      if (includesTask(shown, 'neu')) throw new Error('the new task is counted as shown');
      if (!includesTask([{ id: 'serie@2026-10-22' }], 'serie')) throw new Error('a series is not found by its day');
    });
  },
});
