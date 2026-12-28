import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6912k (card 4 4.81): a waiting share never takes the app down at the start
 * (waiting-share-check.ts). `broken` — one its handler cannot read keeps its
 * question; `early` — before the cards module stands the clearing waits, then
 * it takes the known one. The cold start itself is 11:P87.
 */
export default scenarioOf({
  id: 'connection.waiting-share',
  texts: {
    title: 'Start, während etwas Geteiltes wartet',
    steps: {
      broken: 'Unlesbares bleibt stehen, die App läuft',
      early: 'Vor dem Kalender gestartet: erst warten, dann aufräumen',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const check = await import('@/app/lib/testmode/waiting-share-check');
    await ctx.step('broken', async () => check.brokenShareStays());
    await ctx.step('early', () => check.earlyStartWaits());
  },
});
