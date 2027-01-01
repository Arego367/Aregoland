/**
 * 7069: the file of a recorded video call shows every camera the other side
 * turned on, not only the one that was there when the recording began. Part of
 * `calls.recording`.
 *
 * Two calls of this page talk to each other, both without a camera at first.
 * One records; the other turns on a red camera, turns it off, turns on a green
 * one. Then the file is played: black, red, black, green, in this order. The
 * cameras are drawn, so it runs on every device; the lines, the recorder and
 * the player are the real ones.
 */
import type { CallManager } from '@/app/lib/call-manager';
import { livePicture, recordCall, type CallRecorder } from '@/app/lib/call-recorder';
import type { CallSignal } from '@/app/lib/p2p-manager';
import { cameraIs } from '@/app/lib/testmode/cameraless-call-check';
import { drawnPicture, type DrawnPicture } from '@/app/lib/testmode/drawn-picture';

const WAIT_MS = 30_000;
/** So long each picture stands in the recording. */
const SHOWN_MS = 3000;
const RED = 0;
const GREEN = 120;

async function until(ok: () => boolean, signal: AbortSignal, ms = WAIT_MS, lookMs = 100): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end && !signal.aborted;) {
    if (ok()) return true;
    await new Promise((r) => setTimeout(r, lookMs));
  }
  return ok();
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The recorded file of a call in which the other side's camera comes, goes and comes again. */
export async function recordChangingCall(Call: typeof CallManager, signal: AbortSignal): Promise<Blob> {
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
  const cameras: DrawnPicture[] = [];
  let recorder: CallRecorder | null = null;
  let following: ReturnType<typeof setInterval> | undefined;
  const turnOn = async (hue: number, when: string) => {
    const camera = drawnPicture(hue);
    cameras.push(camera);
    if (!await cameraIs(camera, () => b.setCamera(true))) throw new Error(`„Kamera an“ ging ${when} nicht`);
    if (!await until(() => !!livePicture(a.getRemoteStream()), signal)) throw new Error(`das Bild kam ${when} im Anruf nicht an (A: ${await a.videoReport()}; B: ${await b.videoReport()})`);
    await pause(SHOWN_MS);
  };
  try {
    await cameraIs('NotFoundError', () => a.startCall('video', sendA));
    if (!await until(() => b.getState() === 'incoming', signal)) throw new Error(`es klingelte nicht (A ${a.getState()}, B ${b.getState()})`);
    await cameraIs('NotFoundError', () => b.acceptCall());
    if (!await until(running, signal)) throw new Error(`der Anruf kam nicht zustande (A ${a.getState()}, B ${b.getState()}; A: ${await a.iceReport()}; B: ${await b.iceReport()})`);
    recorder = recordCall(a.getLocalStream(), a.getRemoteStream(), true);
    // As the call window does on every change of the stream.
    following = setInterval(() => recorder?.follow(a.getRemoteStream()), 100);
    await pause(1000);
    await turnOn(RED, 'zum ersten Mal');
    if (!await b.setCamera(false)) throw new Error('„Kamera aus“ ging nicht');
    if (!await until(() => !livePicture(a.getRemoteStream()), signal)) throw new Error('im Anruf blieb das Bild nach „Kamera aus“ stehen');
    await pause(SHOWN_MS);
    await turnOn(GREEN, 'zum zweiten Mal');
    if (!running()) throw new Error(`der Anruf endete unterwegs (A ${a.getState()}, B ${b.getState()})`);
    const file = await recorder.stop();
    recorder = null;
    if (!file) throw new Error('die Aufnahme ist leer');
    // 7169: this page plays WebM, but no other app on an Apple device does.
    if (navigator.vendor.startsWith('Apple') && !file.type.includes('mp4')) throw new Error(`auf diesem Gerät spielt kein anderes Programm die Aufnahme ab (${file.type})`);
    return file;
  } finally {
    clearInterval(following);
    await recorder?.stop().catch(() => null);
    try { a.hangup(); } catch { /* nothing runs */ }
    try { b.hangup(); } catch { /* nothing runs */ }
    await pause(300);
    a.destroy();
    b.destroy();
    cameras.forEach((c) => c.stop());
  }
}

/** Plays the file and says which colours followed each other. */
export async function checkRecordedPictures(file: Blob, signal: AbortSignal): Promise<void> {
  const view = document.createElement('video');
  view.muted = true;
  view.playsInline = true;
  view.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
  document.body.appendChild(view);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const url = URL.createObjectURL(file);
  const seen: string[] = [];
  let failed = '';
  try {
    view.onerror = () => { failed = view.error?.message || `Fehler ${view.error?.code}`; };
    view.src = url;
    await view.play().catch((e: Error) => { failed = e.message; });
    await until(() => {
      if (view.videoWidth > 2 && g) {
        g.drawImage(view, 0, 0, 1, 1);
        const [red, green, blue] = g.getImageData(0, 0, 1, 1).data;
        const colour = Math.max(red, green, blue) < 40 ? 'schwarz' : red > 2 * green ? 'rot' : green > 2 * red ? 'grün' : '';
        if (colour && colour !== seen[seen.length - 1]) seen.push(colour);
      }
      return !!failed || view.ended;
    }, signal, 2 * WAIT_MS, 15); // 7069d: a wrong picture stands for one frame only
  } finally {
    view.pause();
    view.removeAttribute('src');
    view.load();
    view.remove();
    URL.revokeObjectURL(url);
  }
  if (failed) throw new Error(`die aufgenommene Datei lässt sich nicht abspielen (${failed}; ${file.type}, ${file.size} Bytes)`);
  const order = seen.join(', ');
  if (order !== 'schwarz, rot, schwarz, grün') throw new Error(`die Aufnahme zeigt „${order || 'kein Bild'}“ statt „schwarz, rot, schwarz, grün“ (${file.type}, ${file.size} Bytes)`);
}
