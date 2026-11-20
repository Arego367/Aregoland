/**
 * nest-put — „In mein Nest legen" (577s), the files a person picked into the
 * Nest. Shared by the add button of a byte area (NestCaptureControls) and the
 * row of Wolke › Hinzufügen (5121), which sorts each file by its kind.
 */
import type { NestCaptureArea } from "@/app/lib/nest/nest-capture-settings";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";

/** 5121: which byte area a picked file goes into — image → Fotos, video → Videos, else Dokumente. */
export function nestAreaOfFile(file: File): NestCaptureArea {
  const type = (file.type || "").toLowerCase();
  if (type.startsWith("image/")) return "photos";
  if (type.startsWith("video/")) return "videos";
  // Some systems hand a photo or video without a type (HEIC on a PC) — the ending says it.
  if (!type) {
    const ext = file.name.toLowerCase().split(".").pop() ?? "";
    if (["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "avif", "bmp", "tif", "tiff"].includes(ext)) return "photos";
    if (["mp4", "mov", "m4v", "webm", "mkv", "avi", "3gp"].includes(ext)) return "videos";
  }
  return "documents";
}

/**
 * „In mein Nest legen": every picked file into the Nest, one after the other,
 * into `area` — or, with `"byKind"`, into the area of its kind
 * ({@link nestAreaOfFile}). Returns the names that did not go in.
 *
 * The file itself (a Blob) — the transport reads it piece by piece (2916c),
 * it never lies in memory as a whole. The MIME is only metadata; missing, a
 * neutral „octet-stream". ON PURPOSE without `{ auto: true }` (939): the
 * person just tapped it — the mobile-data brake is only for what runs by
 * itself; a key just pressed never waits silently. 2949an: one file that
 * fails does not stop the others, and it is named (P14).
 */
export async function putFilesIntoNest(files: File[], area: NestCaptureArea | "byKind"): Promise<string[]> {
  const failed: string[] = [];
  const transport = getNestByteTransport();
  for (const file of files) {
    try {
      await transport.offerObject({
        name: file.name,
        mime: file.type || "application/octet-stream",
        blob: file,
        area: area === "byKind" ? nestAreaOfFile(file) : area,
      });
    } catch (err) {
      console.warn("[nest] manual offerObject failed", err);
      failed.push(file.name);
    }
  }
  return failed;
}
