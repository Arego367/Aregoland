import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { enqueueOrder, loadOrders, removeOrders } from '@/app/lib/delivery-queue';
import { giveUpDevice } from '@/app/lib/outbox-stall-check';
import { deliveryAsk } from '@/app/lib/core/delivery-core';

/**
 * 6359 (card 0.80, Aras 6307e/Q1698): a device not reached for 30 days is
 * given up. The core's window (30 days), its decision on made-up ledgers
 * (waited 31 days and never seen → given up; seen two days ago or waiting 29
 * days → not; a given-up mark holds until the device is seen AFTER it, then it
 * goes), and the removal on this device's own queue: one test order under
 * `testlauf-giveup@testlauf` (an identity target, it never travels) leaves
 * through `giveUpDevice`; `member-copy` (6575): the order of a house file for
 * a member beside it stays. Nothing is sent.
 */
export default scenarioOf({
  id: 'connection.give-up-device',
  texts: {
    title: 'Ein 30 Tage nicht erreichtes Gerät wird aufgegeben',
    steps: {
      window: 'Die Frist ist 30 Tage',
      decide: 'Aufgegeben wird nur ein Gerät, das 30 Tage wartet und so lange nicht gesehen wurde',
      mark: 'Die Marke hält, bis das Gerät danach wieder gesehen wird',
      remove: 'Seine wartenden Aufträge gehen aus der Warteschlange',
      'member-copy': 'Eine Haus-Datei für ein Mitglied wartet weiter',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const DAY = 86_400_000;
    const now = Date.now();
    const P = 'aaaaaa111111';
    type Plan = { ledger: string; giveUp: string[] };
    const plan = (ledger: object, seen: number | null): Plan =>
      deliveryAsk<Plan>({ q: 'stallPlan', ledger: JSON.stringify(ledger), now, peers: [{ peer: P, seen, deleted: false, asked: false }] });
    await ctx.step('window', async () => {
      const names = deliveryAsk<{ giveUpAfterMs?: number }>({ q: 'stallNames' });
      if (names.giveUpAfterMs !== 30 * DAY) throw new Error(`Aufgabe nach ${names.giveUpAfterMs} ms statt 30 Tagen`);
    });
    await ctx.step('decide', async () => {
      if (!plan({ [P]: { since: now - 31 * DAY } }, null).giveUp.includes(P)) throw new Error('ein Gerät, 31 Tage wartend und nie gesehen, wird nicht aufgegeben');
      if (plan({ [P]: { since: now - 31 * DAY } }, now - 2 * DAY).giveUp.length) throw new Error('ein vor zwei Tagen gesehenes Gerät wird aufgegeben');
      if (plan({ [P]: { since: now - 29 * DAY } }, null).giveUp.length) throw new Error('ein seit 29 Tagen wartendes Gerät wird aufgegeben');
    });
    await ctx.step('mark', async () => {
      const marked = { [P]: { since: now - DAY, gaveUp: now - 3_600_000 } };
      if (!plan(marked, now - 2 * 3_600_000).giveUp.includes(P)) throw new Error('ein aufgegebenes, seither nicht gesehenes Gerät wird nicht wieder aufgegeben');
      const back = plan(marked, now - 60_000);
      if (back.giveUp.length) throw new Error('ein nach der Aufgabe gesehenes Gerät wird weiter aufgegeben');
      if (back.ledger.includes('gaveUp')) throw new Error(`die Marke bleibt nach dem Wiedersehen: ${back.ledger}`);
    });
    await ctx.step('remove', async () => {
      const device = 'testlauf-giveup';
      const target = `${device}@testlauf`;
      const receipt = `testlauf-${now.toString(36)}`;
      const left = loadOrders(target).map((o) => o.receipt);
      if (left.length) removeOrders(target, left);
      try {
        if (!enqueueOrder('text', null, target, receipt, { msgId: receipt })) throw new Error('the queue did not park the order');
        const gone = giveUpDevice(device);
        if (gone !== 1) throw new Error(`giveUpDevice nahm ${gone} Aufträge statt 1`);
        const still = loadOrders(target).length;
        if (still !== 0) throw new Error(`${still} Aufträge liegen nach der Aufgabe noch`);
      } finally {
        const rest = loadOrders(target).map((o) => o.receipt);
        if (rest.length) removeOrders(target, rest);
      }
    });
    await ctx.step('member-copy', async () => {
      const device = 'testlauf-giveup';
      const target = `${device}@testlauf`;
      const receipt = `xo:testlauf-${now.toString(36)}`;
      try {
        if (!enqueueOrder('relay', null, target, receipt, { source: 'space-file-copy', spaceId: 'testlauf-haus', deliveryId: 'testlauf' })) throw new Error('the queue did not park the order');
        const gone = giveUpDevice(device);
        const kept = loadOrders(target).find((o) => o.receipt === receipt);
        if (gone !== 0 || !kept) throw new Error('die Haus-Datei für ein Mitglied geht mit der Aufgabe des Geräts');
        if (kept.triesUntil !== undefined) throw new Error('die Haus-Datei für ein Mitglied trägt eine Frist');
      } finally {
        const rest = loadOrders(target).map((o) => o.receipt);
        if (rest.length) removeOrders(target, rest);
      }
    });
  },
});
