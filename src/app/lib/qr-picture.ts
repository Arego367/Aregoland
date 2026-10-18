/**
 * A QR code out of a picture the person already has — a screenshot of a ticket
 * from an e-mail or a shop's page, a photo (597bh; Aras 597cf: no PDF reading,
 * the ticket's QR just has to get in simply).
 *
 * Our own reader (`qr-decode.ts`), as for the camera. A screenshot is large and
 * the code may be a small part of it, a photo may be huge: the picture is tried
 * at a few sizes, largest edge first at a size the reader handles well, then
 * larger for a small code, then smaller for a blurred one. Nothing leaves the
 * device; the picture itself is not kept.
 */

import { decodeQrFromImage } from "./qr-decode";

/** Longest edges the picture is tried at, in this order. */
const EDGES = [1000, 1600, 640];
/** A picture bigger than this is not opened at all. */
export const MAX_PICTURE_BYTES = 25 * 1024 * 1024;

/** The QR text in `file`, or null when no readable QR code is in it (or it is no picture). */
export async function readQrFromPicture(file: Blob): Promise<string | null> {
  if (file.size > MAX_PICTURE_BYTES || typeof createImageBitmap !== "function") return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const longest = Math.max(bitmap.width, bitmap.height);
    // A small picture is not blown up: every size above its own is the same try.
    const scales = [...new Set(EDGES.map((edge) => Math.min(1, edge / longest)))];
    for (const scale of scales) {
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      canvas.width = w;
      canvas.height = h;
      // White under a transparent PNG: the reader wants dark on light.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0, w, h);
      const frame = ctx.getImageData(0, 0, w, h);
      const text = decodeQrFromImage(frame.data, w, h);
      if (text !== null) return text;
    }
    return null;
  } finally {
    bitmap.close();
  }
}
