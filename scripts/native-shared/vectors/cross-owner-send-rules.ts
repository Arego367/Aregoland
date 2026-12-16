/**
 * The sender's rules of a copy sealed for one member (5987b, card 0 §0.134.8,
 * card 10 10.51): what `cross-owner-delivery.ts` decided by itself — when a
 * try starts (an empty target, this device under its page or house id, one
 * running), where its bytes come from (own, rebuilt from the house file,
 * missing) and a rebuilt copy's length, which answers end the wait for the
 * offer and for the chunks and what each comes to (sent, no own cloud,
 * another try; stream on), the last chunk, whether a copy travels to the own
 * devices, whether my Nest carries it, its receipt, deadline (30 days from
 * the parking) and second put (65 s), a carried copy delivered, and what a
 * flush takes.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const DAY = 24 * 60 * 60 * 1000;

export async function build() {
  const env = installEnv('cross-owner-send-rules-5987b');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/cross-owner-send-rules');
  const cases: Array<{ name: string; fn: string; args: string; ret: string | null }> = [];
  const add = (name: string, fn: string, args: unknown, run: () => unknown) => {
    let ret: string | null;
    try {
      ret = J(run());
    } catch (e) {
      ret = `throws ${(e as Error).name}`;
    }
    cases.push({ name, fn, args: JSON.stringify(args), ret });
  };

  // ── the attempt ──
  const ids = ['', 'AC-DEV-A', 'AC-DEV-H', 'AC-DEV-B'];
  for (const target of ids) {
    for (const meIn of ['AC-DEV-A', 'AC-DEV-H']) {
      for (const running of [false, true]) {
        const a = { target, me: 'AC-DEV-A', meIn, running };
        add(`attempt: target ${target || 'none'} meIn ${meIn} running ${running}`, 'xoMayAttempt', a, () => W.xoMayAttempt(a));
      }
    }
  }
  const noMe = { target: 'AC-DEV-B', me: '', meIn: '', running: false };
  add('attempt: no identity', 'xoMayAttempt', noMe, () => W.xoMayAttempt(noMe));

  // ── the bytes ──
  const holdings: Array<[string, Record<string, unknown>]> = [
    ['none', {}], ['idb', { blobInIdb: true }], ['idb false', { blobInIdb: false }], ['b64', { blobB64: 'UFd2MQ==' }],
    ['b64 empty', { blobB64: '' }], ['both', { blobInIdb: true, blobB64: 'UFd2MQ==' }], ['idb 1', { blobInIdb: 1 }],
    ['idb 0', { blobInIdb: 0 }], ['idb null', { blobInIdb: null }], ['b64 object', { blobB64: {} }], ['idb text', { blobInIdb: 'yes' }],
  ];
  for (const [name, item] of holdings) add(`holds: ${name}`, 'xoHoldsBytes', item, () => W.xoHoldsBytes(item));
  for (const own of [false, true]) {
    for (const holds of [false, true]) add(`bytes: own ${own} holds ${holds}`, 'xoBytesWay', { own, holds }, () => W.xoBytesWay({ own, holds }));
  }
  for (const [len, total] of [[107, 107], [106, 107], [108, 107], [0, 0], [0, 1]]) {
    add(`rebuilt: ${len} of ${total}`, 'xoRebuiltFits', { len, total }, () => W.xoRebuiltFits(len, total));
  }

  // ── the answers ──
  const ops = ['offer', 'accept', 'reject', 'chunk', 'ack', 'fail', 'cancel', '', 'ACK'];
  for (const stage of ['offer', 'stream'] as const) {
    for (const op of ops) add(`settles: ${stage} ${op || 'empty'}`, 'xoReplySettles', { stage, op }, () => W.xoReplySettles(stage, op));
    const replies: Array<[string, { op: string; reason?: unknown; error?: unknown } | null]> = [
      ['none', null],
      ['accept', { op: 'accept' }],
      ['ack', { op: 'ack' }],
      ['reject no_cloud', { op: 'reject', reason: 'no_cloud' }],
      ['reject error', { op: 'reject', reason: 'error' }],
      ['reject quota', { op: 'reject', reason: 'quota' }],
      ['reject too_large', { op: 'reject', reason: 'too_large' }],
      ['reject no reason', { op: 'reject' }],
      ['reject error no_cloud', { op: 'reject', error: 'no_cloud' }],
      ['fail no_cloud', { op: 'fail', error: 'no_cloud' }],
      ['fail too_large', { op: 'fail', error: 'too_large' }],
      ['fail store_failed', { op: 'fail', error: 'store_failed' }],
      ['fail reason no_cloud', { op: 'fail', reason: 'no_cloud' }],
      ['fail no error', { op: 'fail' }],
      ['cancel', { op: 'cancel' }],
      ['chunk', { op: 'chunk' }],
    ];
    for (const [name, reply] of replies) add(`verdict: ${stage} ${name}`, 'xoReplyVerdict', { stage, reply }, () => W.xoReplyVerdict(stage, reply));
  }
  for (const [seq, chunks] of [[0, 1], [0, 2], [1, 2], [2, 2], [401, 402], [-1, 0]]) {
    add(`last: ${seq} of ${chunks}`, 'xoChunkLast', { seq, chunks }, () => W.xoChunkLast(seq, chunks));
  }

  // ── the own devices and the own Nest ──
  for (const spaceId of ['', 'sp-1']) {
    for (const meIn of ['AC-DEV-A', 'AC-DEV-H', '']) {
      const a = { spaceId, me: 'AC-DEV-A', meIn };
      add(`travels: space ${spaceId || 'none'} meIn ${meIn || 'none'}`, 'xoTravels', a, () => W.xoTravels(a));
    }
  }
  for (const travels of [false, true]) {
    for (const status of ['pending', 'no_cloud', '']) {
      for (const target of ['', 'AC-DEV-A', 'AC-DEV-B']) {
        for (const me of ['', 'AC-DEV-A']) {
          const a = { travels, status, target, me };
          add(`carry: travels ${travels} ${status || 'nostatus'} target ${target || 'none'} me ${me || 'none'}`, 'xoCarryMay', a, () => W.xoCarryMay(a));
        }
      }
    }
  }
  for (const id of ['d-1', '', 'a:b', 'ü-ß']) add(`receipt: ${id || 'empty'}`, 'xoCarryReceipt', { id }, () => W.xoCarryReceipt(id));
  const ats: Array<[string, unknown]> = [
    ['now', FIXED_NOW], ['a day ago', FIXED_NOW - DAY], ['zero', 0], ['future', FIXED_NOW + DAY], ['text', String(FIXED_NOW)],
    ['NaN', NaN], ['Infinity', Infinity], ['none', undefined], ['null', null], ['fraction', FIXED_NOW + 0.5],
  ];
  for (const [name, at] of ats) add(`deadline: ${name}`, 'xoCarryDeadline', { queuedAt: J(at), now: FIXED_NOW }, () => W.xoCarryDeadline(at, FIXED_NOW));
  add('retry', 'xoCarryRetryMs', {}, () => W.xoCarryRetryMs());
  for (const recipient of ['', 'AC-DEV-B']) {
    for (const hasOrder of [false, true]) {
      for (const tombstonedAt of [0, -5, 1, FIXED_NOW]) {
        const a = { recipient, hasOrder, tombstonedAt };
        add(`done: recipient ${recipient || 'none'} order ${hasOrder} tomb ${tombstonedAt}`, 'xoCarryDone', a, () => W.xoCarryDone(a));
      }
    }
  }

  // ── the flush ──
  for (const online of [undefined, '', 'AC-DEV-B', 'AC-DEV-C']) {
    for (const recipient of ['AC-DEV-B', '']) {
      add(`flush takes: ${recipient || 'none'} online ${online ?? 'all'}`, 'xoFlushTakes', { recipient, online: online ?? null }, () => W.xoFlushTakes(recipient, online));
    }
    add(`flush carries: online ${online ?? 'all'}`, 'xoFlushCarries', { online: online ?? null }, () => W.xoFlushCarries(online));
  }

  return {
    note: 'Cross-owner sender rules (5987b): every case is one function of cross-owner-send-rules.ts with its arguments (args, JSON text) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('attempt: target AC-DEV-H meIn AC-DEV-H running false') !== 'false') bad.push('cross-owner-send-rules: a copy is offered to this device under its house id');
  if (ret('verdict: stream fail too_large') !== '{"next":"done","result":"queued_offline","outbox":"keep"}') bad.push('cross-owner-send-rules: a failed transfer ends the parked copy');
  if (ret('verdict: offer reject no_cloud') !== '{"next":"done","result":"no_cloud","outbox":"noCloud"}') bad.push('cross-owner-send-rules: no own cloud is not marked');
  if (ret('carry: travels true pending target AC-DEV-A me AC-DEV-A') !== 'false') bad.push('cross-owner-send-rules: my Nest carries a copy to myself');
  return bad;
}
