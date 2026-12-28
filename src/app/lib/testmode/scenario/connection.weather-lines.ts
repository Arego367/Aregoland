import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7034 (card 3.4): the weather button's two lines get smaller together until
 * both are whole (weather-lines-check.ts). `prompt`: before a place is chosen,
 * text 1.7 and 2 times. `place`, `stand` (an old stand), `long` (a long place
 * name) and `six` hours: the place is whole and the preview shows only whole
 * hours, at normal and largest text. `normal`: what fits keeps its size. Drawn
 * off-screen, nothing stored or sent.
 */
export default scenarioOf({
  id: 'connection.weather-lines',
  texts: {
    title: 'Wetter-Knopf bei größter Schrift ganz lesen',
    steps: {
      prompt: 'Ohne gewählten Ort: beide Zeilen sind ganz',
      place: 'Mit Ort und Stundenvorschau: beide Zeilen sind ganz',
      stand: 'Alter Wetterstand: Ort und jede gezeigte Stunde sind ganz',
      long: 'Langer Ortsname: Ort und jede gezeigte Stunde sind ganz',
      six: 'Sechs Stunden gewählt: nur ganze Stunden stehen da',
      normal: 'Was passt, behält seine Größe',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { checkWeatherLines } = await import('@/app/lib/testmode/weather-lines-check');
    for (const step of ['prompt', 'place', 'stand', 'long', 'six', 'normal'] as const) {
      await ctx.step(step, () => checkWeatherLines(step, ctx.signal));
    }
  },
});
