/**
 * 6873 — after a moderator's mute the own buttons say what the own microphone
 * and camera do. Two calls of this page over the stand-in for the server's
 * line (house-call-wire.ts): A joined first and moderates, B's real call
 * screen is drawn from B's real call and its buttons are tapped. Part of
 * `calls.moderator-mute`; no camera needed, nothing leaves the page.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { drawnCameraOn } from '@/app/lib/testmode/node-call-partner';
import type { DrawnPicture } from '@/app/lib/testmode/drawn-picture';
import { HouseCallWire } from '@/app/lib/testmode/house-call-wire';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const [A, B] = ['testlauf-mute-a', 'testlauf-mute-b'];
const WAIT_MS = 30_000;

type Kind = 'audio' | 'video';
const WORDS = { audio: ['call.micOff', 'call.micOn'], video: ['call.cameraOff', 'call.cameraOn'] } as const;
const NAME = { audio: 'Mikrofon', video: 'Kamera' } as const;

export interface MutedCall {
  /** A mutes B: B's track is off, its button says so, B was told. */
  muted(kind: Kind): Promise<void>;
  /** One tap on B's button: track and button both turn to `on`. */
  tap(kind: Kind, on: boolean): Promise<void>;
  /** The call goes on with a drawn camera of B. */
  camera(): Promise<void>;
  end(): Promise<void>;
}

/** Both in the call, B's screen drawn. */
export async function mutedCall(signal: AbortSignal): Promise<MutedCall> {
  const { default: SpaceCallOverlay } = await import('@/app/components/SpaceCallOverlay');
  const wire = new HouseCallWire(`testlauf-${crypto.randomUUID()}`);
  const errors: string[] = [];
  const told: string[] = [];
  const engine = (onMutedByModerator: (track: Kind) => void) => new SpaceCallManager({
    onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
    onError: (e) => { errors.push(e.code); },
    onModeratorsChange: () => {}, onKicked: () => { errors.push('kicked'); }, onMutedByModerator, onScreenShareChange: () => {},
  }, wire.open);
  const a = engine(() => {});
  const b = engine((track) => { told.push(track); });
  const { host, root, done } = probeRoot(
    signal,
    'position:fixed;left:0;top:0;width:390px;height:844px;opacity:0.01;pointer-events:none;overflow:hidden;transform:translateZ(0)',
    { 'aria-hidden': 'true', inert: '' },
  );
  let camera: DrawnPicture | null = null;
  let switching: Promise<unknown> = Promise.resolve();
  const until = async (ok: () => boolean) => {
    for (const end = Date.now() + WAIT_MS; Date.now() < end && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return ok();
  };
  const end = async () => {
    done();
    for (const m of [b, a]) {
      if (m.getState() !== 'idle') await m.leave().catch(() => {});
      m.destroy();
    }
    camera?.stop();
  };
  const isOn = (kind: Kind) => (kind === 'audio' ? b.isMicEnabled() : b.isCameraEnabled());
  const button = (kind: Kind) => {
    const words = WORDS[kind].map((key) => i18n.t(key));
    const found = [...host.querySelectorAll('button')].filter((el) => words.includes(el.getAttribute('aria-label') ?? ''));
    if (found.length !== 1) throw new Error(`${found.length} statt 1 Knopf für ${NAME[kind]}`);
    return found[0];
  };
  /** The button offers „aus" exactly while the track runs. */
  const agree = async (kind: Kind, on: boolean, when: string) => {
    const want = i18n.t(WORDS[kind][on ? 0 : 1]);
    if (await until(() => isOn(kind) === on && button(kind).getAttribute('aria-label') === want)) return;
    throw new Error(`${when}: ${NAME[kind]} ist ${isOn(kind) ? 'an' : 'aus'}, der Knopf sagt „${button(kind).getAttribute('aria-label')}“ statt „${want}“`);
  };
  /**
   * Drawn once per change of the call, never for a switched track: the screen
   * has to notice that by itself.
   */
  const draw = () => flushSync(() => root.render(createElement(SpaceCallOverlay, {
    callState: 'active', activeSince: null, mediaType: 'video', spaceName: 'Testlauf',
    participants: b.getParticipants(), localStream: b.getLocalStream(), localScreenStream: null,
    moderatorIds: [A], myDeviceId: B, isScreenSharing: false,
    getDisplayName: () => 'Testlauf', readAudioLevels: async () => new Map<string, number>(),
    onLeave: () => {}, onToggleMic: () => { b.toggleMic(); }, onToggleCamera: () => { b.toggleCamera(); },
    onSetCamera: (on: boolean) => { const run = b.setCamera(on); switching = run; return run; }, onSwitchCamera: () => {},
    onToggleScreenShare: () => {}, onMuteRemote: () => {}, onKick: () => {},
  })));
  try {
    for (const [m, id] of [[a, A], [b, B]] as const) {
      void m.join(wire.spaceId, id, 'audio', wire.e2ee(id)).catch((e: unknown) => { errors.push(String(e)); });
      if (!await until(() => m.getState() === 'active' || errors.length > 0) || errors.length) throw new Error(`${id.slice(-1).toUpperCase()} kam nicht in den Anruf (${m.getState()} ${errors.join(', ')})`);
    }
    if (!await until(() => a.isModerator() && a.getParticipants().some((p) => p.deviceId === B))) throw new Error('A sieht B nicht oder ist nicht Moderator');
    draw();
  } catch (err) {
    await end();
    throw err;
  }
  const call: MutedCall = {
    end,
    async muted(kind) {
      // A test device's microphone starts off: on first, or the mute would change nothing.
      if (!isOn(kind)) await call.tap(kind, true);
      const before = told.length;
      a.muteRemote(B, kind);
      if (!await until(() => told.length > before)) throw new Error('das Stummschalten kam bei B nicht an');
      await agree(kind, false, 'nach dem Stummschalten durch den Moderator');
    },
    async tap(kind, on) {
      flushSync(() => button(kind).click());
      await switching; // the camera's way to the others: the call must not end in it
      await agree(kind, on, `nach einem Tipp auf „${NAME[kind]} ${on ? 'an' : 'aus'}“`);
    },
    async camera() {
      camera = await drawnCameraOn(b);
      if (!camera) throw new Error(`die Kamera ging im Anruf nicht an (Zustand ${b.getState()})`);
      draw();
      await agree('video', true, 'nach „Kamera an“');
    },
  };
  return call;
}
