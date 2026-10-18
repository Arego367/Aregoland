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
//
// The JPEG/PNG/WebP walk is the same as the support window's on the server
// (`signaling-server/support-attachment.js`) — by the format's own structure,
// no image library.
//
// Anything else (PDF, WebM, audio, documents) is returned as it is. A file that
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
  const video = await stripVideoMetadata(file);
  if (!video) return file;
  return new File([video], file.name, { type: file.type });
}
