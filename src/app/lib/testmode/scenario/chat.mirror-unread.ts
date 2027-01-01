import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 7234 (card 4 4.2, 4.49, 4.129): a contact's message reaches one own device
 * and comes to this one from there (mirror-unread-check.ts). The Menschen list
 * that stands open shows it at once, with its text and its count; what was read
 * elsewhere, what I wrote myself and what a new device gets from before is not
 * counted. One made-up conversation, gone again at the end; nothing is sent.
 */
export default scenarioOf({
  id: 'chat.mirror-unread',
  texts: {
    title: 'Nachricht vom eigenen anderen Gerät steht in der offenen Menschen-Liste',
    steps: {
      open: 'Die offene Liste zeigt Text und Ungelesen-Zahl sofort',
      twice: 'Dieselbe Nachricht noch einmal zählt nicht doppelt',
      own: 'Eine eigene Nachricht vom anderen Gerät zählt nicht',
      read: 'Nach dem Lesen zählt nur, was danach kommt',
      old: 'Alte Nachrichten auf einem neuen Gerät zählen nicht',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { mirrorUnreadRun } = await import('@/app/lib/testmode/mirror-unread-check');
    const run = mirrorUnreadRun(newNonce(), ctx.signal);
    try {
      await ctx.step('open', () => run.open());
      await ctx.step('twice', () => run.twice());
      await ctx.step('own', () => run.own());
      await ctx.step('read', () => run.read());
      await ctx.step('old', () => run.old());
    } finally {
      run.done();
    }
  },
});
