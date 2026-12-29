import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { linkedScriptChild } from '@/app/lib/testmode/scenario-shared';

/**
 * 6660 (cards 2.5.8, 4.26): search, own lists and „Alle aus … freigeben" under
 * „Kontakte freigeben" (release-list-check.ts). The real page of `skript-kind`
 * with made-up people the page alone reads; the server's refusals are made up,
 * so nothing is released and the child need not be online.
 */
export default scenarioOf({
  id: 'family.release-list',
  texts: {
    title: 'Kontakte freigeben: Suche und eigene Listen',
    steps: {
      linked: 'Ein Kind unter 12 ist verknüpft',
      search: 'Die Suche zeigt nur passende Namen, geleert stehen alle wieder da',
      list: 'Eine eigene Liste zeigt nur ihre Kontakte und den Knopf für alle',
      braked: 'Bremst der Server, hört der Knopf auf, und alles bleibt bedienbar',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    await whenCards();
    const child = await ctx.step('linked', linkedScriptChild);
    const { releaseListRun } = await import('@/app/lib/testmode/release-list-check');
    const run = await releaseListRun(child.id, false, ctx.signal);
    try {
      await ctx.step('search', () => run.search());
      await ctx.step('list', () => run.list());
      await ctx.step('braked', () => run.braked());
    } finally {
      await run.end();
    }
  },
});
