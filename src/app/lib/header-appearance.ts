// Aufgabe 723a: Kopf-Personalisierung — der Nutzer gestaltet den App-Kopf
// (AppHeader, 0.1.1) selbst. Prinzip: Werkzeuge geben, Nutzer entscheidet —
// KEINE erzwungene Lesbarkeit (bewusste Vorgabe, Doku 0 App Module.md 0.1.1).
//
// Der Kern-Aufbau des Kopfes bleibt fix (Zurück/Titel — Profil-Menü);
// personalisierbar ist nur das Aussehen:
//   - Zurück-Pfeil-Symbol aus einem Symbol-Satz (Glyph-Form),
//   - Profil-Größe (der Avatar bleibt immer ≥ 44 px Touch-Ziel, EAA),
//   - ein eigenes Hintergrund-Foto (PNG o.ä.) im Kopf.
//
// Ein Drei-Punkte-Symbol gibt es NICHT mehr zu wählen: der Kopf trägt kein
// separates Überlauf-Menü mehr, das EINE Menü hängt am Profil-Avatar (0.1.1).
//
// BEWUSST getrennt vom teilbaren Erscheinungsbild (theme.ts) — wie das App-
// Hintergrundbild (background.ts): alles bleibt LOKAL auf diesem Gerät und
// wandert beim Erscheinungsbild-Teilen NICHT mit (Datenschutz + Kinderschutz,
// kein fremdes nutzergeneriertes Bild reist mit). Darum steckt nichts davon in
// ThemeConfig; die Symbol-/Größen-Wahl liegt in localStorage, das Bild in
// IndexedDB (gemeinsame „aregoland-appearance"-DB wie das App-Hintergrundbild).

import type { ElementType } from "react";
import { ArrowLeft, ChevronLeft, ArrowBigLeft, CornerUpLeft } from "lucide-react";
import { writeLocal, localKey } from "@/app/lib/local-store";

// ── Symbol-Satz: Zurück-Pfeil ──────────────────────────────────────────────
export type HeaderBackIcon = "arrow" | "chevron" | "arrowBig" | "corner";
export const BACK_ICONS: Record<HeaderBackIcon, ElementType> = {
  arrow: ArrowLeft,
  chevron: ChevronLeft,
  arrowBig: ArrowBigLeft,
  corner: CornerUpLeft,
};

// ── Profil-Größe ────────────────────────────────────────────────────────────
// Nur wachsend ab 44 px — das Menü hängt am Avatar-Button, der als Touch-Ziel
// ≥ 44 × 44 bleiben muss (EAA). „Kleiner" gibt es darum bewusst nicht.
export type HeaderProfileSize = "normal" | "large" | "xlarge";
export const PROFILE_SIZE_PX: Record<HeaderProfileSize, number> = {
  normal: 44, large: 52, xlarge: 60,
};

export interface HeaderAppearance {
  backIcon: HeaderBackIcon;
  profileSize: HeaderProfileSize;
}

export const DEFAULT_HEADER_APPEARANCE: HeaderAppearance = {
  backIcon: "arrow",
  profileSize: "normal",
};

const SETTINGS_KEY = localKey("aregoland_header_appearance", {
  stays: "unserved",
  why: "Selbst gewählter Zurück-Pfeil und Profil-Größe gehören dem Menschen, kein Topf trägt sie.",
});
// Änderungs-Ereignis: AppHeader (über den Hook unten) und die Einstellungs-Seite
// lesen nach jeder Änderung im selben Tab neu (storage feuert nur tab-übergreifend).
export const HEADER_UPDATED_EVENT = "aregoland-header-updated";

// Feld für Feld statt Spread: so wandert weder ein unbekanntes Alt-Feld (das
// weggefallene `menuIcon` aus früheren Installationen) noch ein kaputter Wert
// durch — ein unbekanntes Symbol-Kürzel würde sonst als `undefined` in den
// AppHeader gereicht und die ganze Seite zerlegen.
export function loadHeaderAppearance(): HeaderAppearance {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<HeaderAppearance>;
    return {
      backIcon: raw.backIcon && raw.backIcon in BACK_ICONS ? raw.backIcon : DEFAULT_HEADER_APPEARANCE.backIcon,
      profileSize:
        raw.profileSize && raw.profileSize in PROFILE_SIZE_PX
          ? raw.profileSize
          : DEFAULT_HEADER_APPEARANCE.profileSize,
    };
  } catch {
    return { ...DEFAULT_HEADER_APPEARANCE };
  }
}

export function saveHeaderAppearance(a: HeaderAppearance): void {
  writeLocal(SETTINGS_KEY, JSON.stringify(a));
  window.dispatchEvent(new Event(HEADER_UPDATED_EVENT));
}

// ── IndexedDB: das Kopf-Hintergrundbild, lokal pro Gerät ────────────────────
// Gleiche DB/Store wie background.ts (aregoland-appearance / kv), eigener
// Schlüssel — so teilen sich beide Bilder eine DB ohne sich zu stören.
const IMAGE_DB = "aregoland-appearance";
const IMAGE_STORE = "kv";
const IMAGE_KEY = "header-image";

// Höchstens 4 MB Rohdatei — wie beim App-Hintergrundbild.
export const MAX_HEADER_BYTES = 4 * 1024 * 1024;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB nicht verfügbar"));
      return;
    }
    const req = indexedDB.open(IMAGE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IMAGE_STORE)) db.createObjectStore(IMAGE_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getHeaderImage(): Promise<string | null> {
  try {
    const db = await openDb();
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, "readonly");
      const req = tx.objectStore(IMAGE_STORE).get(IMAGE_KEY);
      req.onsuccess = () => resolve((req.result as string) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function setHeaderImage(dataUrl: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, "readwrite");
    tx.objectStore(IMAGE_STORE).put(dataUrl, IMAGE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  window.dispatchEvent(new Event(HEADER_UPDATED_EVENT));
}

export async function clearHeaderImage(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, "readwrite");
      tx.objectStore(IMAGE_STORE).delete(IMAGE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* nichts zu löschen */
  }
  window.dispatchEvent(new Event(HEADER_UPDATED_EVENT));
}

/** Datei zu einer Daten-URL lesen. Wirft bei zu großer Datei oder Nicht-Bild. */
export function readHeaderImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("not-an-image"));
      return;
    }
    if (file.size > MAX_HEADER_BYTES) {
      reject(new Error("too-large"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("read-failed"));
    reader.readAsDataURL(file);
  });
}
