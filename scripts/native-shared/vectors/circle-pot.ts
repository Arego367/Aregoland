/**
 * The circle queues in the delivery pot (4454ai, card 0 part `delivery`):
 * written by the web's own `circle-pot.ts` —
 *
 *   * writing a queue's whole list (`writeCircleQueue`): items without a
 *     receipt mark get a fresh slot, items with one keep it with their
 *     deadline and counter, items that are no objects fall out, the shelf
 *     holds or does not per queue, a room that is no pair room refuses;
 *   * reading it back (`loadCircleQueue`): each order as its item with the
 *     receipt marks (`order`, `attempts`, `triesUntil`) put back;
 *   * which family a queue lives in (circle, chat, house);
 *   * whether this device may deliver an item now (`mayDeliverCircleItem`),
 *     the rooms of a queue (`circleQueueRooms`), the move of a legacy queue
 *     and the house orders of a space dropped (`dropHouseOrdersOfSpace`).
 *
 * The clock is set per step; each step records its result and the stored
 * queue text. Since 4454ai the mapping is the core's; the committed file is
 * the web's behaviour from before (`core/tests/vectors_circle_pot.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const ME = 'AL-ME-0001';
const R1 = `${ME}:AL-PEER-0002`;
const R2 = `${ME}:AL-PEER-0003`;
const T0 = FIXED_NOW;

type Step = Record<string, unknown> & { op: string; now: number };

const pin = (id: string, extra: Record<string, unknown> = {}) => ({ id, groupId: 'g1', text: `T ${id}`, ...extra });

const STEPS: Step[] = [
  { op: 'write', now: T0, room: R1, queue: 'pinboard', kind: 'group-area', items: [pin('a'), pin('b'), null, 'junk', [1], pin('c', { _receipt: { order: 'c-known', attempts: 2, triesUntil: T0 + 99, extra: 'x' } })] },
  { op: 'load', now: T0 + 1, room: R1, queue: 'pinboard' },
  { op: 'rooms', now: T0 + 1, queue: 'pinboard' },
  { op: 'write', now: T0 + 2, room: R1, queue: 'pinboard', kind: 'group-area', items: ['@load:R1:pinboard:0', pin('d', { item: { groupId: 'g2' } })] },
  { op: 'load', now: T0 + 3, room: R1, queue: 'pinboard' },
  { op: 'write', now: T0 + 4, room: R1, queue: 'timeline', kind: 'group-timeline', items: [{ evt: { groupId: 'g3', type: 'x' } }] },
  { op: 'write', now: T0 + 5, room: R2, queue: 'edit', kind: 'message-edit', items: [{ msgId: 'm1', text: 'neu' }] },
  { op: 'write', now: T0 + 6, room: R2, queue: 'booking', kind: 'booking', items: [{ spaceId: 's1', id: 'b1' }, { msg: { spaceId: 's1' }, id: 'b2' }, { spaceId: 's2', id: 'b3' }] },
  { op: 'write', now: T0 + 7, room: R1, queue: 'absence', kind: 'absence', items: [{ spaceId: 's1', id: 'ab1' }] },
  { op: 'load', now: T0 + 8, room: R2, queue: 'booking' },
  { op: 'load', now: T0 + 8, room: R2, queue: 'edit' },
  { op: 'load', now: T0 + 8, room: R1, queue: 'timeline' },
  { op: 'rooms', now: T0 + 8, queue: 'booking' },
  { op: 'may', now: T0 + 9, room: R1, queue: 'pinboard', item: '@load:R1:pinboard:0', ack: true },
  { op: 'may', now: T0 + 10, room: R1, queue: 'pinboard', item: '@load:R1:pinboard:0', ack: true },
  { op: 'may', now: T0 + 11, room: R1, queue: 'pinboard', item: pin('zz', { _receipt: { order: 'nope' } }), ack: true },
  { op: 'may', now: T0 + 12, room: 'no-room', queue: 'pinboard', item: pin('a'), ack: true },
  { op: 'dropSpace', now: T0 + 13, space: 's1' },
  { op: 'dropSpace', now: T0 + 14, space: '' },
  { op: 'load', now: T0 + 15, room: R2, queue: 'booking' },
  { op: 'write', now: T0 + 16, room: 'no-room', queue: 'pinboard', kind: 'group-area', items: [pin('e')] },
  { op: 'legacy', now: T0 + 17, prefix: 'aregoland_poll_pending_', queue: 'poll', kind: 'group-area', seed: { [R1]: [{ id: 'p1', groupId: 'g1' }, null], [R2]: [{ id: 'p2', groupId: 'g1' }], 'no-room': [{ id: 'p3' }] } },
  { op: 'load', now: T0 + 18, room: R1, queue: 'poll' },
  { op: 'write', now: T0 + 19, room: R1, queue: 'pinboard', kind: 'group-area', items: [] },
];

export async function build() {
  const env = installEnv('circle-pot-vectors-4454');
  const g = globalThis as Record<string, any>;
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realError = console.error;
  try {
    g.Date = ClockDate;
    console.error = () => {};
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich' }));
    const cp = await import('../../../src/app/lib/circle-pot');
    const { localKeyFamily } = await import('../../../src/app/lib/local-store');
    const q = await import('../../../src/app/lib/delivery-queue');
    const loaded = new Map<string, unknown[]>();
    // '@load:R1:pinboard:0' — item 0 of the last read of R1's pinboard queue.
    const ref = (v: unknown): unknown => {
      if (typeof v !== 'string' || !v.startsWith('@load:')) return v;
      const [, r, queue, i] = v.split(':');
      return (loaded.get(`${r}:${queue}`) ?? [])[Number(i)];
    };
    // The fresh slot ids drawn in each step (the env's draw, recorded for the replay).
    let drawn: string[] = [];
    const realUuid = crypto.randomUUID.bind(crypto);
    (crypto as { randomUUID: () => string }).randomUUID = () => { const u = realUuid(); drawn.push(u); return u as ReturnType<Crypto['randomUUID']>; };
    const steps = [];
    for (const s of STEPS) {
      drawn = [];
      clock = s.now;
      const a = s as Record<string, any>;
      const room = a.room;
      let result: unknown = null;
      switch (s.op) {
        case 'write': result = cp.writeCircleQueue(room, a.queue, a.kind, (a.items as unknown[]).map(ref)); break;
        case 'load': {
          const items = cp.loadCircleQueue<unknown>(room, a.queue);
          loaded.set(`${room === R1 ? 'R1' : room === R2 ? 'R2' : room}:${a.queue}`, items);
          result = items;
          break;
        }
        case 'rooms': result = cp.circleQueueRooms(a.queue); break;
        case 'may': result = cp.mayDeliverCircleItem(room, ref(a.item), a.ack, a.queue); break;
        case 'dropSpace': result = cp.dropHouseOrdersOfSpace(a.space); break;
        case 'legacy': {
          const fam = localKeyFamily(a.prefix, { stays: 'transport', why: 'a legacy circle queue (vector seed)' });
          for (const [r, list] of Object.entries(a.seed as Record<string, unknown[]>)) localStorage.setItem(`${a.prefix}${r}`, JSON.stringify(list));
          result = cp.moveLegacyCircleQueue(a.prefix, (r) => fam(r), a.queue, a.kind);
          break;
        }
        default: throw new Error(`circle-pot: unknown op ${s.op}`);
      }
      q.flushDeliveryAttempts();
      const legacy: Record<string, string | null> = {};
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith('aregoland_poll_pending_')) legacy[k] = localStorage.getItem(k); }
      steps.push({ args: JSON.stringify(s), result, drawn: drawn.map((u) => `c-${u.replace(/-/g, '')}`), stored: localStorage.getItem('aregoland_delivery_queue'), legacy });
    }
    return { about: 'the circle queues in the delivery pot (4454ai, card 0 part `delivery`)', me: ME, steps };
  } finally {
    g.Date = RealDate;
    console.error = realError;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.steps.some((s) => JSON.parse(s.args).op === 'may' && s.result === true)) bad.push('circle-pot: no item was ever deliverable');
  return bad;
}
