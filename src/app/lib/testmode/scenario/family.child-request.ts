import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { CHILD_REQUEST_SCENARIO, CHILD_REQUEST_STEP_WAIT_MS } from '@/app/lib/testmode/child-request-partner';
import { linkedScriptChild, VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 7091 (card 4.31): a contact request to a child below 12
 * (child-request-partner.ts). `linked` — skript-kind is this device's child
 * below 12; `asked` — a made-up adult's request to it, over the real server,
 * stands at this guardian device; `once` — the adult's second device asks too,
 * it stays one card; `kept` — the child shows neither a request nor a contact.
 * The card is declined at the end. From 12 on the request is the child's own:
 * `connection.group-contact`, steps `arrives` and `guardians`, on every device.
 *
 * Never in the round (`onOrder`) — the child's page must be online
 * (`server-child.mjs hold`), then the tester starts it on elternteil:
 *   kz-host action app dev-testauftrag elternteil family.child-request
 */
export default scenarioOf({
  id: CHILD_REQUEST_SCENARIO,
  texts: {
    title: 'Jemand schickt einem Kind eine Kontakt-Anfrage',
    steps: {
      linked: 'Kind ist verknüpft und unter 12',
      asked: 'Der Verwalter bekommt die Anfrage',
      once: 'Fragt auch das zweite Gerät der Person, bleibt es eine Anfrage',
      kept: 'Das Kind sieht keine Anfrage und keinen Kontakt',
    },
  },
  onOrder: true,
  timeoutMs: 2 * CHILD_REQUEST_STEP_WAIT_MS + 5 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    await whenCards();
    const child = await ctx.step('linked', linkedScriptChild);
    const { childRequestRun } = await import('@/app/lib/testmode/child-request-partner');
    const run = await childRequestRun(child, VIRTUAL_SERVER, ctx.signal);
    try {
      await ctx.step('asked', () => run.asked());
      await ctx.step('once', () => run.once());
      await ctx.step('kept', () => run.kept());
    } finally {
      run.end();
    }
  },
});
