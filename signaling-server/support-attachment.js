// ── The support window's attachments (2729bc) ─────────────────────────────
//
// Aras (2729aw/2729bj): the support window takes images again, and PDFs; each
// file up to 10 MB, everything one message carries up to 25 MB. They are
// stored with the ticket (attachments of the private issue) for Aras to look
// at — the support agent does not read them (it reads text only), so a file
// cannot steer it.
//
// WHAT IS CHECKED HERE, before anything leaves the server:
//   • the TYPE BY ITS BYTES (magic numbers), never by name or Content-Type —
//     a PDF named .png is a PDF, an executable named .png is refused;
//   • the size, per file and per ticket;
//   • METADATA OUT of images: JPEG APP1 (EXIF, XMP) / APP13 (IPTC) segments,
//     PNG text and `eXIf` chunks, WebP `EXIF`/`XMP ` chunks — where a camera
//     writes the GPS position and the device. Done by walking the format's own
//     structure, no image library (no third-party code). The picture itself
//     is not touched. A PDF stays as it is: it is opened only by Aras.
//
// PURE: no I/O. Checked in support-message.smoke.mjs.

export const ANHANG_DATEI_MAX = 10 * 1024 * 1024;
export const ANHANG_SUMME_MAX = 25 * 1024 * 1024;
/** More files than this in one message is no support message. */
export const ANHANG_ANZAHL_MAX = 10;

/** The type by the first bytes — or null for anything not taken. */
export function anhangTyp(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', endung: 'jpg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', endung: 'png' };
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return { mime: 'image/webp', endung: 'webp' };
  if (buf.toString('latin1', 0, 5) === '%PDF-') return { mime: 'application/pdf', endung: 'pdf' };
  return null;
}

/**
 * JPEG without APP1 (EXIF/XMP), APP13 (IPTC) and comments. Throws on a broken file.
 *
 * 2941i: the walk no longer stops at the first start of scan. A progressive
 * JPEG has several scans, and between them the format allows the same
 * segments as before the first one — a comment or an APP1 there went through
 * untouched. And whatever follows the end of image (phones append preview
 * pictures, motion clips and their metadata there) is not the picture: it is
 * cut off.
 */
function jpegOhneMeta(buf) {
  const teile = [buf.subarray(0, 2)];
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error('jpeg_broken');
    const marker = buf[i + 1];
    // Fill byte before a marker.
    if (marker === 0xff) { i += 1; continue; }
    // End of image: the picture ends here, anything after it is dropped.
    if (marker === 0xd9) { teile.push(buf.subarray(i, i + 2)); break; }
    // Markers without a length (RST, TEM).
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { teile.push(buf.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > buf.length) throw new Error('jpeg_broken');
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) throw new Error('jpeg_broken');
    if (marker === 0xda) {
      // Start of scan: header plus the coded picture data, untouched, up to
      // the next real marker (0xFF 0x00 is a data byte, RST stays in the scan).
      let j = i + 2 + len;
      while (j < buf.length) {
        if (buf[j] === 0xff && j + 1 < buf.length) {
          const next = buf[j + 1];
          if (next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) break;
          j += 2;
          continue;
        }
        j += 1;
      }
      teile.push(buf.subarray(i, j));
      i = j;
      continue;
    }
    const weg = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!weg) teile.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return Buffer.concat(teile);
}

/** PNG without text and EXIF chunks (tEXt, iTXt, zTXt, eXIf, tIME). */
function pngOhneMeta(buf) {
  const teile = [buf.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const typ = buf.toString('latin1', i + 4, i + 8);
    const ende = i + 12 + len;
    if (ende > buf.length) throw new Error('png_broken');
    if (!['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME'].includes(typ)) teile.push(buf.subarray(i, ende));
    i = ende;
    if (typ === 'IEND') break;
  }
  return Buffer.concat(teile);
}

/** WebP without EXIF and XMP chunks; the RIFF size and the VP8X flags follow. */
function webpOhneMeta(buf) {
  const teile = [];
  let i = 12;
  while (i + 8 <= buf.length) {
    const typ = buf.toString('latin1', i, i + 4);
    const len = buf.readUInt32LE(i + 4);
    const ende = i + 8 + len + (len % 2);
    if (i + 8 + len > buf.length) throw new Error('webp_broken');
    if (typ !== 'EXIF' && typ !== 'XMP ') {
      let stueck = Buffer.from(buf.subarray(i, Math.min(ende, buf.length)));
      // VP8X carries the „has EXIF / has XMP" flags (bits 3 and 2) — cleared.
      if (typ === 'VP8X' && stueck.length > 8) stueck[8] &= ~0x0c;
      teile.push(stueck);
    }
    i = ende;
  }
  const koerper = Buffer.concat(teile);
  const kopf = Buffer.alloc(12);
  kopf.write('RIFF', 0, 'latin1');
  kopf.writeUInt32LE(koerper.length + 4, 4);
  kopf.write('WEBP', 8, 'latin1');
  return Buffer.concat([kopf, koerper]);
}

/**
 * One file as it may be stored: `{ ok: true, buf, mime, endung }` or
 * `{ ok: false, error }` with the code the app shows a sentence for.
 */
export function anhangPruefen(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return { ok: false, error: 'attachment_empty' };
  if (buf.length > ANHANG_DATEI_MAX) return { ok: false, error: 'attachment_too_large' };
  const typ = anhangTyp(buf);
  if (!typ) return { ok: false, error: 'attachment_type' };
  try {
    const sauber = typ.mime === 'image/jpeg' ? jpegOhneMeta(buf)
      : typ.mime === 'image/png' ? pngOhneMeta(buf)
      : typ.mime === 'image/webp' ? webpOhneMeta(buf)
      : buf;
    return { ok: true, buf: sauber, mime: typ.mime, endung: typ.endung };
  } catch {
    return { ok: false, error: 'attachment_broken' };
  }
}

/** The most one upload may take; the server shortens it to what is left of the message's deadline (2786d). */
export const ANHANG_UPLOAD_TIMEOUT_MS = 60_000;

/** Uploads one checked file as an attachment of the issue. `fetchFn` injected for the smoke. */
export async function anhangHochladen({ base, repo, token, issue, buf, mime, name, timeoutMs = ANHANG_UPLOAD_TIMEOUT_MS, fetchFn = fetch }) {
  const form = new FormData();
  form.append('attachment', new Blob([buf], { type: mime }), name);
  let res;
  try {
    res = await fetchFn(`${base}/api/v1/repos/${repo}/issues/${issue}/assets?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { Authorization: `token ${token}`, Accept: 'application/json' },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, error: 'support_unreachable' };
  }
  return res.ok ? { ok: true } : { ok: false, error: 'support_unreachable' };
}
