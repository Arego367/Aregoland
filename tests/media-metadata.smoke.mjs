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
//
// Lauf:  npx tsx tests/media-metadata.smoke.mjs

import {
  stripMediaMetadata,
  stripImageMetadata,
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

// ── 5 Unknown stays ─────────────────────────────────────────────────────────
const pdf = new File([enc("%PDF-1.7 GPS Berlin")], "a.pdf", { type: "application/pdf" });
ok("pdf: same object back", (await stripMediaMetadata(pdf)) === pdf);
const webm = new File([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5])], "a.webm", { type: "video/webm" });
ok("webm: same object back", (await stripMediaMetadata(webm)) === webm);
const named = await stripMediaMetadata(new File([png], "Bild.png", { type: "image/png" }));
ok("file keeps name and type", named.name === "Bild.png" && named.type === "image/png");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
