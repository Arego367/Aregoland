import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7134 (card 4 4.61, card 0 0.1.8, 0.1.33): a call that rings while a window of
 * the app is open is accepted and declined with one tap, by finger, keyboard and
 * screen reader (ring-over-dialog-check.ts): over a dialog, a warning, a menu.
 * The caller is made up, nothing rings and nothing is sent.
 */
export default scenarioOf({
  id: 'calls.ring-over-dialog',
  texts: {
    title: 'Anruf klingelt über einem offenen Fenster',
    steps: {
      dialog: 'Über einem Dialog: Annehmen und Ablehnen gehen mit einem Tipp',
      warning: 'Dasselbe über einer Warnfrage',
      menu: 'Dasselbe über einem offenen Menü',
    },
  },
  timeoutMs: 330_000,
  async run(ctx) {
    const { checkRingOver } = await import('@/app/lib/testmode/ring-over-dialog-check');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    // A call taken meanwhile would put the drawn window out of reach.
    await withoutCalls(ctx.signal, async () => {
      for (const step of ['dialog', 'warning', 'menu'] as const) await ctx.step(step, () => checkRingOver(step, ctx.signal));
    });
  },
});
