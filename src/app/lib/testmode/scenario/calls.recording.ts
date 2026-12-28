import { isLinuxWebKit } from '@/app/lib/frame-e2ee';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { loadCallPiece, pollFor, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 7069 (card 4 4.61, 4.133): the file of a recorded video call shows every
 * camera the other side turned on while it ran (call-recording-check.ts).
 * 7126: who agreed sees the recording and can end it (recording-sign-check.ts).
 * 7131: many recordings in a row, none empty or without its end (recording-whole-check.ts).
 */
export default scenarioOf({
  id: 'calls.recording',
  timeoutMs: 330_000,
  async run(ctx) {
    const { calls } = getTestBridge();
    const check = await import('@/app/lib/testmode/call-recording-check');
    try {
      const { CallManager } = await ctx.step('free', async () => {
        const quiet = await pollFor(async () => !servingPartnerCall() && !calls.inCall() && !pageHidden(), HOUSE_CALL_WAIT_MS, ctx.signal);
        if (!quiet) throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein anderer Anruf läuft'})`);
        const piece = await loadCallPiece();
        setOwnCall('calling', null);
        return piece;
      });
      await ctx.step('sign', async () => (await import('@/app/lib/testmode/recording-sign-check')).checkRecordingSign(ctx.signal));
      await ctx.step('many', async () => (await import('@/app/lib/testmode/recording-whole-check')).checkManyRecordings(ctx.signal));
      const file = await ctx.step('record', () => check.recordChangingCall(CallManager, ctx.signal));
      // WebKitGTK stamps picture and sound with two clocks, so its recorder never puts a picture beside sound.
      if (isLinuxWebKit(navigator.userAgent)) ctx.skip('played', 'the Linux app records no picture beside sound');
      else await ctx.step('played', () => check.checkRecordedPictures(file, ctx.signal));
    } finally {
      setOwnCall(null);
    }
  },
});
