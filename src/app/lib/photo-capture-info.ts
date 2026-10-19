// ── When and where a photo was taken — read before the metadata goes (1490bu) ──
//
// `stripMediaMetadata` (3405) takes the capture time and the GPS position out
// of every picture before it leaves the device. The person's own „Nur bei dir"
// box still wants both — „Datum … · aus der Aufnahme", „Ort … · aus dem Foto"
// (card 0.1.105). So they are read HERE, from the picked file, on the device,
// and kept only in that box (`moment-labels.ts`). The place goes on the line
// only when the person switches „Ort mitschicken" on for that moment.
//
// Read from the EXIF block in its three homes: JPEG APP1, WebP `EXIF` chunk,
// PNG `eXIf` chunk. HEIC is not read here (its EXIF item sits in `meta` — not
// built); a video's place is not read either (the step names photos). By the
// format's own structure, no library — the same way the stripper walks it.
//
// Everything is optional: no EXIF, a broken block, a GPS of 0/0 or out of
// range — then that part is simply not there. Never throws.

export interface PhotoCaptureInfo {
  /** Local capture time, `YYYY-MM-DDTHH:MM:SS` (EXIF DateTimeOriginal, no zone — as the camera's clock said). */
  takenAt?: string;
  /** WGS84 degrees, rounded to 5 places (about a metre). */
  place?: { lat: number; lon: number };
}

const latin1 = (b: Uint8Array, from: number, to: number): string => String.fromCharCode(...b.subarray(from, to));
const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u32le = (b: Uint8Array, i: number) => ((b[i + 3] << 24) >>> 0) + (b[i + 2] << 16) + (b[i + 1] << 8) + b[i];

/** The TIFF block of the EXIF data in a JPEG/WebP/PNG, or null. */
function findTiff(b: Uint8Array): Uint8Array | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const marker = b[i + 1];
      if (marker === 0xd9 || marker === 0xda) break;
      const len = u16be(b, i + 2);
      if (len < 2 || i + 2 + len > b.length) return null;
      if (marker === 0xe1 && len > 8 && latin1(b, i + 4, i + 10) === "Exif\0\0") return b.subarray(i + 10, i + 2 + len);
      i += 2 + len;
    }
    return null;
  }
  if (latin1(b, 0, 4) === "RIFF" && latin1(b, 8, 12) === "WEBP") {
    let i = 12;
    while (i + 8 <= b.length) {
      const type = latin1(b, i, i + 4);
      const len = u32le(b, i + 4);
      if (i + 8 + len > b.length) return null;
      if (type === "EXIF") {
        const body = b.subarray(i + 8, i + 8 + len);
        return latin1(body, 0, 6) === "Exif\0\0" ? body.subarray(6) : body;
      }
      i += 8 + len + (len % 2);
    }
    return null;
  }
  if (b[0] === 0x89 && latin1(b, 1, 4) === "PNG") {
    let i = 8;
    while (i + 12 <= b.length) {
      const len = u32be(b, i);
      const type = latin1(b, i + 4, i + 8);
      if (i + 12 + len > b.length) return null;
      if (type === "eXIf") return b.subarray(i + 8, i + 8 + len);
      if (type === "IEND") return null;
      i += 12 + len;
    }
  }
  return null;
}

/** EXIF „YYYY:MM:DD HH:MM:SS" → `YYYY-MM-DDTHH:MM:SS`, or undefined. */
function exifDate(raw: string): string | undefined {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw);
  if (!m || m[1] === "0000") return undefined;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  return Number.isNaN(Date.parse(iso)) ? undefined : iso;
}

