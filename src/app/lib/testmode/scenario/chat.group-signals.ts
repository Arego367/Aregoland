import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7140 (card 4 4.89, 4.64): a message its author corrects or deletes in a group
 * changes on a member's device, nobody else's does (group-signals-check.ts); the
 * menu of the real chat screen offers „Für alle löschen" on my own message only.
 */
export default scenarioOf({
  id: 'chat.group-signals',
  texts: {
    title: 'Geändert und gelöscht in einer Gruppe',
    steps: {
      author: 'Ändert oder löscht jemand seine Nachricht, ist sie auch hier geändert oder weg',
      foreign: 'Ein anderes Mitglied ändert weder fremde Nachrichten noch meine',
      early: 'Ein Löschen gilt auch, wenn die Nachricht erst danach ankommt',
      queue: 'Was auf ein Mitglied wartet, behält seine Gruppe',
      menu: '„Für alle löschen“ steht nur an meiner eigenen Nachricht',
    },
  },
  timeoutMs: 285_000,
  async run(ctx) {
    await whenCards();
    const { groupSignalsRun } = await import('@/app/lib/testmode/group-signals-check');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    // A call taken meanwhile would put the drawn windows out of reach.
    await withoutCalls(ctx.signal, async () => {
      const run = await groupSignalsRun(ctx.signal);
      try {
        await ctx.step('author', () => run.author());
        await ctx.step('foreign', () => run.foreign());
        await ctx.step('early', () => run.early());
        await ctx.step('queue', () => run.queue());
        await ctx.step('menu', () => run.menu());
      } finally {
        run.end();
      }
    });
  },
});
