/**
 * The travelling queue beyond `delivery-store.json` (4454q, card 0 part
 * `delivery`): what the web's `delivery-queue.ts` grew since the core's
 * queue was written (3642l), written by the web's own functions —
 *
 *   * a queue's whole list laid into the pot (`placeQueueOrders`, 4348): a
 *     fresh slot queued with a queue time that never repeats, a known one
 *     taking its changes (a lowered deadline kept, a raised or removed one a
 *     new round with the counter at zero, a counter raised into this
 *     device's slot, a changed order dropping its carried packet), a slot no
 *     longer listed removed with its deletion note, a slot read from the pot
 *     that is gone meanwhile not brought back; the store refusing (the
 *     shelf: held only where the queue says so — else the old list goes
 *     back), the writes held (`holdDeliveryWrites`: only counters and
 *     clearings wait, a new or changed entry is written at once);
 *   * the carried packet (`attachCarry`, 4332d): onto a parked order (by its
 *     receipt or its `ackId`), not over one it already carries, and — when
 *     the order is not parked yet — waiting 60 s for it (`enqueueOrder`);
 *   * the flush of the held writes: dropped when the stored text moved on or
 *     the device changed under an empty store;
 *   * `loadQueueOrders`, `targetsWithQueue`.
 *
 * Every step records its result, the stored queue text, the change events
 * and the device-sync changes. The clock is set per step.
 * Since 4454q the core's queue (`transport::delivery::order`) must give the
 * same (`core/tests/vectors_delivery_queue.rs`); the web switches in 4454u.
 */
import { FIXED_NOW, installEnv } from './env';

const KEY = 'aregoland_delivery_queue';
const ME = 'AL-ME-0001';
const P2 = 'AL-PEER-0002';
const P3 = 'AL-PEER-0003';
const T0 = FIXED_NOW;
const MIN = 60_000;

type Step = Record<string, unknown> & { op: string; now: number };

const slot = (receipt: string, fresh: boolean, order: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ receipt, fresh, kind: 'group-area', order, attempts: 0, ...extra });

