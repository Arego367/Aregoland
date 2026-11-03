/**
 * What the Nest's byte areas add up to in the app's lists (4238r; card 10
 * 10.13, 10.61) — from GET /nest/settings `areas`.
 *
 * The synced folders' content is its own area (`folders`, 4225z/A). The
 * Dokumente page shows the synced folders beside the documents (4237g), so
 * „Dokumente" counts both, and „Dein Konto und … Dateien" counts every file
 * area. Before 4238r neither did: on the Mac walk of P61 the Nest held a
 * synced folder while the page said „0 B Dateien".
 */
import type { NestSettings } from "@/app/lib/nest/nest-byte-transport";

type Sum = { count: number; bytes: number };

/** „Dokumente": the documents and the synced folders' files. */
export function documentsWithFolders(s: Pick<NestSettings, "areas">): Sum {
  const a = s.areas ?? {};
  return {
    count: (a.documents?.count ?? 0) + (a.folders?.count ?? 0),
    bytes: (a.documents?.bytes ?? 0) + (a.folders?.bytes ?? 0),
  };
}

/** Every file in the Nest: photos, videos, documents and the synced folders. */
export function nestFileBytes(s: Pick<NestSettings, "areas">): number {
  const a = s.areas ?? {};
  return (a.photos?.bytes ?? 0) + (a.videos?.bytes ?? 0) + documentsWithFolders(s).bytes;
}
