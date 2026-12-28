import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6994 (cards 0.1.32, 6.49): a selection field stays inside its row
 * (select-width-check.ts). `age`: „ab … bis …" of a house's age rating at phone
 * widths, normal and largest text — both fields inside the card, their level
 * whole. `long`: two fields with a far too long text share the row. Drawn
 * off-screen, nothing stored or sent.
 */
export default scenarioOf({
  id: 'connection.select-width',
  texts: {
    title: 'Auswahlfelder bleiben in ihrer Zeile',
    steps: {
      age: '„ab“ und „bis“ der Altersfreigabe stehen ganz in der Karte',
      long: 'Zwei Felder mit sehr langem Text teilen sich die Zeile',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { checkSelectWidth } = await import('@/app/lib/testmode/select-width-check');
    for (const step of ['age', 'long'] as const) {
      await ctx.step(step, () => checkSelectWidth(step, ctx.signal));
    }
  },
});
