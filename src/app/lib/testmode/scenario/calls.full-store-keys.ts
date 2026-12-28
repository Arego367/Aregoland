import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6900 (card 11 11.12, card 0 0.48): a group call keeps its keys while the
 * key store is full (full-store-keys-check.ts). `own` — the own key made then
 * is there; `peers` — so are two partners' keys that came then, the second
 * does not push the first out; `gone` — the end of the call takes all of them
 * away. Made-up call and people, nothing is sent.
 */
export default scenarioOf({
  id: 'calls.full-store-keys',
  texts: {
    title: 'Gruppenanruf – Schlüssel bei vollem Speicher',
    steps: {
      own: 'Der eigene Anruf-Schlüssel ist da',
      peers: 'Die Schlüssel zweier anderer sind da',
      gone: 'Nach dem Anruf sind alle weg',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { fullStoreCall } = await import('@/app/lib/testmode/full-store-keys-check');
    const call = fullStoreCall(getTestBridge().identity.deviceId);
    try {
      await ctx.step('own', () => call.own());
      await ctx.step('peers', () => call.peers());
      await ctx.step('gone', () => call.gone());
    } finally {
      call.tidy();
    }
  },
});
