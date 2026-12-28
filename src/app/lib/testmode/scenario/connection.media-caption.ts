import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6748 (card 0.1.27): white text on a picture is readable over a white one, on
 * a surface of its own (media-caption-check.ts). `surface`: the building block
 * over white and black. `page`: the titles on pictures and videos of a public
 * house page. `moment`: the caption of the card „An diesem Tag". Drawn
 * off-screen with made-up data, nothing fetched, stored or sent.
 */
export default scenarioOf({
  id: 'connection.media-caption',
  texts: {
    title: 'Weiße Schrift auf einem hellen Bild lesen',
    steps: {
      surface: 'Die Aufschrift hat ihre eigene dunkle Fläche',
      page: 'Titel auf Bildern und Videos einer Haus-Seite sind lesbar',
      moment: 'Die Schrift auf „An diesem Tag“ ist lesbar',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { checkMediaCaption } = await import('@/app/lib/testmode/media-caption-check');
    for (const step of ['surface', 'page', 'moment'] as const) {
      await ctx.step(step, () => checkMediaCaption(step, ctx.signal));
    }
  },
});
