// The MIME type of a file the user picked, with a fallback to its extension.
//
// The Android system picker hands over content:// URIs whose MIME the WebView
// sometimes does not resolve (`File.type === ""`). A check like
// `startsWith('video/')` then takes the medium for something else — measured at
// Support #101 (support attach) and at 2067 (group chat, Momente).
//
// 5988bv: which ending stands for which type, and which types a moment takes,
// is the core's (card App part `pickedfile`, `core/src/cards/app/picked_file.rs`).

import { CoreCard, queryCard } from "@/app/lib/core/app-core";

function ask<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { pickedfile: { q, a: JSON.stringify(a) } });
}

/** MIME of a picked file: `file.type` if set, otherwise derived from the extension; "" if neither says. */
export function pickedFileMime(file: Pick<File, "type" | "name">): string {
  return ask<string>("mime", { type: file.type, name: file.name || "" });
}

/**
 * 5195: which medium of a moment a resolved MIME is — a photo, a video or an
 * audio; `null` for anything else (PDF, documents, archives, an unknown type):
 * those do not belong in a moment.
 */
export function momentPickKind(mime: string): "photo" | "video" | "audio" | null {
  return ask("momentKind", { mime });
}

/** The same file, carrying the resolved MIME — so `readAsDataURL` yields `data:video/…` instead of octet-stream. */
export function withPickedFileMime(file: File): File {
  const mime = pickedFileMime(file);
  if (!mime || mime === file.type) return file;
  return new File([file], file.name, { type: mime, lastModified: file.lastModified });
}
