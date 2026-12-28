import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { enqueueOrder, loadOrders, removeOrders } from '@/app/lib/delivery-queue';

/**
 * 5522c (0.56): the delivery queue on this device's own engine and store.
 * One test order is parked under `testlauf-queue@testlauf` — a target with an
 * identity mark, so it never travels to a sister device — read back 300 times
 * (each read answers it, and the reads stay cheap: since 5522a an unchanged
 * queue is not copied into the core again), then removed, and the removal is
 * seen at once. A leftover of a broken run is cleared first.
 */
const DELIVERY_QUEUE_TEST_TARGET = 'testlauf-queue@testlauf';

const DELIVERY_QUEUE_READS = 300;

/** Average per read; the kind2 PC needed ~6 ms per read of its ~480 k queue before 5522a. */
const DELIVERY_QUEUE_READ_MAX_MS = 3;

export default scenarioOf({
  id: 'connection.delivery-queue',
  texts: {
    title: 'Warteschlange der Zustellung',
    steps: {
      park: 'Test-Auftrag ablegen',
      reads: '300-mal zurücklesen, schnell',
      remove: 'Test-Auftrag entfernen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const target = DELIVERY_QUEUE_TEST_TARGET;
    const receipt = `testlauf-${Date.now().toString(36)}`;
    const left = loadOrders(target).map((o) => o.receipt);
    if (left.length) removeOrders(target, left);
    try {
      await ctx.step('park', async () => {
        if (!enqueueOrder('text', null, target, receipt, { msgId: receipt })) throw new Error('the queue did not park the order');
        const mine = loadOrders(target).filter((o) => o.receipt === receipt);
        if (mine.length !== 1) throw new Error(`read back ${mine.length} orders instead of 1`);
      });
      await ctx.step('reads', async () => {
        const start = performance.now();
        for (let n = 0; n < DELIVERY_QUEUE_READS; n++) {
          const got = loadOrders(target);
          if (got.length !== 1 || got[0].receipt !== receipt) throw new Error(`read ${n + 1} answered ${got.length} orders`);
        }
        const each = (performance.now() - start) / DELIVERY_QUEUE_READS;
        if (each > DELIVERY_QUEUE_READ_MAX_MS) throw new Error(`a read took ${each.toFixed(2)} ms on average (limit ${DELIVERY_QUEUE_READ_MAX_MS} ms)`);
      });
      await ctx.step('remove', async () => {
        const gone = removeOrders(target, [receipt]);
        if (gone.length !== 1) throw new Error(`removed ${gone.length} orders instead of 1`);
        const still = loadOrders(target).length;
        if (still !== 0) throw new Error(`${still} orders still read after the removal`);
      });
    } finally {
      const rest = loadOrders(target).map((o) => o.receipt);
      if (rest.length) removeOrders(target, rest);
    }
  },
});
