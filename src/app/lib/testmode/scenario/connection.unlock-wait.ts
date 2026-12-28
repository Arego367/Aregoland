import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6582 (card 2.8.2, 2.8.3): the app lock's brake counts down on the lock
 * screen (unlock-wait-check.ts). `count`: the seconds get fewer. `reopen`: opened
 * again within the wait the line stands and goes on. `gone`: it leaves with the
 * wait. No lock is switched on; the failure counter is cleared at the end.
 */
export default scenarioOf({
  id: 'connection.unlock-wait',
  texts: {
    title: 'Wartezeit am Sperr-Bildschirm zählt herunter',
    steps: {
      count: 'Die Sekunden werden weniger',
      reopen: 'Neu geöffnet steht die Wartezeit wieder da',
      gone: 'Nach der Wartezeit ist der Satz weg',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { checkUnlockWait } = await import('@/app/lib/testmode/unlock-wait-check');
    await checkUnlockWait(ctx.signal, (name, run) => ctx.step(name, run));
  },
});
