/**
 * 6831: a lost microphone and a screen share that fails say so in the call
 * window. Part of `calls.own-trouble`: the real call windows over the real
 * engines (1:1; house and group are one), the buttons really tapped. Nobody
 * can take a test device's microphone away, so its track is ended by hand and
 * the system's answer to the next asks is stood in for; the last ask gets the
 * real microphone back.
 */
import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import CallOverlay from '@/app/components/CallOverlay';
import SpaceCallOverlay from '@/app/components/SpaceCallOverlay';
import type { CallManager } from '@/app/lib/call-manager';
import type { CallSignal } from '@/app/lib/p2p-manager';
import { MIC_PROBLEM_TEXT, type MicLoss, type MicProblem } from '@/app/lib/call-mic';
import { CAMERA_PROBLEM_TEXT, type CameraProblem } from '@/app/lib/camera-problem';
import { SCREEN_PROBLEM_TEXT, type ScreenProblem } from '@/app/lib/screen-problem';
import { SpaceCallManager, type SpaceCallParticipant } from '@/app/lib/space-call-manager';
import { loadFskLevel } from '@/app/lib/child-lock';
import { HouseCallWire } from '@/app/lib/testmode/house-call-wire';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const WAIT_MS = 30_000;
/** Three tries with the grace before each, and room for a slow device. */
const GIVE_UP_MS = 20_000;
/** Longer than all tries: then nothing more comes by itself. */
const QUIET_MS = 7_000;
const LOOK_MS = 50;

/** The system ends the capture: a track's own stop() fires no event. */
export function endByHand(track: MediaStreamTrack): void {
  track.stop();
  track.dispatchEvent(new Event('ended'));
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(ok: () => boolean, signal: AbortSignal, ms = WAIT_MS): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end && !signal.aborted;) {
    if (ok()) return true;
    await wait(LOOK_MS);
  }
  return ok();
}

/** What the system answers while the check runs: an error's name, or `null` for the real device. */
interface Answers { mic: string | null; camera: string | null }

export function standIn(answers: Answers): () => void {
  const media = navigator.mediaDevices;
  const own = Object.getOwnPropertyDescriptor(media, 'getUserMedia');
  const real = media.getUserMedia.bind(media);
  Object.defineProperty(media, 'getUserMedia', {
    configurable: true,
    value: async (c: MediaStreamConstraints) => {
      const name = c.video ? answers.camera : answers.mic;
      if (name) throw new DOMException('test', name);
      return real(c);
    },
  });
  return () => {
    if (own) Object.defineProperty(media, 'getUserMedia', own);
    else delete (media as unknown as { getUserMedia?: unknown }).getUserMedia;
  };
}

/**
 * 6893: Firefox hands an event made by hand to no `addEventListener` listener
 * of a track (its default `wantsUntrusted` is off there, unlike on any other
 * target; the system's own events do arrive), so the microphone watch never
 * heard `lose()`. While the check runs, listeners put on a track ask for them;
 * other browsers ignore the fourth argument. Set before the call begins.
 */
export function hearMadeEvents(): () => void {
  const proto = MediaStreamTrack.prototype;
  const own = Object.getOwnPropertyDescriptor(proto, 'addEventListener');
  const real = proto.addEventListener as (...a: unknown[]) => void;
  Object.defineProperty(proto, 'addEventListener', {
    configurable: true,
    writable: true,
    value(this: MediaStreamTrack, type: string, listener: unknown, options?: unknown) {
      real.call(this, type, listener, options ?? false, true);
    },
  });
  return () => {
    if (own) Object.defineProperty(proto, 'addEventListener', own);
    else delete (proto as unknown as { addEventListener?: unknown }).addEventListener;
  };
}

/** One call with its window, as the checks see it. */
interface Side {
  kind: string;
  window: () => ReactElement;
  stream: () => MediaStream | null;
  /** The tracks that go out to the other side. */
  sent: () => (MediaStreamTrack | null)[];
  setCamera: (on: boolean) => Promise<boolean>;
  share: (capture: () => Promise<MediaStream>) => Promise<unknown>;
  running: () => boolean;
}

