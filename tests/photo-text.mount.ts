/**
 * Test helper for `photo-text.spec.ts` (0.1.114): a recipe card drawn on a
 * canvas, as a photo would arrive, and the real engine reading it.
 */
import { readPhotoText } from '@/app/lib/photo-text';

/** A white card with black lines of text, as a PNG blob. */
export async function cardImage(lines: string[]): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 80 + lines.length * 56;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111';
  ctx.font = '36px "DejaVu Sans", sans-serif';
  lines.forEach((l, i) => ctx.fillText(l, 40, 70 + i * 56));
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
}

export async function readCard(lines: string[]) {
  return readPhotoText(await cardImage(lines));
}
