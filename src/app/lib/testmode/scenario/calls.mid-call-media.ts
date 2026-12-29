import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import type { CameraProblem } from '@/app/lib/camera-problem';
import { checkCameraProblem, checkCameraSwitch } from '@/app/lib/testmode/camera-problem-check';
import { HouseCallWire } from '@/app/lib/testmode/house-call-wire';
import CallSound from '@/app/components/CallSound';
import { isLinuxWebKit } from '@/app/lib/frame-e2ee';
import { drawnPicture } from '@/app/lib/testmode/drawn-picture';
import { loadFskLevel } from '@/app/lib/child-lock';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { pictureDrawn, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 6764 (card 6 6.25, card 11 11.12): camera and screen added to a RUNNING house
 * or group call — both one engine (`SpaceCallManager`). What the other side
 * gets is measured on decoded pictures, on the sound's own element
 * (`CallSound`) and on the frame layer (frames sealed and opened), never on „the track is there": the fault this guards showed a
 * live track, a label and rising bytes, and decoded nothing.
 *
 * Three calls of this page over a stand-in for the server's line
 * (house-call-wire.ts); lines, renegotiation and frame encryption are the
 * real ones. The pictures are drawn, so it runs without a camera. Steps: A and
 * B in a voice call, B hears A (in the Linux app also after its sound stood still, 6797) · A's camera on: B decodes it and hears on ·
 * off: B still hears, also with its element bound anew (the view opened
 * again) · on again · the server's line drops, the call goes on (7007) ·
 * A shares its screen: B decodes it · C joins while the
 * share runs and decodes it too. Under FSK 16 the share steps are skipped.
 */
// 6813: long enough for a line that loses its way: the browser says so after about 17 s, then it is built again.
const MID_CALL_WAIT_MS = 45_000;

/** 7007: how long the call is watched after its server line dropped: the re-join and the look at the line after it (5 s). */
const SERVER_LINE_WATCH_MS = 9_000;

export default scenarioOf({
  id: 'calls.mid-call-media',
  timeoutMs: 300_000,
  async run(ctx) {
    const { calls } = getTestBridge();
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
    const wire = new HouseCallWire(`testlauf-${newNonce()}`);
    const errors: string[] = [];
    let cameraProblem: CameraProblem | null = null;
    const engine = (onCameraProblem?: (p: CameraProblem | null) => void): SpaceCallManager => new SpaceCallManager({
      onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
      onError: (e) => { errors.push(e.code); },
      onCameraProblem,
      onModeratorsChange: () => {}, onKicked: () => {}, onMutedByModerator: () => {}, onScreenShareChange: () => {},
    }, wire.open);
    const quickly = async (ok: () => Promise<boolean>, ms: number, signal: AbortSignal) => {
      for (const end = Date.now() + ms; Date.now() < end && !signal.aborted;) {
        if (await ok()) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    };
    const [idA, idB, idC] = ['testlauf-a', 'testlauf-b', 'testlauf-c'];
    const a = engine((p) => { cameraProblem = p; });
    const b = engine();
    const c = engine();
    const cameras: ReturnType<typeof drawnPicture>[] = [];
    const screen = drawnPicture();
    const { host, root, done } = probeRoot(ctx.signal);
    let bound = 0;
    const seenBy = (m: SpaceCallManager) => m.getParticipants().find((p) => p.deviceId === idA);
    /** B's sound of A runs: the element the call views use, its clock moving. */
    const hears = async (when: string) => {
      const draw = () => flushSync(() => root.render(createElement(CallSound, { key: bound, stream: seenBy(b)?.stream })));
      const el = () => host.querySelector<HTMLVideoElement>('[data-call-sound]');
      let last = -1;
      let moved = 0;
      const ok = await quickly(async () => {
        draw();
        const now = el()?.currentTime ?? 0;
        moved = last >= 0 && now > last ? moved + 1 : 0;
        last = now;
        return moved >= 3;
      }, MID_CALL_WAIT_MS, ctx.signal);
      if (!ok) throw new Error(`${when}: B hört A nicht (readyState ${el()?.readyState ?? '-'}, Zeit ${last.toFixed(1)}, Tonspuren ${seenBy(b)?.stream?.getAudioTracks().length ?? 0})`);
    };
    /** A picture of A is decoded at `m`: its track runs and the decoded count rises. */
    const decodes = async (m: SpaceCallManager, who: string, what: 'camera' | 'screen') => {
      const total = async () => (await m.peerPicturesDecoded(idA))?.reduce((x, y) => x + y, 0) ?? 0;
      const track = () => (what === 'screen' ? seenBy(m)?.screenStream : seenBy(m)?.stream)?.getVideoTracks()[0];
      const before = await total();
      const drawn = await pictureDrawn(track, MID_CALL_WAIT_MS, ctx.signal);
      if (drawn && await quickly(async () => (await total()) >= before + 3, MID_CALL_WAIT_MS, ctx.signal)) return;
      const t = track();
      throw new Error(`${who} sieht ${what === 'screen' ? 'den geteilten Bildschirm' : 'die Kamera'} von A nicht (Spur ${t ? `${t.readyState}${t.muted ? ', stumm' : ''}` : 'fehlt'}, ${drawn ? 'Bild steht' : 'kein Bild'}, entschlüsselte Bilder ${(await m.peerPicturesDecoded(idA))?.join('/') ?? '-'}, vorher ${before})`);
    };
    /** Every track between A and the other goes through the frame layer, both ways (a pair without it, 5133, has none to check). */
    const sealed = async (m: SpaceCallManager, id: string, when: string) => {
      const both = () => [a.frameLayer(id), m.frameLayer(idA)];
      const ok = await quickly(async () => both().every((l) => !l || (l.sealed && l.opened)), MID_CALL_WAIT_MS, ctx.signal);
      const say = (l: ReturnType<SpaceCallManager['frameLayer']>) => (l ? `gesendet ${l.sealed ? 'verschlüsselt' : 'OHNE Schicht'}, empfangen ${l.opened ? 'geöffnet' : 'nicht geöffnet'}` : 'ohne Schicht');
      if (!ok) throw new Error(`${when}: die Frame-Verschlüsselung trägt nicht (A: ${say(both()[0])}; ${id.slice(-1).toUpperCase()}: ${say(both()[1])})`);
    };
    const join = (m: SpaceCallManager, id: string) => m.join(wire.spaceId, id, 'audio', wire.e2ee(id));
    /** A's camera: a drawn picture already in its stream — `setCamera` takes a live one as it is. */
    const cameraOn = async () => {
      const camera = drawnPicture();
      cameras.push(camera);
      a.getLocalStream()?.addTrack(camera.stream.getVideoTracks()[0]);
      if (!await a.setCamera(true)) throw new Error('die Kamera ging im Anruf nicht an');
    };
    try {
      await ctx.step('voice', async () => {
        void join(a, idA);
        if (!await quickly(async () => a.getState() === 'active', MID_CALL_WAIT_MS, ctx.signal)) throw new Error(`A kam nicht in den Anruf (${a.getState()} ${errors.join(', ')})`);
        void join(b, idB);
        if (!await quickly(async () => a.isPeerConnected(idB) && b.isPeerConnected(idA), MID_CALL_WAIT_MS, ctx.signal)) {
          throw new Error(`die Leitung zwischen A und B stand nicht (A ${a.peerLineState(idB)}, B ${b.peerLineState(idA)} ${errors.join(', ')})`);
        }
        await hears('im Sprachanruf');
        // 6797: a player that stands still gets going again by itself, in the Linux app only.
        if (isLinuxWebKit(navigator.userAgent)) {
          host.querySelector<HTMLVideoElement>('[data-call-sound]')?.pause();
          await hears('nach stehen gebliebenem Ton');
        }
        await sealed(b, idB, 'im Sprachanruf');
      });
      await ctx.step('camera-on', async () => {
        // 6809: a camera that does not come on (or change front ↔ back) says why.
        await checkCameraProblem('Kamera an', () => a.setCamera(true), () => cameraProblem);
        await cameraOn();
        if (cameraProblem) throw new Error(`die Kamera ist an, gemeldet bleibt ${cameraProblem}`);
        // 6964: front ↔ back where only one camera opens at a time; the picture below is the last one switched to.
        await checkCameraSwitch(a, () => cameraProblem, () => {
          const camera = drawnPicture();
          cameras.push(camera);
          return camera.stream;
        });
        await decodes(b, 'B', 'camera');
        await hears('nach „Kamera an“');
        await sealed(b, idB, 'nach „Kamera an“');
      });
      await ctx.step('camera-off', async () => {
        if (!await a.setCamera(false)) throw new Error('die Kamera ging im Anruf nicht aus');
        const off = await quickly(async () => seenBy(b)?.stream?.getVideoTracks().every((t) => t.muted) ?? false, MID_CALL_WAIT_MS, ctx.signal);
        // 6811: a pair with the Linux app builds its line anew here; one that found no way leaves B without any stream of A, not with a standing picture.
        if (!off && !seenBy(b)?.stream) throw new Error(`nach „Kamera aus“ kam die Leitung zwischen A und B nicht wieder (A ${a.peerLineState(idB)}, B ${b.peerLineState(idA)})`);
        if (!off) throw new Error('bei B blieb das Bild von A stehen');
        await hears('nach „Kamera aus“');
        bound++; // the call view opened again: a new element on the same stream
        await hears('nach „Kamera aus“ und neu geöffneter Ansicht');
      });
      await ctx.step('camera-again', async () => {
        await cameraOn();
        await decodes(b, 'B', 'camera');
        await hears('nach dem zweiten „Kamera an“');
        // 6813: the line is lost, on one end and then on both at once, as when a network goes. Nobody left the call, so it comes back.
        for (const [when, lose] of [
          ['nach verlorener Leitung bei A', () => a.loseLine(idB)],
          ['nach verlorener Leitung bei A und B', () => Promise.all([a.loseLine(idB), b.loseLine(idA)])],
        ] as [string, () => Promise<unknown>][]) {
          await lose();
          if (!await quickly(async () => a.isPeerConnected(idB) && b.isPeerConnected(idA), MID_CALL_WAIT_MS, ctx.signal)) {
            throw new Error(`${when}: sie kam nicht wieder (A ${a.peerLineState(idB)}, B ${b.peerLineState(idA)})`);
          }
          await decodes(b, `${when}: B`, 'camera');
          await hears(when);
          await sealed(b, idB, when);
        }
      });
      // 7007: only the server's line drops, the line between A and B carries on: nobody vanishes, the sound never stops or starts anew.
      await ctx.step('server-line', async () => {
        for (const [when, who] of [
          ['nach abgerissener Server-Leitung von A', [idA]],
          ['nach abgerissener Server-Leitung von A und B', [idA, idB]],
        ] as [string, string[]][]) {
          let heard = await b.peerAudioBytesReceived(idA) ?? 0;
          let still = 0;
          wire.dropLines(who);
          // The first try to come back is after 0.5 s.
          for (const end = Date.now() + SERVER_LINE_WATCH_MS; Date.now() < end;) {
            if (ctx.signal.aborted) throw new Error('abgebrochen');
            await new Promise((r) => setTimeout(r, 250));
            if (!seenBy(b)) throw new Error(`${when}: A verschwand bei B aus dem Anruf`);
            if (!a.getParticipants().some((p) => p.deviceId === idB)) throw new Error(`${when}: B verschwand bei A aus dem Anruf`);
            const now = await b.peerAudioBytesReceived(idA);
            if (now === null || now < heard) throw new Error(`${when}: die Leitung zwischen A und B wurde neu gebaut (Ton-Bytes ${heard} → ${now ?? 'keine'})`);
            still = now === heard ? still + 1 : 0;
            if (still >= 12) throw new Error(`${when}: B hört A nicht mehr (Ton-Bytes stehen bei ${now})`);
            heard = now;
          }
          const back = who.every((id) => wire.seated(id));
          if (!back) throw new Error(`${when}: die Server-Leitung kam nicht wieder`);
          await hears(when);
          await decodes(b, `${when}: B`, 'camera');
          await sealed(b, idB, when);
        }
      });
      if (!SpaceCallManager.screenShareAllowedAt(loadFskLevel())) {
        ctx.skip('share', 'no screen share under FSK 16');
        ctx.skip('late', 'no screen share under FSK 16');
        return;
      }
      await ctx.step('share', async () => {
        await a.startScreenShare(async () => screen.stream);
        if (!a.isScreenSharing()) throw new Error(`das Teilen ging nicht an (${errors.join(', ')})`);
        await decodes(b, 'B', 'screen');
        await hears('beim Teilen');
        await sealed(b, idB, 'beim Teilen');
      });
      await ctx.step('late', async () => {
        void join(c, idC);
        if (!await quickly(async () => c.isPeerConnected(idA), MID_CALL_WAIT_MS, ctx.signal)) throw new Error(`C kam nicht dazu (${c.getState()}, Leitung ${c.peerLineState(idA)})`);
        await decodes(c, 'C', 'screen');
        await decodes(c, 'C', 'camera');
        await sealed(c, idC, 'bei C');
      });
    } finally {
      done();
      for (const m of [c, b, a]) {
        if (m.getState() !== 'idle') await m.leave().catch(() => {});
        m.destroy();
      }
      screen.stop();
      cameras.forEach((x) => x.stop());
      setOwnCall(null);
    }
  },
});
