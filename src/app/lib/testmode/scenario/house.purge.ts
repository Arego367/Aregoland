import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7012 (card 6.98): a house cleared from this device leaves nothing behind
 * (house-purge-check.ts, made-up houses, nothing leaves the device).
 * `cleared`: one record in every store that keeps something per house, then
 * the clearing — none of the house's is left, a second house and an unknown
 * one keep all of theirs; the error names the store. `leftover`: what an older
 * version left of a cleared house goes with the sweep at start.
 */
export default scenarioOf({
  id: 'house.purge',
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/house-purge-check');
    const p = await check.purgeOpen(me.deviceId);
    try {
      await ctx.step('cleared', () => check.clearedWhole(p));
      await ctx.step('leftover', () => check.leftoverGoes());
    } finally {
      await p.done();
    }
  },
});
