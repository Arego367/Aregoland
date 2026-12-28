// ── Embedded metadata out of pictures, videos and audio before they leave (3405) ──
//
// A camera writes more into a file than the picture: the GPS position, the
// time it was taken, the device. A photo through `compressPhotoToDataUrl` is
// redrawn on a canvas and carries none of it — but several paths send the
// picked file as it is (chat files, house chat files, Moment videos, room-task
// proof photos, profile pictures). Every one of them goes through
// `stripMediaMetadata` first.
//
// 5988bv: what goes out of which format, and when a broken file is refused, is
// the core's (`core/src/formats/media_clean.rs`, cards module, byte face
// `MediaCleaner`). It asks for the bytes it wants to see and says what the
// clean file is put together from; reading and joining stay here, so a video
// of any size never lies in memory as a whole.

import { cardsWasm } from "@/app/lib/core/app-core";

/** The file claims to be a known format but is broken: it must not leave the device. */
export class MediaMetadataError extends Error {
  constructor(code: string) { super(code); this.name = "MediaMetadataError"; }
}

type CleanPart = [from: number, to: number] | { zeros: number } | { made: number };
type CleanStep = { read: [from: number, to: number] } | { asIs: true } | { refused: string } | { parts: CleanPart[] };

/**
 * The file as it may leave the device: same name and type, embedded metadata
 * gone. Formats we do not know come back unchanged (the same object).
 */
export async function stripMediaMetadata(file: File): Promise<File> {
  const { MediaCleaner } = await cardsWasm();
  const cleaner = new MediaCleaner(file.size);
  try {
    let bytes: Uint8Array | undefined;
    for (;;) {
      const step = JSON.parse(cleaner.next(bytes)) as CleanStep;
      if ("read" in step) {
        bytes = new Uint8Array(await file.slice(...step.read).arrayBuffer());
      } else if ("refused" in step) {
        throw new MediaMetadataError(step.refused);
      } else if ("asIs" in step) {
        return file;
      } else {
        const parts = step.parts.map((p): BlobPart => {
          if (Array.isArray(p)) return file.slice(...p);
          return "zeros" in p ? new Uint8Array(p.zeros) : new Uint8Array(cleaner.piece(p.made));
        });
        return new File(parts, file.name, { type: file.type });
      }
    }
  } finally {
    cleaner.free();
  }
}
