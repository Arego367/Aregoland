/**
 * 6809: a camera that does not come on says why. The test devices cannot take
 * their own camera away or its permission back, so the platform's answer is
 * stood in for while one ask runs; everything after it is the call's own way.
 * Part of `calls.camera-switch` (1:1) and `calls.mid-call-media` (house, group).
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import CallOverlay from '@/app/components/CallOverlay';
import type { CallManager } from '@/app/lib/call-manager';
import { PROBE_WAIT_MS, answeredWithin, isLate } from '@/app/lib/testmode/device-probe';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { CAMERA_PROBLEM_TEXT, type CameraProblem } from '@/app/lib/camera-problem';
import type { SpaceCallManager } from '@/app/lib/space-call-manager';
import { MediaStreamManager, cameraRefused } from '@/app/lib/media-stream-manager';

const ANSWERS: ReadonlyArray<readonly [string, CameraProblem]> = [
  ['NotFoundError', 'missing'],
  ['OverconstrainedError', 'missing'],
  ['NotAllowedError', 'refused'],
  ['NotReadableError', 'failed'],
];

/** While `ask` runs, a request with a camera is refused under this name (or gets `camera`, or what the stand-in answers); a sound-only one gets an empty stream. */
async function cameraAnswers<T>(name: string | MediaStream | ((c: MediaTrackConstraints) => MediaStream | Promise<MediaStream>), ask: () => Promise<T>): Promise<T> {
  const media = navigator.mediaDevices;
  const own = Object.getOwnPropertyDescriptor(media, 'getUserMedia');
  Object.defineProperty(media, 'getUserMedia', {
    configurable: true,
    value: async (c: MediaStreamConstraints) => {
      if (c.video && typeof name === 'string') throw new DOMException('test', name);
      if (c.video && typeof name === 'function') return name(c.video as MediaTrackConstraints);
      if (c.video) return name;
      return new MediaStream();
    },
  });
  try {
    return await ask();
  } finally {
    if (own) Object.defineProperty(media, 'getUserMedia', own);
    else delete (media as unknown as { getUserMedia?: unknown }).getUserMedia;
  }
}

/** „Kamera an" (`turnOn`) with each answer: not done, and `problem` names the reason. */
export async function checkCameraProblem(what: string, turnOn: () => Promise<boolean | void>, problem: () => CameraProblem | null): Promise<void> {
  for (const [name, want] of ANSWERS) {
    if (await cameraAnswers(name, turnOn) === true) throw new Error(`${what}: trotz ${name} gilt die Kamera als an`);
    if (problem() !== want) throw new Error(`${what}: ${name} meldet ${problem() ?? 'nichts'} statt ${want}`);
    const key = CAMERA_PROBLEM_TEXT[want];
    const text = i18n.t(key);
    if (!text || text === key) throw new Error(`kein Text für ${key}`);
  }
}

/**
 * 6964: front ↔ back on a phone that opens one camera at a time, as the Galaxy
 * A17 does: a request while the call's camera still runs is refused with
 * NotReadableError. The switch brings the other camera; is that one refused,
 * the old one runs again and the reason is named; is neither there, the camera
 * is off and the button brings it back. Drawn pictures (`draw`) stand in. The
 * call's camera is on before and after it.
 */
export async function checkCameraSwitch(a: SpaceCallManager, problem: () => CameraProblem | null, draw: () => MediaStream): Promise<void> {
  const cameras = () => a.getLocalStream()?.getVideoTracks() ?? [];
  const phone = async (what: string, refused: (string | null)[], ask: () => Promise<unknown>) => {
    const asked: string[] = [];
    await cameraAnswers((c) => {
      if (cameras().some((t) => t.readyState === 'live')) throw new DOMException('one camera at a time', 'NotReadableError');
      const name = refused[asked.length];
      asked.push(String(c.facingMode));
      if (name) throw new DOMException('test', name);
      return draw();
    }, ask);
    if (asked.length !== refused.length) throw new Error(`${what}: ${asked.length} statt ${refused.length} Kameras kamen an die Reihe (${asked.join(', ') || 'die laufende Kamera war noch an'})`);
    return asked;
  };
  const runs = (what: string, before: MediaStreamTrack | undefined, want: CameraProblem | null) => {
    const [track, ...more] = cameras();
    if (!track || more.length || track.readyState !== 'live' || !a.isCameraEnabled()) throw new Error(`${what}: danach läuft die Kamera nicht (${cameras().map((t) => t.readyState).join(', ') || 'keine'})`);
    if (track === before) throw new Error(`${what}: es blieb dieselbe Kameraspur`);
    if (problem() !== want) throw new Error(`${what}: gemeldet wird ${problem() ?? 'nichts'} statt ${want ?? 'nichts'}`);
  };
  const there = await phone('Kamera wechseln', [null], () => a.switchCamera().then(() => runs('Kamera wechseln', undefined, null)));
  for (const [name, reason] of ANSWERS) {
    const before = cameras()[0];
    const asked = await phone(`Kamera wechseln, ${name}`, [name, null], () => a.switchCamera());
    runs(`Kamera wechseln, ${name}`, before, reason === 'refused' ? 'refused' : 'notSwitched');
    if (asked[0] === asked[1] || asked[1] !== there[0]) throw new Error(`Kamera wechseln, ${name}: gefragt wurde nach ${asked.join(', dann ')}, vorher lief ${there[0]}`);
  }
  await phone('Kamera wechseln, keine mehr da', ['NotReadableError', 'NotReadableError'], () => a.switchCamera());
  if (cameras().length) throw new Error('Kamera wechseln, keine mehr da: die Kamera gilt noch als an');
  if (problem() !== 'failed') throw new Error(`Kamera wechseln, keine mehr da: gemeldet wird ${problem() ?? 'nichts'} statt failed`);
  await phone('Kamera wieder an', [null], () => a.setCamera(true));
  runs('Kamera wieder an', undefined, null);
  // Two taps at once are one switch, and the last picture is the one that goes on.
  const before = cameras()[0];
  await phone('Kamera wechseln, zweimal getippt', [null], () => Promise.all([a.switchCamera(), a.switchCamera()]));
  runs('Kamera wechseln, zweimal getippt', before, null);
}

