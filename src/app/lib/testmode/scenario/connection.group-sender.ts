import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6660 (cards 4.87, 4.15): the sender in a group chat (group-sender-check.ts) —
 * a made-up group of this device drawn by the real chat screen. `names` — the
 * order of names; `chat` — picture and name at every message of somebody else;
 * `open` — a tap opens the member window; `later` — a name learned later.
 */
export default scenarioOf({
  id: 'connection.group-sender',
  texts: {
    title: 'Gruppen-Chat: Name und Bild an jeder Nachricht',
    steps: {
      names: 'Der Name kommt aus der richtigen Quelle und ist nie die Geräte-Kennung',
      chat: 'Neben jeder fremden Nachricht stehen Bild und Name, neben der eigenen nicht',
      open: 'Ein Tippen auf Bild oder Name öffnet das Fenster des Mitglieds',
      later: 'Ein später gelernter Name steht auch an der alten Nachricht',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const { identity } = getTestBridge();
    const { groupSenderRun } = await import('@/app/lib/testmode/group-sender-check');
    const run = await groupSenderRun(identity, ctx.signal);
    try {
      await ctx.step('names', () => run.names());
      await ctx.step('chat', () => run.chat());
      await ctx.step('open', () => run.open());
      await ctx.step('later', () => run.later());
    } finally {
      run.end();
    }
  },
});
