import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { linkedScriptChild } from '@/app/lib/testmode/scenario-shared';

/**
 * 7099 (cards 2.5.8, 4.26): the server brakes a release — the row of the contact
 * says in how many minutes it works again (release-brake-check.ts). The real page
 * of `skript-kind` with a made-up 429; the child need not be online, nothing is
 * released and none of the five releases an hour is used.
 */
export default scenarioOf({
  id: 'family.release-brake',
  texts: {
    title: 'Kontakt freigeben, wenn der Server bremst',
    steps: {
      linked: 'Ein Kind unter 12 ist verknüpft',
      open: 'Kontakte freigeben beim Kind öffnen',
      braked: 'In der Zeile steht, in wie vielen Minuten es wieder geht',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    await whenCards();
    const child = await ctx.step('linked', linkedScriptChild);
    const { releaseBrakeRun } = await import('@/app/lib/testmode/release-brake-check');
    const run = releaseBrakeRun(child.id, ctx.signal);
    try {
      await ctx.step('open', () => run.open());
      await ctx.step('braked', () => run.braked());
    } finally {
      run.done();
    }
  },
});