/**
 * 6964: front ↔ back with the device's own cameras, in the running 1:1 call
 * `a` whose camera is on. Answers false on a device that names no front and
 * back camera (a computer); else the other one runs after it.
 */
export async function checkOwnCamerasSwitch(a: CallManager): Promise<boolean> {
  const facing = () => a.getLocalStream()?.getVideoTracks()[0]?.getSettings().facingMode;
  const before = facing();
  if (before !== 'user' && before !== 'environment') return false;
  // 7059: Firefox holds the device list back while its window has no focus, and
  // the run hung until its limit. No answer in time counts as no second camera;
  // the figure `cameraSwitched` 0 shows it.
  const devices = await answeredWithin(navigator.mediaDevices.enumerateDevices(), PROBE_WAIT_MS);
  if (isLate(devices) || devices.filter((d) => d.kind === 'videoinput').length < 2) return false;
  await a.switchCamera();
  const track = a.getLocalStream()?.getVideoTracks()[0];
  if (track?.readyState !== 'live') throw new Error(`nach dem Kamera-Wechsel läuft keine Kamera (${a.getCameraProblem() ?? 'kein Grund'})`);
  if (facing() === before) throw new Error(`der Kamera-Wechsel blieb auf derselben Kamera (${before}, ${devices.filter((d) => d.kind === 'videoinput').length} Kameras)`);
  return true;
}

/** Starting, accepting or joining with a camera that is not there: the sound comes, the reason with it. */
export async function checkCameraProblemAtStart(): Promise<void> {
  const refusedAlready = await cameraRefused();
  for (const [name, reason] of ANSWERS) {
    const want = refusedAlready ? 'refused' : reason;
    const media = new MediaStreamManager();
    const { cameraProblem } = await cameraAnswers(name, () => media.acquire('video'));
    media.cleanup();
    if (cameraProblem !== want) throw new Error(`Start als Videoanruf: ${name} meldet ${cameraProblem ?? 'nichts'} statt ${want}`);
  }
}

/**
 * 6964: „Kamera wechseln“ of the 1:1 call window while its camera runs. The bar
 * stays one row with it. One tap brings the other camera, and meanwhile the
 * camera button does not jump; a refused one leaves the old camera on and its
 * sentence in the window, which the next switch clears.
 */
async function checkSwitchButton(a: CallManager, w: {
  host: HTMLElement;
  button: (key: string) => HTMLButtonElement | null;
  shown: () => HTMLElement | null;
  until: (ok: () => boolean) => Promise<boolean>;
  redraw: () => void;
  picture: () => MediaStream;
}): Promise<void> {
  const track = () => a.getLocalStream()?.getVideoTracks()[0];
  const made: MediaStream[] = [];
  const tapped = async (what: string, refused: (string | null)[], want: CameraProblem | null) => {
    const tap = w.button('spaceCall.switchCamera');
    if (!tap) throw new Error(`Einzelanruf, ${what}: der Knopf „Kamera wechseln“ fehlt bei laufender Kamera`);
    const before = track();
    let asked = 0;
    let jumped = false;
    const watch = new MutationObserver(() => { jumped ||= !w.button('call.cameraOff') || !w.button('spaceCall.switchCamera'); });
    watch.observe(w.host, { subtree: true, childList: true, attributes: true });
    const done = await cameraAnswers(async () => {
      if (track()?.readyState === 'live') throw new DOMException('one camera at a time', 'NotReadableError');
      // A real camera takes its time, and the call's clock draws the window meanwhile.
      await new Promise((r) => setTimeout(r, 100));
      w.redraw();
      await new Promise((r) => setTimeout(r, 100));
      const name = refused[asked++];
      if (name) throw new DOMException('test', name);
      made.push(w.picture());
      return made[made.length - 1];
    }, async () => {
      tap.click();
      return w.until(() => asked === refused.length && track() !== before && track()?.readyState === 'live'
        && (w.shown()?.dataset.cameraProblem ?? null) === want);
    });
    watch.disconnect();
    if (!done) throw new Error(`Einzelanruf, ${what}: ${asked} von ${refused.length} Kameras gefragt, die Kamera ist ${track()?.readyState ?? 'weg'}, gemeldet wird ${w.shown()?.dataset.cameraProblem ?? 'nichts'} statt ${want ?? 'nichts'}`);
    if (jumped || !w.host.querySelector('video')) throw new Error(`Einzelanruf, ${what}: die Kamera galt im Fenster zwischendurch als aus`);
  };
  try {
    await tapped('Kamera wechseln', [null], null);
    const bar = w.button('spaceCall.switchCamera')?.parentElement;
    const tops = new Set([...(bar?.children ?? [])].map((b) => (b as HTMLElement).offsetTop));
    if (tops.size !== 1) throw new Error(`Einzelanruf: die ${bar?.children.length} Knöpfe stehen in ${tops.size} Reihen`);
    await tapped('Kamera wechseln, abgelehnt', ['NotReadableError', null], 'notSwitched');
    await tapped('Kamera wechseln nach der Absage', [null], null);
  } finally {
    made.slice(0, -1).forEach((s) => s.getTracks().forEach((t) => t.stop()));
  }
}

