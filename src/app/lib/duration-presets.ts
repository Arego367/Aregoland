/**
 * Dauer-Vorschläge für die „Bis"-Auswahl am Termin (Support #73).
 *
 * Fest eingebaute Vorschläge plus vom Nutzer selbst angelegte. Rein lokal in
 * localStorage, kein Server.
 *
 * Liegt hier statt im `CalendarScreen`, weil zwei Stellen darauf zugreifen —
 * getrennt nach WÄHLEN und VERWALTEN (`0 App Module.md` 0.1.32, „Selbst
 * verwaltete Möglichkeiten"):
 *   - der Termin-Editor LIEST die Liste (Auswahl-Feld),
 *   - die Kalender-Einstellungen PFLEGEN sie (anlegen/löschen).
 * Vorbild: `reject-templates.ts` (Ablehn-Vorlagen, 4 Menschen Modul 4.40).
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
const KEY = localKey("aregoland_calendar_duration_presets", {
  stays: "unserved",
  why: "Selbst angelegte Dauer-Vorschläge sind ein Katalog des Menschen, kein Topf trägt sie.",
});

/** Fest eingebaute Vorschläge (Minuten) — nicht löschbar. */
export const BUILTIN_DURATION_MINUTES = [15, 30, 45, 60, 120];

/** Gültig ist alles von einer Minute bis zu einem vollen Tag. */
export function isValidDurationMinutes(mins: unknown): mins is number {
  return typeof mins === "number" && Number.isFinite(mins) && mins >= 1 && mins <= 1440;
}

/** Nur die selbst angelegten Vorschläge (ohne die eingebauten). */
export function loadUserDurationPresets(): number[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter(isValidDurationMinutes).sort((a, b) => a - b);
  } catch {
    return [];
  }
}

/** Eingebaute + selbst angelegte, aufsteigend und ohne Dopplungen. */
export function loadDurationPresets(): number[] {
  return Array.from(new Set([...BUILTIN_DURATION_MINUTES, ...loadUserDurationPresets()])).sort(
    (a, b) => a - b,
  );
}

/**
 * Legt einen eigenen Vorschlag an. Ungültige Werte und solche, die es schon
 * gibt (auch als eingebauten), werden still übergangen.
 */
export function addDurationPreset(mins: number): void {
  if (!isValidDurationMinutes(mins)) return;
  if (BUILTIN_DURATION_MINUTES.includes(mins)) return;
  const own = loadUserDurationPresets();
  if (own.includes(mins)) return;
  writeLocal(KEY, JSON.stringify([...own, mins].sort((a, b) => a - b)));
}

/**
 * Entfernt einen eigenen Vorschlag.
 *
 * Eingebaute bleiben dabei von selbst stehen — sie liegen gar nicht im
 * Speicher, sondern kommen bei jedem `loadDurationPresets()` aus
 * `BUILTIN_DURATION_MINUTES` dazu. Ein Löschversuch darauf greift also ins
 * Leere, ohne dass es hier eine Extra-Prüfung braucht (eine solche Prüfung war
 * nachweislich toter Code: die Gegenprobe, sie zu entfernen, änderte nichts).
 */
export function removeDurationPreset(mins: number): void {
  writeLocal(KEY, JSON.stringify(loadUserDurationPresets().filter((n) => n !== mins)));
}

/**
 * Lesbare Beschriftung („1 Std 30 Min"). Gehört hierher, weil Termin-Editor
 * und Einstellungs-Seite dieselbe Schreibweise zeigen müssen. Die zwei
 * Einheiten-Kürzel kommen vom Aufrufer, der `t` schon zur Hand hat.
 */
export function formatDurationMinutes(mins: number, hourShort: string, minShort: string): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} ${hourShort}`);
  if (m > 0 || h === 0) parts.push(`${m} ${minShort}`);
  return parts.join(" ");
}

/**
 * The duration like a clock („00:30", „01:30", a whole day „24:00") — what the
 * appointment's duration field shows in its narrow row (3693, card 5.4).
 */
export function formatDurationClock(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * The duration written out („15 Minuten", „1 Stunde", „1 Stunde 30 Minuten") —
 * the same value in the field's list (3693). The two words come from the
 * caller, who has `t` with its number forms at hand.
 */
export function formatDurationWords(
  mins: number,
  hours: (count: number) => string,
  minutes: (count: number) => string,
): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(hours(h));
  if (m > 0 || h === 0) parts.push(minutes(m));
  return parts.join(" ");
}
