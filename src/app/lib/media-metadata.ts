// ── Embedded metadata out of pictures and videos before they leave (3405) ──
//
// A camera writes more into a file than the picture: the GPS position, the
// time it was taken, the device. A photo through `compressPhotoToDataUrl` is
// redrawn on a canvas and carries none of it — but several paths send the
// picked file as it is (chat files, house chat files, Moment videos, room-task
// proof photos, profile pictures). Every one of them goes through
// `stripMediaMetadata` first.
//
// WHAT GOES:
//   • JPEG: APP1 (EXIF, XMP), APP13 (IPTC), comments, everything after the end
//     of image (motion clips, preview pictures). The orientation is the one
//     EXIF value the picture needs to stand upright — it is written back as a
//     fresh EXIF block with that single entry and nothing else.
//   • PNG: tEXt/iTXt/zTXt/eXIf/tIME chunks.
//   • WebP: EXIF and XMP chunks (the VP8X flags follow).
//   • MP4/MOV (ISO base media): every `udta` and `meta` box in `moov` and in
//     each track (`©xyz` location, `com.apple.quicktime.location.ISO6709`,
//     device make and model, creation date) and a top-level XMP `uuid`. They
//     are turned into `free` boxes of the same size with zeroed contents, so
//     no offset in the file moves and the video bytes are not touched. The
//     creation and modification times in `mvhd`, `tkhd` and `mdhd` are zeroed.
//   • HEIF/HEIC/AVIF (3405b): the same container, but the picture lives in
//     `meta` — only the bytes of the Exif and XMP items are zeroed in place.
//
// The JPEG/PNG/WebP walk is the same as the support window's on the server
// (`signaling-server/support-attachment.js`) — by the format's own structure,
// no image library.
//
//   • Audio (5195): MP3/AAC ID3 tags, WAV text chunks, FLAC comments and
//     pictures, the Ogg Opus/Vorbis comment header — see „Audio" below.
//
// Anything else (PDF, WebM, documents) is returned as it is. A file that
// claims to be one of the formats above but is broken throws
// `MediaMetadataError` — it is not sent with its metadata instead.
//
// Checked in tests/media-metadata.smoke.mjs.

export class MediaMetadataError extends Error {
  constructor(code: string) { super(code); this.name = "MediaMetadataError"; }
}

const latin1 = (b: Uint8Array, from: number, to: number): string =>
  String.fromCharCode(...b.subarray(from, to));

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u32le = (b: Uint8Array, i: number) => ((b[i + 3] << 24) >>> 0) + (b[i + 2] << 16) + (b[i + 1] << 8) + b[i];

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ── Images ─────────────────────────────────────────────────────────────────

type ImageKind = "jpeg" | "png" | "webp";

function imageKind(b: Uint8Array): ImageKind | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x89 && latin1(b, 1, 4) === "PNG" && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (latin1(b, 0, 4) === "RIFF" && latin1(b, 8, 12) === "WEBP") return "webp";
  return null;
}

/** The EXIF orientation (1–8) inside one APP1 segment's payload, or null. */
function exifOrientation(seg: Uint8Array): number | null {
  if (seg.length < 14 || latin1(seg, 0, 6) !== "Exif\0\0") return null;
  const t = seg.subarray(6);
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return null;
  const r16 = (i: number) => (le ? t[i] | (t[i + 1] << 8) : u16be(t, i));
  const r32 = (i: number) => (le ? u32le(t, i) : u32be(t, i));
  const ifd = r32(4);
  if (ifd + 2 > t.length) return null;
  const n = r16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) return null;
    if (r16(e) === 0x0112) {
      const v = r16(e + 8);
      return v >= 1 && v <= 8 ? v : null;
    }
  }
  return null;
}

/** A fresh APP1 segment carrying nothing but the orientation. */
function orientationApp1(orientation: number): Uint8Array {
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation SHORT 1
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ];
  const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
  const len = payload.length + 2;
  return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...payload]);
}

