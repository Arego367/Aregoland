/**
 * Aregoland — Pro-Ordner-Anzeige-Modus (Card 10.6, Aufgabe 1228a).
 *
 * Jeder Wolke-Ordner hat einen Anzeige-Modus, der zum Inhalt passt:
 *   - 'list'          : Datei-Tabelle (Default für gemischte und Dokument-Ordner)
 *   - 'gallery'       : Raster mit Vorschau-Bildern und Datums-Cluster
 *   - 'video-gallery' : Raster mit Längen-Overlay und Klick-Abspielen
 *
 * Auto-Erkennung beim ersten Öffnen anhand des MIME-Mix; manuelle Wahl pro
 * Ordner überschreibt die Auto-Erkennung und liegt in localStorage.
 */

import { writeLocal, localKeyFamily } from "@/app/lib/local-store";
export type CloudFolderMode = 'list' | 'gallery' | 'video-gallery';

const STORAGE_KEY_PREFIX = 'aregoland.cloud.folderMode.v1.';
const folderModeKey = localKeyFamily(STORAGE_KEY_PREFIX, {
  stays: "device",
  why: "Die gewählte Ansicht eines Wolke-Ordners ist Ansichts-Zustand dieses Geräts.",
});
const AUTO_THRESHOLD = 0.6; // Mind. 60 % eines Typs, sonst Listen-Modus.

/** Manuell gesetzten Modus aus localStorage holen. */
export function loadFolderModeOverride(folderId: string): CloudFolderMode | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFIX + folderId);
    if (raw === 'gallery' || raw === 'video-gallery' || raw === 'list') return raw;
    return null;
  } catch {
    return null;
  }
}

/** Manuellen Modus persistieren (oder löschen, um Auto-Erkennung zurückzuholen). */
export function saveFolderModeOverride(folderId: string, mode: CloudFolderMode | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (mode === null) {
      localStorage.removeItem(STORAGE_KEY_PREFIX + folderId);
    } else {
      writeLocal(folderModeKey(folderId), mode);
    }
  } catch {
    /* Quota-/Privacy-Mode-Fehler stumm — UI fällt im Zweifel auf Listen-Modus zurück. */
  }
}

/**
 * Modus aus dem Datei-Mix raten. Spielt nur die Rolle, wenn der Nutzer
 * noch keine manuelle Wahl getroffen hat.
 */
export function detectFolderMode(mimeTypes: ReadonlyArray<string>): CloudFolderMode {
  if (mimeTypes.length === 0) return 'list';
  let images = 0;
  let videos = 0;
  for (const m of mimeTypes) {
    const mt = (m || '').toLowerCase();
    if (mt.startsWith('image/')) images += 1;
    else if (mt.startsWith('video/')) videos += 1;
  }
  const total = mimeTypes.length;
  if (videos / total >= AUTO_THRESHOLD && videos >= images) return 'video-gallery';
  if ((images + videos) / total >= AUTO_THRESHOLD && images >= videos) return 'gallery';
  return 'list';
}

/** Effektiver Modus = manuelle Wahl, sonst Auto-Erkennung. */
export function resolveFolderMode(
  folderId: string | null,
  mimeTypes: ReadonlyArray<string>,
): CloudFolderMode {
  if (!folderId) return 'list';
  const override = loadFolderModeOverride(folderId);
  if (override) return override;
  return detectFolderMode(mimeTypes);
}
