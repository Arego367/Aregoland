// Eingebettete Angaben raus aus Bildern und Videos, bevor sie das Gerät
// verlassen (3405).
//
//   1. Ein MP4 mit `©xyz` (Ort), `meta` (Apple-Ort, Gerät) und Zeiten in
//      mvhd/tkhd/mdhd kommt ohne all das an — gleiche Länge, die Videodaten
//      (`mdat`) Byte für Byte gleich.
//   2. Ein `moov` hinter `mdat` (so schreiben es viele Telefone) und ein
//      64-Bit-`mdat` werden genauso gelesen.
//   3. JPEG: EXIF mit GPS, XMP, Kommentar und ein angehängter Bewegungs-Clip
//      sind weg; die Ausrichtung bleibt als einziger EXIF-Eintrag.
//   4. PNG-Text und WebP-EXIF sind weg.
//   5. Was wir nicht kennen (PDF, WebM), kommt unverändert zurück; ein
//      kaputtes JPEG wird abgelehnt, nicht roh durchgereicht.
//   6. HEIC (3405b): das Bild steht IN `meta` — nur die Exif- und XMP-Einträge
//      werden genullt (per `iloc`, im `mdat` und in `idat`), Bild und Kästen
//      bleiben; der Video-Weg lässt ein HEIC unangetastet.
//   8. Audio (5195, Momente): MP3 ohne ID3v2/ID3v1, WAV ohne LIST/bext,
//      FLAC ohne Kommentare und Bild, Ogg Opus und Ogg Vorbis mit leerem
//      Kommentar-Kopf, neu nummerierten Seiten und gültigen Prüfsummen; der
//      Klang bleibt Byte für Byte; ein kaputtes WAV wird abgelehnt.
//   7. Nachweisfoto einer Raum-Aufgabe: ein JPEG mit GPS geht ohne in
//      `encryptBlob` (Quelltext-Probe: `uploadRoomTaskAttachment` ruft
//      `stripMediaMetadata` vor `encryptBlob`).
//
// Lauf:  npx tsx tests/media-metadata.smoke.mjs

import {
  stripMediaMetadata,
  stripImageMetadata,
  stripVideoMetadata,
  stripAudioMetadata,
  MediaMetadataError,
} from "../src/app/lib/media-metadata.ts";

let failed = 0;
const ok = (label, cond, why = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (cond || !why ? "" : ` — ${why}`));
  if (!cond) failed++;
};

const enc = (s) => Uint8Array.from(Buffer.from(s, "latin1"));
const cat = (...parts) => Uint8Array.from(Buffer.concat(parts.map((p) => Buffer.from(p))));
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const box = (type, ...body) => { const inner = cat(...body); return cat(u32(inner.length + 8), enc(type), inner); };
const has = (bytes, s) => Buffer.from(bytes).includes(Buffer.from(s, "latin1"));
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

const STAMP = u32(0xdeadbeef);
const fullTimes = (type, rest = 12) => box(type, new Uint8Array([0, 0, 0, 0]), STAMP, STAMP, new Uint8Array(rest));

function sampleMp4({ moovLast = false, largeMdat = false } = {}) {
  const ftyp = box("ftyp", enc("isom"), u32(0), enc("isommp42"));
  const moov = box(
    "moov",
    fullTimes("mvhd", 88),
    box("udta", box("\xa9xyz", enc("\0\x12\x15\xc7+52.5200+013.4050/")), box("\xa9mak", enc("Pixel 8"))),
    box("meta", enc("\0\0\0\0"), box("keys", enc("com.apple.quicktime.location.ISO6709"))),
    box("trak", fullTimes("tkhd", 68), box("mdia", fullTimes("mdhd", 8), box("hdlr", new Uint8Array(24))), box("udta", enc("SAMSUNG-SM-G991B"))),
  );
  const payload = enc("VIDEO-FRAMES-".repeat(50));
  const mdat = largeMdat
    ? cat(u32(1), enc("mdat"), u32(0), u32(payload.length + 16), payload)
    : box("mdat", payload);
  return { bytes: moovLast ? cat(ftyp, mdat, moov) : cat(ftyp, moov, mdat), mdat };
}

