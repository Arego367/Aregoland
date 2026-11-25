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
//   • Audio (5228): MP3 and AAC (ADTS) lose ID3v2 tags at the start and
//     ID3v1, APEv2, Lyrics3 and appended ID3v2 tags at the end. WAV loses its
//     LIST, id3, bext, iXML and _PMX chunks (the RIFF size follows). FLAC
//     loses its Vorbis comment, picture, application and padding blocks. Ogg Opus and Ogg Vorbis get
//     an empty comment header: the header pages are laid anew, every later
//     page of that stream is renumbered and gets a fresh CRC. M4A goes the
//     MP4 way above.
//
// Anything else (PDF, WebM, RF64, documents) is returned as it is. A file that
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

// ── Audio (5228): MP3, AAC, WAV, FLAC, Ogg Opus, Ogg Vorbis ────────────────

const u24be = (b: Uint8Array, i: number) => (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
const le32 = (n: number) => new Uint8Array([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]);

/** Length of the ID3v2 tag starting at `b[0]` (header, body, footer), or 0 when there is none. */
function id3v2Length(b: Uint8Array): number {
  if (b.length < 10 || latin1(b, 0, 3) !== "ID3") return 0;
  if (b[3] < 2 || b[3] > 4 || (b[6] | b[7] | b[8] | b[9]) & 0x80) throw new MediaMetadataError("audio_broken");
  const size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9];
  return 10 + size + (b[5] & 0x10 ? 10 : 0);
}

/**
 * Where the audio ends once the tags at the end of the file are cut off:
 * ID3v1 (with an enhanced „TAG+“ block), APEv2, Lyrics3v2 and an ID3v2 tag
 * written behind the audio (its footer „3DI“). They may stand in any order.
 */
async function audioTailEnd(blob: Blob, from: number): Promise<number> {
  let end = blob.size;
  for (;;) {
    const tail = await readBytes(blob, Math.max(from, end - 256), end);
    const at = (n: number) => tail.length - n;
    if (tail.length >= 128 && latin1(tail, at(128), at(125)) === "TAG") {
      end -= 128;
      if (end - 227 >= from && latin1(await readBytes(blob, end - 227, end - 223), 0, 4) === "TAG+") end -= 227;
      continue;
    }
    if (tail.length >= 32 && latin1(tail, at(32), at(24)) === "APETAGEX") {
      const size = u32le(tail, at(32) + 12);
      const flags = u32le(tail, at(32) + 20);
      const len = size + (flags & 0x80000000 ? 32 : 0);
      if (size < 32 || end - len < from) throw new MediaMetadataError("audio_broken");
      end -= len;
      continue;
    }
    if (tail.length >= 15 && latin1(tail, at(9), tail.length) === "LYRICS200") {
      const size = Number(latin1(tail, at(15), at(9)));
      if (!Number.isInteger(size) || end - 15 - size < from) throw new MediaMetadataError("audio_broken");
      end -= 15 + size;
      continue;
    }
    if (tail.length >= 10 && latin1(tail, at(10), at(7)) === "3DI") {
      const f = tail.subarray(at(10));
      if ((f[6] | f[7] | f[8] | f[9]) & 0x80) throw new MediaMetadataError("audio_broken");
      const len = 20 + ((f[6] << 21) | (f[7] << 14) | (f[8] << 7) | f[9]);
      if (end - len < from) throw new MediaMetadataError("audio_broken");
      end -= len;
      continue;
    }
    return end;
  }
}

/** WAV chunks that carry words, not sound. */
const WAV_META_CHUNKS = new Set(["LIST", "id3 ", "ID3 ", "bext", "iXML", "_PMX"]);

async function wavWithoutMeta(blob: Blob, from: number): Promise<Blob> {
  const parts: BlobPart[] = [];
  let i = from + 12;
  while (i + 8 <= blob.size) {
    const h = await readBytes(blob, i, i + 8);
    const type = latin1(h, 0, 4);
    const len = u32le(h, 4);
    // A recorder that never finished writing leaves a too long last chunk — it runs to the end.
    const end = Math.min(blob.size, i + 8 + len + (len % 2));
    if (!WAV_META_CHUNKS.has(type)) parts.push(blob.slice(i, end));
    i = end;
  }
  const size = parts.reduce((n, p) => n + (p as Blob).size, 4);
  return new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46]), le32(size), new Uint8Array([0x57, 0x41, 0x56, 0x45]), ...parts], { type: blob.type });
}

