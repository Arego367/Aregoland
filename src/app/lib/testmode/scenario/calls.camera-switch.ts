import { type CallSignal } from '@/app/lib/p2p-manager';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { checkCameraButton, checkCameraProblem, checkCameraProblemAtStart, checkOwnCamerasSwitch } from '@/app/lib/testmode/camera-problem-check';
import { CAMERA_BUSY_WAIT_MS, cameraRefusal, hasCamera, loadCallPiece, pictureDrawn, pollFor, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 4893 (card 4 4.133): the camera switches in a running 1:1 call — a voice
 * call becomes a video call and back, without hanging up. Two calls of this
 * page talk to each other: the same `CallManager` as between two devices, its
 * signals handed across in memory. A voice call is answered; side A turns its
 * camera on, and B gets A's picture through the call's own renegotiation;
 * A turns it off again, A's camera is free and B's picture track goes mute
 * (its window goes back to the voice call). The call runs on through both. A
 * device without a camera runs the voice call and stops there; the speaker
 * rule of a video call is held in `calls.audio-route` („rule").
 */
const CAMERA_SWITCH_WAIT_MS = 15_000;

export default scenarioOf({
  id: 'calls.camera-switch',
  // 5225: 80 s more for a camera that gave no frame and is asked again.
  timeoutMs: 320_000,
  async run(ctx) {
    const { calls } = getTestBridge();
    const { CallManager } = await ctx.step('free', async () => {
      const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
      while (servingPartnerCall() || calls.inCall() || pageHidden()) {
        if (Date.now() >= giveUp || ctx.signal.aborted) {
          throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      const piece = await loadCallPiece();
      setOwnCall('calling', null);
      return piece;
    });
    const a = new CallManager();
    const b = new CallManager();
    a.setDeviceIds('testlauf-a', 'testlauf-b');
    b.setDeviceIds('testlauf-b', 'testlauf-a');
    // Across as over a line: later, never in the sender's own breath.
    const across = (to: typeof a, back: () => (s: CallSignal) => Promise<boolean>) => async (s: CallSignal) => {
      const copy = JSON.parse(JSON.stringify(s)) as CallSignal;
      setTimeout(() => { void to.handleSignal(copy, back()); }, 0);
      return true;
    };
    const sendA: (s: CallSignal) => Promise<boolean> = across(b, () => sendB);
    const sendB: (s: CallSignal) => Promise<boolean> = across(a, () => sendA);
    const bothActive = () => a.getState() === 'active' && b.getState() === 'active';
    const remoteVideo = () => b.getRemoteStream()?.getVideoTracks() ?? [];
    try {
      await ctx.step('voice', async () => {
        void a.startCall('audio', sendA);
        if (!await pollFor(async () => b.getState() === 'incoming', CAMERA_SWITCH_WAIT_MS, ctx.signal)) {
          throw new Error(`der Sprachanruf klingelte nicht (A ${a.getState()}, B ${b.getState()})`);
        }
        await b.acceptCall();
        if (!await pollFor(async () => bothActive(), CAMERA_SWITCH_WAIT_MS, ctx.signal)) {
          // 4910: safari-mac stayed at „connecting" on both sides — the text
          // carries each side's network path (candidates, pairs) to say why.
          throw new Error(`der Sprachanruf kam nicht zustande (A ${a.getState()}, B ${b.getState()}; A: ${await a.iceReport()}; B: ${await b.iceReport()})`);
        }
        if (a.getLocalStream()?.getVideoTracks().length) throw new Error('der Sprachanruf nahm die Kamera');
      });
      const camera = await ctx.step('camera', async () => {
        // 6809: a camera that does not come on says why — here without needing one.
        await checkCameraProblemAtStart();
        await checkCameraProblem('Kamera an', () => a.setCamera(true), () => a.getCameraProblem());
        await checkCameraButton(a, ctx.signal);
        if (!bothActive()) throw new Error(`der Anruf endete an der fehlenden Kamera (A ${a.getState()}, B ${b.getState()})`);
        return hasCamera();
      });
      if (!camera) {
        ctx.skip('on', 'no camera on this device');
        ctx.skip('off', 'no camera on this device');
        ctx.skip('again', 'no camera on this device');
        return;
      }
      const turnOn = async (when: string) => {
        // 4911: a computer carrying several roles (the Windows PC: chrome, edge,
        // firefox, freund) runs this at once on each after a build — its camera
        // serves one of them at a time. A camera that is not there yet is asked
        // again until the other role's run gave it back.
        const giveUp = Date.now() + CAMERA_BUSY_WAIT_MS;
        let on = await a.setCamera(true);
        while (!on && a.isCameraUnavailable() && bothActive() && Date.now() < giveUp && !ctx.signal.aborted) {
          await new Promise((r) => setTimeout(r, 3000));
          on = await a.setCamera(true);
        }
        if (on && a.getCameraProblem()) throw new Error(`die Kamera ist an, gemeldet bleibt ${a.getCameraProblem()}`);
        if (!on) {
          throw new Error(`die Kamera ging ${when} nicht an${a.isCameraUnavailable() ? ` (Kamera nicht verfügbar: ${await cameraRefusal()}, ${Math.round(CAMERA_BUSY_WAIT_MS / 1000)} s gewartet)` : ''}`);
        }
        const pictureAtB = () => pollFor(async () => remoteVideo().some((t) => t.readyState === 'live' && !t.muted), CAMERA_SWITCH_WAIT_MS, ctx.signal);
        let live = await pictureAtB();
        // 5225: on the shared Windows PC Firefox hands out a live camera track
        // that gives no frame while another role's run holds the camera (A
        // encoded 0 frames, B saw nothing). Such a camera is turned off and
        // asked again until the other run gave it back, as a refused one is.
        const framesGiveUp = Date.now() + CAMERA_BUSY_WAIT_MS;
        while (!live && bothActive() && (await a.videoFramesOut()) === 0 && Date.now() < framesGiveUp && !ctx.signal.aborted) {
          await a.setCamera(false);
          await new Promise((r) => setTimeout(r, 3000));
          if (!await a.setCamera(true)) break;
          live = await pictureAtB();
        }
        if (!bothActive()) throw new Error(`der Anruf endete, als die Kamera ${when} anging (A ${a.getState()}, B ${b.getState()})`);
        // 5188: a lone firefox-laptop red gave only the track count — the text
        // now says whether the camera gave frames, they went out, and came in.
        if (!live) throw new Error(`das Bild kam ${when} bei der Gegenseite nicht an (${remoteVideo().length} Bildspur(en); A: ${await a.videoReport()}; B: ${await b.videoReport()})`);
        if (!await pictureDrawn(() => remoteVideo().find((t) => !t.muted), CAMERA_SWITCH_WAIT_MS, ctx.signal)) throw new Error(`das Kamerabild kam ${when} an, wurde bei der Gegenseite aber nicht zum Bild (B: ${await b.videoReport()})`);
      };
      await ctx.step('on', async () => {
        await turnOn('im Sprachanruf');
        // 6964: a phone's own front and back camera, for real.
        const switched = await checkOwnCamerasSwitch(a);
        ctx.figures?.({ cameraSwitched: switched ? 1 : 0 });
        if (switched && !await pictureDrawn(() => remoteVideo().find((t) => !t.muted), CAMERA_SWITCH_WAIT_MS, ctx.signal)) throw new Error(`nach dem Kamera-Wechsel kam bei der Gegenseite kein Bild an (A: ${await a.videoReport()}; B: ${await b.videoReport()})`);
      });
      await ctx.step('off', async () => {
        if (!await a.setCamera(false)) throw new Error('die Kamera ging nicht aus');
        if (a.getLocalStream()?.getVideoTracks().length) throw new Error('die Kamera blieb an');
        const gone = await pollFor(async () => remoteVideo().every((t) => t.muted || t.readyState === 'ended'), CAMERA_SWITCH_WAIT_MS, ctx.signal);
        if (!bothActive()) throw new Error(`der Anruf endete beim Ausschalten (A ${a.getState()}, B ${b.getState()})`);
        if (!gone) throw new Error('bei der Gegenseite blieb das Bild stehen');
        if (!a.getLocalStream()?.getAudioTracks().some((t) => t.readyState === 'live')) throw new Error('mit der Kamera ging das Mikrofon');
      });
      // 6797: a line that sent a picture once and was emptied must send again —
      // in the Linux app it never did.
      await ctx.step('again', () => turnOn('zum zweiten Mal'));
    } finally {
      try { a.hangup(); } catch { /* nothing runs */ }
      try { b.hangup(); } catch { /* nothing runs */ }
      await new Promise((r) => setTimeout(r, 300));
      a.destroy();
      b.destroy();
      setOwnCall(null);
    }
  },
});