async function checkWindow(side: Side, onDraw: (draw: () => void) => void, share: boolean, signal: AbortSignal): Promise<void> {
  const answers: Answers = { mic: null, camera: null };
  const giveBack = standIn(answers);
  // inert (6766): drawn unseen, it must not count as a call that covers the app.
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:360px;height:640px;opacity:0', { inert: '' });
  const draw = () => flushSync(() => root.render(side.window()));
  const fail = (what: string): never => {
    const box = boxOf();
    throw new Error(`${side.kind}: ${what} (da steht: ${box?.textContent?.trim() || 'nichts'}; Mikrofon ${mic()?.readyState ?? 'fehlt'}${side.running() ? '' : ', der Anruf läuft nicht mehr'})`);
  };
  const mic = () => side.stream()?.getAudioTracks()[0];
  // The house and group call has two boxes, what stays and what passes (6945); read as one.
  const boxOf = () => {
    const boxes = [...host.querySelectorAll<HTMLElement>('[data-mic-problem],[data-camera-problem],[data-screen-problem]')];
    if (!boxes.length) return null;
    return { textContent: boxes.map((box) => box.textContent).join(' '), dataset: Object.assign({}, ...boxes.map((box) => ({ ...box.dataset }))) as DOMStringMap };
  };
  const button = (key: string) => [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === i18n.t(key)) ?? null;
  const circle = () => !!button('call.micOff')?.querySelector('.animate-spin');
  const says = (key: string) => {
    const text = i18n.t(key);
    if (!text || text === key) throw new Error(`kein Text für ${key}`);
    return !!boxOf()?.textContent?.includes(text);
  };
  const saysMic = (want: MicProblem) => boxOf()?.dataset.micProblem === want && says(MIC_PROBLEM_TEXT[want]) && !!button('call.micOn') && !circle();
  const tapMic = () => (button('call.micOn') ?? button('call.micOff') ?? fail('der Mikrofon-Knopf fehlt')).click();
  const lose = () => {
    const track = mic();
    if (!track) return void fail('es gibt kein Mikrofon');
    endByHand(track);
  };
  onDraw(draw);
  try {
    draw();
    // A test device's call starts muted (5144).
    if (mic() && !mic()!.enabled) tapMic();
    if (!await until(() => !!button('call.micOff') && !boxOf(), signal, 5_000)) fail('das Mikrofon ließ sich nicht einschalten');

    // Gone: the circle at once, the sentence once the tries are used up.
    answers.mic = 'NotFoundError';
    lose();
    if (!await until(circle, signal, 10_000)) fail('der Kreis im Mikrofon-Knopf kam nicht');
    if (boxOf()?.dataset.micProblem) fail('der Satz steht schon, während das Mikrofon noch geholt wird');
    if (!await until(() => saysMic('missing'), signal, GIVE_UP_MS)) fail('nach den Versuchen fehlt der Satz „kein Mikrofon gefunden“ oder der Knopf sieht an aus');

    // Each failing tap says it anew, the same reason too.
    for (const [name, want] of [['NotAllowedError', 'refused'], ['NotAllowedError', 'refused'], ['NotReadableError', 'failed']] as const) {
      let cleared = false;
      const watch = new MutationObserver(() => { cleared ||= !boxOf()?.dataset.micProblem; });
      watch.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
      answers.mic = name;
      tapMic();
      const said = await until(() => cleared && saysMic(want), signal, 5_000);
      watch.disconnect();
      if (!said) fail(`nach einem Tipp mit ${name} fehlt der neue Satz (${want}${cleared ? '' : ', der alte ging nicht weg'})`);
    }

    // The camera fails while the microphone is gone: both stand there.
    answers.camera = 'NotFoundError';
    await side.setCamera(true);
    if (!await until(() => saysMic('failed') && says(CAMERA_PROBLEM_TEXT.missing), signal, 5_000)) fail('Mikrofon und Kamera stehen nicht beide da');
    answers.camera = null;

    // A tap that works brings it back, onto the line as well.
    answers.mic = null;
    tapMic();
    const back = () => !boxOf()?.dataset.micProblem && !circle() && !!button('call.micOff') && mic()?.readyState === 'live' && mic()!.enabled;
    if (!await until(back, signal)) fail('mit einem Tipp kam das Mikrofon nicht zurück');
    if (!await until(() => side.sent().includes(mic()!), signal, 5_000)) fail('das neue Mikrofon geht nicht zur Gegenseite hinaus');

    // Muted by the person: nothing to say; unmuting asks for it again.
    tapMic();
    if (!await until(() => !!button('call.micOn'), signal, 5_000)) fail('stumm schalten ging nicht');
    answers.mic = 'NotReadableError';
    lose();
    for (const end = Date.now() + QUIET_MS; Date.now() < end && !signal.aborted; await wait(LOOK_MS)) {
      if (boxOf()?.dataset.micProblem || host.querySelector('button .animate-spin')) fail('selbst stumm geschaltet, und trotzdem steht etwas da');
    }
    answers.mic = null;
    tapMic();
    if (!await until(back, signal)) fail('beim Einschalten kam das verlorene Mikrofon nicht zurück');

    if (share) {
      const tries: [string, () => Promise<MediaStream>, ScreenProblem | null][] = [
        ['ein Fehler', async () => { throw new DOMException('test', 'NotReadableError'); }, 'failed'],
        ['Abbrechen', async () => { throw new DOMException('Permission denied', 'NotAllowedError'); }, null],
        ['kein Bild', async () => new MediaStream(), 'noTrack'],
      ];
      for (const [what, capture, want] of tries) {
        await side.share(capture);
        const ok = () => (want ? boxOf()?.dataset.screenProblem === want && says(SCREEN_PROBLEM_TEXT[want]) : !boxOf()?.dataset.screenProblem);
        if (!await until(ok, signal, 5_000)) fail(`Bildschirm teilen, ${what}: ${want ? 'der Grund fehlt' : 'es darf nichts dastehen'}`);
      }
    }
    if (!side.running()) fail('der Anruf endete unterwegs');
  } finally {
    onDraw(() => {});
    giveBack();
    done();
  }
}