// ── 1/2 Video ───────────────────────────────────────────────────────────────
for (const variant of [{}, { moovLast: true }, { moovLast: true, largeMdat: true }]) {
  const name = JSON.stringify(variant);
  const { bytes, mdat } = sampleMp4(variant);
  ok(`${name}: sample carries the location`, has(bytes, "\xa9xyz") && has(bytes, "+52.5200"));
  const out = await bytesOf(await stripMediaMetadata(new File([bytes], "v.mp4", { type: "video/mp4" })));
  ok(`${name}: same length`, out.length === bytes.length, `${out.length} vs ${bytes.length}`);
  ok(`${name}: no ©xyz, no position`, !has(out, "\xa9xyz") && !has(out, "+52.5200"));
  ok(`${name}: no device`, !has(out, "Pixel 8") && !has(out, "SAMSUNG") && !has(out, "\xa9mak"));
  ok(`${name}: no Apple location key`, !has(out, "ISO6709"));
  ok(`${name}: no udta/meta box left`, !has(out, "udta") && !has(out, "meta"));
  ok(`${name}: times zeroed`, !Buffer.from(out).includes(STAMP));
  ok(`${name}: mdat untouched`, Buffer.from(out).includes(Buffer.from(mdat)));
  ok(`${name}: hdlr kept`, has(out, "hdlr") && has(out, "mdhd") && has(out, "tkhd"));
}

// ── 3 JPEG ──────────────────────────────────────────────────────────────────
const seg = (marker, payload) => cat(new Uint8Array([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload);
// Little-endian TIFF: IFD0 with Orientation=6 and a GPS-pointer-ish entry, then text.
const tiffLE = cat(
  enc("II*\0"), new Uint8Array([8, 0, 0, 0]),
  new Uint8Array([2, 0]),
  new Uint8Array([0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0]),
  new Uint8Array([0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0]),
  new Uint8Array([0, 0, 0, 0]),
  enc("GPSLatitude 52.52 GPSLongitude 13.40 Canon EOS"),
);
const jpeg = cat(
  new Uint8Array([0xff, 0xd8]),
  seg(0xe0, enc("JFIF\0\x01\x01\0\0\x01\0\x01\0\0")),
  seg(0xe1, cat(enc("Exif\0\0"), tiffLE)),
  seg(0xe1, enc("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>Berlin</x:xmpmeta>")),
  seg(0xfe, enc("comment by camera")),
  seg(0xdb, new Uint8Array(65)),
  seg(0xda, new Uint8Array([1, 1, 0, 0, 0x3f, 0])), new Uint8Array([0x12, 0xff, 0x00, 0x34]),
  new Uint8Array([0xff, 0xd9]),
  enc("MotionPhoto_Data trailing clip"),
);
const jOut = stripImageMetadata(jpeg);
ok("jpeg: GPS text gone", !has(jOut, "GPSLatitude") && !has(jOut, "Canon"));
ok("jpeg: XMP gone", !has(jOut, "xmpmeta") && !has(jOut, "Berlin"));
ok("jpeg: comment gone", !has(jOut, "comment by camera"));
ok("jpeg: trailing clip gone", !has(jOut, "MotionPhoto"));
ok("jpeg: picture data kept", Buffer.from(jOut).includes(Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd9])));
ok("jpeg: JFIF kept", has(jOut, "JFIF"));
{
  // The orientation survives as a fresh big-endian EXIF block with one entry.
  const i = Buffer.from(jOut).indexOf(Buffer.from("Exif\0\0", "latin1"));
  const t = Buffer.from(jOut).subarray(i + 6);
  ok("jpeg: orientation EXIF present", i > 0 && t.toString("latin1", 0, 2) === "MM");
  ok("jpeg: one entry, orientation 6", t.readUInt16BE(8) === 1 && t.readUInt16BE(10) === 0x0112 && t.readUInt16BE(18) === 6);
}
{
  const upright = cat(new Uint8Array([0xff, 0xd8]), seg(0xe1, enc("Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x01\0\0\0\0\0\0GPS")), new Uint8Array([0xff, 0xd9]));
  const out = stripImageMetadata(upright);
  ok("jpeg: orientation 1 leaves no EXIF at all", !has(out, "Exif") && !has(out, "GPS"));
}
let threw = null;
try { stripImageMetadata(cat(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00]), enc("short and cut off"))); } catch (e) { threw = e; }
ok("jpeg: broken file is refused", threw instanceof MediaMetadataError);

// ── 4 PNG / WebP ────────────────────────────────────────────────────────────
const chunk = (type, data) => cat(u32(data.length), enc(type), data, u32(0));
const png = cat(
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", new Uint8Array(13)),
  chunk("tEXt", enc("Location\0Berlin")),
  chunk("eXIf", enc("MM\0*GPS")),
  chunk("IDAT", enc("pixels")),
  chunk("IEND", new Uint8Array(0)),
);
const pOut = stripImageMetadata(png);
ok("png: text + eXIf gone", !has(pOut, "Berlin") && !has(pOut, "eXIf"));
ok("png: pixels kept", has(pOut, "pixels") && has(pOut, "IEND"));

