import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { callDiagnosticsTrail, trailTail } from '@/app/lib/call-diagnostics';
import { isTestHouseName, testHouseName } from '@/app/lib/testmode/test-text';
import { ERROR_MAX } from '@/app/lib/testmode/runner';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { houseCallE2EE } from '@/app/lib/testmode/house-call-e2ee';
import { loadOwnSenderKey } from '@/app/lib/sender-keys';
import { houseCallChannelId } from '@/app/lib/house-call-guest';
import { getLineProof } from '@/app/auth/ownership-proof';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { newHouseRecord, tryOwnerAuth } from '@/app/lib/house-actions';
import { getTemplate, loadSpaces, saveSpaces, type Space } from '@/app/lib/spaces-domain';
import { initSpaceSubscription } from '@/app/lib/spaces-api';
import { isSpaceDead } from '@/app/lib/space-death';
import { newNonce } from '@/app/lib/testmode/peer';
import { CAMERA_BUSY_WAIT_MS, cameraRefusal, hasCamera, pollFor, serverFsk, houseNotSaved, closeTestHouseTidy, HOUSE_CALL_WAIT_MS, houseCallInfo } from '@/app/lib/testmode/scenario-shared';

export default scenarioOf({
  id: 'house.call',
  texts: {
    title: 'Haus-Anruf',
    steps: {
      found: 'Dieses Gerät gründet ein Haus',
      free: 'Warten, bis das Mikrofon frei ist',
      join: 'Dem Haus-Anruf beitreten',
      seated: 'Server führt das Gerät im Anruf, direkt verbunden',
      leave: 'Auflegen, der Platz wird frei',
      close: 'Gründer schließt das Haus',
    },
  },
  timeoutMs: 480_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    const { identity, calls } = getTestBridge();
    let space: Space | null = null;
    let mgr: SpaceCallManager | null = null;
    try {
      // A run cut off before (time up, app restarted) left its house open.
      for (const old of loadSpaces().filter((s) => s.founderId === identity.deviceId && isTestHouseName(s.name) && !isSpaceDead(s.id))) {
        await closeTestHouseTidy(identity, old).catch(() => {});
      }
      const founded = await ctx.step('found', async () => {
        const fsk = await serverFsk(identity);
        if (fsk < 18) throw new Error(`dieses Gerät steht auf Stufe ${fsk} — das Haus gründet ein Gerät der Stufe 18`);
        const auth = tryOwnerAuth(identity);
        if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
        const tmpl = getTemplate('community');
        const sp = await newHouseRecord({
          founderId: identity.deviceId, name: testHouseName(newNonce()), description: '', template: 'community',
          color: tmpl.gradient, tags: [],
          features: { ...tmpl.defaultFeatures, publicVisibility: false },
        });
        if (!saveSpaces([...loadSpaces(), sp])) throw houseNotSaved();
        space = sp;
        const anchored = await initSpaceSubscription(sp.id, identity.deviceId, auth, sp.name, { anchoredBefore: false });
        if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
        return sp;
      });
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
      await ctx.step('join', async () => {
        // 3687: a join that hangs names how far it got (microphone, line,
        // proof, seat) — the house call's steps from call-diagnostics.ts.
        const since = Date.now();
        const trail = (failed: string) => {
          const steps = callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet';
          return `${failed} — ${trailTail(steps, ERROR_MAX - failed.length - 3)}`;
        };
        void m.join(founded.id, identity.deviceId, 'audio', houseCallE2EE(founded.id, identity.deviceId),
          (ws: WebSocket) => getLineProof(ws, identity, 'auth').catch(() => null) as Promise<Record<string, unknown> | null>);
        const up = await pollFor(async () => m.getState() === 'active' || errors.length > 0 || m.getState() === 'idle', 30_000, ctx.signal);
        if (errors.length) throw new Error(trail(`der Server ließ dieses Gerät nicht in den Haus-Anruf (${errors.join(', ')})`));
        if (!up || m.getState() !== 'active') throw new Error(trail(`der Haus-Anruf kam nicht zustande (Zustand ${m.getState()}, 30 s gewartet)`));
        if (!m.getLocalStream()?.getAudioTracks().length) throw new Error('im Anruf steht kein Mikrofon');
      });
      await ctx.step('seated', async () => {
        if (!joinedFrame) throw new Error('die Antwort des Servers nannte keine Moderatoren');
        if (m.getMode() !== 'mesh') throw new Error(`ein Haus ohne Knoten telefoniert über „${m.getMode()}" statt direkt`);
        const ok = await pollFor(async () => (await houseCallInfo(founded.id)) === 1, 10_000, ctx.signal);
        if (!ok) throw new Error(`der Server zählt im Anruf ${await houseCallInfo(founded.id) ?? 'keine Angabe'} statt 1`);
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
        const free = await pollFor(async () => (await houseCallInfo(founded.id)) === 0, 15_000, ctx.signal);
        if (!free) throw new Error(`nach dem Auflegen zählt der Server ${await houseCallInfo(founded.id) ?? 'keine Angabe'} im Anruf`);
      });
      await ctx.step('close', async () => {
        const r = await closeTestHouseTidy(identity, founded);
        if (r !== 'closed') throw new Error(`das Haus ließ sich nicht schließen (${r})`);
        // 6897: the call's key goes with the house (the clearing runs beside the close).
        const keyGone = await pollFor(async () => loadOwnSenderKey(houseCallChannelId(founded.id)) === null, 10_000, ctx.signal);
        if (!keyGone) throw new Error('der Schlüssel des Haus-Anrufs liegt nach dem Schließen noch da');
        space = null;
      });
    } finally {
      if (mgr && mgr.getState() !== 'idle') await mgr.leave().catch(() => {});
      mgr?.destroy();
      setOwnCall(null);
      const open: Space | null = space;
      if (open) await closeTestHouseTidy(identity, open).catch(() => {});
    }
  },
});
