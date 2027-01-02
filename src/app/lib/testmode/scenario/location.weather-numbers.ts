import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { formatDecimal } from '@/app/lib/clock-format';

function same(got: string, want: string): void {
  if (got !== want) throw new Error(`Da steht „${got}“ statt „${want}“`);
}

/**
 * 7350 (Vision, rule 188): weather readings stand in the app language. The
 * formatter in German and English, then the real cards with made-up weather in
 * the language this device shows now (weather-numbers-check.ts). Drawn
 * off-screen, nothing stored or sent.
 */
export default scenarioOf({
  id: 'location.weather-numbers',
  texts: {
    title: 'Wetterwerte stehen in der Sprache der App',
    steps: {
      german: 'Auf Deutsch mit Komma: 1,5',
      english: 'Auf Englisch mit Punkt: 1.5',
      app: 'Wetterkarten in der eingestellten Sprache',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('german', async () => {
      same(formatDecimal(1.5, 1, 'de'), '1,5');
      same(formatDecimal(0.25, 2, 'de'), '0,25');
      same(formatDecimal(12, 0, 'de'), '12');
    });
    await ctx.step('english', async () => {
      same(formatDecimal(1.5, 1, 'en'), '1.5');
      same(formatDecimal(2, 2, 'en'), '2.00');
    });
    await ctx.step('app', async () => {
      const { checkWeatherNumbers } = await import('@/app/lib/testmode/weather-numbers-check');
      checkWeatherNumbers(ctx.signal);
    });
  },
});
