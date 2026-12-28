import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { HouseCallWire } from '@/app/lib/testmode/house-call-wire';
import { newNonce } from '@/app/lib/testmode/peer';
import { pictureDrawn, pollFor, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 6842 (card 4 4.126, 4.135; card 6 6.25): the Linux app's REAL screen capture
 * — the desktop's picker, answered by the test app's shell (screen-capture-check.ts),
 * one still window in the sharer's own view, and the captured screen at the other
 * end of a call. `kind2` stands at 12, where
 * a call refuses the share, so the picture goes onto A's picture line of the
 * group call engine; the share's own line is `calls.screen-share`'s. Two calls of
 * this page over the stand-in line, as in `calls.mid-call-media`.
 */
const SCREEN_CAPTURE_WAIT_MS = 45_000;

export default scenarioOf({
  id: 'calls.screen-capture',
  texts: {
    title: 'Linux-App: Bildschirm wirklich aufnehmen',
    steps: {
      free: 'Mikrofon frei',
      cancel: 'Auswahl des Systems kommt, Abbrechen gilt nicht als Fehler',
      window: 'Ein stilles Fenster gewählt: die eigene Ansicht zeigt es, auch wenn sie erst später entsteht',
      share: 'Bildschirm gewählt: die Aufnahme liefert ein Bild',
      seen: 'Die Gegenseite sieht den Bildschirm',
      stop: 'Nach dem Beenden ist das Bild weg',
    },
  },
  timeoutMs: 300_000,
  async run(ctx) {
    const { calls } = getTestBridge();
    const check = await import('@/app/lib/testmode/screen-capture-check');
    const cannot = await check.whyNoPicker();
    if (cannot) {
      for (const step of ['free', 'cancel', 'window', 'share', 'seen', 'stop']) ctx.skip(step, cannot);
      return;
    }
    await ctx.step('free', async () => {
      const quiet = await pollFor(async () => !servingPartnerCall() && !calls.inCall() && !pageHidden(), HOUSE_CALL_WAIT_MS, ctx.signal);
      if (!quiet) throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
      setOwnCall('calling', null);
    });
    const errors: string[] = [];
    let a: SpaceCallManager | null = null;
    let b: SpaceCallManager | null = null;
    let screen: MediaStream | null = null;
    let still = () => {};
    try {
      await ctx.step('cancel', async () => {
        ctx.figures?.({ cancelPickerMs: await check.checkCancel() });
      });
      await ctx.step('window', async () => {
        ctx.figures?.({ windowPickerMs: await check.checkStillWindow(ctx.signal) });
      });
      still = check.keepScreenMoving();
      await ctx.step('share', async () => {
        const got = await check.captureScreen();
        screen = got.stream;
        ctx.figures?.({ sharePickerMs: got.pickerMs });
        if (!await pictureDrawn(() => got.stream.getVideoTracks()[0], SCREEN_CAPTURE_WAIT_MS, ctx.signal)) throw new Error('die Aufnahme läuft, liefert aber kein Bild');
      });
      const wire = new HouseCallWire(`testlauf-${newNonce()}`);
      const engine = () => new SpaceCallManager({
        onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
        onError: (e) => { errors.push(e.code); },
        onCameraProblem: () => {},
        onModeratorsChange: () => {}, onKicked: () => {}, onMutedByModerator: () => {}, onScreenShareChange: () => {},
      }, wire.open);
      const [idA, idB] = ['testlauf-a', 'testlauf-b'];
      const [callA, callB] = [engine(), engine()];
      a = callA;
      b = callB;
      const pictureAtB = () => callB.getParticipants().find((p) => p.deviceId === idA)?.stream?.getVideoTracks()[0];
      await ctx.step('seen', async () => {
        void callA.join(wire.spaceId, idA, 'audio', wire.e2ee(idA));
        if (!await pollFor(async () => callA.getState() === 'active', SCREEN_CAPTURE_WAIT_MS, ctx.signal)) throw new Error(`A kam nicht in den Anruf (${callA.getState()} ${errors.join(', ')})`);
        void callB.join(wire.spaceId, idB, 'audio', wire.e2ee(idB));
        if (!await pollFor(async () => callA.isPeerConnected(idB) && callB.isPeerConnected(idA), SCREEN_CAPTURE_WAIT_MS, ctx.signal)) {
          throw new Error(`die Leitung zwischen A und B stand nicht (A ${callA.peerLineState(idB)}, B ${callB.peerLineState(idA)} ${errors.join(', ')})`);
        }
        callA.getLocalStream()?.addTrack(screen!.getVideoTracks()[0]);
        if (!await callA.setCamera(true)) throw new Error('der aufgenommene Bildschirm ging nicht auf die Leitung');
        const drawn = await pictureDrawn(pictureAtB, SCREEN_CAPTURE_WAIT_MS, ctx.signal);
        const decoded = async () => (await callB.peerPicturesDecoded(idA))?.reduce((x, y) => x + y, 0) ?? 0;
        const before = await decoded();
        const runs = drawn && await pollFor(async () => (await decoded()) >= before + 3, SCREEN_CAPTURE_WAIT_MS, ctx.signal);
        if (!runs) throw new Error(`B sieht den aufgenommenen Bildschirm nicht (${drawn ? 'Bild steht' : 'kein Bild'}, entschlüsselte Bilder ${await decoded()}, vorher ${before})`);
      });
      await ctx.step('stop', async () => {
        const track = screen!.getVideoTracks()[0];
        if (!await callA.setCamera(false)) throw new Error('das Teilen ging nicht aus');
        track.stop();
        if (track.readyState !== 'ended') throw new Error('die Aufnahme lief nach dem Beenden weiter');
        const gone = await pollFor(async () => { const t = pictureAtB(); return !t || t.muted || t.readyState === 'ended'; }, SCREEN_CAPTURE_WAIT_MS, ctx.signal);
        if (!gone) throw new Error('bei B blieb der Bildschirm stehen');
      });
    } finally {
      still();
      (screen as MediaStream | null)?.getTracks().forEach((t) => t.stop());
      for (const m of [b, a] as (SpaceCallManager | null)[]) {
        if (!m) continue;
        if (m.getState() !== 'idle') await m.leave().catch(() => {});
        m.destroy();
      }
      setOwnCall(null);
    }
  },
});
