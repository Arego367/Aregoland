import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { linkedScriptChild } from '@/app/lib/testmode/scenario-shared';

/**
 * 6660 (card 2.5.8): „Kontakte freigeben" shows released people on top, first
 * those who refused or have not answered; the order holds while the card is
 * open (release-order-check.ts). The real page of `skript-kind` with made-up
 * releases the page alone reads; the child need not be online, nothing is
 * released and none of the five releases an hour is used.
 */
export default scenarioOf({
  id: 'family.release-order',
  texts: {
    title: 'Kontakte freigeben: Reihenfolge der Liste',
    steps: {
      linked: 'Ein Kind unter 12 ist verknüpft',
      sorted: 'Beim Öffnen stehen Freigegebene oben, zuerst wer abgelehnt hat',
      stays: 'Wird jemand freigegeben, bleibt jede Zeile an ihrem Platz',
      again: 'Nach dem Schließen und Öffnen ist neu sortiert',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    await whenCards();
    const child = await ctx.step('linked', linkedScriptChild);
    const { releaseOrderRun } = await import('@/app/lib/testmode/release-order-check');
    const run = releaseOrderRun(child.id, ctx.signal);
    try {
      await ctx.step('sorted', () => run.sorted());
      await ctx.step('stays', () => run.stays());
      await ctx.step('again', () => run.again());
    } finally {
      run.done();
    }
  },
});