/**
 * FLAC metadata blocks that go: PADDING (1), APPLICATION (2, any program's
 * own data), VORBIS_COMMENT (4) and PICTURE (6). STREAMINFO, SEEKTABLE and
 * CUESHEET stay.
 */
const FLAC_META_BLOCKS = new Set([1, 2, 4, 6]);

async function flacWithoutMeta(blob: Blob, from: number): Promise<Blob> {
  const kept: Array<[number, Blob]> = [];
  let i = from + 4;
  for (let last = false; !last;) {
    if (i + 4 > blob.size) throw new MediaMetadataError("audio_broken");
    const h = await readBytes(blob, i, i + 4);
    last = (h[0] & 0x80) !== 0;
    const type = h[0] & 0x7f;
    const len = u24be(h, 1);
    if (type === 127 || i + 4 + len > blob.size) throw new MediaMetadataError("audio_broken");
    if (kept.length === 0 && type !== 0) throw new MediaMetadataError("audio_broken");
    if (!FLAC_META_BLOCKS.has(type)) kept.push([type, blob.slice(i + 4, i + 4 + len)]);
    i += 4 + len;
  }
  const end = await audioTailEnd(blob, i);
  const parts: BlobPart[] = [new Uint8Array([0x66, 0x4c, 0x61, 0x43])];
  kept.forEach(([type, body], k) => {
    const flag = k === kept.length - 1 ? 0x80 : 0;
    parts.push(new Uint8Array([flag | type, (body.size >> 16) & 0xff, (body.size >> 8) & 0xff, body.size & 0xff]), body);
  });
  parts.push(blob.slice(i, end));
  return new Blob(parts, { type: blob.type });
}

// Ogg: pages of up to 255 segments; a segment shorter than 255 ends a packet.

const OGG_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** The Ogg page checksum (CRC-32, polynomial 0x04c11db7, no reflection), taken with the CRC field zeroed. */
export function oggCrc(page: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < page.length; i++) {
    const x = i >= 22 && i < 26 ? 0 : page[i];
    c = ((c << 8) ^ OGG_CRC[((c >>> 24) ^ x) & 0xff]) >>> 0;
  }
  return c;
}

function setOggCrc(page: Uint8Array) {
  page.set(le32(oggCrc(page)), 22);
}

/** One fresh page carrying the given segments of packet data. */
function oggPage(flags: number, granuleEnd: boolean, serial: number, seq: number, segs: number[], body: Uint8Array): Uint8Array {
  const page = new Uint8Array(27 + segs.length + body.length);
  page.set([0x4f, 0x67, 0x67, 0x53, 0, flags], 0);
  if (!granuleEnd) page.fill(0xff, 6, 14); // no packet ends here: granule −1
  page.set(le32(serial), 14);
  page.set(le32(seq), 18);
  page[26] = segs.length;
  page.set(segs, 27);
  page.set(body, 27 + segs.length);
  setOggCrc(page);
  return page;
}

/** The header packets laid on pages: the first alone on page 0, the rest together from page 1. */
function oggHeaderPages(packets: Uint8Array[], serial: number, eos: boolean): Uint8Array[] {
  const lace = (p: Uint8Array) => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255];
  const pages: Uint8Array[] = [oggPage(0x02, true, serial, 0, lace(packets[0]), packets[0])];
  const rest = packets.slice(1);
  const segs: Array<[number, boolean]> = []; // [length, ends a packet]
  for (const p of rest) { const l = lace(p); l.forEach((n, k) => segs.push([n, k === l.length - 1])); }
  const body = concat(rest);
  let s = 0, at = 0, continued = false;
  while (s < segs.length) {
    const chunk = segs.slice(s, s + 255);
    const len = chunk.reduce((n, [x]) => n + x, 0);
    const last = s + chunk.length >= segs.length;
    pages.push(oggPage((continued ? 0x01 : 0) | (last && eos ? 0x04 : 0), chunk.some(([, e]) => e), serial, pages.length, chunk.map(([x]) => x), body.subarray(at, at + len)));
    continued = !chunk[chunk.length - 1][1];
    s += chunk.length;
    at += len;
  }
  return pages;
}

type OggStream = {
  need: number; // header packets still to come; 0 = done
  packets: Uint8Array[];
  partial: Uint8Array[];
  oldPages: number;
  eos: boolean;
  delta: number; // how far the later pages' numbers move
  comment: Uint8Array; // the empty comment header that replaces the old one
  commentHead: string;
};

