/**
 * What a recorder leaves wrong in its MP4: the length in the header, and a
 * fragment's header that stands there twice.
 *
 * 7127: the Linux app's recorder hands the header over with the first second
 * and writes that second in as the length of the whole file (`mehd`). A player
 * that believes it shows 0:01 and calls the file ended while it still plays.
 * Only who holds the whole file can put it right.
 *
 * 7178: the same recorder flushed at the stop (cured in the library with the
 * patch `one-clock`; an app installed before it goes on doing so). The header
 * of the last fragment then stands in the file twice, and the first one points
 * into the second: a player decodes header bytes as sound and stops there.
 */

/** The header stands before the first picture and sound; it never comes near this. */
const HEADER_BYTES = 64 * 1024;

/** `file` with `seconds` as its length, where its header names a shorter one; else `file` itself. */
async function withMp4Length(file: Blob, seconds: number): Promise<Blob> {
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

/** A fragment's header names its samples only; a larger one is not one we know. */
const FRAGMENT_HEADER_BYTES = 1024 * 1024;

/** `file` without a fragment header that is followed by itself; a file without one is returned as it is. */
async function withoutDoubledHeader(file: Blob): Promise<Blob> {
  const read = async (from: number, to: number) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  const kept: Blob[] = [];
  let keptTo = 0;
  let before = null as { at: number; size: number } | null;
  for (let at = 0; at + 8 <= file.size;) {
    const head = await read(at, at + 8);
    const size = new DataView(head.buffer).getUint32(0);
    // A box in 64 bits or „to the end of the file" is never a recorder's fragment: the rest stays.
    if (size < 8 || at + size > file.size) break;
    const isFragment = String.fromCharCode(...head.subarray(4)) === 'moof' && size <= FRAGMENT_HEADER_BYTES;
    if (isFragment && before?.size === size) {
      const [first, second] = await Promise.all([read(before.at, at), read(at, at + size)]);
      if (first.every((byte, i) => byte === second[i])) {
        kept.push(file.slice(keptTo, before.at));
        keptTo = at;
      }
    }
    before = isFragment ? { at, size } : null;
    at += size;
  }
  return keptTo ? new Blob([...kept, file.slice(keptTo)], { type: file.type }) : file;
}

/** A recorder's MP4 as a player needs it: no fragment header twice, `seconds` as its length. */
export async function mendedMp4(file: Blob, seconds: number): Promise<Blob> {
  return withMp4Length(await withoutDoubledHeader(file), seconds);
}

/**
 * Times `recorder` — call it once it is built, before `start()`. What comes
 * back makes the file of its chunks after the stop, an MP4 mended
 * (`mendedMp4`). A header that cannot be read costs the mending, never the
 * recording.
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
      return await mendedMp4(file, (endedAt - startedAt) / 1000);
    } catch {
      return file;
    }
  };
}
