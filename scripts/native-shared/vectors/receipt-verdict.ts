/**
 * Whether a received packet is filed — the receipt's verdict (P16, 4454bg,
 * card 0 part `delivery`): written by the web's own `receipt-verdict.ts` —
 * which verdicts make a receipt due, what a missing or throwing receive
 * branch means, and the chat history's stored yes: issued per stored message
 * by the one issuer, counted once, bound to its message id and its room; a
 * yes the history did not issue counts as not filed. Each step records what
 * came back and which room the caller was asked about.
 *
 * Since 4454bg the rules are the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_receipt_verdict.rs`).
 */
import { installEnv } from './env';

export async function build() {
  const env = installEnv('receipt-verdict-vectors-4454');
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const rv = await import('../../../src/app/lib/receipt-verdict');
    const steps: unknown[] = [];
    const tryIt = async (what: string, args: unknown, run: () => unknown) => {
      let ret: unknown;
      try { ret = await run(); } catch (e) { ret = { threw: String((e as Error).message ?? e) }; }
      steps.push({ do: what, args, ret: ret === undefined ? '(undefined)' : ret });
    };
    const issued: Record<string, unknown> = {};
    let issuer: ReturnType<typeof rv.claimStoredYesIssuer> | null = null;
    await tryIt('claim', null, () => { issuer = rv.claimStoredYesIssuer(); return 'claimed'; });
    await tryIt('claim', null, () => { rv.claimStoredYesIssuer(); return 'claimed'; });
    for (const [name, room, id] of [['y1', 'r1', 'm1'], ['y2', 'r1', 'm2'], ['y3', 'r2', 'm3'], ['y4', 'r1', 'm4']] as const) {
      await tryIt('yes', { name, room, id }, () => { issued[name] = issuer!.yes(room, id); return issued[name]; });
    }
    const redeem = async (name: string, id: string | undefined, room: string) => {
      const asked: string[] = [];
      const v = name === 'forged' ? { filed: 'yes' } : name === 'FILED' ? rv.FILED : name === 'not-yet' ? rv.notYetFiled('weil') : name === 'never' ? rv.neverFiled('nie') : issued[name];
      await tryIt('redeem', { name, id: id ?? null, room }, async () => ({
        verdict: await rv.settleStoredReceipt(v as never, { id, roomMatches: (r) => { asked.push(r); return r === room; } }),
        asked,
      }));
    };
    await redeem('y1', 'm1', 'r1');
    await redeem('y1', 'm1', 'r1');
    await redeem('y2', 'm9', 'r1');
    await redeem('y3', 'm3', 'r9');
    await redeem('y4', undefined, 'r1');
    await redeem('forged', 'm1', 'r1');
    await redeem('FILED', 'm1', 'r1');
    await redeem('not-yet', 'm1', 'r1');
    await redeem('never', 'm1', 'r1');
    for (const name of ['y1', 'y2', 'forged', 'FILED']) {
      const v = name === 'forged' ? { filed: 'yes' } : name === 'FILED' ? rv.FILED : issued[name];
      await tryIt('vouchedId', { name }, () => rv.vouchedIdOf(v as never));
    }
    await tryIt('vouchedId', { name: 'not-yet' }, () => rv.vouchedIdOf(rv.notYetFiled('x')));
    for (const [name, v] of [['yes', rv.FILED], ['never', rv.neverFiled('n')], ['not-yet', rv.notYetFiled('x')]] as const) {
      await tryIt('due', { name }, () => rv.receiptIsDue(v));
    }
    await tryIt('settle', { result: 'undefined' }, () => rv.settleReceipt(undefined));
    await tryIt('settle', { result: 'throws' }, () => rv.settleReceipt(Promise.reject(new Error('voll'))));
    await tryIt('settle', { result: 'never' }, () => rv.settleReceipt(Promise.resolve(rv.neverFiled('n'))));
    await tryIt('release', null, () => { issuer!.release(); issuer!.release(); return 'released'; });
    await tryIt('yes', { name: 'after', room: 'r1', id: 'm5' }, () => issuer!.yes('r1', 'm5'));
    await tryIt('claim', null, () => { issuer = rv.claimStoredYesIssuer(); return 'claimed'; });
    await tryIt('yes', { name: 'y5', room: 'r5', id: 'm5' }, () => { issued.y5 = issuer!.yes('r5', 'm5'); return issued.y5; });
    await redeem('y5', 'm5', 'r5');
    return { about: 'whether a received packet is filed (4454bg, card 0 part `delivery`)', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return JSON.stringify(doc.steps).includes('"filed":"yes"') ? [] : ['receipt-verdict: no yes was ever redeemed'];
}
