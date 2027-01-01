import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { callDiagnosticsTrail, trailTail } from '@/app/lib/call-diagnostics';
import { ERROR_MAX } from '@/app/lib/testmode/runner';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { houseCallCount } from '@/app/lib/house-call-line';
import { houseCallE2EE } from '@/app/lib/testmode/house-call-e2ee';
import { getLineProof } from '@/app/auth/ownership-proof';
import { CAMERA_BUSY_WAIT_MS, cameraRefusal, hasCamera, pollFor, standingTesthaus, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 3278k, 4893 (card 6.25): the house call on the device's own engine, alone in
 * it: joined as the house screen does, seated by the house's server, the own
 * camera on and off while it runs, hung up, the seat free again.
 *
 * 5530ac: a house call runs over the house's own server alone, so it is held
 * in the standing Testhaus (6.73) by its founder's device; before, in a
 * throwaway house without a server. It runs after `house.node-call` on the same
 * device, never beside it. While the microphone belongs to a partner's 1:1
 * call it waits; during its own call the partner half answers „busy".
 */
export default scenarioOf({
  id: 'house.call',
  texts: {
    title: 'Haus-Anruf',
    steps: {
      free: 'Warten, bis das Mikrofon frei ist',
      join: 'Dem Haus-Anruf beitreten',
      seated: 'Der Server des Hauses führt das Gerät im Anruf, direkt verbunden',
      leave: 'Auflegen, der Platz wird frei',
    },
  },
  timeoutMs: 480_000,
  async run(ctx) {
    if (ctx.role !== TESTHAUS_FOUNDER_ROLE) return;
    const { identity, calls } = getTestBridge();
    const house = standingTesthaus(identity.deviceId);
    if (!house) {
      for (const step of ['free', 'join', 'seated', 'camera-on', 'camera-off', 'leave']) ctx.skip(step, 'no Testhaus on this device yet — house.testhaus founds it');
      return;
    }
    let mgr: SpaceCallManager | null = null;
    try {
      await ctx.step('free', async () => {
        const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
        while (servingPartnerCall() || calls.inCall() || pageHidden()) {
          if (Date.now() >= giveUp || ctx.signal.aborted) {
            throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        setOwnCall('calling', null);
      });
      const errors: string[] = [];
      let joinedFrame = false;
      mgr = new SpaceCallManager({
        onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
        onError: (e) => { errors.push(e.code); },
        onModeratorsChange: () => { joinedFrame = true; },
        onKicked: () => { errors.push('kicked'); }, onMutedByModerator: () => {}, onScreenShareChange: () => {},
      });
      const m = mgr;
      /** Who still holds a seat from a run before (a member's device lets go by itself). */
      const before = await houseCallCount(house.id) ?? 0;
      await ctx.step('join', async () => {
        // 3687: a join that hangs names how far it got (microphone, line,
        // proof, seat) — the house call's steps from call-diagnostics.ts.
        const since = Date.now();
        const trail = (failed: string) => {
          const steps = callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet';
          return `${failed} — ${trailTail(steps, ERROR_MAX - failed.length - 3)}`;
        };
        void m.join(house.id, identity.deviceId, 'audio', houseCallE2EE(house.id, identity.deviceId),
          (ws: WebSocket) => getLineProof(ws, identity, 'auth').catch(() => null) as Promise<Record<string, unknown> | null>);
        const up = await pollFor(async () => m.getState() === 'active' || errors.length > 0 || m.getState() === 'idle', 30_000, ctx.signal);
        if (errors.length) throw new Error(trail(`der Server des Hauses ließ dieses Gerät nicht in den Haus-Anruf (${errors.join(', ')})`));
        if (!up || m.getState() !== 'active') throw new Error(trail(`der Haus-Anruf kam nicht zustande (Zustand ${m.getState()}, 30 s gewartet)`));
        if (!m.getLocalStream()?.getAudioTracks().length) throw new Error('im Anruf steht kein Mikrofon');
      });
      await ctx.step('seated', async () => {
        if (!joinedFrame) throw new Error('die Antwort des Haus-Servers nannte keine Moderatoren');
        if (m.getMode() !== 'mesh') throw new Error(`allein im Anruf telefoniert das Haus über „${m.getMode()}" statt direkt`);
        const ok = await pollFor(async () => (await houseCallCount(house.id) ?? 0) > before, 10_000, ctx.signal);
        if (!ok) throw new Error(`der Server des Hauses zählt im Anruf ${await houseCallCount(house.id) ?? 'keine Angabe'}, vorher ${before}`);
      });
      // 4893: the own camera on and off in the running house voice call — the
      // call goes on, the microphone stays, the camera is free again after.
      // 4911/4912: the camera asked as in calls.camera-switch — a list Firefox
      // does not give without focus, a camera another role's run still holds.
      const camera = await hasCamera();
      if (!camera) {
        ctx.skip('camera-on', 'no camera on this device');
        ctx.skip('camera-off', 'no camera on this device');
      } else {
        await ctx.step('camera-on', async () => {
          const giveUp = Date.now() + CAMERA_BUSY_WAIT_MS;
          let on = await m.setCamera(true);
          while (!on && m.getState() === 'active' && Date.now() < giveUp && !ctx.signal.aborted) {
            await new Promise((r) => setTimeout(r, 3000));
            on = await m.setCamera(true);
          }
          if (!on) throw new Error(`die Kamera ging im Haus-Anruf nicht an (${await cameraRefusal()}, ${Math.round(CAMERA_BUSY_WAIT_MS / 1000)} s gewartet)`);
          if (!m.getLocalStream()?.getVideoTracks().some((t) => t.readyState === 'live')) throw new Error('nach „Kamera an“ steht keine Kamera im Anruf');
          if (m.getState() !== 'active') throw new Error(`der Haus-Anruf endete beim Einschalten (${m.getState()})`);
        });
        await ctx.step('camera-off', async () => {
          if (!await m.setCamera(false)) throw new Error('die Kamera ging im Haus-Anruf nicht aus');
          if (m.getLocalStream()?.getVideoTracks().length) throw new Error('die Kamera blieb an');
          if (!m.getLocalStream()?.getAudioTracks().some((t) => t.readyState === 'live')) throw new Error('mit der Kamera ging das Mikrofon');
          if (m.getState() !== 'active') throw new Error(`der Haus-Anruf endete beim Ausschalten (${m.getState()})`);
        });
      }
      await ctx.step('leave', async () => {
        await m.leave();
        if (m.getState() !== 'idle') throw new Error(`nach dem Auflegen steht der Anruf auf „${m.getState()}"`);
        if (m.getLocalStream()) throw new Error('nach dem Auflegen hält der Anruf das Mikrofon noch');
        const free = await pollFor(async () => (await houseCallCount(house.id) ?? before + 1) <= before, 15_000, ctx.signal);
        if (!free) throw new Error(`nach dem Auflegen zählt der Server des Hauses ${await houseCallCount(house.id) ?? 'keine Angabe'} im Anruf, vorher ${before}`);
      });
    } finally {
      if (mgr && mgr.getState() !== 'idle') await mgr.leave().catch(() => {});
      mgr?.destroy();
      setOwnCall(null);
    }
  },
});
