import { whenCards } from '@/app/lib/core/app-core';
import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7179 (cards 2.7.2, 10.53): a deletion note that waits to be written is not
 * lost to another note of our own (deletion-notes-check.ts). Made-up notes;
 * nothing is sent.
 */
export default scenarioOf({
  id: 'connection.deletion-notes',
  texts: {
    title: 'Keine Lösch-Notiz geht verloren',
    steps: {
      kept: 'Eine wartende Lösch-Notiz bleibt, wenn die Haus-Wolke eine eigene schreibt',
      cleared: 'Eine dort aufgehobene Lösch-Notiz kommt nicht zurück',
      'other-hand': 'Eingespielte Lösch-Notizen gelten vor den wartenden',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const check = await import('@/app/lib/testmode/deletion-notes-check');
    try {
      await ctx.step('kept', async () => check.waitingKept());
      await ctx.step('cleared', async () => check.clearedStays());
      await ctx.step('other-hand', async () => check.otherHandWins());
    } finally {
      check.notesTidy();
    }
  },
});
