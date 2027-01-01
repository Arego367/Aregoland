import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/** 4476ie (card 4 4.25): a deleted account tells its contacts, and there it reads „Gelöschtes Konto" (account-gone-check.ts). */
export default scenarioOf({
  id: 'connection.account-gone',
  texts: {
    title: 'Konto gelöscht: die Kontakte lesen „Gelöschtes Konto“',
    steps: {
      goodbye: 'Beim Löschen erfährt es jeder Kontakt, sonst niemand',
      contact: 'Beim Kontakt steht „Gelöschtes Konto“ ohne Bild, der Chat bleibt',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { identity, manager } = getTestBridge();
    const check = await import('@/app/lib/testmode/account-gone-check');
    const goodbye = await ctx.step('goodbye', async () => check.accountSaysGoodbye(identity));
    await ctx.step('contact', async () => check.contactReadsGone(manager, identity, goodbye, newNonce()));
  },
});
