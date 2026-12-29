import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { linkedScriptChild } from '@/app/lib/testmode/scenario-shared';

/**
 * 6660 (cards 2.5.8, 4.26): „Alle aus … freigeben" really releases three made-up
 * people to `skript-kind` (release-list-check.ts); between the second and the
 * third stands a made-up brake. Never in the round (`onOrder`): the child's page
 * must be online (`server-child.mjs hold`), and one run takes three of the
 * guardian device's five releases an hour.
 */
export default scenarioOf({
  id: 'family.release-all',
  texts: {
    title: 'Kontakte freigeben: eine ganze Liste auf einmal',
    steps: {
      linked: 'Das Kind ist verknüpft und unter 12',
      released: 'Der Knopf gibt die ersten frei und hört an der Bremse auf',
      rest: 'Noch einmal: der Rest ist frei, der Knopf ist weg, jede Zeile an ihrem Platz',
      gone: 'Alle Freigaben zurückgezogen, das Kind bestätigt es',
    },
  },
  onOrder: true,
  timeoutMs: 6 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    await whenCards();
    const child = await ctx.step('linked', linkedScriptChild);
    const { releaseListRun } = await import('@/app/lib/testmode/release-list-check');
    const run = await releaseListRun(child.id, true, ctx.signal);
    try {
      await ctx.step('released', () => run.released());
      await ctx.step('rest', () => run.rest());
      await ctx.step('gone', () => run.gone());
    } finally {
      await run.end();
    }
  },
});
