import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7071 (cards 0.1.56, 0.1.64, 6.71): a refusal is seen where it was pressed
 * (refusal-view-check.ts). In a sheet taller than the window the sentence comes
 * into view after a press, again after a second one, at a field together with
 * the field; without a press nothing moves. Made-up texts, nothing stored or sent.
 */
export default scenarioOf({
  id: 'connection.refusal-view',
  texts: {
    title: 'Eine Fehlermeldung ist nach dem Drücken zu sehen',
    steps: {
      press: 'Die Meldung unter dem Knopf rollt in den sichtbaren Teil',
      again: 'Noch einmal gedrückt: sie ist wieder zu sehen',
      field: 'Am Feld: Feld und Meldung sind beide zu sehen',
      quiet: 'Ohne Drücken bewegt sich nichts',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { checkRefusalView } = await import('@/app/lib/testmode/refusal-view-check');
    for (const step of ['press', 'again', 'field', 'quiet'] as const) {
      await ctx.step(step, () => checkRefusalView(step, ctx.signal));
    }
  },
});