function jpegWithoutMeta(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation: number | null = null;
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) throw new MediaMetadataError("jpeg_broken");
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd9) { parts.push(b.subarray(i, i + 2)); break; }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { parts.push(b.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > b.length) throw new MediaMetadataError("jpeg_broken");
    const len = u16be(b, i + 2);
    if (len < 2 || i + 2 + len > b.length) throw new MediaMetadataError("jpeg_broken");
    if (marker === 0xda) {
      let j = i + 2 + len;
      while (j < b.length) {
        if (b[j] === 0xff && j + 1 < b.length) {
          const next = b[j + 1];
          if (next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) break;
          j += 2;
          continue;
        }
        j += 1;
      }
      parts.push(b.subarray(i, j));
      i = j;
      continue;
    }
    if (marker === 0xe1) {
      if (orientation === null) orientation = exifOrientation(b.subarray(i + 4, i + 2 + len));
    } else if (marker !== 0xed && marker !== 0xfe) {
      parts.push(b.subarray(i, i + 2 + len));
    }
    i += 2 + len;
  }
  // The orientation goes right behind SOI (before APP0 is fine for every reader we serve).
  if (orientation !== null && orientation !== 1) parts.splice(1, 0, orientationApp1(orientation));
  return concat(parts);
}

function pngWithoutMeta(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = u32be(b, i);
    const type = latin1(b, i + 4, i + 8);
    const end = i + 12 + len;
    if (end > b.length) throw new MediaMetadataError("png_broken");
    if (!["tEXt", "iTXt", "zTXt", "eXIf", "tIME"].includes(type)) parts.push(b.subarray(i, end));
    i = end;
    if (type === "IEND") break;
  }
  return concat(parts);
}

function webpWithoutMeta(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = latin1(b, i, i + 4);
    const len = u32le(b, i + 4);
    const end = i + 8 + len + (len % 2);
    if (i + 8 + len > b.length) throw new MediaMetadataError("webp_broken");
    if (type !== "EXIF" && type !== "XMP ") {
      const piece = b.slice(i, Math.min(end, b.length));
      if (type === "VP8X" && piece.length > 8) piece[8] &= ~0x0c;
      parts.push(piece);
    }
    i = end;
  }
  const body = concat(parts);
  const head = new Uint8Array(12);
  head.set([0x52, 0x49, 0x46, 0x46], 0);
  const size = body.length + 4;
  head.set([size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff], 4);
  head.set([0x57, 0x45, 0x42, 0x50], 8);
  return concat([head, body]);
}

/** Image bytes without embedded metadata, or null when they are no JPEG/PNG/WebP. */
export function stripImageMetadata(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const kind = imageKind(bytes);
  if (kind === "jpeg") return jpegWithoutMeta(bytes);
  if (kind === "png") return pngWithoutMeta(bytes);
  if (kind === "webp") return webpWithoutMeta(bytes);
  return null;
}

// ── Videos (ISO base media: MP4, MOV, M4V, 3GP) ────────────────────────────

/** Boxes a video file may start with. */
const ISO_FIRST_BOXES = new Set(["ftyp", "moov", "mdat", "wide", "free", "skip"]);
/** Sony/Adobe XMP inside a top-level `uuid` box. */
const XMP_UUID = "be7acfcb97a942e89c71999491e3afac";
/** Containers walked inside `moov`. */
const META_CONTAINERS = new Set(["moov", "trak", "mdia"]);
/** Header boxes whose creation/modification time is zeroed. */
const TIME_BOXES = new Set(["mvhd", "tkhd", "mdhd"]);

const FREE = [0x66, 0x72, 0x65, 0x65];

/** Turns the box at `start` (header `head` bytes long) into a zeroed `free` box of the same size. */
function blankBox(b: Uint8Array, start: number, head: number, end: number) {
  b.set(FREE, start + 4);
  b.fill(0, start + head, end);
}