/** The empty comment headers: no vendor string, no entries. */
const OPUS_TAGS = concat([new Uint8Array([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73]), le32(0), le32(0)]);
const VORBIS_COMMENT = concat([new Uint8Array([0x03, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]), le32(0), le32(0), new Uint8Array([0x01])]);

function oggWithoutMeta(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const streams = new Map<number, OggStream | null>(); // null = a stream we pass through (Skeleton, Theora…)
  const out: Uint8Array[] = [];
  let i = 0;
  while (i < b.length) {
    if (i + 27 > b.length || latin1(b, i, i + 4) !== "OggS" || b[i + 4] !== 0) throw new MediaMetadataError("audio_broken");
    const flags = b[i + 5];
    const serial = u32le(b, i + 14);
    const n = b[i + 26];
    if (i + 27 + n > b.length) throw new MediaMetadataError("audio_broken");
    const segs = b.subarray(i + 27, i + 27 + n);
    const bodyAt = i + 27 + n;
    const end = bodyAt + segs.reduce((x, y) => x + y, 0);
    if (end > b.length) throw new MediaMetadataError("audio_broken");
    if (flags & 0x02) {
      const head = b.subarray(bodyAt, Math.min(end, bodyAt + 8));
      const kind = latin1(head, 0, 8) === "OpusHead" ? "opus" : latin1(head, 0, 7) === "\x01vorbis" ? "vorbis" : null;
      streams.set(serial, kind === null ? null : {
        need: kind === "opus" ? 2 : 3, packets: [], partial: [], oldPages: 0, eos: false, delta: 0,
        comment: kind === "opus" ? OPUS_TAGS : VORBIS_COMMENT,
        commentHead: kind === "opus" ? "OpusTags" : "\x03vorbis",
      });
    }
    const st = streams.get(serial);
    if (st === undefined) throw new MediaMetadataError("audio_broken");
    if (st && st.need > 0) {
      st.oldPages++;
      if (flags & 0x04) st.eos = true;
      let at = bodyAt;
      for (const len of segs) {
        if (st.need === 0) throw new MediaMetadataError("audio_broken"); // sound on a header page
        st.partial.push(b.subarray(at, at + len));
        at += len;
        if (len < 255) { st.packets.push(concat(st.partial)); st.partial = []; st.need--; }
      }
      if (st.need === 0) {
        if (latin1(st.packets[1], 0, st.commentHead.length) !== st.commentHead) throw new MediaMetadataError("audio_broken");
        st.packets[1] = st.comment;
        const pages = oggHeaderPages(st.packets, serial, st.eos);
        st.delta = pages.length - st.oldPages;
        out.push(...pages);
      }
    } else if (st && st.delta !== 0) {
      const page = b.slice(i, end);
      page.set(le32((u32le(page, 18) + st.delta) >>> 0), 18);
      setOggCrc(page);
      out.push(page);
    } else {
      out.push(b.subarray(i, end));
    }
    i = end;
  }
  for (const st of streams.values()) if (st && st.need > 0) throw new MediaMetadataError("audio_broken");
  return concat(out);
}

/** True for an MPEG audio frame (MP3) or an ADTS frame (AAC) at `b[0]`. */
const mpegFrame = (b: Uint8Array) => b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0;

/**
 * The audio without its tags, or null when it is no MP3, AAC, WAV, FLAC or
 * Ogg Opus/Vorbis file. Only WAV chunk heads, FLAC metadata and the tails are
 * read for the first four; an Ogg file is read whole (its header pages are
 * laid anew and every later page is renumbered).
 */
export async function stripAudioMetadata(blob: Blob): Promise<Blob | null> {
  let from = 0;
  for (;;) {
    const len = id3v2Length(await readBytes(blob, from, Math.min(blob.size, from + 10)));
    if (!len) break;
    if (from + len > blob.size) throw new MediaMetadataError("audio_broken");
    from += len;
  }
  const head = await readBytes(blob, from, Math.min(blob.size, from + 12));
  if (latin1(head, 0, 4) === "RIFF" && latin1(head, 8, 12) === "WAVE") return wavWithoutMeta(blob, from);
  if (latin1(head, 0, 4) === "fLaC") return flacWithoutMeta(blob, from);
  if (latin1(head, 0, 4) === "OggS") {
    const clean = oggWithoutMeta(new Uint8Array(await blob.slice(from).arrayBuffer()));
    return new Blob([clean], { type: blob.type });
  }
  if (!from && !mpegFrame(head)) return null;
  const end = await audioTailEnd(blob, from);
  if (!from && end === blob.size) return null;
  return new Blob([blob.slice(from, end)], { type: blob.type });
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
