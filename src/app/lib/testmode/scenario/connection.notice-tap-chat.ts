import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7100 (card 4.69): a tapped „Neue Nachricht" opens the chat it reports
 * (notice-tap-check.ts). `tagged` — the wake's tags decide, not the chat with
 * older unread; `unknown` — tags of no chat here lead to the list; `waiting` — a
 * tap waiting on the list is redeemed only by the reported chat; `untagged` —
 * only what came with the notice counts; `kreis` — the same for Kreis news. The
 * tap on a real notice with the app ended is the checklist's P98.
 */
export default scenarioOf({
  id: 'connection.notice-tap-chat',
  texts: {
    title: 'Das Antippen einer Nachrichten-Meldung öffnet den gemeldeten Chat',
    steps: {
      tagged: 'Der gemeldete Chat geht auf, nicht der mit älterem Ungelesenem',
      unknown: 'Ist der gemeldete Chat noch nicht hier, bleibt es bei der Liste',
      waiting: 'Ein wartendes Antippen öffnet erst bei einer Nachricht aus dem gemeldeten Chat',
      untagged: 'Ohne Kennzeichen zählt nur, was mit der Meldung kam',
      kreis: 'Ältere Neuigkeiten im Kreis gelten nicht als die gemeldete',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { noticeTapRun } = await import('@/app/lib/testmode/notice-tap-check');
    const run = noticeTapRun();
    try {
      await ctx.step('tagged', () => run.tagged());
      await ctx.step('unknown', () => run.unknown());
      await ctx.step('waiting', () => run.waiting());
      await ctx.step('untagged', async () => { run.untagged(); });
      await ctx.step('kreis', async () => { run.kreis(); });
    } finally {
      run.end();
    }
  },
});
