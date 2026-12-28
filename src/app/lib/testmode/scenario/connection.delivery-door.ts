import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6575x (card 0 0.57): the delivery door with a made-up wire
 * (delivery-door-check.ts). `table` (6745m, 0.131) — every kind has its row in
 * the core. Then one text to three made-up members: `park` — all
 * parked before the first is sent to; `receipt` — parked and sent under one
 * id; `clear` — only what was sent and gets no receipt leaves the queue;
 * `wake` — only who was not reached; `nest` (7063) — without a line a changed
 * message carries the id it waits under, so a Nest can take it, and an order of
 * several packets is done only with the receipt of each; `outside` — a house
 * sending is refused.
 */
export default scenarioOf({
  id: 'connection.delivery-door',
  texts: {
    title: 'Senden – vormerken, quittieren, wecken',
    steps: {
      table: 'Jede Sorte von Sendungen hat ihre Regel',
      park: 'Alle Empfänger sind vorgemerkt, bevor gesendet wird',
      receipt: 'Vormerkung und Sendung gehören zusammen',
      clear: 'Nur Erledigtes verlässt die Warteschlange',
      wake: 'Geweckt wird nur, wer nicht erreicht wurde',
      nest: 'Ohne Leitung kann das Nest die Änderung annehmen',
      outside: 'Haus-Sendungen gehen nicht durch diese Tür',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    const check = await import('@/app/lib/testmode/delivery-door-check');
    await ctx.step('table', async () => check.everyKindHasItsRow());
    const run = await ctx.step('park', async () => { const r = await check.runDoor(); check.parkedFirst(r); return r; });
    await ctx.step('receipt', async () => check.receiptMatches(run));
    await ctx.step('clear', async () => check.clearsOnlySent(run));
    await ctx.step('wake', async () => check.wakesUnreached(run));
    await ctx.step('nest', () => check.nestGetsTheId());
    await ctx.step('outside', () => check.houseStaysOutside());
  },
});
