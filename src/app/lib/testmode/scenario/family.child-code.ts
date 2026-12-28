import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { CHILD_CODE_SCENARIO, CHILD_CODE_STEP_WAIT_MS } from '@/app/lib/testmode/child-code-partner';
import { linkedScriptChild, VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 7124 (cards 4.9, 4.17): somebody redeems the code a child below 12 shows
 * (child-code-partner.ts). `linked` — skript-kind is this device's child below
 * 12 (the role kind stands at 12, where contacts are its own); `redeem` — a
 * made-up adult's pairing with the proof of the child's code goes to it over
 * the real server; `asked` — the request stands at this guardian device;
 * `kept` — the child has no contact of that person. The card is declined at
 * the end.
 *
 * Never in the round (`onOrder`) — the child's page must be online
 * (`server-child.mjs hold`), then the tester starts it on elternteil:
 *   kz-host action app dev-testauftrag elternteil family.child-code
 */
export default scenarioOf({
  id: CHILD_CODE_SCENARIO,
  texts: {
    title: 'Jemand scannt den Code eines Kindes',
    steps: {
      linked: 'Kind ist verknüpft und unter 12',
      redeem: 'Ein Erwachsener löst den Code des Kindes ein',
      asked: 'Der Verwalter bekommt die Anfrage',
      kept: 'Das Kind hat den Kontakt noch nicht',
    },
  },
  onOrder: true,
  timeoutMs: 3 * CHILD_CODE_STEP_WAIT_MS + 3 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    await whenCards();
    const child = await ctx.step('linked', linkedScriptChild);
    const { childCodeRun } = await import('@/app/lib/testmode/child-code-partner');
    const run = await childCodeRun(child, VIRTUAL_SERVER, ctx.signal);
    try {
      await ctx.step('redeem', () => run.redeem());
      await ctx.step('asked', () => run.asked());
      await ctx.step('kept', () => run.kept());
    } finally {
      run.end();
    }
  },
});
