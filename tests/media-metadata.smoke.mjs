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
//   7. Nachweisfoto einer Raum-Aufgabe: ein JPEG mit GPS geht ohne in
//      `encryptBlob` (Quelltext-Probe: `uploadRoomTaskAttachment` ruft
//      `stripMediaMetadata` vor `encryptBlob`).
//   8. Audio (5228): MP3/AAC ohne ID3v2, ID3v1, APEv2; WAV ohne LIST/id3/
//      bext/iXML/_PMX (RIFF-Größe stimmt); FLAC ohne Kommentar, Bild und
//      Füllblock (STREAMINFO bleibt, letzter Block markiert); Ogg Opus und Vorbis mit
//      leerem Kommentar, neu nummerierten Seiten und gültiger CRC; M4A geht
//      den MP4-Weg; ein MP3 ohne Tags kommt als dasselbe Objekt zurück.
//
// Lauf:  npx tsx tests/media-metadata.smoke.mjs

import {
  stripMediaMetadata,
  stripImageMetadata,
  stripVideoMetadata,
  MediaMetadataError,
  oggCrc,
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

// ── 8 Audio ─────────────────────────────────────────────────────────────────
{
  const le = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const syncsafe = (n) => new Uint8Array([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
  const id3v2 = (text) => cat(enc("ID3\x04\0\0"), syncsafe(text.length), enc(text));
  const id3v1 = cat(enc("TAG"), enc("Song at Alexanderplatz".padEnd(125, "\0")));
  const apeBody = enc("\x0b\0\0\0\0\0\0\0Location\0Berlin-Mitte");
  const apeFooter = cat(enc("APETAGEX"), le(2000), le(apeBody.length + 32), le(1), le(0), new Uint8Array(8));
  const frames = cat(new Uint8Array([0xff, 0xfb, 0x90, 0x64]), enc("MPEG-AUDIO-".repeat(30)));
  const run = async (bytes, name, type) => bytesOf(await stripMediaMetadata(new File([bytes], name, { type })));

  const mp3 = cat(id3v2("TIT2 Phone recorder GPS 52.52"), id3v2("TXXX second tag"), frames, apeBody, apeFooter, id3v1);
  const mOut = await run(mp3, "a.mp3", "audio/mpeg");
  ok("mp3: ID3v2 tags gone", !has(mOut, "ID3") && !has(mOut, "GPS 52.52") && !has(mOut, "second tag"));
  ok("mp3: APEv2 and ID3v1 gone", !has(mOut, "APETAGEX") && !has(mOut, "Berlin-Mitte") && !has(mOut, "Alexanderplatz"));
  ok("mp3: frames byte for byte", Buffer.from(mOut).equals(Buffer.from(frames)));
  const adts = cat(id3v2("PRIV com.apple.streaming"), new Uint8Array([0xff, 0xf1, 0x50, 0x80]), enc("AAC-FRAMES"));
  const aOut = await run(adts, "a.aac", "audio/aac");
  ok("aac: ID3 gone, frames kept", !has(aOut, "com.apple") && aOut[0] === 0xff && has(aOut, "AAC-FRAMES"));
  const plain = new File([frames], "plain.mp3", { type: "audio/mpeg" });
  ok("mp3 without tags: same object back", (await stripMediaMetadata(plain)) === plain);

  const ck = (type, data) => { const h = Buffer.alloc(8); h.write(type, 0, "latin1"); h.writeUInt32LE(data.length, 4); return cat(h, data, data.length % 2 ? new Uint8Array(1) : new Uint8Array(0)); };
  const pcm = enc("PCM-SAMPLES-".repeat(20) + "x");
  const wavBody = cat(enc("WAVE"), ck("fmt ", new Uint8Array(16)), ck("LIST", enc("INFOIART\x06\0\0\0Mama\0\0")), ck("bext", enc("Zoom H1 2026-11-20")),
    ck("iXML", enc("<BWFXML>Studio</BWFXML>")), ck("_PMX", enc("<xmp>Hamburg</xmp>")), ck("data", pcm), ck("id3 ", id3v2("TIT2 Diary")));
  const wav = cat(enc("RIFF"), le(wavBody.length), wavBody);
  const wOut = Buffer.from(await run(wav, "a.wav", "audio/wav"));
  ok("wav: LIST/bext/iXML/_PMX/id3 gone", !["Mama", "Zoom H1", "Studio", "Hamburg", "Diary", "LIST", "bext"].some((t) => has(wOut, t)));
  ok("wav: fmt and data kept", has(wOut, "fmt ") && wOut.includes(Buffer.from(ck("data", pcm))));
  ok("wav: RIFF size follows", wOut.readUInt32LE(4) === wOut.length - 8);

  const block = (type, last, data) => cat(new Uint8Array([(last ? 0x80 : 0) | type, data.length >> 16, (data.length >> 8) & 0xff, data.length & 0xff]), data);
  const flac = cat(enc("fLaC"), block(0, false, new Uint8Array(34)), block(4, false, enc("\x05\0\0\0vendrARTIST=Oma")), block(1, false, new Uint8Array(10)),
    block(6, true, enc("image/jpeg cover with face")), enc("FLAC-FRAMES"), id3v1);
  const fOut = Buffer.from(await run(flac, "a.flac", "audio/flac"));
  ok("flac: comment and picture gone", !has(fOut, "ARTIST=Oma") && !has(fOut, "face") && !has(fOut, "Alexanderplatz"));
  ok("flac: STREAMINFO alone and marked last, padding gone", fOut[4] === 0x80 && fOut.subarray(42, 53).toString("latin1") === "FLAC-FRAMES");

  // Ogg: an encoder writes the comment header big (a cover picture) over several pages.
  const lace = (len) => [...Array(Math.floor(len / 255)).fill(255), len % 255];
  const page = (flags, serial, seq, granule, segs, body) => {
    const p = Buffer.alloc(27 + segs.length + body.length);
    p.write("OggS", 0, "latin1"); p[5] = flags; p.writeBigUInt64LE(granule, 6); p.writeUInt32LE(serial, 14); p.writeUInt32LE(seq, 18);
    p[26] = segs.length; Buffer.from(segs).copy(p, 27); Buffer.from(body).copy(p, 27 + segs.length);
    p.writeUInt32LE(oggCrc(p), 22);
    return p;
  };
  const pagesOf = (bytes) => {
    const b = Buffer.from(bytes); const out = []; let i = 0;
    while (i < b.length) { const n = b[i + 26]; const len = [...b.subarray(i + 27, i + 27 + n)].reduce((x, y) => x + y, 0); out.push(b.subarray(i, i + 27 + n + len)); i += 27 + n + len; }
    return out;
  };
  const makeOgg = (packets, firstPerPage) => {
    // first packet alone, then the remaining headers spread `firstPerPage` segments a page, then two sound pages
    const serial = 0x1234;
    const out = [page(2, serial, 0, 0n, lace(packets[0].length), packets[0])];
    const rest = packets.slice(1);
    const segs = rest.flatMap((p) => lace(p.length)); const body = cat(...rest);
    let s = 0, at = 0;
    while (s < segs.length) {
      const chunk = segs.slice(s, s + firstPerPage); const len = chunk.reduce((x, y) => x + y, 0);
      out.push(page(s ? 1 : 0, serial, out.length, 0n, chunk, body.subarray(at, at + len))); s += chunk.length; at += len;
    }
    const n = out.length;
    out.push(page(0, serial, n, 960n, [10], enc("SOUND-ONE!")), page(4, serial, n + 1, 1920n, [10], enc("SOUND-TWO!")));
    return cat(...out);
  };
  const checkOgg = async (label, bytes, commentHead, empty) => {
    ok(`${label}: sample has several header pages and the words`, pagesOf(bytes).length > 4 && has(bytes, "GPS=52.52"));
    const out = await run(bytes, "a.ogg", "audio/ogg");
    const pages = pagesOf(out);
    ok(`${label}: comment words gone`, !has(out, "GPS=52.52") && !has(out, "Handy Pixel"));
    ok(`${label}: empty comment header in place`, Buffer.from(out).includes(Buffer.from(cat(enc(commentHead), empty))));
    ok(`${label}: pages numbered 0,1,2…`, pages.every((p, k) => p.readUInt32LE(18) === k));
    ok(`${label}: every CRC right`, pages.every((p) => p.readUInt32LE(22) === oggCrc(p)));
    ok(`${label}: sound kept, granules kept, EOS kept`, has(out, "SOUND-ONE!") && pages.at(-1).readBigUInt64LE(6) === 1920n && (pages.at(-1)[5] & 4) === 4);
    ok(`${label}: BOS only on page 0`, pages.every((p, k) => ((p[5] & 2) === 2) === (k === 0)));
  };
  const big = "GPS=52.52 Handy Pixel ".repeat(60);
  const opusTags = cat(enc("OpusTags"), le(7), enc("libopus"), le(1), le(big.length), enc(big));
  await checkOgg("opus", makeOgg([cat(enc("OpusHead"), new Uint8Array(11)), opusTags], 2), "OpusTags", cat(le(0), le(0)));
  const vComment = cat(enc("\x03vorbis"), le(4), enc("Xiph"), le(1), le(big.length), enc(big), new Uint8Array([1]));
  const vSetup = cat(enc("\x05vorbis"), enc("SETUP-".repeat(80)));
  await checkOgg("vorbis", makeOgg([cat(enc("\x01vorbis"), new Uint8Array(23)), vComment, vSetup], 3), "\x03vorbis", cat(le(0), le(0), new Uint8Array([1])));
  {
    const vOut = await run(makeOgg([cat(enc("\x01vorbis"), new Uint8Array(23)), vComment, vSetup], 3), "a.ogg", "audio/ogg");
    ok("vorbis: setup header kept whole", Buffer.from(vOut).includes(Buffer.from(vSetup.subarray(0, 200))) && has(vOut, "SETUP-SETUP-"));
  }
  let oggThrew = null;
  try { await stripMediaMetadata(new File([cat(enc("OggS\0\x02"), new Uint8Array(10))], "x.ogg")); } catch (e) { oggThrew = e; }
  ok("ogg: broken file is refused", oggThrew instanceof MediaMetadataError);

  const m4a = cat(box("ftyp", enc("M4A "), u32(0), enc("M4A isom")), box("moov", fullTimes("mvhd", 88), box("udta", box("meta", enc("\0\0\0\0"), box("\xa9nam", enc("Voice memo Kitchen"))))), box("mdat", enc("AAC-IN-MP4")));
  const m4Out = await run(m4a, "a.m4a", "audio/mp4");
  ok("m4a: goes the MP4 way", !has(m4Out, "Kitchen") && has(m4Out, "AAC-IN-MP4") && m4Out.length === m4a.length);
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
