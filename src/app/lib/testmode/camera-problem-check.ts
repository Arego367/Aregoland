/**
 * 6809: a camera that does not come on says why. The test devices cannot take
 * their own camera away or its permission back, so the platform's answer is
 * stood in for while one ask runs; everything after it is the call's own way.
 * Part of `calls.camera-switch` (1:1) and `calls.mid-call-media` (house, group).
 */
import i18n from '@/i18n/i18n';
import { CAMERA_PROBLEM_TEXT, type CameraProblem } from '@/app/lib/camera-problem';
import { MediaStreamManager, cameraRefused } from '@/app/lib/media-stream-manager';

const ANSWERS: ReadonlyArray<readonly [string, CameraProblem]> = [
  ['NotFoundError', 'missing'],
  ['OverconstrainedError', 'missing'],
  ['NotAllowedError', 'refused'],
  ['NotReadableError', 'failed'],
];

/** While `ask` runs, a request with a camera is refused under this name; a sound-only one gets an empty stream. */
async function cameraAnswers<T>(name: string, ask: () => Promise<T>): Promise<T> {
  const media = navigator.mediaDevices;
  const own = Object.getOwnPropertyDescriptor(media, 'getUserMedia');
  Object.defineProperty(media, 'getUserMedia', {
    configurable: true,
    value: async (c: MediaStreamConstraints) => {
      if (c.video) throw new DOMException('test', name);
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
