import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4477vq (card 5 5.51): the small chat at the foot of a shared list — the real strip
 * over a made-up conversation (list-chat-check.ts): the newest three of this list's
 * comments, an older one a pill led to and all after it, a new one stored in the 1:1 chat with the list on it, only a hint with
 * several members. Nothing leaves this device.
 */
export default scenarioOf({
  id: 'calendar.list-chat',
  texts: {
    title: 'Kleines Gespräch an einer geteilten Liste',
    steps: {
      empty: 'Ohne Kommentar steht der Hinweis da und kein Weg in den Chat',
      shown: 'Zu sehen sind die letzten drei Kommentare dieser Liste, gezählt werden alle',
      older: 'Ein älterer Kommentar, zu dem der Chat führt, bleibt stehen, auch wenn seine Markierung weg ist',
      folded: 'Eine zugeklappte Karte „Listen“ geht auf dem Weg zum Kommentar auf und bleibt offen',
      send: 'Ein Kommentar steht mit der Liste im Chat und wartet auf den Versand',
      several: 'Bei mehreren Mitgliedern steht nur der Hinweis',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { listChatRun } = await import('@/app/lib/testmode/list-chat-check');
    const chat = listChatRun(ctx.signal);
    try {
      await ctx.step('empty', async () => chat.empty());
      await ctx.step('shown', async () => chat.shown());
      await ctx.step('older', () => chat.older());
      await ctx.step('folded', () => chat.folded());
      await ctx.step('send', async () => chat.send());
      await ctx.step('several', async () => chat.several());
    } finally {
      chat.done();
    }
  },
});
