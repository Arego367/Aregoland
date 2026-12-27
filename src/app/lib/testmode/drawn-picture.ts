/**
 * 5043 — a moving drawn picture as the test's „screen" (a picker needs a
 * person), since 6764 also as its camera. 5059: it goes the Android app's way
 * — JPEG pictures one by one through `streamFromFrames`, the door's own turn
 * of pictures into a track — so every device checks that path too;
 * `sourceEnded` says whether stopping the track reached the source (in the
 * app: the shell's capture). Shared by catalog.ts and node-call-partner.ts (6802).
 */
import { canvasBlob } from '@/app/lib/canvas-blob';
import { streamFromFrames } from '@/app/lib/screen-capture';

export interface DrawnPicture {
  stream: MediaStream;
  stop: () => void;
  sourceEnded: () => boolean;
}

/** Runs through all colours, or stays in the one of `hue` and only changes its brightness (7069). */
export function drawnPicture(hue?: number): DrawnPicture {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const g = canvas.getContext('2d');
  let ended = false;
  const stream = streamFromFrames({
    width: canvas.width,
    height: canvas.height,
    async next(after) {
      if (ended) return 'ended';
      await new Promise((r) => setTimeout(r, 100));
      if (!g) return null;
      g.fillStyle = hue == null ? `hsl(${(after * 7) % 360}, 60%, 50%)` : `hsl(${hue}, 90%, ${40 + (after % 5) * 5}%)`;
      g.fillRect(0, 0, canvas.width, canvas.height);
      const picture = canvasBlob(canvas, 'image/jpeg', 0.7);
      return picture ? { n: after + 1, picture } : null;
    },
    end() { ended = true; },
  });
  return {
    stream,
    stop: () => { stream.getTracks().forEach((t) => t.stop()); },
    sourceEnded: () => ended,
  };
}
