// Small made-up sounds for the scenario `media.moment-audio` (5195, card 11.9):
// a WAV of silence whose length the device's player reads, and an Ogg Opus
// voice message whose comment header names a place — built in memory, with
// real Ogg page checksums, so `stripMediaMetadata` sees what a messenger writes.

const le32 = (n: number) => Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
const le16 = (n: number) => Uint8Array.of(n & 0xff, (n >>> 8) & 0xff);
const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

function cat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** `seconds` of silence as a WAV data URL (8 kHz, 8 bit, mono). */
export function testWavDataUrl(seconds: number): string {
  const rate = 8000;
  const samples = new Uint8Array(Math.round(rate * seconds)).fill(128);
  const fmt = cat(latin("fmt "), le32(16), le16(1), le16(1), le32(rate), le32(rate), le16(1), le16(8));
  const data = cat(latin("data"), le32(samples.length), samples);
  const wav = cat(latin("RIFF"), le32(4 + fmt.length + data.length), latin("WAVE"), fmt, data);
  let bin = "";
  for (let i = 0; i < wav.length; i += 0x8000) bin += String.fromCharCode(...wav.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let r = n << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[n] = r >>> 0;
  }
  return t;
})();

function oggPage(seq: number, flags: number, packet: Uint8Array): Uint8Array<ArrayBuffer> {
  const lacing: number[] = [];
  let n = packet.length;
  while (n >= 255) { lacing.push(255); n -= 255; }
  lacing.push(n);
  const head = new Uint8Array(27 + lacing.length);
  head.set(latin("OggS"));
  head[5] = flags;
  head.set(le32(0x5195), 14);
  head.set(le32(seq), 18);
  head[26] = lacing.length;
  head.set(lacing, 27);
  const page = cat(head, packet);
  let crc = 0;
  for (const b of page) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ b) & 0xff]) >>> 0;
  page.set(le32(crc), 22);
  return page;
}

/** An Ogg Opus voice message whose comment header carries „LOCATION=…Berlin". */
export function testOpusWithPlace(): Uint8Array<ArrayBuffer> {
  const head = cat(latin("OpusHead"), Uint8Array.of(1, 1, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0));
  const place = latin("LOCATION=52.52,13.40 Berlin");
  const tags = cat(latin("OpusTags"), le32(8), latin("Recorder"), le32(1), le32(place.length), place);
  return cat(oggPage(0, 2, head), oggPage(1, 0, tags), oggPage(2, 4, latin("OPUS-AUDIO")));
}
