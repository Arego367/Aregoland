import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6785: the emergency hotlines (card 1 2.3.4) speak the app's language around
 * the numbers (emergency-words-check.ts), drawn in Greek: `tab` — the help
 * area's list; `lock` — the same list on a lock. Names of organisations and
 * numbers stand unchanged; every number is still there. Nothing is dialled.
 */
export default scenarioOf({
  id: 'connection.emergency-words',
  texts: {
    title: 'Notfall-Nummern in der App-Sprache',
    steps: {
      tab: 'Liste in der Hilfe auf Griechisch',
      lock: 'Liste auf der Sperre auf Griechisch',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const check = await import('@/app/lib/testmode/emergency-words-check');
    await ctx.step('tab', () => check.checkTabWords(ctx.signal));
    await ctx.step('lock', () => check.checkLockWords(ctx.signal));
  },
});
