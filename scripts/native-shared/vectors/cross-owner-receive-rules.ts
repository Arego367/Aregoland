/**
 * The receiver's rules of a copy sealed for one member (5987c, card 0
 * §0.134.8, card 10 10.51): what `cross-owner-delivery.ts` decided by itself
 * on the receiving side — which cross-owner message may be looked at (sender, this device under either id, the delivery id, the
 * envelope's house), who may answer my own running sending, who may send me
 * a copy (both members, the sender not removed), whose chunks and cancel
 * count and when a copy is whole, the checks before filing in their order,
 * the second sealing, what the sender is answered, and a carried copy's
 * gates and outcome.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('cross-owner-receive-rules-5987c');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/cross-owner-receive-rules');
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

  // ── the message ──

  const msgs: Array<[string, { deliveryId?: unknown; space_id?: unknown }]> = [
    ['good', { deliveryId: 'd-1', space_id: 'sp-1' }],
    ['other house', { deliveryId: 'd-1', space_id: 'sp-2' }],
    ['no house', { deliveryId: 'd-1' }],
    ['house number', { deliveryId: 'd-1', space_id: 5 }],
    ['id number', { deliveryId: 5, space_id: 'sp-1' }],
    ['no id', { space_id: 'sp-1' }],
  ];
  for (const sender of ['', 'AC-DEV-A', 'AC-DEV-H', 'AC-DEV-B']) {
    for (const [mname, msg] of msgs) {
      for (const envelopeSpace of [undefined, '', 'sp-1']) {
        const a = { sender, me: 'AC-DEV-A', meIn: 'AC-DEV-H', msg, envelopeSpace };
        add(`incoming: ${sender || 'none'} ${mname} envelope ${envelopeSpace ?? 'none'}`, 'xoIncomingGate', a, () => W.xoIncomingGate(a));
      }
    }
  }

  // ── an answer to my own sending ──
  for (const op of ['offer', 'accept', 'reject', 'chunk', 'ack', 'fail', 'cancel', '']) {
    for (const running of [null, 'AC-DEV-B', 'AC-DEV-C']) {
      const a = { op, running, sender: 'AC-DEV-B' };
      add(`route: ${op || 'empty'} running ${running ?? 'none'}`, 'xoReplyRoute', a, () => W.xoReplyRoute(a));
    }
  }

  // ── who may send me a copy ──
  for (const spaceId of ['', 'sp-1']) {
    for (const sender of ['', 'AC-DEV-B']) {
      for (const me of ['', 'AC-DEV-A']) {
        for (const meMember of [false, true]) {
          for (const senderMember of [false, true]) {
            for (const senderRemoved of [false, true]) {
              const a = { spaceId, sender, me, meMember, senderMember, senderRemoved };
              add(`shares: ${spaceId || 'nohouse'} ${sender || 'nosender'} ${me || 'nome'} me ${meMember} sender ${senderMember} removed ${senderRemoved}`, 'xoShares', a, () => W.xoShares(a));
            }
          }
        }
      }
    }
  }

  // ── the chunks ──
  for (const running of [null, 'AC-DEV-B', 'AC-DEV-C', '']) {
    for (const sender of ['AC-DEV-B', '']) add(`transfer: running ${running ?? 'none'} sender ${sender || 'none'}`, 'xoTransferFrom', { running, sender }, () => W.xoTransferFrom(running, sender));
  }
  for (const [lastSeq, count] of [[null, 0], [null, 3], [0, 1], [0, 0], [2, 3], [2, 2], [2, 4], [401, 402]] as Array<[number | null, number]>) {
    add(`whole: last ${lastSeq ?? 'none'} count ${count}`, 'xoChunksWhole', { lastSeq, count }, () => W.xoChunksWhole(lastSeq, count));
  }

  // ── filing ──
  for (const identity of [false, true]) {
    for (const shares of [false, true]) {
      for (const [len, total] of [[107, 107], [106, 107], [0, 0]]) {
        for (const pwcv1 of [false, true]) {
          const a = { identity, shares, len, total, pwcv1 };
          add(`file: identity ${identity} shares ${shares} ${len}/${total} pwcv1 ${pwcv1}`, 'xoFileCheck', a, () => W.xoFileCheck(a));
        }
      }
    }
  }
  for (const [house, me] of [['AC-DEV-A', 'AC-DEV-A'], ['AC-DEV-H', 'AC-DEV-A'], ['', 'AC-DEV-A']]) add(`reseal: ${house || 'none'} for ${me}`, 'xoReseal', { house, me }, () => W.xoReseal(house, me));
  for (const stored of [false, true]) add(`filed: ${stored}`, 'xoFiled', { stored }, () => W.xoFiled(stored));
  for (const out of ['ack', 'no_cloud', 'size_mismatch', 'bad_blob', 'store_failed', 'no_identity', '', null]) add(`answer: ${out ?? 'none'}`, 'xoFinalAnswer', { out }, () => W.xoFinalAnswer(out));

  // ── a carried copy ──
  const offer = (o: Record<string, unknown> = {}) => ({ kind: 'cross-owner-delivery', space_id: 'sp-1', deliveryId: 'd-1', op: 'offer', totalBytes: 107, ...o });
  const offers: Array<[string, unknown]> = [
    ['good', offer()], ['chunk', offer({ op: 'chunk' })], ['house number', offer({ space_id: 5 })], ['no house', { ...offer(), space_id: undefined }],
    ['other kind', offer({ kind: 'x' })], ['no id', { ...offer(), deliveryId: undefined }], ['size text', offer({ totalBytes: '107' })],
    ['null', null], ['text', 'offer'],
  ];
  for (const [oname, o] of offers) {
    for (const [sender, size] of [['AC-DEV-B', 107], ['AC-DEV-B', 106], ['AC-DEV-A', 107], ['AC-DEV-H', 107], ['', 107]] as Array<[string, number]>) {
      for (const me of ['AC-DEV-A', '']) {
        const a = { me, sender, meIn: 'AC-DEV-H', offer: o, size };
        add(`carried: ${oname} from ${sender || 'none'} size ${size} me ${me || 'none'}`, 'xoCarriedGate', { ...a, offer: J(o) }, () => W.xoCarriedGate(a));
      }
    }
  }
  for (const stage of ['offer', 'file'] as const) {
    for (const answer of [null, 'accept', 'ack', 'no_cloud', 'quota', 'too_large', 'size_mismatch', 'store_failed', '']) {
      add(`carried answer: ${stage} ${answer ?? 'none'}`, 'xoCarriedAnswer', { stage, answer }, () => W.xoCarriedAnswer(stage, answer));
    }
  }

  return {
    note: 'Cross-owner receiver rules (5987c): every case is one function of cross-owner-receive-rules.ts with its arguments (args, JSON text) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('shares: sp-1 AC-DEV-B AC-DEV-A me true sender true removed true') !== 'false') bad.push('cross-owner-receive-rules: a sender removed from the house may send a copy');
  if (ret('route: ack running AC-DEV-C') !== '"drop"') bad.push('cross-owner-receive-rules: another device may answer my sending');
  if (ret('incoming: AC-DEV-B good envelope sp-1') !== 'true') bad.push('cross-owner-receive-rules: a good message is not looked at');
  if (ret('carried: good from AC-DEV-B size 106 me AC-DEV-A') !== 'false') bad.push('cross-owner-receive-rules: a carried copy of another size is taken');
  return bad;
}
