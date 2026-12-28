// 5230: small audio files the scenario media.moment-audio builds in memory —
// nothing is recorded, stored or sent.

const enc = (text: string) => new TextEncoder().encode(text);
const le32 = (n: number) => new Uint8Array([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]);

function cat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** The Ogg page checksum (CRC-32, polynomial 0x04c11db7, no reflection), its own field counted as zero. */
function oggCrc(page: Uint8Array): number {
  let c = 0;
  page.forEach((byte, i) => {
    c ^= (i >= 22 && i < 26 ? 0 : byte) << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  });
  return c >>> 0;
}

/** One Ogg page holding exactly one packet (under 255 bytes per lace run, any length). */
function oggPage(flags: number, seq: number, granule: number, packet: Uint8Array): Uint8Array {
  const segs = [...Array(Math.floor(packet.length / 255)).fill(255), packet.length % 255];
  const page = new Uint8Array(27 + segs.length + packet.length);
  page.set(enc('OggS'), 0);
  page[5] = flags;
  new DataView(page.buffer).setBigUint64(6, BigInt(granule), true);
  page.set(le32(0x5230), 14);
  page.set(le32(seq), 18);
  page[26] = segs.length;
  page.set(segs, 27);
  page.set(packet, 27 + segs.length);
  page.set(le32(oggCrc(page)), 22);
  return page;
}

/** The place words the Opus sample's comment header carries — the strip must take them out. */
export const TEST_OPUS_PLACE = 'LOCATION=52.5200,13.4050 testlauf';
/** The sound bytes of the Opus sample — the strip must keep them. */
export const TEST_OPUS_SOUND = 'testlauf-sound';

/**
 * An Ogg Opus file as a messenger's voice message lays it: OpusHead, an
 * OpusTags header with a place and a device, one sound page with end of
 * stream. Real Ogg checksums; it does not decode to sound.
 */
export function testOpusWithPlace(): Uint8Array<ArrayBuffer> {
  const head = cat(enc('OpusHead'), new Uint8Array([1, 1, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0]));
  const comment = `${TEST_OPUS_PLACE} DEVICE=Pixel testlauf`;
  const tags = cat(enc('OpusTags'), le32(7), enc('libopus'), le32(1), le32(enc(comment).length), enc(comment));
  return cat(
    oggPage(2, 0, 0, head),
    oggPage(0, 1, 0, tags),
    oggPage(4, 2, 960, enc(TEST_OPUS_SOUND)),
  );
}

/**
 * A playable WAV of `seconds` length (8 kHz, 16-bit mono, a quiet 440 Hz
 * tone) as a data URL — what an audio tile reads its length from.
 */
export function testWavDataUrl(seconds: number): string {
  const rate = 8000;
  const samples = Math.round(seconds * rate);
  const pcm = new Uint8Array(samples * 2);
  const view = new DataView(pcm.buffer);
  for (let i = 0; i < samples; i++) view.setInt16(i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 800), true);
  const fmt = new Uint8Array(16);
  const f = new DataView(fmt.buffer);
  f.setUint16(0, 1, true); f.setUint16(2, 1, true); f.setUint32(4, rate, true);
  f.setUint32(8, rate * 2, true); f.setUint16(12, 2, true); f.setUint16(14, 16, true);
  const body = cat(enc('WAVE'), enc('fmt '), le32(16), fmt, enc('data'), le32(pcm.length), pcm);
  const bytes = cat(enc('RIFF'), le32(body.length), body);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(bin)}`;
}
