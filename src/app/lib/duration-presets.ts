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
 *
 * Since 4460b the rules — what is valid, the built-in ones, the own list,
 * adding and removing, how a duration is written — are card 5's in the core
 * (part `choices`, `core/src/cards/day/choices.rs`), since 4477ahk also the
 * read and the write of the stored list. The unit words come from the caller.
 */

import { localKey } from "@/app/lib/local-store";
import { actDay, askDay } from "@/app/lib/day-core";
const KEY = localKey("aregoland_calendar_duration_presets", {
  stays: "unserved",
  why: "Selbst angelegte Dauer-Vorschläge sind ein Katalog des Menschen, kein Topf trägt sie.",
});
// Declared for the door list (card 0.78); the core names the key itself.
void KEY;

/** Ein eingebauter Vorschlag? */
export function isBuiltinDuration(mins: number): boolean {
  return askDay<boolean>("choices", "builtin", { mins });
}

/** Schon vorhanden (eingebaut oder selbst angelegt)? Dann nichts anzulegen. */
export function isDurationTaken(mins: unknown): boolean {
  return askDay<boolean>("choices", "taken", { mins });
}

/** Gültig ist alles von einer Minute bis zu einem vollen Tag. */
export function isValidDurationMinutes(mins: unknown): mins is number {
  return askDay<boolean>("choices", "valid", { mins });
}

/** Eingebaute + selbst angelegte, aufsteigend und ohne Dopplungen. */
export function loadDurationPresets(): number[] {
  return askDay<number[]>("choices", "all", {});
}

/**
 * Legt einen eigenen Vorschlag an. Ungültige Werte und solche, die es schon
 * gibt (auch als eingebauten), werden still übergangen.
 */
export function addDurationPreset(mins: number): void {
  actDay("choices", "add", { mins });
}

/**
 * Entfernt einen eigenen Vorschlag. Eingebaute bleiben von selbst stehen —
 * sie liegen gar nicht im Speicher.
 */
export function removeDurationPreset(mins: number): void {
  actDay("choices", "remove", { mins });
}

/**
 * Lesbare Beschriftung („1 Std 30 Min"). Gehört hierher, weil Termin-Editor
 * und Einstellungs-Seite dieselbe Schreibweise zeigen müssen. Die zwei
 * Einheiten-Kürzel kommen vom Aufrufer, der `t` schon zur Hand hat.
 */
export function formatDurationMinutes(mins: number, hourShort: string, minShort: string): string {
  return askDay<string>("choices", "label", { mins, hour: hourShort, min: minShort });
}

/**
 * The duration like a clock („00:30", „01:30", a whole day „24:00") — what the
 * appointment's duration field shows in its narrow row (3693, card 5.4).
 */
export function formatDurationClock(mins: number): string {
  return askDay<string>("choices", "clock", { mins });
}

/**
 * The duration written out („15 Minuten", „1 Stunde", „1 Stunde 30 Minuten") —
 * the same value in the field's list (3693). The two words come from the
 * caller, who has `t` with its number forms at hand; the core names the
 * pieces.
 */
export function formatDurationWords(
  mins: number,
  hours: (count: number) => string,
  minutes: (count: number) => string,
): string {
  return askDay<Array<["h" | "m", number]>>("choices", "words", { mins })
    .map(([unit, n]) => (unit === "h" ? hours(n) : minutes(n)))
    .join(" ");
}
