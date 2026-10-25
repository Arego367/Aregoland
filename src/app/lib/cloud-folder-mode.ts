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
 *
 * Since 3642 (card 10) the rules run in the core (`core/src/cards/cloud/
 * folder_mode.rs`, cards module): this file is the adapter and keeps the key
 * declaration. The cloud screen waits for the cards module (screen-chunks).
 */

import { localKeyFamily } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
export type CloudFolderMode = 'list' | 'gallery' | 'video-gallery';

const STORAGE_KEY_PREFIX = 'aregoland.cloud.folderMode.v1.';
// Declared here so the core's door knows the family (reach: this device).
localKeyFamily(STORAGE_KEY_PREFIX, {
  stays: "device",
  why: "Die gewählte Ansicht eines Wolke-Ordners ist Ansichts-Zustand dieses Geräts.",
});

/** A TypeError the mode code throws stays a TypeError for the caller. */
function ask<T>(q: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Cloud, { folderMode: q });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf("TypeError: ");
    if (at >= 0) throw new TypeError(msg.slice(at + "TypeError: ".length));
    throw err;
  }
}

/**
 * Manuell gesetzten Modus holen. Über `readLocal` (2949): sieht auch einen Wert,
 * den der Speicher gerade abgelehnt hat und der auf dem Nachhol-Brett liegt.
 */
export function loadFolderModeOverride(folderId: string): CloudFolderMode | null {
  return ask<CloudFolderMode | null>({ q: 'load', folderId });
}

/**
 * Manuellen Modus persistieren (oder löschen, um Auto-Erkennung zurückzuholen).
 * `null` also clears the key when the folder is deleted (cloud-api deleteFolder).
 * A refused write is fine: the UI falls back to auto detection.
 */
export function saveFolderModeOverride(folderId: string, mode: CloudFolderMode | null): void {
  actCard(CoreCard.Cloud, { folderMode: { op: 'save', folderId, mode } });
}

/**
 * Modus aus dem Datei-Mix raten. Spielt nur die Rolle, wenn der Nutzer
 * noch keine manuelle Wahl getroffen hat.
 */
export function detectFolderMode(mimeTypes: ReadonlyArray<string>): CloudFolderMode {
  return ask<CloudFolderMode>({ q: 'detect', mimes: [...mimeTypes] });
}

/** Effektiver Modus = manuelle Wahl, sonst Auto-Erkennung. */
export function resolveFolderMode(
  folderId: string | null,
  mimeTypes: ReadonlyArray<string>,
): CloudFolderMode {
  return ask<CloudFolderMode>({ q: 'resolve', folderId, mimes: [...mimeTypes] });
}

/**
 * Bookmark mode (card 10.1) of the open top folder. It hangs on the top folder
 * itself, so it is looked up in the TOP-level list — inside the top folder the
 * screen's own list holds its children, where the top folder never appears.
 * Same lookup for every depth below it. No top folder (Wolke root) → false.
 */
export function topFolderBookmarkMode(
  topFolders: ReadonlyArray<{ id: string; bookmark_mode?: boolean }>,
  topId: string | null,
): boolean {
  return ask<boolean>({ q: 'topBookmark', tops: topFolders, topId });
}
