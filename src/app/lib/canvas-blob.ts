/**
 * 7015: the canvas as a picture file, now. Never `canvas.toBlob` or
 * `OffscreenCanvas.convertToBlob`: Chromium does their encoding when the page
 * is idle, and in Android's WebView that moment often never comes — each
 * picture then waits about 4 s (measured on the Galaxy and the emulator; the
 * encoding itself takes 1 to 3 ms at 320×180). `null` when the canvas gives no
 * picture. No imports: the public page builds its report with it too.
 */
export function canvasBlob(canvas: HTMLCanvasElement, type: "image/jpeg" | "image/png", quality?: number): Blob | null {
  const [head, text] = canvas.toDataURL(type, quality).split(",");
  if (!text || !head.startsWith("data:image/")) return null;
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: head.slice(5).split(";")[0] });
}
