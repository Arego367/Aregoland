import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 7218 (card 4 4.89): „Für mich löschen" on a message nobody has yet
 * (take-back-check.ts): text, picture and correction leave the queue, in a
 * group only while no member has it, with a cleared chat too, and the sealed
 * copy leaves the relay mailbox, also when the network was off at the moment
 * of deleting. The way between two people's devices, the closed app and a
 * contact's Nest are the checklist's.
 */
export default scenarioOf({
  id: 'chat.take-back',
  texts: {
    title: 'Vor der Zustellung gelöscht kommt nie an',
    steps: {
      one: 'Eine gelöschte Nachricht und ein gelöschtes Bild warten nicht mehr auf den Versand',
      received: 'In der Gruppe geht nichts mehr hinaus, solange sie niemand hat, sonst bekommen sie auch die anderen',
      chat: 'Auch ein geleerter Chat sendet nichts mehr nach',
      relay: 'Die versiegelte Kopie verschwindet vom Relay, auch wenn das Netz beim Löschen weg war',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const { takeBackRun } = await import('@/app/lib/testmode/take-back-check');
    const run = await takeBackRun(newNonce());
    try {
      await ctx.step('one', () => run.one());
      await ctx.step('received', () => run.received());
      await ctx.step('chat', () => run.chat());
      await ctx.step('relay', () => run.relay());
    } finally {
      await run.end();
    }
  },
});
