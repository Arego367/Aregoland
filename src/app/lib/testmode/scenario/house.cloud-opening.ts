import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7168 (cards 10.7, 6.74): the open house cloud asks the members once per
 * opening (house-cloud-opening-check.ts), on the real view of a made-up
 * house. `opens`: opening asks. `redraws`: ten redraws with a new key object
 * ask nobody. `returns`: back online, it asks again. Nothing is sent.
 */
export default scenarioOf({
  id: 'house.cloud-opening',
  texts: {
    title: 'Haus-Wolke: fragt die Mitglieder einmal je Öffnen',
    steps: {
      opens: 'Beim Öffnen fragt die Haus-Wolke die Mitglieder',
      redraws: 'Offen stehend fragt sie beim Neuzeichnen niemanden noch einmal',
      returns: 'Wieder online fragt sie nach',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const { openingOpen } = await import('@/app/lib/testmode/house-cloud-opening-check');
    const p = await openingOpen(ctx.signal, me.deviceId, getSigningKey(me));
    try {
      await ctx.step('opens', () => p.opens());
      await ctx.step('redraws', () => p.redraws());
      await ctx.step('returns', () => p.returns());
    } finally {
      p.done();
    }
  },
});
