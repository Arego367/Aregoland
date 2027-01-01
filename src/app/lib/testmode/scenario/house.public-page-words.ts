import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6785: the public pages (card 6 6.102, 6.106; card 0 0.39, 0.1.104; card 2
 * 2.3.10) speak the visitor's language (public-page-words-check.ts), drawn in
 * Greek from a made-up house: `page` — the page, each section's window and the
 * page of a missing house; what the house wrote stands in its own language;
 * `report` — „Inhalt melden" up to „Als Beweis speichern", and the words of the
 * file it saves, the section's name on its way to the founder; `direction` —
 * a German heading in the Arabic window keeps its „!“ at its end; `others` — „Schreib
 * uns", the authenticity check, every text of the table. Nothing is sent.
 */
export default scenarioOf({
  id: 'house.public-page-words',
  texts: {
    title: 'Öffentliche Seiten in der Sprache des Besuchers',
    steps: {
      page: 'Seite eines Hauses auf Griechisch',
      report: '„Inhalt melden“ auf Griechisch',
      direction: 'Deutsche Überschrift im arabischen Fenster „Inhalt melden“',
      others: '„Schreib uns“ und Echtheit auf Griechisch',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const check = await import('@/app/lib/testmode/public-page-words-check');
    await ctx.step('page', () => check.checkPageWords(ctx.signal));
    await ctx.step('report', () => check.checkReportWords(ctx.signal));
    await ctx.step('direction', () => check.checkTitleDirection(ctx.signal));
    await ctx.step('others', () => check.checkOtherPageWords(ctx.signal));
  },
});
