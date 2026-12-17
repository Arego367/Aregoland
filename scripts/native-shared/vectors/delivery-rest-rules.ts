/**
 * The delivery files' small rest (5987i, card 0 §0.134.8): what
 * `resend-wake.ts`, `ended-orders.ts`, `pair-knock.ts`, `delivery-queue.ts`,
 * `sending-ledger.ts`, `outbox-stall-check.ts` and `delivery-targets.ts` still
 * kept or decided themselves. `deliveryNumbers` — every named time and count;
 * `stallGrace` — new peers, peers that wait no more, give-ups before, at and
 * after the grace, a give-up of a peer not held, a repeated one;
 * `giveUpMarks` — payloads with and without an ack id, a circle queue and
 * item, a circle mark that reads, does not read, is the receipt or repeats,
 * and whether the circle mark was asked at all; `bookNeed` — every way.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('delivery-rest-rules-5987i');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/delivery-rest-rules');
  const cases: Array<{ name: string; fn: string; args: string; ret: string | null }> = [];
  const add = (name: string, fn: string, args: unknown, run: () => unknown) => {
    let ret: string | null;
    try {
      ret = J(run());
    } catch (e) {
      ret = `throws ${(e as Error).name}`;
    }
    cases.push({ name, fn, args: JSON.stringify(args) ?? 'undefined', ret });
  };

  add('numbers', 'deliveryNumbers', {}, () => W.deliveryNumbers());

  // ── stallGrace ──
  const NOW = 1_800_000_000_000;
  const G = 10 * 60 * 1000;
  const graces: Array<[string, string[], Array<[string, number]>, string[]]> = [
    ['nothing', [], [], []],
    ['new peers', ['P1', 'P2'], [], []],
    ['new peers given up at once', ['P1', 'P2'], [], ['P1', 'P2']],
    ['one waits no more', ['P2'], [['P1', NOW - G * 3], ['P2', NOW - 5]], []],
    ['before the grace', ['P1'], [['P1', NOW - G + 1]], ['P1']],
    ['at the grace', ['P1'], [['P1', NOW - G]], ['P1']],
    ['after the grace', ['P1', 'P2'], [['P1', NOW - G * 2], ['P2', NOW - 1]], ['P2', 'P1']],
    ['given up but not waiting', ['P2'], [['P1', NOW - G * 2]], ['P1']],
    ['given up twice', ['P1'], [['P1', NOW - G * 2]], ['P1', 'P1']],
    ['order kept', ['P3', 'P1', 'P2'], [['P2', NOW - 9], ['P1', NOW - 8]], []],
    ['since in the future', ['P1'], [['P1', NOW + G]], ['P1']],
    ['empty peer', ['', 'P1'], [['', NOW - G * 2]], ['']],
  ];
  for (const [n, waiting, held, giveUp] of graces) {
    add(`grace: ${n}`, 'stallGrace', { waiting, held, giveUp, now: NOW }, () => W.stallGrace(waiting, held, giveUp, NOW));
  }

  // ── giveUpMarks ──
  const payloads: Array<[string, unknown]> = [
    ['none', undefined], ['null', null], ['empty', {}], ['ack', { ackId: 'A1' }], ['empty ack', { ackId: '' }],
    ['number ack', { ackId: 7 }], ['ack is receipt', { ackId: 'R1' }], ['circle', { queue: 'moment', item: { id: 'x' } }],
    ['circle and ack', { queue: 'moment', item: { id: 'x' }, ackId: 'A1' }], ['queue without item', { queue: 'moment' }],
    ['item without queue', { item: { id: 'x' } }], ['number queue', { queue: 3, item: {} }], ['item a list', { queue: 'poll', item: [] }],
    ['item a text', { queue: 'poll', item: 'x' }], ['empty queue', { queue: '', item: {} }], ['a text', 'R1'],
  ];
  const circles: Array<[string, string | null]> = [['reads', 'C1'], ['unreadable', null], ['no receipt', 'no-receipt'], ['is the receipt', 'R1'], ['is the ack', 'A1']];
  for (const [pn, payload] of payloads) {
    for (const [cn, mark] of circles) {
      add(`marks: ${pn} · ${cn}`, 'giveUpMarks', { receipt: 'R1', payload: payload ?? null, circle: mark }, () => {
        let asked = 0;
        const marks = W.giveUpMarks('R1', payload, () => { asked++; return mark; });
        return { marks, asked };
      });
    }
  }

  // ── bookNeed ──
  for (const how of ['anchor-fanout', 'person-devices', 'direct', '', 'Anchor-Fanout', 'pair']) {
    add(`book: ${JSON.stringify(how)}`, 'bookNeed', { how }, () => W.bookNeed(how));
  }

  return {
    note: 'Delivery small rest (5987i): every case is one function of delivery-rest-rules.ts with its arguments (args, JSON text) and its answer (ret, JSON text); giveUpMarks also says how often the circle mark was asked.',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (!(ret('numbers') ?? '').includes('"pairKnockHoldMs":90000')) bad.push('delivery-rest-rules: the pair knock holds otherwise');
  if (ret('grace: before the grace') !== '{"held":[["P1",1799999400001]],"giveUp":[]}') bad.push('delivery-rest-rules: a peer is given up inside its session grace');
  if (ret('marks: empty · reads') !== '{"marks":["R1"],"asked":0}') bad.push('delivery-rest-rules: a circle mark is read for an order without a circle entry');
  return bad;
}
