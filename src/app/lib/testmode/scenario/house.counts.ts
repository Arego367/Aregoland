import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6825 (cards 6.9, 0.26): a house count of one reads in the singular
 * (house-counts-check.ts). `rooms`: the real „Meine Räume" tab with one and
 * with two rooms and channels. `words`: every count text of the house has its
 * own form for one in German and English. Drawn off-screen, nothing stored or
 * sent.
 */
export default scenarioOf({
  id: 'house.counts',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { checkHouseCounts } = await import('@/app/lib/testmode/house-counts-check');
    for (const step of ['rooms', 'words'] as const) {
      await ctx.step(step, () => checkHouseCounts(step, ctx.signal));
    }
  },
});
