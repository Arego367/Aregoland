import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 7137 (card 4 4.49): what is corrected or deleted in a chat holds on every own
 * device, a new one too (deleted-stays-check.ts) — the text a new device gets,
 * a deleted message handed over again, a deletion that is here before its
 * message, a chat deleted for both, and an id two chats share. Two made-up
 * conversations, cleared at the end.
 */
export default scenarioOf({
  id: 'chat.deleted-stays',
  texts: {
    title: 'Gelöscht bleibt gelöscht auf eigenen Geräten',
    steps: {
      corrected: 'Eine Korrektur gilt auch auf einem neuen eigenen Gerät, die neueste gewinnt',
      deleted: 'Eine gelöschte Nachricht kommt von keinem eigenen Gerät zurück',
      early: 'Ein Löschen gilt auch, wenn die Nachricht erst danach ankommt, aber nie für meine eigene',
      cleared: 'Ein für beide gelöschter Chat bleibt leer, Neues kommt an',
      foreign: 'Dieselbe Kennung in einem anderen Chat bleibt stehen',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { deletedStaysRun } = await import('@/app/lib/testmode/deleted-stays-check');
    const run = deletedStaysRun(newNonce());
    try {
      await ctx.step('corrected', () => run.corrected());
      await ctx.step('deleted', () => run.deleted());
      await ctx.step('early', () => run.early());
      await ctx.step('cleared', () => run.cleared());
      await ctx.step('foreign', () => run.foreign());
    } finally {
      run.done();
    }
  },
});