/** Reads the capture time and GPS position out of a TIFF/EXIF block. */
export function captureInfoFromTiff(t: Uint8Array): PhotoCaptureInfo {
  const out: PhotoCaptureInfo = {};
  if (t.length < 8) return out;
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return out;
  const r16 = (i: number) => (le ? t[i] | (t[i + 1] << 8) : u16be(t, i));
  const r32 = (i: number) => (le ? u32le(t, i) : u32be(t, i));
  /** The entries of the IFD at `off`: tag → entry offset. */
  const ifd = (off: number): Map<number, number> => {
    const map = new Map<number, number>();
    if (off + 2 > t.length) return map;
    const n = r16(off);
    for (let k = 0; k < n; k++) {
      const e = off + 2 + k * 12;
      if (e + 12 > t.length) break;
      map.set(r16(e), e);
    }
    return map;
  };
  const ascii = (e: number): string => {
    const count = r32(e + 4);
    const at = count <= 4 ? e + 8 : r32(e + 8);
    if (at + count > t.length) return "";
    return latin1(t, at, at + count).replace(/\0.*$/, "");
  };
  const rationals = (e: number, n: number): number[] | null => {
    if (r16(e + 2) !== 5 || r32(e + 4) < n) return null;
    const at = r32(e + 8);
    if (at + n * 8 > t.length) return null;
    const out_: number[] = [];
    for (let k = 0; k < n; k++) {
      const num = r32(at + k * 8), den = r32(at + k * 8 + 4);
      if (!den) return null;
      out_.push(num / den);
    }
    return out_;
  };
  try {
    const ifd0 = ifd(r32(4));
    const exifPtr = ifd0.get(0x8769);
    if (exifPtr !== undefined) {
      const exif = ifd(r32(exifPtr + 8));
      const dto = exif.get(0x9003) ?? exif.get(0x9004);
      if (dto !== undefined) {
        const d = exifDate(ascii(dto));
        if (d) out.takenAt = d;
      }
    }
    const gpsPtr = ifd0.get(0x8825);
    if (gpsPtr !== undefined) {
      const gps = ifd(r32(gpsPtr + 8));
      const latE = gps.get(2), lonE = gps.get(4), latRef = gps.get(1), lonRef = gps.get(3);
      const lat = latE !== undefined ? rationals(latE, 3) : null;
      const lon = lonE !== undefined ? rationals(lonE, 3) : null;
      if (lat && lon) {
        const deg = (v: number[]) => v[0] + v[1] / 60 + v[2] / 3600;
        const ref = (e: number | undefined) => (e === undefined ? "" : String.fromCharCode(t[e + 8]));
        let la = deg(lat), lo = deg(lon);
        if (ref(latRef) === "S") la = -la;
        if (ref(lonRef) === "W") lo = -lo;
        const round = (v: number) => Math.round(v * 1e5) / 1e5;
        if (Math.abs(la) <= 90 && Math.abs(lo) <= 180 && !(la === 0 && lo === 0)) out.place = { lat: round(la), lon: round(lo) };
      }
    }
  } catch {
    /* a broken block: whatever was read stays */
  }
  return out;
}

/** The capture time and place of a picked photo file — read on the device, never throws. */
export async function readPhotoCaptureInfo(file: Blob): Promise<PhotoCaptureInfo> {
  try {
    // The EXIF block sits at the front of a JPEG; WebP/PNG may carry it later — read the whole file only if it is small.
    const head = new Uint8Array(await file.slice(0, Math.min(file.size, 256 * 1024)).arrayBuffer());
    let tiff = findTiff(head);
    if (!tiff && file.size > head.length && file.size <= 32 * 1024 * 1024 && !(head[0] === 0xff && head[1] === 0xd8)) {
      tiff = findTiff(new Uint8Array(await file.arrayBuffer()));
    }
    return tiff ? captureInfoFromTiff(tiff) : {};
  } catch {
    return {};
  }
}

/**
 * 3444: the place as it may leave the device — 3 places (≈ 100 m): enough to show
 * where a photo was taken, not which house. The photo's own 5 places stay with the person.
 */
export function sendablePlace(place: { lat: number; lon: number }): { lat: number; lon: number } {
  return { lat: Math.round(place.lat * 1e3) / 1e3, lon: Math.round(place.lon * 1e3) / 1e3 };
}

/** A place as people read it without a map service: „50,82734° N · 6,90012° O", a sent one „50,827° N · 6,900° O". */
export function formatPlace(place: { lat: number; lon: number }, locale: string, words: { n: string; s: string; e: string; w: string }): string {
  const f = new Intl.NumberFormat(locale, { minimumFractionDigits: 3, maximumFractionDigits: 5 });
  return `${f.format(Math.abs(place.lat))}° ${place.lat >= 0 ? words.n : words.s} · ${f.format(Math.abs(place.lon))}° ${place.lon >= 0 ? words.e : words.w}`;
}
