import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/** 4476ie (card 4 4.79): an account key counts only through the device that stands for it (account-key-proof-check.ts). */
export default scenarioOf({
  id: 'connection.account-key-proof',
  texts: {
    title: 'Konto-Schlüssel: nur mit dem Beleg des Geräts',
    steps: {
      certificate: 'Ein echter Beleg gilt, ein untergeschobener nicht',
      chain: 'Eine veränderte oder fremde Nachricht gilt nicht',
      own: 'Der eigene Beleg gilt beim Gegenüber',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { identity } = getTestBridge();
    const check = await import('@/app/lib/testmode/account-key-proof-check');
    const keys = await check.proofKeys();
    await ctx.step('certificate', () => check.certificateHolds(keys));
    await ctx.step('chain', () => check.chainHolds(keys, newNonce()));
    const why = check.ownCertMissing();
    if (why) ctx.skip('own', why);
    else await ctx.step('own', () => check.ownCertHolds(identity));
  },
});
