import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { loadLinkedChildren } from '@/app/lib/guardian-children';
import { whenCards } from '@/app/lib/core/app-core';
import { isChildAccount } from '@/app/lib/child-lock';

/**
 * 7099 (card 2 2.5.9): the change history (family-history-check.ts). `forged` on
 * every device — a note nobody entitled signed writes nothing; `newest` and `all`
 * on the real page, a guardian's „Aktivität" of a linked child or a child's own
 * history, with made-up entries the page alone reads. Nothing is recorded.
 */
export default scenarioOf({
  id: 'family.history',
  texts: {
    title: 'Verlauf der Änderungen am Kind-Konto',
    steps: {
      forged: 'Gefälschte Einträge kommen nicht in den Verlauf',
      newest: 'Die zehn neuesten Einträge stehen da, der neueste oben',
      all: 'Ein Tipp zeigt alle, ein zweiter wieder nur zehn',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    await whenCards();
    const { identity } = getTestBridge();
    const { familyHistoryRun, forgedNotesRefused } = await import('@/app/lib/testmode/family-history-check');
    await ctx.step('forged', () => forgedNotesRefused(identity));
    const child = isChildAccount() ? null : loadLinkedChildren()[0]?.childId;
    if (child === undefined) {
      for (const step of ['newest', 'all']) ctx.skip(step, 'kein Kind verknüpft und selbst kein Kind-Konto — hier gibt es keinen Verlauf');
      return;
    }
    const run = familyHistoryRun(child, ctx.signal);
    try {
      await ctx.step('newest', () => run.newest());
      await ctx.step('all', () => run.all());
    } finally {
      run.done();
    }
  },
});
