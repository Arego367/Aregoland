import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6785: the notices before the start (card 0 0.30, 0.88, 0.1.76) speak the
 * chosen language without a language file (boot-notices-check.ts). `words` —
 * each of them is put up in Greek on a start screen of its own, off screen,
 * and read for Latin letters; `copy` — the readable copy of the chosen
 * language they go by is there and says what the app speaks. No button of
 * theirs is pressed.
 */
export default scenarioOf({
  id: 'connection.boot-notices',
  texts: {
    title: 'Hinweise vor dem Start in der App-Sprache',
    steps: {
      words: 'Auf Griechisch steht kein deutsches Wort',
      copy: 'Die gemerkte Sprache ist die der App',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const check = await import('@/app/lib/testmode/boot-notices-check');
    await ctx.step('words', async () => check.checkNoticeWords(ctx.signal));
    await ctx.step('copy', async () => check.checkLanguageCopy());
  },
});
