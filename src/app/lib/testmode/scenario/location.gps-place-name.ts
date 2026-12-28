import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getShellInfo, isMissingNativeCommand, nativeReverseGeocode } from '@/app/lib/native/bridge';

/**
 * 3526 (card 3.6): the weather's GPS entry is named by the phone's own place
 * lookup. Asks it for a fixed point (Berlin's centre on the forecast grid — no
 * position of this device, no location permission needed) and wants a name
 * back. Only the Android app has the lookup; elsewhere nothing to check. A
 * shell from before 3526 lacks the command: green, it keeps „Mein Standort".
 */
export default scenarioOf({
  id: 'location.gps-place-name',
  texts: {
    title: 'Ortsname über die Ortssuche des Handys',
    steps: {
      lookup: 'Ortssuche nach einem festen Ort fragen',
      name: 'Ort hat einen Namen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    if (getShellInfo()?.platform !== 'android') return;
    let answer: { name?: string } | null;
    try {
      answer = await ctx.step('lookup', () => nativeReverseGeocode(52.52, 13.4, 'de'));
    } catch (err) {
      if (isMissingNativeCommand(err)) return;
      throw err;
    }
    await ctx.step('name', async () => {
      if (!answer?.name?.trim()) throw new Error('Die Ortssuche des Handys fand keinen Namen (kein Netz oder keine Ortssuche auf dem Gerät)');
    });
  },
});
