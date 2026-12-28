import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { linkedScriptChild, VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 6682 (cards 2.5.8, 4.17, 4.26, 4.30): elternteil releases made-up people to
 * the server child `skript-kind`, whose app does the rest by itself
 * (release-answer-check.ts). Not `kind`: that role stands at 12, and from 12 a
 * child decides its contacts itself.
 *
 * Never in the round (`onOrder`) — the child's page must be online
 * (`server-child.mjs hold`), then the tester starts it on elternteil:
 *   kz-host action app dev-testauftrag elternteil connection.release-answer
 * The child is linked first by `family.child-setup`. A guardian device has five
 * releases an hour, one run takes four.
 *
 * Steps: `linked` — skript-kind is this account's child below 12; `waiting` —
 * the person gets the child's request with its name; `accepted` — their yes
 * reaches the guardian; `off` — their switch refuses, the guardian reads it;
 * `again` — switched on and released again; `blocked` — a block reads as
 * waiting; `gone` — every release taken back at the child. By hand stay the
 * rows on the pages, the child's chat and two real people writing.
 */
export default scenarioOf({
  id: 'connection.release-answer',
  texts: {
    title: 'Kontakt fürs Kind: Anfrage, Annahme und Absage',
    steps: {
      linked: 'Das Kind ist verknüpft und unter 12',
      waiting: 'Die Anfrage des Kindes kommt mit Namen an, der Verwalter liest „Wartet“',
      accepted: 'Nach dem Annehmen weiß es der Verwalter',
      off: 'Schalter aus: keine Anfrage, der Verwalter liest die Absage',
      again: 'Wieder an und erneut gesendet: Die Anfrage kommt an, die Absage ist weg',
      blocked: 'Eine Blockierung verrät sich nicht',
      gone: 'Alle Freigaben zurückgezogen, das Kind bestätigt es',
    },
  },
  onOrder: true,
  timeoutMs: 12 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    await whenCards();
    const { identity } = getTestBridge();
    const child = await ctx.step('linked', linkedScriptChild);
    const { releaseAnswerRun } = await import('@/app/lib/testmode/release-answer-check');
    const run = await releaseAnswerRun(identity, VIRTUAL_SERVER, child, ctx.signal);
    try {
      await ctx.step('waiting', () => run.waiting());
      await ctx.step('accepted', () => run.accepted());
      await ctx.step('off', () => run.off());
      await ctx.step('again', () => run.again());
      await ctx.step('blocked', () => run.blocked());
      await ctx.step('gone', () => run.gone());
    } finally {
      await run.end();
    }
  },
});
