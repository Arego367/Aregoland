import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7205 (card 0 0.3, 0.1.33): the messages of a chat and their menu with the
 * keyboard alone (chat-message-keys-check.ts), a made-up group drawn by the
 * real chat screen. The browser's own Tab and a screen reader stay by hand.
 */
export default scenarioOf({
  id: 'connection.chat-message-keys',
  texts: {
    title: 'Nachrichten im Chat sind mit der Tastatur erreichbar',
    steps: {
      stop: 'Tab erreicht die neueste Nachricht, alle zusammen sind ein Halt',
      arrows: 'Pfeiltasten, Pos1 und Ende gehen von Nachricht zu Nachricht',
      menu: 'Enter und Leertaste öffnen das Menü, Esc führt zur Nachricht zurück',
      inside: 'Was in der Nachricht steht, etwa ein Link, behält seine Tasten',
      reader: 'Jede Nachricht hat für den Screenreader einen Menü-Knopf',
    },
  },
  timeoutMs: 360_000,
  async run(ctx) {
    await whenCards();
    const { chatMessageKeysRun } = await import('@/app/lib/testmode/chat-message-keys-check');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    // A call taken meanwhile would put the drawn chat out of reach.
    await withoutCalls(ctx.signal, async () => {
      const run = await chatMessageKeysRun(ctx.signal);
      try {
        await ctx.step('stop', () => run.stop());
        await ctx.step('arrows', () => run.arrows());
        await ctx.step('menu', () => run.menu());
        await ctx.step('inside', () => run.inside());
        await ctx.step('reader', () => run.reader());
      } finally {
        run.end();
      }
    });
  },
});