/** Walks the boxes in `b[from, to)`, blanking metadata and zeroing times. Mutates `b`. */
function cleanBoxes(b: Uint8Array, from: number, to: number) {
  let i = from;
  while (i + 8 <= to) {
    let size = u32be(b, i);
    const type = latin1(b, i + 4, i + 8);
    let head = 8;
    if (size === 1) {
      if (i + 16 > to) throw new MediaMetadataError("video_broken");
      size = u32be(b, i + 8) * 2 ** 32 + u32be(b, i + 12);
      head = 16;
    } else if (size === 0) {
      size = to - i;
    }
    if (size < head || i + size > to) throw new MediaMetadataError("video_broken");
    const end = i + size;
    if (type === "udta" || type === "meta") {
      blankBox(b, i, head, end);
    } else if (TIME_BOXES.has(type)) {
      const v = b[i + head];
      const timesLen = v === 1 ? 16 : 8;
      if (i + head + 4 + timesLen <= end) b.fill(0, i + head + 4, i + head + 4 + timesLen);
    } else if (META_CONTAINERS.has(type)) {
      cleanBoxes(b, i + head, end);
    }
    i = end;
  }
}

async function readBytes(blob: Blob, from: number, to: number): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await blob.slice(from, to).arrayBuffer());
}

/**
 * The video without its metadata boxes, or null when it is no ISO base media
 * file. Only `moov` and the small top-level metadata boxes are read — the
 * video data stays a slice of the original blob, however large it is.
 */
export async function stripVideoMetadata(blob: Blob): Promise<Blob | null> {
  if (blob.size < 8) return null;
  const first = await readBytes(blob, 0, 8);
  if (!ISO_FIRST_BOXES.has(latin1(first, 4, 8))) return null;
  // A HEIF picture keeps the picture itself in `meta` — never blanked here.
  if (await isHeif(blob)) return null;
  const parts: BlobPart[] = [];
  let i = 0;
  while (i < blob.size) {
    if (i + 8 > blob.size) throw new MediaMetadataError("video_broken");
    const h = await readBytes(blob, i, Math.min(i + 32, blob.size));
    let size = u32be(h, 0);
    const type = latin1(h, 4, 8);
    let head = 8;
    if (size === 1) {
      if (h.length < 16) throw new MediaMetadataError("video_broken");
      size = u32be(h, 8) * 2 ** 32 + u32be(h, 12);
      head = 16;
    } else if (size === 0) {
      size = blob.size - i;
    }
    if (size < head || i + size > blob.size) throw new MediaMetadataError("video_broken");
    const end = i + size;
    const xmp = type === "uuid" && h.length >= head + 16
      && Array.from(h.subarray(head, head + 16), (x) => x.toString(16).padStart(2, "0")).join("") === XMP_UUID;
    if (type === "moov") {
      const box = await readBytes(blob, i, end);
      cleanBoxes(box, head, box.length);
      parts.push(box);
    } else if (type === "udta" || type === "meta" || xmp) {
      const box = await readBytes(blob, i, end);
      blankBox(box, 0, head, box.length);
      parts.push(box);
    } else {
      parts.push(blob.slice(i, end));
    }
    i = end;
  }
  return new Blob(parts, { type: blob.type });
}

// ── HEIF/HEIC/AVIF pictures (ISO base media too, but the picture is IN `meta`) ──
//
// A HEIF file keeps its picture as items described by the top-level `meta`
// box — blanking that box (as for a video) would destroy the picture. Here
// only the bytes of the `Exif` items and the XMP items (`mime`,
// application/rdf+xml) are zeroed where `iloc` says they lie; no box changes
// size, no offset moves. Orientation lives in `irot`/`imir`, not in EXIF.

const HEIF_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1", "avif", "avis", "mif2"]);

/** True when the blob starts with an `ftyp` naming a HEIF brand. */
async function isHeif(blob: Blob): Promise<boolean> {
  if (blob.size < 16) return false;
  const h = await readBytes(blob, 0, Math.min(blob.size, 64));
  if (latin1(h, 4, 8) !== "ftyp") return false;
  const end = Math.min(u32be(h, 0), h.length);
  if (HEIF_BRANDS.has(latin1(h, 8, 12))) return true;
  for (let i = 16; i + 4 <= end; i += 4) if (HEIF_BRANDS.has(latin1(h, i, i + 4))) return true;
  return false;
}

/** Reads an unsigned big-endian number of `n` bytes (0, 4 or 8). */
function uintN(b: Uint8Array, i: number, n: number): number {
  if (n === 0) return 0;
  if (n === 4) return u32be(b, i);
  if (n === 8) return u32be(b, i) * 2 ** 32 + u32be(b, i + 4);
  throw new MediaMetadataError("heif_broken");
}

