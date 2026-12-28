import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { loadCallPiece, pollFor, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 6831 (card 4 4.133, 4.61; card 6 6.25; card 11 11.12): the system takes the
 * microphone of a running call, or sharing the screen fails — the call window
 * says so and a tap brings the microphone back (own-trouble-check.ts). `one` —
 * 1:1 · `house` — the house and group call, one engine and one window.
 */
export default scenarioOf({
  id: 'calls.own-trouble',
  texts: {
    title: 'Anruf: Mikrofon weg oder Teilen geht nicht – das Fenster sagt es',
    steps: {
      free: 'Mikrofon frei',
      one: 'Anruf zu zweit: Kreis, Satz, und ein Tipp holt das Mikrofon zurück',
      house: 'Haus- und Gruppenanruf: Kreis, Satz, und ein Tipp holt das Mikrofon zurück',
    },
  },
  timeoutMs: 330_000,
  async run(ctx) {
    const { calls, houseCall } = getTestBridge();
    const check = await import('@/app/lib/testmode/own-trouble-check');
    try {
      const { CallManager } = await ctx.step('free', async () => {
        const quiet = await pollFor(async () => !servingPartnerCall() && !calls.inCall() && !pageHidden() && (houseCall?.now()?.state ?? 'idle') === 'idle', HOUSE_CALL_WAIT_MS, ctx.signal);
        if (!quiet) throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein anderer Anruf läuft'})`);
        const piece = await loadCallPiece();
        setOwnCall('calling', null);
        return piece;
      });
      await ctx.step('one', () => check.checkOwnTroubleOneToOne(CallManager, ctx.signal));
      await ctx.step('house', () => check.checkOwnTroubleInHouse(ctx.signal));
    } finally {
      setOwnCall(null);
    }
  },
});
