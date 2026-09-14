/**
 * Nest — Auto-Aufnahme-Schalter pro Byte-Bereich (Aufgabe 577s, Schicht 1).
 *
 * Der Auslöser, WANN eine Datei ins Nest WANDERT, entscheidet der Nutzer selbst
 * (Aras' Go zu 577p): pro Byte-Bereich (Fotos, Videos, Dokumente) ein einfacher
 * Schalter „automatisch ins Nest aufnehmen" an/aus.
 *  - AN  → neue Sachen des Bereichs wandern von selbst rein (über den
 *          MediaStore-Observer, `nest-capture-manager.ts`) und werden nach der
 *          Drei-Wege-Wahl verteilt (`nest-byte-transport.offerObject`).
 *  - AUS → der Nutzer legt bewusst rein („In mein Nest legen", Datei-Auswahl in
 *          `NestSection.tsx`).
 *
 * Das ist eine reine GERÄTE-LOKALE Verhaltens-Wahl (welches Gerät seine eigene
 * Galerie/Dateien automatisch einspeist) — KEINE über den Geräte-Sync verteilte
 * Bereichs-Wahl (das ist `nest-placement-sync.ts`). Darum nur localStorage,
 * keine P2P-Ankündigung. Schlüssel je `deviceId`, damit mehrere Konten auf einem
 * Gerät sich nicht in die Quere kommen (gleiches Muster wie das Foto-Backup,
 * `photo-backup-manager.ts`).
 *
 * Startwerte (umstellbar, kein Muss — 577s): Fotos/Videos automatisch AN,
 * Dokumente AUS. Es gibt für Dokumente heute keine native Auto-Quelle (der
 * Observer beobachtet nur Bilder/Videos) — der Schalter trägt die Absicht, der
 * bewusste Weg „In mein Nest legen" bleibt der Dokumenten-Pfad.
 */

import type { NestArea } from "@/app/lib/nest/nest-types";
import { writeLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

/** Die drei Byte-Bereiche mit Auto-Aufnahme-Schalter. */
export type NestCaptureArea = Extract<NestArea, "photos" | "videos" | "documents">;

export const NEST_CAPTURE_AREAS: readonly NestCaptureArea[] = [
  "photos",
  "videos",
  "documents",
] as const;

/** Startwerte: Fotos/Videos automatisch an, Dokumente aus. */
const DEFAULTS: Record<NestCaptureArea, boolean> = {
  photos: true,
  videos: true,
  documents: false,
};

const KEY_PREFIX = "aregoland.nestCapture.v1.";

/** Feuert bei jeder Schalter-Änderung — UI + Capture-Manager hören darauf. */
export const NEST_CAPTURE_CHANGED_EVENT = "aregoland-nest-capture-changed";

const captureKey = localKeyFamily(KEY_PREFIX, {
  stays: "device",
  why: "Ob DIESES Gerät seine Galerie selbst ins Nest einspeist.",
});

function key(deviceId: string, area: NestCaptureArea): LocalKey {
  return captureKey(`${deviceId}.${area}`);
}

/**
 * Ist die Auto-Aufnahme für DIESES Gerät in diesem Bereich an? Fehlt der
 * Eintrag, gilt der Startwert ({@link DEFAULTS}). „Aus" wird explizit als `0`
 * gespeichert, damit der Startwert nur greift, solange der Nutzer nichts gewählt
 * hat.
 */
export function isNestAutoCapture(deviceId: string, area: NestCaptureArea): boolean {
  if (typeof localStorage === "undefined") return DEFAULTS[area];
  try {
    const raw = localStorage.getItem(key(deviceId, area));
    if (raw === null) return DEFAULTS[area];
    return raw === "1";
  } catch {
    return DEFAULTS[area];
  }
}

/** Setzt den Auto-Aufnahme-Schalter + feuert das Änderungs-Ereignis. */
export function setNestAutoCapture(deviceId: string, area: NestCaptureArea, on: boolean): void {
  if (typeof localStorage === "undefined") return;
  writeLocal(key(deviceId, area), on ? "1" : "0");
  try {
    window.dispatchEvent(new Event(NEST_CAPTURE_CHANGED_EVENT));
  } catch {
    /* SSR/Tests */
  }
}

/**
 * Speist sich dieser Bereich aus der Galerie? Nur Fotos und Videos haben eine
 * native Auto-Quelle (den MediaStore-Observer) — und nur sie brauchen darum die
 * Galerie-Berechtigung. Dokumente kommen ausschließlich über den bewussten Weg
 * „In mein Nest legen", ihr Schalter trägt nur die Absicht (945a).
 */
export function nestCaptureUsesGallery(area: NestCaptureArea): boolean {
  return area === "photos" || area === "videos";
}

/**
 * Braucht dieses Gerät den MediaStore-Observer? Ja, sobald für Fotos ODER Videos
 * die Auto-Aufnahme an ist (nur diese beiden haben eine native Galerie-Quelle —
 * Dokumente kommen ausschließlich über den bewussten Weg).
 */
export function nestCaptureNeedsObserver(deviceId: string): boolean {
  return NEST_CAPTURE_AREAS.some(
    (area) => nestCaptureUsesGallery(area) && isNestAutoCapture(deviceId, area),
  );
}