/** Child boxes of `b[from, to)` as [type, start, payloadStart, end]. */
function childBoxes(b: Uint8Array, from: number, to: number): Array<[string, number, number, number]> {
  const out: Array<[string, number, number, number]> = [];
  let i = from;
  while (i + 8 <= to) {
    let size = u32be(b, i);
    let head = 8;
    if (size === 1) { size = uintN(b, i + 8, 8); head = 16; } else if (size === 0) size = to - i;
    if (size < head || i + size > to) throw new MediaMetadataError("heif_broken");
    out.push([latin1(b, i + 4, i + 8), i, i + head, i + size]);
    i += size;
  }
  return out;
}

/** The [from, to) file ranges of the Exif and XMP items of one `meta` box lying at `metaAt`. */
function heifMetadataRanges(meta: Uint8Array, metaAt: number): Array<[number, number]> {
  // `meta` is a FullBox: 4 bytes version/flags before its children.
  const top = childBoxes(meta, 0, meta.length)[0];
  if (!top) throw new MediaMetadataError("heif_broken");
  const kids = childBoxes(meta, top[2] + 4, top[3]);
  const find = (t: string) => kids.find((k) => k[0] === t);
  const iinf = find("iinf");
  const iloc = find("iloc");
  if (!iinf || !iloc) return [];

  // Which item ids are metadata.
  const wanted = new Set<number>();
  const iv = meta[iinf[2]];
  const entriesAt = iinf[2] + 4 + (iv === 0 ? 2 : 4);
  for (const [type, , p, end] of childBoxes(meta, entriesAt, iinf[3])) {
    if (type !== "infe") continue;
    const v = meta[p];
    if (v < 2) continue;
    let q = p + 4;
    const id = v === 2 ? u16be(meta, q) : u32be(meta, q);
    q += v === 2 ? 2 : 4;
    q += 2; // item_protection_index
    const itemType = latin1(meta, q, q + 4);
    q += 4;
    if (itemType === "Exif") wanted.add(id);
    if (itemType === "mime") {
      let z = q;
      while (z < end && meta[z] !== 0) z++;
      if (latin1(meta, q, z).toLowerCase().includes("rdf+xml")) wanted.add(id);
    }
  }
  if (!wanted.size) return [];

  const idat = find("idat");
  const ranges: Array<[number, number]> = [];
  let q = iloc[2];
  const v = meta[q];
  q += 4;
  const offSize = meta[q] >> 4, lenSize = meta[q] & 15, baseSize = meta[q + 1] >> 4, idxSize = v >= 1 ? meta[q + 1] & 15 : 0;
  q += 2;
  const count = v < 2 ? u16be(meta, q) : u32be(meta, q);
  q += v < 2 ? 2 : 4;
  for (let k = 0; k < count; k++) {
    const id = v < 2 ? u16be(meta, q) : u32be(meta, q);
    q += v < 2 ? 2 : 4;
    const method = v >= 1 ? u16be(meta, q) & 15 : 0;
    if (v >= 1) q += 2;
    q += 2; // data_reference_index
    const base = uintN(meta, q, baseSize);
    q += baseSize;
    const extents = u16be(meta, q);
    q += 2;
    for (let e = 0; e < extents; e++) {
      q += idxSize;
      const off = uintN(meta, q, offSize);
      q += offSize;
      const len = uintN(meta, q, lenSize);
      q += lenSize;
      if (q > iloc[3]) throw new MediaMetadataError("heif_broken");
      if (!wanted.has(id)) continue;
      if (len === 0) throw new MediaMetadataError("heif_broken");
      if (method === 0) ranges.push([base + off, base + off + len]);
      else if (method === 1 && idat) ranges.push([metaAt + idat[2] + base + off, metaAt + idat[2] + base + off + len]);
      else throw new MediaMetadataError("heif_broken");
    }
  }
  return ranges;
}

