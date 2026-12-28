import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { nestKeyHalf } from '@/app/lib/nest-pairing';
import { redeemNodePairCode } from '@/app/lib/node-pairing';
import { throwawayNodeKey, registerNodeCode } from '@/app/lib/testmode/scenario-shared';

export default scenarioOf({
  id: 'connection.node-pairing-code',
  // 3952: two registrations, each up to three asks of ROOT_SITE_ASK_MS.
  timeoutMs: 60_000,
  async run(ctx) {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    const key = await throwawayNodeKey();
    const code = await ctx.step('register', () => registerNodeCode(key, token, ctx.signal));
    await ctx.step('redeem', async () => {
      const r = await redeemNodePairCode(code + await nestKeyHalf(key.jwk, code));
      if (r.kind !== 'ok') throw new Error(`redeem answered ${r.kind}`);
      if (r.info.token !== token || r.info.deviceId !== key.deviceId) throw new Error('the code came back with another node');
    });
    await ctx.step('foreign-key', async () => {
      const other = await throwawayNodeKey();
      const code2 = await registerNodeCode(other, token, ctx.signal);
      const r = await redeemNodePairCode(code2 + await nestKeyHalf(key.jwk, code2));
      if (r.kind !== 'mismatch') throw new Error(`a code under another key answered ${r.kind}, not mismatch`);
    });
  },
});
