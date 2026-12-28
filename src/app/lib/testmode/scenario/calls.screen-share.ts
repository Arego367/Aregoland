import { type CallSignal } from '@/app/lib/p2p-manager';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { isScreenShareSupported } from '@/app/lib/screen-capture';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { getShellInfo } from '@/app/lib/native/bridge';
import { drawnPicture } from '@/app/lib/testmode/drawn-picture';
import { loadFskLevel } from '@/app/lib/child-lock';
import { loadCallPiece, pictureDrawn, pollFor, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 5043 (card 4 4.61, 6.25/11.12): the own screen in a running 1:1 call —
 * shared, seen by the other side as its own picture (not mixed into the
 * call's sound/camera stream), ended by „Teilen beenden" — and the call runs
 * on. Two calls of this page talk to each other as in `calls.camera-switch`.
 * A test device cannot pick in the system's picker, so a drawn picture
 * stands in for the screen; the line, the renegotiation and the other side's
 * view are the real ones. Under FSK 16 the share must be refused.
 */
const SCREEN_SHARE_WAIT_MS = 15_000;

export default scenarioOf({
  id: 'calls.screen-share',
  timeoutMs: 240_000,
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
    const across = (to: typeof a, back: () => (s: CallSignal) => Promise<boolean>) => async (s: CallSignal) => {
      const copy = JSON.parse(JSON.stringify(s)) as CallSignal;
      setTimeout(() => { void to.handleSignal(copy, back()); }, 0);
      return true;
    };
    const sendA: (s: CallSignal) => Promise<boolean> = across(b, () => sendB);
    const sendB: (s: CallSignal) => Promise<boolean> = across(a, () => sendA);
    const bothActive = () => a.getState() === 'active' && b.getState() === 'active';
    const drawn = drawnPicture();
    try {
      await ctx.step('voice', async () => {
        void a.startCall('audio', sendA);
        if (!await pollFor(async () => b.getState() === 'incoming', SCREEN_SHARE_WAIT_MS, ctx.signal)) {
          throw new Error(`der Sprachanruf klingelte nicht (A ${a.getState()}, B ${b.getState()})`);
        }
        await b.acceptCall();
        if (!await pollFor(async () => bothActive(), SCREEN_SHARE_WAIT_MS, ctx.signal)) {
          throw new Error(`der Sprachanruf kam nicht zustande (A ${a.getState()}, B ${b.getState()}; A: ${await a.iceReport()}; B: ${await b.iceReport()})`);
        }
      });
      await ctx.step('share', async () => {
        // 5061: whether this device shows the button at all — the door's answer and the web
        // view's own getDisplayMedia — as figures, so the desktop apps (WebView2, WebKitGTK,
        // the Mac shell) report it without a hand at the system's picker.
        ctx.figures?.({
          screenShareDoor: isScreenShareSupported() ? 1 : 0,
          displayMedia: typeof navigator.mediaDevices?.getDisplayMedia === 'function' ? 1 : 0,
        });
        // 5059: a shell that captures the screen itself offers the button (the door says yes).
        if (getShellInfo()?.screenCapture && !isScreenShareSupported()) throw new Error('die App kann den Bildschirm aufnehmen, die Tür sagt aber „nicht möglich"');
        const on = await a.startScreenShare(async () => drawn.stream);
        if (loadFskLevel() < 16) {
          if (on || a.isScreenSharing()) throw new Error(`unter FSK 16 (Stufe ${loadFskLevel()}) ging das Teilen an`);
          return;
        }
        if (!on || !a.isScreenSharing()) throw new Error('das Teilen ging nicht an');
        if (!bothActive()) throw new Error(`der Anruf endete beim Teilen (A ${a.getState()}, B ${b.getState()})`);
      });
      if (!a.isScreenSharing()) {
        ctx.skip('seen', 'no screen share under FSK 16');
        ctx.skip('stop', 'no screen share under FSK 16');
        return;
      }
      await ctx.step('seen', async () => {
        const seen = await pollFor(async () => {
          const t = b.getRemoteScreenStream()?.getVideoTracks()[0];
          return !!t && t.readyState === 'live' && !t.muted;
        }, SCREEN_SHARE_WAIT_MS, ctx.signal);
        if (!seen) throw new Error('der geteilte Bildschirm kam bei der Gegenseite nicht an');
        if (!await pictureDrawn(() => b.getRemoteScreenStream()?.getVideoTracks()[0], SCREEN_SHARE_WAIT_MS, ctx.signal)) throw new Error(`der geteilte Bildschirm kam an, wurde bei der Gegenseite aber nicht zum Bild (${await b.videoReport()})`);
        const mixed = (b.getRemoteStream()?.getVideoTracks() ?? []).some((t) => b.getRemoteScreenStream()?.getVideoTracks().includes(t));
        if (mixed) throw new Error('der Bildschirm lief im Ton-/Kamera-Strom der Gegenseite mit');
        if (!b.getRemoteStream()?.getAudioTracks().some((t) => t.readyState === 'live')) throw new Error('mit dem Bildschirm ging der Ton der Gegenseite');
      });
      await ctx.step('stop', async () => {
        await a.stopScreenShare();
        if (a.isScreenSharing()) throw new Error('das Teilen ging nicht aus');
        if (drawn.stream.getVideoTracks().some((t) => t.readyState === 'live')) throw new Error('die Aufnahme lief nach „Teilen beenden" weiter');
        if (!drawn.sourceEnded()) throw new Error('die Bildquelle lief nach „Teilen beenden" weiter (in der App: die Aufnahme der Hülle)');
        const gone = await pollFor(async () => !b.getRemoteScreenStream(), SCREEN_SHARE_WAIT_MS, ctx.signal);
        if (!bothActive()) throw new Error(`der Anruf endete beim Beenden (A ${a.getState()}, B ${b.getState()})`);
        if (!gone) throw new Error('bei der Gegenseite blieb der Bildschirm stehen');
      });
    } finally {
      drawn.stop();
      try { a.hangup(); } catch { /* nothing runs */ }
      try { b.hangup(); } catch { /* nothing runs */ }
      await new Promise((r) => setTimeout(r, 300));
      a.destroy();
      b.destroy();
      setOwnCall(null);
    }
  },
});