const riff = (type, data) => { const b = Buffer.alloc(8); b.write(type, 0, "latin1"); b.writeUInt32LE(data.length, 4); return cat(b, data, data.length % 2 ? new Uint8Array(1) : new Uint8Array(0)); };
const webpBody = cat(enc("WEBP"), riff("VP8X", new Uint8Array([0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0])), riff("VP8 ", enc("frame")), riff("EXIF", enc("GPS-Berlin")), riff("XMP ", enc("<xmp/>")));
const webp = cat(enc("RIFF"), Buffer.from(Uint32Array.of(webpBody.length).buffer), webpBody);
const wOut = stripImageMetadata(webp);
ok("webp: EXIF + XMP gone", !has(wOut, "GPS-Berlin") && !has(wOut, "<xmp/>"));
ok("webp: VP8X flags cleared", (wOut[20] & 0x0c) === 0);
ok("webp: RIFF size follows", Buffer.from(wOut).readUInt32LE(4) === wOut.length - 8);

// ── 6 HEIC ──────────────────────────────────────────────────────────────────
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const full = (type, v, ...body) => box(type, new Uint8Array([v, 0, 0, 0]), ...body);
function sampleHeic() {
  const ftyp = box("ftyp", enc("heic"), u32(0), enc("mif1heic"));
  const picture = enc("HEVC-PICTURE-DATA");
  const exif = cat(u32(6), enc("Exif\0\0MM\0*GPS 52.52 13.40 iPhone 15"));
  const xmp = enc("<x:xmpmeta>Berlin</x:xmpmeta>");
  const idatXmp = enc("<x:xmpmeta>Hamburg</x:xmpmeta>");
  const infe = (id, type, extra = new Uint8Array(0)) => full("infe", 2, u16(id), u16(0), enc(type), extra);
  const iinf = full("iinf", 0, u16(4),
    infe(1, "hvc1"), infe(2, "Exif"),
    infe(3, "mime", cat(enc("application/rdf+xml\0"))),
    infe(4, "mime", cat(enc("application/rdf+xml\0"))));
  // iloc v1: offset 4, length 4, base 0, index 0; item 4 lies in idat (method 1).
  const ilocFor = (offPic, offExif, offXmp) => full("iloc", 1, new Uint8Array([0x44, 0x00]), u16(4),
    u16(1), u16(0), u16(0), u16(1), u32(offPic), u32(picture.length),
    u16(2), u16(0), u16(0), u16(1), u32(offExif), u32(exif.length),
    u16(3), u16(0), u16(0), u16(1), u32(offXmp), u32(xmp.length),
    u16(4), u16(1), u16(0), u16(1), u32(0), u32(idatXmp.length));
  const build = (offs) => full("meta", 0, full("hdlr", 0, u32(0), enc("pict"), new Uint8Array(13)), box("pitm", new Uint8Array(6)), ilocFor(...offs), iinf, box("idat", idatXmp));
  const metaLen = build([0, 0, 0]).length;
  const mdatStart = ftyp.length + metaLen + 8;
  const meta = build([mdatStart, mdatStart + picture.length, mdatStart + picture.length + exif.length]);
  return cat(ftyp, meta, box("mdat", picture, exif, xmp));
}
{
  const heic = sampleHeic();
  ok("heic: sample carries GPS and XMP", has(heic, "GPS 52.52") && has(heic, "Berlin") && has(heic, "Hamburg"));
  const out = await bytesOf(await stripMediaMetadata(new File([heic], "p.heic", { type: "image/heic" })));
  ok("heic: same length", out.length === heic.length);
  ok("heic: Exif item zeroed", !has(out, "GPS 52.52") && !has(out, "iPhone"));
  ok("heic: XMP in mdat and idat zeroed", !has(out, "Berlin") && !has(out, "Hamburg"));
  ok("heic: picture kept", has(out, "HEVC-PICTURE-DATA"));
  ok("heic: meta, iinf, iloc kept", has(out, "meta") && has(out, "iinf") && has(out, "iloc") && has(out, "hvc1"));
  ok("heic: the video walk leaves a HEIC alone", (await stripVideoMetadata(new Blob([heic]))) === null);
}

