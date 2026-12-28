import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { hasPrivacyConsent } from '@/app/lib/privacy-consent';
import { ownAccountKnown } from '@/app/lib/testmode/scenario-shared';

/**
 * 3412 (card 3.1): the account on this device stands — the privacy consent of
 * the current version is stored (the start waits on it before the identity
 * goes into the app), the identity is in the app, and the server knows the
 * account (`/whoami` with the owner's proof answers `ok`).
 */
export default scenarioOf({
  id: 'connection.account',
  texts: {
    title: 'Konto auf diesem Gerät',
    steps: {
      consent: 'Datenschutz-Zustimmung gespeichert',
      identity: 'Identität in der App',
      whoami: 'Server kennt das Konto',
    },
  },
  // 3913: three whoami asks (3 × 7 s + pauses) and the health probe of a stall.
  timeoutMs: 40_000,
  async run(ctx) {
    await ctx.step('consent', async () => {
      if (!hasPrivacyConsent()) throw new Error('keine Datenschutz-Zustimmung zur aktuellen Fassung gespeichert');
    });
    const identity = await ctx.step('identity', async () => getTestBridge().identity);
    await ctx.step('whoami', async () => {
      await ownAccountKnown(identity);
    });
  },
});
