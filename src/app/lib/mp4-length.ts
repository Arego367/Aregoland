/**
 * The length in the header of a recorded MP4.
 *
 * 7127: the Linux app's recorder hands the header over with the first second
 * and writes that second in as the length of the whole file (`mehd`). A player
 * that believes it shows 0:01 and calls the file ended while it still plays.
 * Only who holds the whole file can put it right.
 */

/** The header stands before the first picture and sound; it never comes near this. */
const HEADER_BYTES = 64 * 1024;

/** `file` with `seconds` as its length, where its header names a shorter one; else `file` itself. */
export async function withMp4Length(file: Blob, seconds: number): Promise<Blob> {
  const bytes = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  const view = new DataView(bytes.buffer);
  /** Where the content of the box `name` begins and ends between `from` and `to`. */
  const box = (name: string, from: number, to: number): [number, number] | null => {
    for (let at = from; at + 8 <= to;) {
      const size = view.getUint32(at);
      if (size < 8 || at + size > to) return null;
      if (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === name) return [at + 8, at + size];
      at += size;
    }
    return null;
  };
  const moov = box('moov', 0, bytes.length);
  const head = moov && box('mvhd', ...moov);
  const parts = moov && box('mvex', ...moov);
  const length = parts && box('mehd', ...parts);
  if (!head || !length) return file;
  // Version 1 of a box carries its times in 64 bits.
  const scale = view.getUint32(head[0] + (bytes[head[0]] === 1 ? 20 : 12));
  const wide = bytes[length[0]] === 1;
  const named = wide ? Number(view.getBigUint64(length[0] + 4)) : view.getUint32(length[0] + 4);
  const real = Math.round(seconds * scale);
  if (real <= named) return file;
  if (wide) view.setBigUint64(length[0] + 4, BigInt(real));
  else view.setUint32(length[0] + 4, real);
  return new Blob([bytes, file.slice(bytes.length)], { type: file.type });
}

/**
 * Times `recorder` — call it once it is built, before `start()`. What comes
 * back makes the file of its chunks after the stop, with the measured length
 * in the header of an MP4. A header that cannot be read costs the length,
 * never the recording.
 */
export function recordedFile(recorder: MediaRecorder): (chunks: Blob[], type: string) => Promise<Blob> {
  let startedAt = 0;
  let endedAt = 0;
  recorder.addEventListener('start', () => { startedAt = performance.now(); });
  recorder.addEventListener('stop', () => { endedAt = performance.now(); });
  return async (chunks, type) => {
    const file = new Blob(chunks, { type });
    if (!startedAt || !endedAt || !type.includes('mp4')) return file;
    try {
      return await withMp4Length(file, (endedAt - startedAt) / 1000);
    } catch {
      return file;
    }
  };
}