/**
 * 6809j: the 1:1 call window over the running call `a`, its real camera button
 * tapped: after each refusal the button is still there, the same refusal again
 * shows its sentence anew, and once there is a camera the next tap turns it on
 * (a drawn picture stands in, so no camera is needed). Then front ↔ back
 * (`checkSwitchButton`). The camera is off after it.
 */
export async function checkCameraButton(a: CallManager, signal: AbortSignal): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 48;
  canvas.getContext('2d')?.fillRect(0, 0, 64, 48);
  const camera = canvas.captureStream(5);
  // inert (6766): drawn unseen, it must not count as a call that covers the app.
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:320px;height:600px;opacity:0', { inert: '' });
  const draw = () => flushSync(() => root.render(createElement(CallOverlay, {
    callState: 'active', activeSince: a.getActiveSince(), callType: a.getCallType(), contactName: 'Test', contactAvatar: '',
    onAccept: () => {}, onReject: () => {}, onHangup: () => {},
    localStream: a.getLocalStream(), remoteStream: null, cameraProblem: a.getCameraProblem(),
    onSetCamera: (on: boolean) => a.setCamera(on), onSwitchCamera: () => { void a.switchCamera(); }, onAddParticipant: () => {},
  })));
  const button = (key: string) => [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === i18n.t(key)) ?? null;
  const shown = () => host.querySelector<HTMLElement>('[data-camera-problem]');
  const until = async (ok: () => boolean) => {
    for (const end = Date.now() + 5_000; Date.now() < end && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return ok();
  };
  a.onStreamsChange(() => draw());
  try {
    draw();
    for (const [name, want] of [ANSWERS[0], ANSWERS[2], ANSWERS[2], ANSWERS[3]]) {
      const tap = button('call.cameraOn');
      if (!tap) throw new Error(`Einzelanruf: der Knopf „Kamera an“ fehlt (Grund ${a.getCameraProblem() ?? 'keiner'})`);
      let cleared = !shown();
      const watch = new MutationObserver(() => { cleared ||= !shown(); });
      watch.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
      const text = i18n.t(CAMERA_PROBLEM_TEXT[want]);
      const said = await cameraAnswers(name, async () => {
        tap.click();
        return until(() => cleared && shown()?.dataset.cameraProblem === want && !!shown()?.textContent?.includes(text));
      });
      watch.disconnect();
      if (!said) throw new Error(`Einzelanruf: nach ${name} steht ${shown()?.dataset.cameraProblem ?? 'kein Grund'} statt neu ${want}${cleared ? '' : ' (der alte Satz ging beim neuen Versuch nicht weg)'}`);
      await new Promise((r) => setTimeout(r, 0)); // the button takes one tap at a time
    }
    const tap = button('call.cameraOn');
    if (!tap) throw new Error('Einzelanruf: der Knopf „Kamera an“ fehlt nach den Absagen');
    const on = await cameraAnswers(camera, async () => {
      tap.click();
      return until(() => !!button('call.cameraOff') && !shown() && !!a.getLocalStream()?.getVideoTracks().length);
    });
    if (!on) throw new Error(`Einzelanruf: mit freigegebener Kamera ging sie beim nächsten Tipp nicht an (Grund ${a.getCameraProblem() ?? 'keiner'})`);
    await checkSwitchButton(a, { host, button, shown, until, redraw: draw, picture: () => canvas.captureStream(5) });
    if (!await a.setCamera(false)) throw new Error('Einzelanruf: die Kamera ging nach dem neuen Versuch nicht aus');
    draw();
    if (button('spaceCall.switchCamera')) throw new Error('Einzelanruf: „Kamera wechseln“ steht auch ohne laufende Kamera da');
  } finally {
    a.onStreamsChange(() => {});
    done();
    camera.getTracks().forEach((t) => t.stop());
  }
}
