import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { isAccountUnverified, isChildLocked } from '@/app/lib/child-lock';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 7091 (card 4.28): a person with two devices asks once and stands once
 * (two-device-request-check.ts). `once` — both devices ask, one row; `accept`
 * — no request row stays, the other device is answered; `leftover` — a row
 * from before goes by itself; `opens` — a folded row names its request;
 * `decline` — the no holds for the other device too.
 */
export default scenarioOf({
  id: 'connection.two-device-request',
  texts: {
    title: 'Kontaktanfrage von jemandem mit zwei Geräten',
    steps: {
      once: 'Fragen beide Geräte einer Person, steht eine Anfrage da',
      accept: 'Nach „Annehmen“ bleibt keine Anfrage übrig, auch wenn das zweite Gerät noch einmal fragt',
      leftover: 'Eine liegengebliebene Anfrage eines Kontakts verschwindet von selbst',
      opens: 'Steht die Anfrage in der Zeile eines Kontakts, öffnet das Antippen sie',
      decline: 'Nach „Ablehnen“ kommt die Anfrage auch vom zweiten Gerät nicht wieder',
    },
  },
  timeoutMs: 300_000,
  async run(ctx) {
    await whenCards();
    const { identity, manager } = getTestBridge();
    const why = isChildLocked() ? 'the account is locked: requests go to a real guardian device'
      : isAccountUnverified() ? 'level 0 without proof meets the wall' : null;
    if (why) { for (const s of ['once', 'accept', 'leftover', 'opens', 'decline']) ctx.skip(s, why); return; }
    const { twoDeviceRun } = await import('@/app/lib/testmode/two-device-request-check');
    let run: Awaited<ReturnType<typeof twoDeviceRun>> | null = null;
    try {
      await ctx.step('once', async () => {
        run = await twoDeviceRun(identity, manager, VIRTUAL_SERVER, ctx.signal);
        await run.once();
      });
      const r = run!;
      await ctx.step('accept', () => r.accept());
      await ctx.step('leftover', () => r.leftover());
      await ctx.step('opens', () => r.opens());
      await ctx.step('decline', () => r.decline());
    } finally {
      (run as Awaited<ReturnType<typeof twoDeviceRun>> | null)?.end();
    }
  },
});
