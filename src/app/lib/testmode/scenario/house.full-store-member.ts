import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6904 (card 6 6.7, card 0 0.48): the founder takes a member in while the key
 * store is full (full-store-house-check.ts). `listed` — he stands in the house
 * list at once; `kept` — a further save does not lose him; `stored` — he is
 * really stored once there is room. Made-up house and people, nothing is sent.
 */
export default scenarioOf({
  id: 'house.full-store-member',
  texts: {
    title: 'Haus – neues Mitglied bei vollem Speicher',
    steps: {
      listed: 'Das neue Mitglied steht in der Hausliste',
      kept: 'Das nächste Speichern verliert es nicht',
      stored: 'Mit wieder Platz liegt es im Speicher',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { fullStoreHouse } = await import('@/app/lib/testmode/full-store-house-check');
    let seen: ReturnType<typeof fullStoreHouse> | null = null;
    await ctx.step('listed', async () => {
      seen = fullStoreHouse(getTestBridge().identity.deviceId);
      if (!seen.listed) throw new Error('voller Speicher: das neue Mitglied fehlt in der Hausliste');
    });
    await ctx.step('kept', async () => {
      if (!seen?.kept) throw new Error('voller Speicher: das nächste Speichern verlor das neue Mitglied');
    });
    await ctx.step('stored', async () => {
      if (!seen?.stored) throw new Error('wieder Platz, aber das neue Mitglied liegt nicht im Speicher');
    });
  },
});
