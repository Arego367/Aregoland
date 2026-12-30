import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6882 (card 3 3.5): the weather's city search with the keyboard open — the real
 * screen with made-up hits (weather-search-check.ts): field, close cross and first
 * hit stay in the area above the keyboard. Nothing of the person's is changed.
 */
export default scenarioOf({
  id: 'location.weather-search',
  texts: {
    title: 'Stadtsuche im Wetter bei offener Tastatur',
    steps: {
      open: 'Stadtsuche im Wetter öffnen',
      hits: 'Zehn Treffer stehen in der Liste',
      view: 'Suchfeld, Kreuz und erster Treffer sind ganz zu sehen',
      close: 'Das Kreuz schließt die Suche',
    },
  },
  timeoutMs: 285_000,
  async run(ctx) {
    const { weatherSearchRun } = await import('@/app/lib/testmode/weather-search-check');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    // A call taken meanwhile would put the drawn windows out of reach.
    await withoutCalls(ctx.signal, async () => {
      const search = weatherSearchRun(ctx.signal);
      try {
        await ctx.step('open', () => search.open());
        await ctx.step('hits', () => search.hits());
        await ctx.step('view', () => search.view());
        await ctx.step('close', () => search.close());
      } finally {
        search.done();
      }
    });
  },
});
