/**
 * 7178: a recorded message plays to its very end. The Linux app's recorder
 * wrote the header of the last fragment twice, and Chromium stopped there. Its
 * own player goes on, so on that device only `mendsADoubledHeader` tells.
 * Part of `media.voice-recorders`.
 */
import { mendedMp4 } from '@/app/lib/mp4-length';

/** Plays `file` muted; throws where it stops before its end. */
export async function playsToItsEnd(file: Blob, what: string, waitMs: number): Promise<void> {
  const url = URL.createObjectURL(file);
  // A page nobody touched may play a muted video element, but no audio element, muted or not.
  const el = document.createElement('video');
  el.muted = true;
  // Safari on the iPhone would open it full screen, and refuses that without a tap (7415).
  el.playsInline = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const stopped = (why: string) => reject(new Error(`${what} stops at ${el.currentTime.toFixed(2)} of ${el.duration.toFixed(2)} s (${why})`));
      const timer = setTimeout(() => stopped(`no end within ${waitMs / 1000} s`), waitMs);
      el.onended = () => { clearTimeout(timer); resolve(); };
      el.onerror = () => { clearTimeout(timer); stopped(`media error ${el.error?.code ?? '?'} ${el.error?.message ?? ''}`); };
      el.src = url;
      el.play().catch((err: unknown) => { clearTimeout(timer); stopped(String(err)); });
    });
  } finally {
    el.onended = null;
    el.onerror = null;
    el.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

/** Where the last fragment's header lies in an MP4, null where it has none. */
function lastHeader(bytes: Uint8Array): [number, number] | null {
  const view = new DataView(bytes.buffer);
  let found: [number, number] | null = null;
  for (let at = 0; at + 8 <= bytes.length;) {
    const size = view.getUint32(at);
    if (size < 8) break;
    if (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === 'moof') found = [at, at + size];
    at += size;
  }
  return found;
}

/**
 * The fault does not come with every recording: it is made here, in the
 * recording of this device, and has to be gone after the mending. Only an
 * engine that records MP4 in fragments has it to mend.
 */
export async function mendsADoubledHeader(file: Blob): Promise<void> {
  if (!file.type.includes('mp4')) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const header = lastHeader(bytes);
  if (!header) return;
  const doubled = new Blob([bytes.subarray(0, header[1]), bytes.subarray(header[0])], { type: file.type });
  // No length to put in: only the doubled header may make a difference here.
  const mended = new Uint8Array(await (await mendedMp4(doubled, 0)).arrayBuffer());
  if (mended.length !== bytes.length || mended.some((byte, i) => byte !== bytes[i])) {
    throw new Error(`a doubled fragment header stays in the file (${doubled.size} bytes, after the mending ${mended.length}, right are ${bytes.length})`);
  }
}
