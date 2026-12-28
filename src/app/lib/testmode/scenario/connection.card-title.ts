import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6972 (cards 0.1.5, 0.1.36): a fold-out card shows its icon, its title and the
 * arrow, nothing under the title (card-title-check.ts), drawn at 360 px.
 * `long`: „Kalender aus gemeinsamen Häusern" is whole on two lines, the card no
 * higher. `cut`: a very long title ends after two lines. `row`: the same in a
 * row that does not fold. `qr`: the QR page's card says only its title.
 * Drawn off-screen, nothing stored or sent.
 */
export default scenarioOf({
  id: 'connection.card-title',
  texts: {
    title: 'Karten zum Aufklappen: nur der Titel',
    steps: {
      long: 'Ein langer Titel steht ganz auf zwei Zeilen',
      cut: 'Ein sehr langer Titel endet nach zwei Zeilen',
      row: 'Eine Zeile ohne Aufklappen verhält sich genauso',
      qr: 'Auf der QR-Karte steht unter dem Titel nichts',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { checkCardTitle } = await import('@/app/lib/testmode/card-title-check');
    for (const step of ['long', 'cut', 'row', 'qr'] as const) {
      await ctx.step(step, () => checkCardTitle(step, ctx.signal));
    }
  },
});
