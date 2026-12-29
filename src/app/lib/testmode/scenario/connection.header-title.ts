import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6865 (card 0.1.1, 5.5.1): a long page title stands on two lines in the one
 * header on a phone (360 px), and the header stays as high as with a short one
 * (header-title-check.ts). `short`: one line. `long`: two lines, nothing cut.
 * `cut`: a very long title ends after two lines, inside the header. `word`: one
 * long word breaks. `series`: the page before editing a series occurrence is
 * called „Termin bearbeiten". `largest` (6910): with the text 1.7 times as large
 * at 339 px a title gets smaller until it is whole. `chat`, `channel`
 * (7189): on phones of 320 to 375 px the first letters of the name stay
 * readable at „Sehr groß" too. Drawn off-screen, nothing
 * stored or sent.
 */
export default scenarioOf({
  id: 'connection.header-title',
  texts: {
    title: 'Lange Titel im Kopf auf zwei Zeilen',
    steps: {
      short: 'Kurzer Titel steht auf einer Zeile',
      long: 'Langer Titel steht ganz auf zwei Zeilen',
      cut: 'Sehr langer Titel endet nach zwei Zeilen im Kopf',
      word: 'Ein langes Wort bricht um',
      series: 'Serie ändern heißt „Termin bearbeiten“',
      largest: 'Titel ist auch bei größter Schrift ganz zu lesen',
      chat: 'Name im Chat bleibt auf schmalen Handys zu lesen',
      channel: 'Name des Kanals bleibt auf schmalen Handys zu lesen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { checkHeaderTitle } = await import('@/app/lib/testmode/header-title-check');
    for (const step of ['short', 'long', 'cut', 'word', 'series', 'largest', 'chat', 'channel'] as const) {
      await ctx.step(step, () => checkHeaderTitle(step, ctx.signal));
    }
  },
});
