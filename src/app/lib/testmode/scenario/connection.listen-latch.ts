import { holdListenLatchWatch, isListening, listenLatchFailure, listenLatchReasonKeys } from '@/app/lib/listen-latch';
import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 3202br (0.35): the shared line's latch on a running device — open, no
 * failure, no notice; and the account watch (3202bb) holds nothing back once
 * the latch is open.
 */
export default scenarioOf({
  id: 'connection.listen-latch',
  texts: {
    title: 'Empfang eingerichtet',
    steps: {
      open: 'Leitung hört, kein Hinweis',
      held: 'Konto-Uhr lässt den offenen Empfang',
    },
  },
  async run(ctx) {
    await ctx.step('open', async () => {
      if (!isListening()) throw new Error('Riegel zu — die gemeinsame Leitung hört nicht');
      const failure = listenLatchFailure();
      if (failure !== null) throw new Error(`Empfang gilt als gestört: ${failure}`);
      if (listenLatchReasonKeys() !== null) throw new Error('Hinweis „Nachrichten kommen gerade nicht an" stünde');
    });
    await ctx.step('held', async () => {
      holdListenLatchWatch();
      if (!isListening() || listenLatchFailure() !== null) throw new Error('Anhalten der Uhr hat den offenen Riegel verändert');
    });
  },
});
