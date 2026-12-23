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
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { CAMERA_PROBLEM_TEXT, type CameraProblem } from '@/app/lib/camera-problem';
import { MediaStreamManager, cameraRefused } from '@/app/lib/media-stream-manager';

const ANSWERS: ReadonlyArray<readonly [string, CameraProblem]> = [
  ['NotFoundError', 'missing'],
  ['OverconstrainedError', 'missing'],
  ['NotAllowedError', 'refused'],
  ['NotReadableError', 'failed'],
];

/** While `ask` runs, a request with a camera is refused under this name (or gets `camera`); a sound-only one gets an empty stream. */
async function cameraAnswers<T>(name: string | MediaStream, ask: () => Promise<T>): Promise<T> {
  const media = navigator.mediaDevices;
  const own = Object.getOwnPropertyDescriptor(media, 'getUserMedia');
  Object.defineProperty(media, 'getUserMedia', {
    configurable: true,
    value: async (c: MediaStreamConstraints) => {
      if (c.video && typeof name === 'string') throw new DOMException('test', name);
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

/** „Kamera an" (`turnOn`) or front ↔ back with each answer: not done, and `problem` names the reason. */
export async function checkCameraProblem(what: string, turnOn: () => Promise<boolean | void>, problem: () => CameraProblem | null, switching = false): Promise<void> {
  for (const [name, reason] of ANSWERS) {
    const want = switching && reason !== 'refused' ? 'notSwitched' : reason;
    if (await cameraAnswers(name, turnOn) === true) throw new Error(`${what}: trotz ${name} gilt die Kamera als an`);
    if (problem() !== want) throw new Error(`${what}: ${name} meldet ${problem() ?? 'nichts'} statt ${want}`);
    const key = CAMERA_PROBLEM_TEXT[want];
    const text = i18n.t(key);
    if (!text || text === key) throw new Error(`kein Text für ${key}`);
  }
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
 * 6809j: the 1:1 call window over the running call `a`, its real camera button
 * tapped: after each refusal the button is still there, the same refusal again
 * shows its sentence anew, and once there is a camera the next tap turns it on
 * (a drawn picture stands in, so no camera is needed). The camera is off after it.
 */
export async function checkCameraButton(a: CallManager, signal: AbortSignal): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 48;
  canvas.getContext('2d')?.fillRect(0, 0, 64, 48);
  const camera = canvas.captureStream(5);
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:320px;height:600px;opacity:0');
  const draw = () => flushSync(() => root.render(createElement(CallOverlay, {
    callState: 'active', activeSince: a.getActiveSince(), callType: a.getCallType(), contactName: 'Test', contactAvatar: '',
    onAccept: () => {}, onReject: () => {}, onHangup: () => {},
    localStream: a.getLocalStream(), remoteStream: null, cameraProblem: a.getCameraProblem(),
    onSetCamera: (on: boolean) => a.setCamera(on),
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
    if (!await a.setCamera(false)) throw new Error('Einzelanruf: die Kamera ging nach dem neuen Versuch nicht aus');
  } finally {
    a.onStreamsChange(() => {});
    done();
    camera.getTracks().forEach((t) => t.stop());
  }
}
