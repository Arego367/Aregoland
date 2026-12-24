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
 * (part `choices`, `core/src/cards/day/choices.rs`). This file keeps the
 * store key, its read and write, the JSON reading of the stored text and the
 * unit words the caller hands in.
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { askDay } from "@/app/lib/day-core";
const KEY = localKey("aregoland_calendar_duration_presets", {
  stays: "unserved",
  why: "Selbst angelegte Dauer-Vorschläge sind ein Katalog des Menschen, kein Topf trägt sie.",
});

/** The stored own list as JSON reads it — `undefined` for a text that is none. */
function stored(): unknown {
  try {
    return JSON.parse(readLocal(KEY) ?? "[]");
  } catch {
    return undefined;
  }
}

/** Fest eingebaute Vorschläge (Minuten) — nicht löschbar. */
export function builtinDurationMinutes(): number[] {
  return askDay<number[]>("choices", "builtins", {});
}

/** Ein eingebauter Vorschlag? */
export function isBuiltinDuration(mins: number): boolean {
  return askDay<boolean>("choices", "builtin", { mins });
}

/** Schon vorhanden (eingebaut oder selbst angelegt)? Dann nichts anzulegen. */
export function isDurationTaken(mins: unknown): boolean {
  return askDay<boolean>("choices", "taken", { raw: stored(), mins });
}

/** Gültig ist alles von einer Minute bis zu einem vollen Tag. */
export function isValidDurationMinutes(mins: unknown): mins is number {
  return askDay<boolean>("choices", "valid", { mins });
}

/** Nur die selbst angelegten Vorschläge (ohne die eingebauten). */
export function loadUserDurationPresets(): number[] {
  return askDay<number[]>("choices", "own", { raw: stored() });
}

/** Eingebaute + selbst angelegte, aufsteigend und ohne Dopplungen. */
export function loadDurationPresets(): number[] {
  return askDay<number[]>("choices", "all", { raw: stored() });
}

/**
 * Legt einen eigenen Vorschlag an. Ungültige Werte und solche, die es schon
 * gibt (auch als eingebauten), werden still übergangen.
 */
export function addDurationPreset(mins: number): void {
  const next = askDay<number[] | null>("choices", "add", { raw: stored(), mins });
  if (next) writeLocal(KEY, JSON.stringify(next));
}

/**
 * Entfernt einen eigenen Vorschlag. Eingebaute bleiben von selbst stehen —
 * sie liegen gar nicht im Speicher.
 */
export function removeDurationPreset(mins: number): void {
  writeLocal(KEY, JSON.stringify(askDay<number[]>("choices", "remove", { raw: stored(), mins })));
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