const SCENARIOS: Array<{ name: string; me: string; steps: Step[] }> = [
  {
    name: 'place-queue',
    me: ME,
    steps: [
      { op: 'place', now: T0, target: P2, family: 'circle', queue: 'pinboard', slots: [slot('r1', true, { queue: 'pinboard', id: 'e1' }, { triesUntil: T0 + 60 * MIN })] },
      { op: 'place', now: T0, target: P2, family: 'circle', queue: 'pinboard', slots: [slot('r1', false, { queue: 'pinboard', id: 'e1' }, { triesUntil: T0 + 60 * MIN }), slot('r2', true, { queue: 'pinboard', id: 'e2' })] },
      { op: 'place', now: T0 + 1, target: P2, family: 'circle', queue: 'pinboard', slots: [slot('r1', false, { queue: 'pinboard', id: 'e1' }, { triesUntil: T0 + 30 * MIN, attempts: 2 }), slot('r2', false, { queue: 'pinboard', id: 'e2' })] },
      { op: 'place', now: T0 + 2, target: P2, family: 'circle', queue: 'pinboard', slots: [slot('r1', false, { queue: 'pinboard', id: 'e1' }, { triesUntil: T0 + 90 * MIN }), slot('r2', false, { queue: 'pinboard', id: 'e2', text: 'neu' })] },
      { op: 'place', now: T0 + 3, target: P2, family: 'circle', queue: 'pinboard', slots: [slot('r1', false, { queue: 'pinboard', id: 'e1' })] },
      { op: 'place', now: T0 + 4, target: P2, family: 'circle', queue: 'pinboard', slots: [slot('r1', false, { queue: 'pinboard', id: 'e1' }), slot('gone', false, { queue: 'pinboard', id: 'x' }), slot('', true, { queue: 'pinboard' }), slot('r1', true, { queue: 'pinboard', id: 'twice' })] },
      { op: 'place', now: T0 + 5, target: P3, family: 'circle', queue: 'bring', slots: [slot('b1', true, { queue: 'bring', id: 'b1' })] },
      { op: 'queueOrders', now: T0 + 6, target: P2, family: 'circle', queue: 'pinboard' },
      { op: 'targetsWithQueue', now: T0 + 6, family: 'circle', queue: 'bring' },
      { op: 'place', now: T0 + 7, target: '', family: 'circle', queue: 'pinboard', slots: [] },
      { op: 'place', now: T0 + 8, target: P2, family: 'circle', queue: 'pinboard', slots: [] },
    ],
  },
  {
    name: 'carry',
    me: ME,
    steps: [
      { op: 'carry', now: T0, target: P2, ids: ['m1'], carry: { sealed: 'packet-1' } },
      { op: 'enqueue', now: T0 + MIN - 1, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: { text: 'hallo' } },
      { op: 'carry', now: T0 + MIN, target: P2, ids: ['m1'], carry: { sealed: 'packet-2' } },
      { op: 'carry', now: T0 + MIN, target: P2, ids: ['ack-9'], carry: { sealed: 'packet-3' } },
      { op: 'enqueue', now: T0 + MIN + 1, family: 'task', kind: 'task', target: P2, receipt: 'ob-1', order: { ackId: 'ack-9' } },
      { op: 'carry', now: T0 + MIN + 2, target: P3, ids: ['late'], carry: { sealed: 'packet-4' } },
      { op: 'enqueue', now: T0 + 2 * MIN + 3, family: 'text', kind: 'message', target: P3, receipt: 'late', order: { text: 'zu spät' } },
      { op: 'carry', now: T0 + 2 * MIN + 4, target: P3, ids: [], carry: { sealed: 'x' } },
      { op: 'carry', now: T0 + 2 * MIN + 5, target: '', ids: ['late'], carry: { sealed: 'x' } },
      { op: 'carry', now: T0 + 2 * MIN + 6, target: P2, ids: ['ob-1', 'ack-9'], carry: { sealed: 'packet-5' } },
    ],
  },
  {
    name: 'flush-checks',
    me: ME,
    steps: [
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: { text: 'a' } },
      { op: 'attempt', now: T0 + 1, target: P2, receipt: 'm1' },
      { op: 'foreign', now: T0 + 2, text: '[]' },
      { op: 'flush', now: T0 + 3 },
      { op: 'enqueue', now: T0 + 4, family: 'text', kind: 'message', target: P2, receipt: 'm2', order: { text: 'b' } },
      { op: 'attempt', now: T0 + 5, target: P2, receipt: 'm2' },
      { op: 'flush', now: T0 + 6 },
    ],
  },
  // Last: a refused write leaves its list on the store's shelf (local-store.ts module state).
  {
    name: 'place-held-and-refused',
    me: ME,
    steps: [
      { op: 'place', now: T0, target: P2, family: 'circle', queue: 'poll', slots: [slot('p1', true, { queue: 'poll', id: 'p1' }, { triesUntil: T0 + 60 * MIN })] },
      { op: 'hold', now: T0 },
      { op: 'place', now: T0 + 1, target: P2, family: 'circle', queue: 'poll', slots: [slot('p1', false, { queue: 'poll', id: 'p1' }, { triesUntil: T0 + 60 * MIN, attempts: 3 })] },
      { op: 'place', now: T0 + 2, target: P2, family: 'circle', queue: 'poll', slots: [slot('p1', false, { queue: 'poll', id: 'p1' }, { triesUntil: T0 + 60 * MIN, attempts: 3 }), slot('p2', true, { queue: 'poll', id: 'p2' })] },
      { op: 'flush', now: T0 + 3 },
      { op: 'full', now: T0 + 4, on: true },
      { op: 'place', now: T0 + 5, target: P2, family: 'circle', queue: 'poll', slots: [slot('p1', false, { queue: 'poll', id: 'p1' }), slot('p2', false, { queue: 'poll', id: 'p2' }), slot('p3', true, { queue: 'poll', id: 'p3' })] },
      { op: 'place', now: T0 + 6, target: P2, family: 'circle', queue: 'poll', shelfHolds: true, slots: [slot('p1', false, { queue: 'poll', id: 'p1' }), slot('p2', false, { queue: 'poll', id: 'p2' }), slot('p4', true, { queue: 'poll', id: 'p4' })] },
      { op: 'full', now: T0 + 7, on: false },
      { op: 'queueOrders', now: T0 + 8, target: P2, family: 'circle', queue: 'poll' },
    ],
  },
];

