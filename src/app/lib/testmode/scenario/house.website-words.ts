import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6785: the founder's website settings (card 6.107) speak the app's language
 * in every word (website-words-check.ts), drawn in Greek with a made-up node
 * and made-up blocks: `states` — no node, a node without a domain, the page
 * on its node; `ask` — the question before a block goes public, with all it
 * sends; `sheets` — the edit sheet of every block, its refusals included.
 * Headings of the public page stay German, in quotation marks. Nothing is
 * stored or sent, no node is asked.
 */
export default scenarioOf({
  id: 'house.website-words',
  texts: {
    title: 'Webseite des Hauses in der App-Sprache',
    steps: {
      states: 'Bereich „Webseite“ auf Griechisch',
      ask: 'Nachfragen auf Griechisch',
      sheets: 'Bausteine auf Griechisch',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const check = await import('@/app/lib/testmode/website-words-check');
    await ctx.step('states', () => check.checkSectionWords(ctx.signal));
    await ctx.step('ask', () => check.checkAskWords(ctx.signal));
    await ctx.step('sheets', () => check.checkSheetWords(ctx.signal));
  },
});
