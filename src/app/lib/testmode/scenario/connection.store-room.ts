import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6897 (card 0 0.48): the key store has room left (store-room-check.ts).
 * `measure` — it can be read, its figures travel with the result; `room` — on
 * WebKit, whose store ends at 5 MiB, red before it is full, naming by weight
 * what fills it. 6943h: `measure` also tidies the test runs' deletion notes.
 */
export default scenarioOf({
  id: 'connection.store-room',
  texts: {
    title: 'Speicher – es ist noch Platz',
    steps: {
      measure: 'Der Speicher lässt sich messen',
      room: 'Es ist noch genug Platz',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { storeRoom } = await import('@/app/lib/testmode/store-room-check');
    const room = await ctx.step('measure', async () => storeRoom(navigator.userAgent));
    ctx.figures?.(room.figures);
    await ctx.step('room', async () => { if (room.red) throw new Error(room.red); });
  },
});