/** The HEIF picture with its Exif/XMP items zeroed, or null when it is no HEIF file. */
export async function stripHeifMetadata(blob: Blob): Promise<Blob | null> {
  if (!(await isHeif(blob))) return null;
  const ranges: Array<[number, number]> = [];
  let i = 0;
  while (i + 8 <= blob.size) {
    const h = await readBytes(blob, i, Math.min(i + 16, blob.size));
    let size = u32be(h, 0);
    if (size === 1) size = uintN(h, 8, 8); else if (size === 0) size = blob.size - i;
    if (size < 8 || i + size > blob.size) throw new MediaMetadataError("heif_broken");
    if (latin1(h, 4, 8) === "meta") ranges.push(...heifMetadataRanges(await readBytes(blob, i, i + size), i));
    i += size;
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const parts: BlobPart[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    if (from < at || to > blob.size) throw new MediaMetadataError("heif_broken");
    parts.push(blob.slice(at, from), new Uint8Array(to - from));
    at = to;
  }
  parts.push(blob.slice(at));
  return new Blob(parts, { type: blob.type });
}

// ── Audio (5195: a voice message or an audio file in a moment) ─────────────
//
// What a recorder or an encoder writes beside the sound: title, artist, the
// recording device, a date, sometimes a picture (an album cover) and, in some
// recorder apps, a place. Each format by its own structure:
//   • MP3/AAC: every ID3v2 tag in front and the ID3v1 tag at the end go.
//   • WAV: the LIST (INFO), id3, bext, iXML and _PMX (XMP) chunks go; the RIFF
//     size is written anew.
//   • FLAC: only STREAMINFO, SEEKTABLE and CUESHEET stay; comments, pictures,
//     application data and padding go.
//   • Ogg Opus / Ogg Vorbis: the comment header is replaced by an empty one;
//     the header pages are laid anew, the pages after them renumbered with a
//     fresh checksum. Only a file with one logical stream is rewritten.
//   • M4A is ISO base media — the video path above handles it.
// WebM audio stays as it is, like a WebM video.

const AUDIO_DROP_RIFF = new Set(["LIST", "id3 ", "ID3 ", "bext", "iXML", "_PMX"]);

function u32leBytes(n: number): Uint8Array {
  return Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
}

/** ID3v2 tags in front, ID3v1 at the end; `null` when it is no MPEG/ADTS stream. */
function mpegWithoutTags(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  let at = 0;
  let tagged = false;
  while (at + 10 <= b.length && latin1(b, at, at + 3) === "ID3") {
    const size = ((b[at + 6] & 0x7f) << 21) | ((b[at + 7] & 0x7f) << 14) | ((b[at + 8] & 0x7f) << 7) | (b[at + 9] & 0x7f);
    const footer = b[at + 5] & 0x10 ? 10 : 0;
    const end = at + 10 + size + footer;
    if (end > b.length) throw new MediaMetadataError("audio_broken");
    at = end;
    tagged = true;
  }
  // An MPEG audio frame or an ADTS frame starts with 11 (12) set bits. Behind a
  // tag the stream is taken as it is (some encoders leave bytes before the
  // first frame) — the tag goes all the same.
  const sync = at + 1 < b.length && b[at] === 0xff && (b[at + 1] & 0xe0) === 0xe0;
  if (!sync && !tagged) return null;
  let end = b.length;
  if (end - at >= 128 && latin1(b, end - 128, end - 125) === "TAG") end -= 128;
  return b.slice(at, end);
}

/** The WAV without its text chunks, or `null` when it is no RIFF/WAVE file. */
function wavWithoutMeta(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (b.length < 12 || latin1(b, 0, 4) !== "RIFF" || latin1(b, 8, 12) !== "WAVE") return null;
  const parts: Uint8Array[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const id = latin1(b, i, i + 4);
    const size = u32le(b, i + 4);
    const end = i + 8 + size + (size & 1);
    // The last chunk may lack its pad byte; anything past the end is broken.
    if (i + 8 + size > b.length) throw new MediaMetadataError("audio_broken");
    if (!AUDIO_DROP_RIFF.has(id)) parts.push(b.subarray(i, Math.min(end, b.length)));
    i = end;
  }
  const body = concat(parts);
  return concat([b.subarray(0, 4), u32leBytes(body.length + 4), b.subarray(8, 12), body]);
}

/** The FLAC with only its playing blocks, or `null` when it is no FLAC file. */
function flacWithoutMeta(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (b.length < 8 || latin1(b, 0, 4) !== "fLaC") return null;
  const keep: Uint8Array[] = [];
  let i = 4;
  for (;;) {
    if (i + 4 > b.length) throw new MediaMetadataError("audio_broken");
    const last = (b[i] & 0x80) !== 0;
    const type = b[i] & 0x7f;
    const size = (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
    const end = i + 4 + size;
    if (end > b.length || type === 127) throw new MediaMetadataError("audio_broken");
    // 0 STREAMINFO, 3 SEEKTABLE, 5 CUESHEET play; 1 padding, 2 application, 4 comments, 6 pictures go.
    if (type === 0 || type === 3 || type === 5) keep.push(b.slice(i, end));
    i = end;
    if (last) break;
  }
  if (!keep.length || (keep[0][0] & 0x7f) !== 0) throw new MediaMetadataError("audio_broken");
  keep.forEach((k, n) => { k[0] = (k[0] & 0x7f) | (n === keep.length - 1 ? 0x80 : 0); });
  return concat([b.subarray(0, 4), ...keep, b.subarray(i)]);
}

// Ogg: a page is „OggS", version, flags, granule (8), serial (4), sequence (4),
// checksum (4), segment count and the lacing table; the checksum is CRC-32 with
// the polynomial 0x04C11DB7, not reflected, start 0, over the page with its own
// checksum field as zeros.
const OGG_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let r = n << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[n] = r >>> 0;
  }
  return t;
})();

