import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { isAccountUnverified, isChildLocked, isInPersonContactOnly } from '@/app/lib/child-lock';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 6660 (cards 4.33, 4.17): a contact link opened on this device, its owners
 * accounts made for the run (contact-link-check.ts). `sent` — the dialog says
 * the request went, nobody stands in the list; `accept` — the owner's yes makes
 * the contact; `known` — the same person's next link keeps it; `offline` — an
 * owner offline at the tap gets the request within a minute of coming back
 * 112 s later (6682ai). A „no" is told to nobody,
 * so it is the state `sent` leaves.
 */
export default scenarioOf({
  id: 'connection.contact-link',
  texts: {
    title: 'Kontakt-Link fragt erst an',
    steps: {
      sent: 'Nach dem Tippen steht „Kontaktanfrage gesendet“, die Person noch nicht in der Liste',
      accept: 'Nach dem Ja steht die Person in der Liste',
      known: 'Wer schon Kontakt ist, bleibt in der Liste',
      offline: 'War die Person offline, kommt die Anfrage später an, und ihr Ja verbindet',
    },
  },
  // 7022: the usual run takes about 3 min; a full brake at the server may add 100 s at `sent` and at `offline`.
  timeoutMs: 600_000,
  async run(ctx) {
    await whenCards();
    if (isAccountUnverified() || isChildLocked() || isInPersonContactOnly()) {
      for (const s of ['sent', 'accept', 'known', 'offline']) ctx.skip(s, 'this account adds nobody by link');
      return;
    }
    const { identity, manager } = getTestBridge();
    const { contactLinkRun } = await import('@/app/lib/testmode/contact-link-check');
    const run = await contactLinkRun(identity, manager, VIRTUAL_SERVER, ctx.signal);
    try {
      await ctx.step('sent', () => run.sent());
      await ctx.step('accept', () => run.accept());
      await ctx.step('known', () => run.known());
      await ctx.step('offline', () => run.offline());
    } finally {
      run.end();
    }
  },
});