export async function build() {
  const env = installEnv('delivery-queue-vectors-4454');
  const g = globalThis as Record<string, any>;
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realSet = g.setTimeout;
  const realClear = g.clearTimeout;
  const storage = env.storage as Storage & Record<string, any>;
  const realSetItem = storage.setItem.bind(storage);
  try {
    g.Date = ClockDate;
    g.setTimeout = () => ({ unref() {} });
    g.clearTimeout = () => {};
    let full = false;
    storage.setItem = (k: string, v: string) => {
      if (full && k === KEY) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }
      return realSetItem(k, v);
    };
    let events = 0;
    const win = (g.window ?? g) as Record<string, any>;
    const origDispatch = win.dispatchEvent?.bind(win);
    win.dispatchEvent = (e: Event) => { if (e.type === 'aregoland-delivery-queue-changed') events++; return origDispatch ? origDispatch(e) : true; };

    const engine = await import('../../../src/app/lib/sync-engine');
    void engine;
    const ds = await import('../../../src/app/lib/device-sync');
    let announced: Array<[string, string, string, string | null]> = [];
    const mgr = ds.getDeviceSync() as unknown as { broadcast(ev: Record<string, unknown>): Promise<void> };
    mgr.broadcast = async (ev) => { announced.push([String(ev.op), String(ev.pot), String(ev.id), ev.op === 'upsert' ? JSON.stringify(ev.item) : null]); };
    const q = await import('../../../src/app/lib/delivery-queue');
    q.initDeliveryQueueSync();

    const scenarios = [];
    for (const sc of SCENARIOS) {
      full = false;
      localStorage.clear();
      q.flushDeliveryAttempts();
      localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: sc.me, displayName: 'Ich' }));
      const steps = [];
      for (const s of sc.steps) {
        clock = s.now;
        announced = [];
        events = 0;
        const a = s as Record<string, any>;
        let result: unknown = null;
        switch (s.op) {
          case 'place': result = q.placeQueueOrders(a.target, a.family, a.queue, a.slots, a.shelfHolds ?? false); break;
          case 'queueOrders': result = q.loadQueueOrders(a.target, a.family, a.queue).map((o) => o.id); break;
          case 'targetsWithQueue': result = q.targetsWithQueue(a.family, a.queue); break;
          case 'hold': q.holdDeliveryWrites(); break;
          case 'flush': q.flushDeliveryAttempts(); break;
          case 'full': full = !!a.on; break;
          case 'carry': result = q.attachCarry(a.target, a.ids, a.carry); break;
          case 'enqueue': result = q.enqueueOrder(a.family, a.kind, a.target, a.receipt, a.order); break;
          case 'attempt': result = q.noteAttempt(a.target, a.receipt); break;
          case 'foreign': realSetItem(KEY, a.text); break;
          default: throw new Error(`delivery-queue: unknown op ${s.op}`);
        }
        await Promise.resolve();
        steps.push({ op: s.op, args: JSON.stringify(s), result, events, sync: announced, stored: localStorage.getItem(KEY) });
      }
      scenarios.push({ name: sc.name, steps });
    }
    return { about: 'the travelling queue beyond delivery-store.json (4454q): placeQueueOrders, the carried packet, held writes and their flush', scenarios };
  } finally {
    storage.setItem = realSetItem;
    g.Date = RealDate;
    g.setTimeout = realSet;
    g.clearTimeout = realClear;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.scenarios.some((s) => s.steps.some((st) => st.op === 'place' && st.result === false))) bad.push('delivery-queue: no refused place');
  return bad;
}