function oggChecksum(page: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < page.length; i++) {
    const byte = i >= 22 && i < 26 ? 0 : page[i];
    crc = ((crc << 8) ^ OGG_CRC[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  }
  return crc;
}

function writeOggChecksum(page: Uint8Array): void {
  page.set(u32leBytes(oggChecksum(page)), 22);
}

interface OggPage { start: number; end: number; flags: number; serial: number; lacing: Uint8Array; body: number }

function oggPages(b: Uint8Array): OggPage[] {
  const pages: OggPage[] = [];
  let i = 0;
  while (i < b.length) {
    if (i + 27 > b.length || latin1(b, i, i + 4) !== "OggS" || b[i + 4] !== 0) throw new MediaMetadataError("audio_broken");
    const n = b[i + 26];
    const lacing = b.subarray(i + 27, i + 27 + n);
    if (lacing.length !== n) throw new MediaMetadataError("audio_broken");
    const body = i + 27 + n;
    const end = body + lacing.reduce((a, x) => a + x, 0);
    if (end > b.length) throw new MediaMetadataError("audio_broken");
    pages.push({ start: i, end, flags: b[i + 5], serial: u32le(b, i + 14), lacing, body });
    i = end;
  }
  return pages;
}

/** One header page laid anew: the packet bytes with their lacing (`more` = continues on the next page). */
function oggHeaderPage(serial: number, seq: number, flags: number, data: Uint8Array, lacing: number[]): Uint8Array {
  const head = new Uint8Array(27 + lacing.length);
  head.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
  // granule 0 for header pages
  head.set(u32leBytes(serial), 14);
  head.set(u32leBytes(seq), 18);
  head[26] = lacing.length;
  head.set(lacing, 27);
  const page = concat([head, data]);
  writeOggChecksum(page);
  return page;
}

/** The Ogg Opus/Vorbis file with an empty comment header, or `null` when it is none of the two. */
function oggWithoutMeta(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (b.length < 27 || latin1(b, 0, 4) !== "OggS") return null;
  const pages = oggPages(b);
  const serial = pages[0].serial;
  // Another logical stream beside it (a chained or multiplexed file) is left as it is.
  if (pages.some((p) => p.serial !== serial)) return null;
  // The header packets, read across pages.
  const packets: Uint8Array[] = [];
  let current: Uint8Array[] = [];
  let headerPages = 0;
  let want = 0;
  for (const p of pages) {
    let at = p.body;
    for (const len of p.lacing) {
      current.push(b.subarray(at, at + len));
      at += len;
      if (len < 255) { packets.push(concat(current)); current = []; }
    }
    headerPages++;
    if (packets.length >= 1 && !want) {
      const first = packets[0];
      if (latin1(first, 0, 8) === "OpusHead") want = 2;
      else if (first[0] === 1 && latin1(first, 1, 7) === "vorbis") want = 3;
      else return null; // Ogg FLAC, Speex, Theora …: not rewritten
    }
    if (want && packets.length >= want) break;
  }
  if (!want || packets.length < want) throw new MediaMetadataError("audio_broken");
  // The audio starts on a fresh page after the headers (both formats require it).
  if (packets.length > want || current.length) throw new MediaMetadataError("audio_broken");
  const opus = want === 2;
  const comment = opus
    ? concat([new TextEncoder().encode("OpusTags"), u32leBytes(0), u32leBytes(0)])
    : concat([Uint8Array.of(3), new TextEncoder().encode("vorbis"), u32leBytes(0), u32leBytes(0), Uint8Array.of(1)]);
  const rest = [comment, ...packets.slice(2)];
  const out: Uint8Array[] = [b.subarray(pages[0].start, pages[0].end)];
  // The identification header keeps its own first page — it must stand alone there.
  if (pages[0].lacing.length !== 1 || pages[0].lacing[0] === 255) throw new MediaMetadataError("audio_broken");
  let seq = 1;
  // Lay the remaining header packets anew, as few pages as the lacing allows.
  let lacing: number[] = [];
  let data: Uint8Array[] = [];
  let continued = false;
  const flush = (more: boolean) => {
    out.push(oggHeaderPage(serial, seq++, continued ? 1 : 0, concat(data), lacing));
    continued = more;
    lacing = [];
    data = [];
  };
  for (const pkt of rest) {
    let at = 0;
    for (;;) {
      const len = Math.min(255, pkt.length - at);
      lacing.push(len);
      data.push(pkt.subarray(at, at + len));
      at += len;
      const ended = len < 255;
      if (lacing.length === 255) flush(!ended);
      if (ended) break;
    }
  }
  if (lacing.length) flush(false);
  // Every page after the headers: its new sequence number and checksum.
  for (const p of pages.slice(headerPages)) {
    const page = b.slice(p.start, p.end);
    page.set(u32leBytes(seq++), 18);
    writeOggChecksum(page);
    out.push(page);
  }
  return concat(out);
}

/**
 * The audio without its tags, or `null` when it is no audio format known here
 * (WebM, M4A — that one is ISO base media and goes the video way). A file that
 * claims to be one of them but is broken throws, like a broken picture.
 */
export async function stripAudioMetadata(blob: Blob): Promise<Blob | null> {
  if (blob.size < 4) return null;
  const head = await readBytes(blob, 0, Math.min(blob.size, 12));
  const tag = latin1(head, 0, 4);
  const known = tag === "RIFF" || tag === "fLaC" || tag === "OggS" || tag.startsWith("ID3") || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
  if (!known) return null;
  const b = new Uint8Array(await blob.arrayBuffer());
  const clean = wavWithoutMeta(b) ?? flacWithoutMeta(b) ?? oggWithoutMeta(b) ?? mpegWithoutTags(b);
  return clean ? new Blob([clean], { type: blob.type }) : null;
}

// ── One door for a picked file ─────────────────────────────────────────────

/**
 * The file as it may leave the device: same name and type, embedded metadata
 * gone. Formats we do not know come back unchanged (the same object).
 */
export async function stripMediaMetadata(file: File): Promise<File> {
  const head = await readBytes(file, 0, Math.min(file.size, 16));
  if (imageKind(head)) {
    const clean = stripImageMetadata(new Uint8Array(await file.arrayBuffer()));
    if (!clean) return file;
    return new File([clean], file.name, { type: file.type });
  }
  const heif = await stripHeifMetadata(file);
  if (heif) return new File([heif], file.name, { type: file.type });
  const video = await stripVideoMetadata(file);
  if (video) return new File([video], file.name, { type: file.type });
  const audio = await stripAudioMetadata(file);
  if (!audio) return file;
  return new File([audio], file.name, { type: file.type });
}
