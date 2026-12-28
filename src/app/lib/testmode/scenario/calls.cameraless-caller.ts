import { isLinuxWebKit } from '@/app/lib/frame-e2ee';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { loadCallPiece, pollFor, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 6847 (card 4 4.133, 4.135; card 6 6.25; card 11 11.12): who has no camera
 * sees the others in a video call (cameraless-call-check.ts). `refused`,
 * `missing` — 1:1, the caller's camera is refused or not there, the called
 * side's is on · `house-start`, `house-join` — the house and group engine.
 * After it camera and screen change on that line, and no picture stays standing;
 * the called side's real window says nothing about it while a screen is shared (6895).
 * Both ends are this device: in the Linux app two Linux apps call each other (6797).
 * `released` — the Linux app lets go of the lines of all these calls (6824).
 */
export default scenarioOf({
  id: 'calls.cameraless-caller',
  texts: {
    title: 'Videoanruf ohne eigene Kamera',
    steps: {
      free: 'Mikrofon frei',
      refused: 'Kamera gesperrt: der Anrufer sieht die Gegenseite',
      missing: 'Keine Kamera da: der Anrufer sieht die Gegenseite, danach bleibt kein Bild stehen, und solange der Bildschirm geteilt ist, steht keine Statuszeile da',
      'house-start': 'Haus-Anruf ohne Kamera begonnen: die anderen sind zu sehen',
      'house-join': 'Haus-Anruf ohne Kamera beigetreten: die anderen sind zu sehen',
    },
  },
  timeoutMs: 400_000,
  async run(ctx) {
    const { calls, houseCall } = getTestBridge();
    const check = await import('@/app/lib/testmode/cameraless-call-check');
    const since = Date.now();
    try {
      const { CallManager } = await ctx.step('free', async () => {
        const quiet = await pollFor(async () => !servingPartnerCall() && !calls.inCall() && !pageHidden() && (houseCall?.now()?.state ?? 'idle') === 'idle', HOUSE_CALL_WAIT_MS, ctx.signal);
        if (!quiet) throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein anderer Anruf läuft'})`);
        const piece = await loadCallPiece();
        setOwnCall('calling', null);
        return piece;
      });
      await ctx.step('refused', () => check.checkCamerelessCaller(CallManager, 'NotAllowedError', false, ctx.signal));
      await ctx.step('missing', () => check.checkCamerelessCaller(CallManager, 'NotFoundError', true, ctx.signal));
      await ctx.step('house-start', () => check.checkCamerelessInHouse(true, ctx.signal));
      await ctx.step('house-join', () => check.checkCamerelessInHouse(false, ctx.signal));
      if (isLinuxWebKit(navigator.userAgent)) await ctx.step('released', () => check.checkLinesLetGo(since, ctx.signal));
      else ctx.skip('released', 'only the Linux app holds ended lines');
    } finally {
      setOwnCall(null);
    }
  },
});
