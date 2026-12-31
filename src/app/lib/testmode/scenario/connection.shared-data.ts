import { whenCards } from '@/app/lib/core/app-core';
import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 4476fe (cards 2.7.12, 0.1.72): what an own device sends is merged by the
 * distributor — newer wins, deleted stays deleted — and what the person left
 * out on reconnecting stands in its card until it is fetched
 * (shared-data-check.ts). Made-up entries; nothing is sent.
 */
export default scenarioOf({
  id: 'connection.shared-data',
  texts: {
    title: 'Abgleich eigener Geräte: das Neuere gilt, Gelöschtes bleibt weg, die Wahl beim Verbinden steht da',
    steps: {
      newer: 'Der neuere Stand eines anderen eigenen Geräts gilt, ein älterer ändert nichts',
      deleted: 'Was dort gelöscht wurde, ist auch hier weg und kommt mit einem alten Stand nicht wieder',
      choice: 'Was beim Verbinden zurückgelassen wurde, steht in seiner Karte, und nur das',
      widened: 'Wer es holt, sieht es als unterwegs, und danach ist die Karte weg',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const check = await import('@/app/lib/testmode/shared-data-check');
    try {
      await ctx.step('newer', () => check.newerWins());
      await ctx.step('deleted', () => check.deletedStaysGone());
    } finally {
      check.markTidy();
    }
    await ctx.step('choice', async () => check.choiceStands(ctx.signal));
    await ctx.step('widened', async () => check.choiceWidens(ctx.signal));
  },
});
