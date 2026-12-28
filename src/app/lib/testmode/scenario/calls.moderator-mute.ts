import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { pollFor } from '@/app/lib/testmode/scenario-shared';

/**
 * 6873 (card 6 6.25, card 11 11.12): the own microphone and camera button of
 * the house and group call says what the track does, also after a moderator's
 * mute (moderator-mute-check.ts). `free` — no call runs here; `muted` — A
 * mutes B, B's button says so; `on` — one tap and B's microphone runs again;
 * `own` — B mutes itself and back; `camera` — the same with a drawn camera.
 * Over the SFU: step `sfu-mute` of `house.node-call`.
 */
export default scenarioOf({
  id: 'calls.moderator-mute',
  texts: {
    title: 'Haus- und Gruppenanruf – vom Moderator stummgeschaltet',
    steps: {
      free: 'Kein anderer Anruf läuft',
      muted: 'Der eigene Mikrofonknopf zeigt stumm',
      on: 'Ein Tipp schaltet das Mikrofon wieder ein',
      own: 'Selbst stummschalten und wieder einschalten',
      camera: 'Dasselbe mit der Kamera',
    },
  },
  timeoutMs: 420_000,
  async run(ctx) {
    const { calls, houseCall } = getTestBridge();
    const check = await import('@/app/lib/testmode/moderator-mute-check');
    let call: Awaited<ReturnType<typeof check.mutedCall>> | null = null;
    try {
      await ctx.step('free', async () => {
        const quiet = await pollFor(async () => !servingPartnerCall() && !calls.inCall() && !pageHidden() && (houseCall?.now()?.state ?? 'idle') === 'idle', 240_000, ctx.signal);
        if (!quiet) throw new Error(`das Mikrofon wurde nicht frei (240 s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein anderer Anruf läuft'})`);
        setOwnCall('calling', null);
      });
      await ctx.step('muted', async () => {
        call = await check.mutedCall(ctx.signal);
        await call.muted('audio');
      });
      const c = call!;
      await ctx.step('on', () => c.tap('audio', true));
      await ctx.step('own', async () => {
        await c.tap('audio', false);
        await c.tap('audio', true);
      });
      await ctx.step('camera', async () => {
        await c.camera();
        await c.muted('video');
        await c.tap('video', true);
      });
    } finally {
      await (call as Awaited<ReturnType<typeof check.mutedCall>> | null)?.end();
      setOwnCall(null);
    }
  },
});
