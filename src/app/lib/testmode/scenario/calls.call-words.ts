import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { pollFor } from '@/app/lib/testmode/scenario-shared';

/**
 * 6785 (card 6 6.25, card 11 11.12): the house and group call speaks the
 * app's language in every word (call-words-check.ts). `free` — no call runs
 * here, the drawn screen would take its sound route; `tiles` — the others'
 * tiles with the moderator's buttons and a guest, in Greek; `own` — the own
 * small picture without a camera and with the camera off. The app speaks
 * Greek for a moment and then its own language again.
 */
export default scenarioOf({
  id: 'calls.call-words',
  timeoutMs: 300_000,
  async run(ctx) {
    const { calls, houseCall } = getTestBridge();
    const check = await import('@/app/lib/testmode/call-words-check');
    try {
      await ctx.step('free', async () => {
        const quiet = await pollFor(async () => !servingPartnerCall() && !calls.inCall() && (houseCall?.now()?.state ?? 'idle') === 'idle', 240_000, ctx.signal);
        if (!quiet) throw new Error('es läuft durchgehend ein anderer Anruf (240 s gewartet)');
        setOwnCall('calling', null);
      });
      await ctx.step('tiles', () => check.checkTileWords(ctx.signal));
      await ctx.step('own', () => check.checkOwnPictureWords(ctx.signal));
    } finally {
      setOwnCall(null);
    }
  },
});