// ── 8 Audio (5195) ──────────────────────────────────────────────────────────
{
  const le32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const syncsafe = (n) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
  const SOUND = cat(Buffer.from([0xff, 0xfb, 0x90, 0x64]), enc("MPEG-SOUND-FRAMES"));
  // MP3: ID3v2 (title, a place in a comment) + frames + ID3v1
  const id3body = enc("TIT2\0\0\0\x08\0\0\0Mias LiedCOMM\0\0\0\x10\0\0\0GPS 52.52 Berlin");
  const mp3 = cat(enc("ID3"), Buffer.from([4, 0, 0]), syncsafe(id3body.length), id3body, SOUND, enc("TAG"), Buffer.alloc(125, 0x41));
  ok("mp3: sample carries tags", has(mp3, "Berlin") && has(mp3, "TAG"));
  const mp3out = await bytesOf(await stripMediaMetadata(new File([mp3], "a.mp3", { type: "audio/mpeg" })));
  ok("mp3: ID3v2 and ID3v1 gone", !has(mp3out, "Berlin") && !has(mp3out, "ID3") && !has(mp3out, "TAG"));
  ok("mp3: frames byte for byte", Buffer.from(mp3out).equals(Buffer.from(SOUND)));
  ok("mp3 without tags: unchanged bytes", Buffer.from(await bytesOf(await stripMediaMetadata(new File([SOUND], "b.mp3", { type: "audio/mpeg" })))).equals(Buffer.from(SOUND)));

  // WAV: fmt + LIST/INFO + bext + data
  const chunk = (id, body) => cat(enc(id), le32(body.length), body, body.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0));
  const fmt = chunk("fmt ", Buffer.alloc(16, 1));
  const data = chunk("data", enc("PCM-SAMPLES-1234"));
  const inner = cat(enc("WAVE"), fmt, chunk("LIST", enc("INFOINAM\x05\0\0\0Garten")), chunk("bext", enc("Recorder X1 2026-11-21")), data);
  const wav = cat(enc("RIFF"), le32(inner.length), inner);
  ok("wav: sample carries text chunks", has(wav, "Garten") && has(wav, "Recorder X1"));
  const wavout = Buffer.from(await bytesOf(await stripMediaMetadata(new File([wav], "a.wav", { type: "audio/wav" }))));
  ok("wav: LIST and bext gone", !has(wavout, "Garten") && !has(wavout, "Recorder X1"));
  ok("wav: fmt and data kept", wavout.includes(Buffer.from(fmt)) && wavout.includes(Buffer.from(data)));
  ok("wav: RIFF size written anew", wavout.readUInt32LE(4) === wavout.length - 8);
  const broken = cat(enc("RIFF"), le32(40), enc("WAVE"), enc("data"), le32(1000), enc("x"));
  let threw = false;
  try { await stripAudioMetadata(new Blob([broken])); } catch (e) { threw = e instanceof MediaMetadataError; }
  ok("wav: a broken file is refused, not sent raw", threw);

  // FLAC: STREAMINFO, VORBIS_COMMENT, PICTURE (last), frames
  const block = (type, body, last) => cat(Buffer.from([(last ? 0x80 : 0) | type, (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff]), body);
  const streaminfo = Buffer.alloc(34, 2);
  const flac = cat(enc("fLaC"), block(0, streaminfo, false), block(4, enc("vendor ARTIST=Aras LOCATION=Berlin"), false), block(6, enc("COVER-JPEG"), true), enc("FLAC-FRAMES"));
  const flacout = Buffer.from(await bytesOf(await stripMediaMetadata(new File([flac], "a.flac", { type: "audio/flac" }))));
  ok("flac: comments and picture gone", !has(flacout, "Berlin") && !has(flacout, "COVER-JPEG"));
  ok("flac: STREAMINFO kept and marked last", flacout[4] === 0x80 && flacout.subarray(8, 42).equals(streaminfo));
  ok("flac: frames byte for byte", flacout.subarray(42).equals(Buffer.from(enc("FLAC-FRAMES"))));

  // Ogg: pages with a real checksum
  const CRC = new Uint32Array(256).map((_, n) => { let r = n << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; return r >>> 0; });
  const crcOf = (page) => { let c = 0; page.forEach((x, i) => { c = ((c << 8) ^ CRC[((c >>> 24) ^ (i >= 22 && i < 26 ? 0 : x)) & 0xff]) >>> 0; }); return c; };
  const page = (seq, flags, packets, granule = 0) => {
    const lacing = [];
    for (const p of packets) { let n = p.length; while (n >= 255) { lacing.push(255); n -= 255; } lacing.push(n); }
    const head = Buffer.alloc(27 + lacing.length);
    head.write("OggS", 0, "latin1"); head[5] = flags; head.writeUInt32LE(granule, 6); head.writeUInt32LE(0xabcd, 14); head.writeUInt32LE(seq, 18);
    head[26] = lacing.length; Buffer.from(lacing).copy(head, 27);
    const p = Buffer.concat([head, ...packets.map((x) => Buffer.from(x))]);
    p.writeUInt32LE(crcOf(p), 22);
    return p;
  };
  const pagesOf = (buf) => { const out = []; let i = 0; while (i < buf.length) { const n = buf[i + 26]; let len = 27 + n; for (let k = 0; k < n; k++) len += buf[i + 27 + k]; out.push(buf.subarray(i, i + len)); i += len; } return out; };
  const valid = (buf) => pagesOf(buf).every((p, n) => p.readUInt32LE(22) === crcOf(p) && p.readUInt32LE(18) === n);

  const opusHead = cat(enc("OpusHead"), Buffer.from([1, 1, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0]));
  const tags = cat(enc("OpusTags"), le32(8), enc("Recorder"), le32(1), le32(26), enc("LOCATION=52.52,13.40Berlin"), Buffer.alloc(600, 0x50));
  const opus = Buffer.concat([page(0, 2, [opusHead]), page(1, 0, [tags]), page(2, 0, [enc("OPUS-AUDIO-1")], 960), page(3, 4, [enc("OPUS-AUDIO-2")], 1920)]);
  ok("opus: sample carries a place", has(opus, "Berlin") && valid(opus));
  const opusout = Buffer.from(await bytesOf(await stripMediaMetadata(new File([opus], "a.opus", { type: "audio/ogg" }))));
  ok("opus: comment header empty", !has(opusout, "Berlin") && !has(opusout, "Recorder") && has(opusout, "OpusTags"));
  ok("opus: every page numbered and checked anew", valid(opusout));
  ok("opus: OpusHead and audio kept", has(opusout, "OpusHead") && has(opusout, "OPUS-AUDIO-1") && has(opusout, "OPUS-AUDIO-2"));
  ok("opus: the last page stays the end of the stream", pagesOf(opusout).at(-1)[5] === 4);

  const vorbisId = cat(Buffer.from([1]), enc("vorbis"), Buffer.alloc(23, 3));
  const vorbisComment = cat(Buffer.from([3]), enc("vorbis"), le32(6), enc("Lavf60"), le32(1), le32(12), enc("TITLE=Mamas"), Buffer.from([1]));
  const vorbisSetup = cat(Buffer.from([5]), enc("vorbis"), Buffer.alloc(700, 0x53));
  const vorbis = Buffer.concat([page(0, 2, [vorbisId]), page(1, 0, [vorbisComment, vorbisSetup]), page(2, 4, [enc("VORBIS-AUDIO")], 4096)]);
  const vorbisout = Buffer.from(await bytesOf(await stripMediaMetadata(new File([vorbis], "a.ogg", { type: "audio/ogg" }))));
  ok("vorbis: comment gone, setup kept", !has(vorbisout, "Mamas") && !has(vorbisout, "Lavf60") && vorbisout.includes(Buffer.from(vorbisSetup)));
  ok("vorbis: pages valid", valid(vorbisout) && has(vorbisout, "VORBIS-AUDIO"));
}

// ── 7 Proof photo of a room task ────────────────────────────────────────────
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/lib/room-task-attachments.ts", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("export async function uploadRoomTaskAttachment"));
  const strip = fn.indexOf("stripMediaMetadata(opts.file)");
  const encrypt = fn.indexOf("encryptBlob(file");
  ok("proof: uploadRoomTaskAttachment strips before encryptBlob", strip > 0 && encrypt > strip);
  ok("proof: nothing reads the raw file after the strip", !/opts\.file(?!\.type)/.test(fn.slice(strip + 30)));
}

// ── 5 Unknown stays ─────────────────────────────────────────────────────────
const pdf = new File([enc("%PDF-1.7 GPS Berlin")], "a.pdf", { type: "application/pdf" });
ok("pdf: same object back", (await stripMediaMetadata(pdf)) === pdf);
const webm = new File([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5])], "a.webm", { type: "video/webm" });
ok("webm: same object back", (await stripMediaMetadata(webm)) === webm);
const named = await stripMediaMetadata(new File([png], "Bild.png", { type: "image/png" }));
ok("file keeps name and type", named.name === "Bild.png" && named.type === "image/png");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