const mayShare = () => SpaceCallManager.screenShareAllowedAt(loadFskLevel());

/** 1:1: two calls of this page, the window over the caller's. */
export async function checkOwnTroubleOneToOne(Call: typeof CallManager, signal: AbortSignal): Promise<void> {
  const a = new Call();
  const b = new Call();
  a.setDeviceIds('testlauf-a', 'testlauf-b');
  b.setDeviceIds('testlauf-b', 'testlauf-a');
  const across = (to: CallManager, back: () => (s: CallSignal) => Promise<boolean>) => async (s: CallSignal) => {
    const copy = JSON.parse(JSON.stringify(s)) as CallSignal;
    setTimeout(() => { void to.handleSignal(copy, back()); }, 0);
    return true;
  };
  const sendA: (s: CallSignal) => Promise<boolean> = across(b, () => sendB);
  const sendB: (s: CallSignal) => Promise<boolean> = across(a, () => sendA);
  const running = () => a.getState() === 'active' && b.getState() === 'active';
  let draw = () => {};
  const unhear = hearMadeEvents();
  try {
    void a.startCall('audio', sendA);
    if (!await until(() => b.getState() === 'incoming', signal)) throw new Error(`Einzelanruf: es klingelte nicht (A ${a.getState()}, B ${b.getState()})`);
    await b.acceptCall();
    if (!await until(running, signal)) throw new Error(`Einzelanruf: er kam nicht zustande (A ${a.getState()}, B ${b.getState()}; A: ${await a.iceReport()}; B: ${await b.iceReport()})`);
    a.onStreamsChange(() => draw());
    await checkWindow({
      kind: 'Einzelanruf',
      window: () => createElement(CallOverlay, {
        callState: 'active', activeSince: a.getActiveSince(), callType: a.getCallType(), contactName: 'Test', contactAvatar: '',
        onAccept: () => {}, onReject: () => {}, onHangup: () => {},
        localStream: a.getLocalStream(), remoteStream: null, cameraProblem: a.getCameraProblem(),
        micLoss: a.getTrouble().mic, screenProblem: a.getTrouble().screen, onMicRetry: () => { a.retryMic(); },
        onSetCamera: (on: boolean) => a.setCamera(on),
      }),
      stream: () => a.getLocalStream(),
      sent: () => a.sentTracks(),
      setCamera: (on) => a.setCamera(on),
      share: (capture) => a.startScreenShare(capture),
      running,
    }, (d) => { draw = d; }, mayShare(), signal);
  } finally {
    unhear();
    a.onStreamsChange(() => {});
    try { a.hangup(); } catch { /* nothing runs */ }
    try { b.hangup(); } catch { /* nothing runs */ }
    await wait(300);
    a.destroy();
    b.destroy();
  }
}

