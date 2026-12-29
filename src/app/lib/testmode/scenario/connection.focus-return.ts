import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7165 (card 0 0.1.8, 0.1.33): a window that closes gives the keyboard and the
 * screen reader back to where they were (focus-return-check.ts): from a dialog, a
 * full-screen page, a warning, a dialog out of a menu, two windows on top of each
 * other, beside a text field, and after many windows in one go (7195). Nothing is stored or sent.
 */
export default scenarioOf({
  id: 'connection.focus-return',
  texts: {
    title: 'Tastatur steht nach dem Schließen wieder am alten Platz',
    steps: {
      dialog: 'Nach einem Dialog: auf dem Knopf, der ihn geöffnet hat',
      page: 'Nach einer Vollbild-Seite: auf dem Knopf, der sie geöffnet hat',
      warning: 'Nach einer Warnung: auf dem Knopf, der sie geöffnet hat',
      menu: 'Nach einem Dialog aus einem Menü: auf dem Menü-Knopf',
      nested: 'Zwei Fenster übereinander: jedes gibt an seinen eigenen Knopf zurück',
      field: 'Neben einem Textfeld: im Feld, am Touch-Bildschirm auf dem Knopf',
      many: 'Viele Fenster schnell nacheinander: auf dem Knopf, der sie geöffnet hat',
    },
  },
  timeoutMs: 360_000,
  async run(ctx) {
    const { checkFocusReturn } = await import('@/app/lib/testmode/focus-return-check');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    // A call taken meanwhile would put the drawn windows out of reach.
    await withoutCalls(ctx.signal, async () => {
      for (const step of ['dialog', 'page', 'warning', 'menu', 'nested', 'field', 'many'] as const) await ctx.step(step, () => checkFocusReturn(step, ctx.signal));
    });
  },
});