/** House and group call: one engine and one window. */
export async function checkOwnTroubleInHouse(signal: AbortSignal): Promise<void> {
  const wire = new HouseCallWire(`testlauf-${crypto.randomUUID()}`);
  const errors: string[] = [];
  const now = { parts: [] as SpaceCallParticipant[], stream: null as MediaStream | null, camera: null as CameraProblem | null, mic: null as MicLoss | null, screen: null as ScreenProblem | null };
  let draw = () => {};
  const engine = (shown: boolean) => {
    const set = <K extends keyof typeof now>(key: K) => (value: (typeof now)[K]) => { if (shown) { now[key] = value; draw(); } };
    return new SpaceCallManager({
      onStateChange: () => {}, onParticipantsChange: set('parts'), onLocalStream: set('stream'),
      onCameraProblem: set('camera'), onMicLoss: set('mic'), onScreenProblem: set('screen'),
      onError: (e) => { errors.push(e.code); },
      onModeratorsChange: () => {}, onKicked: () => {}, onMutedByModerator: () => {}, onScreenShareChange: () => {},
    }, wire.open);
  };
  const [idA, idB] = ['testlauf-a', 'testlauf-b'];
  const a = engine(true);
  const b = engine(false);
  const running = () => a.isPeerConnected(idB) && b.isPeerConnected(idA);
  const unhear = hearMadeEvents();
  try {
    void a.join(wire.spaceId, idA, 'audio', wire.e2ee(idA));
    if (!await until(() => a.getState() === 'active', signal)) throw new Error(`Haus-Anruf: der Beitritt ging nicht (${a.getState()} ${errors.join(', ')})`);
    void b.join(wire.spaceId, idB, 'audio', wire.e2ee(idB));
    if (!await until(running, signal)) throw new Error(`Haus-Anruf: die Leitung stand nicht (${a.peerLineState(idB)}, ${b.peerLineState(idA)} ${errors.join(', ')})`);
    await checkWindow({
      kind: 'Haus-Anruf',
      window: () => createElement(SpaceCallOverlay, {
        callState: 'active', activeSince: a.getActiveSince(), mediaType: 'audio', spaceName: 'Test',
        participants: now.parts, localStream: now.stream, localScreenStream: null, moderatorIds: [], myDeviceId: idA, isScreenSharing: false,
        cameraProblem: now.camera, micLoss: now.mic, screenProblem: now.screen,
        getDisplayName: () => 'Test', readAudioLevels: async () => new Map(),
        onLeave: () => {}, onToggleMic: () => { a.toggleMic(); }, onToggleCamera: () => {}, onSetCamera: (on: boolean) => a.setCamera(on),
        onSwitchCamera: () => {}, onToggleScreenShare: () => {}, onMuteRemote: () => {}, onKick: () => {},
      }),
      stream: () => now.stream,
      sent: () => a.sentTracks(),
      setCamera: (on) => a.setCamera(on),
      share: (capture) => a.startScreenShare(capture),
      running,
    }, (d) => { draw = d; }, mayShare(), signal);
    if (errors.length) throw new Error(`Haus-Anruf: gemeldet wurde ${errors.join(', ')}`);
  } finally {
    unhear();
    for (const m of [b, a]) {
      if (m.getState() !== 'idle') await m.leave().catch(() => {});
      m.destroy();
    }
  }
}
