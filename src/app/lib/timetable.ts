/**
 * Timetable (Stundenplan) — localStorage-based storage for timetable entries.
 * CRUD operations, filtering by space/weekday, and day-specific queries.
 *
 * Since 4003 the record, its writers, the house sync's full replacement and
 * the readers run in the core (`core/src/cards/circle/timetable.rs`, card 11
 * part `timetable`, in the START module: `spaces-domain.ts` reads a house's
 * lessons synchronously from the start on). This file is the adapter: it
 * keeps the exported API, draws the ids (`crypto.randomUUID`), reads the
 * weekday of a date on the device's calendar and hands back the incoming
 * objects the core names as newly disrupted. Values JavaScript compared
 * with `===` cross as JSON text; where the web code threw a `TypeError` (a
 * stored text that is no list, a `null` lesson), the core refuses and this
 * file throws the `TypeError`.
 */

import type { TimetableEntry } from "@/app/types";
import { localKey } from "@/app/lib/local-store";
import { CoreRefused } from "@/app/lib/core/app-core";
import { circleAct, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

/** The record the core reads and writes (declared here for the store's key list). */
const STORAGE_KEY = localKey("aregoland_timetable_entries", {
  travels: "space",
  how: "Der Haus-Stundenplan reist im Haus-Abgleich (timetableEntries).",
});

// ── The core (card 11, `timetable`) ──

/** The core's refusal where JavaScript threw a `TypeError`. */
function typeErrorOf(err: unknown): unknown {
  if (err instanceof CoreRefused && err.rule === "people-type-error") {
    return new TypeError("The stored timetable has a shape the code cannot read");
  }
  return err;
}

function ask<T>(question: Record<string, unknown>): T {
  try {
    return circleRead<T>("timetable", question);
  } catch (err) {
    throw typeErrorOf(err);
  }
}

function act<T>(action: Record<string, unknown>): T {
  try {
    return circleAct<T>("timetable", action);
  } catch (err) {
    throw typeErrorOf(err);
  }
}

/** `Object.keys` of a caller's object (members set to `undefined` are only there). */
function keysOf(v: unknown): string[] | null {
  return v && typeof v === "object" ? Object.keys(v) : null;
}

// ── CRUD ──

export function loadTimetableEntries(): TimetableEntry[] {
  return JSON.parse(ask<string>({ q: "load" }));
}

export function saveTimetableEntries(entries: TimetableEntry[]): void {
  act({ op: "save", text: JSON.stringify(entries) });
}

export function addTimetableEntry(
  entry: Omit<TimetableEntry, "id" | "updatedAt">,
): TimetableEntry {
  const id = crypto.randomUUID();
  return JSON.parse(act<string>({ op: "add", entry: JSON.stringify(entry), keys: keysOf(entry), id }));
}

export function updateTimetableEntry(
  id: string,
  patch: Partial<Pick<TimetableEntry,
    | "subject" | "teacherId" | "teacherName" | "room"
    | "weekday" | "startTime" | "endTime"
    | "status" | "substituteTeacherId" | "substituteTeacherName"
    | "substituteRoom" | "statusNote"
  >>,
): void {
  act({ op: "update", id: jsonOrNull(id), patch: JSON.stringify(patch), keys: keysOf(patch) });
}

export function deleteTimetableEntry(id: string): void {
  act({ op: "delete", id: jsonOrNull(id) });
}

/**
 * Aufgabe 214b: Voll-Ersetzung der Stundenplan-Einträge EINES Hauses beim
 * Empfang eines Space-Vollsyncs — gleiches Muster wie `replaceTemplates`
 * (Aufgaben-Vorlagen, 6.34g). Nur Einträge mit `spaceId` werden ersetzt;
 * Einträge anderer Häuser im gemeinsamen localStorage-Topf bleiben unberührt.
 * Der LWW-Schutz liegt eine Ebene höher über `versionMeta` (der Vollsync wird
 * nur übernommen, wenn er als neuer akzeptiert ist), darum hier reine
 * Ersetzung — so propagieren auch Löschungen.
 *
 * Rückgabe: die eingehenden Einträge, die gegenüber dem vorherigen lokalen
 * Stand NEU auf `cancelled`/`substitution` gewechselt sind. Damit kann der
 * Empfänger gezielt eine Benachrichtigung feuern (Befund 3: vorher feuerte sie
 * nur auf dem Ersteller-Gerät). Nur bereits bekannte Einträge lösen aus —
 * frisch angekommene (z.B. beim Erst-Sync nach Beitritt) nicht, sonst Spam.
 * The core names them by their place in `remote`; these are the caller's objects.
 */
export function replaceTimetableForSpace(
  spaceId: string,
  remote: TimetableEntry[],
): TimetableEntry[] {
  const at = act<number[]>({ op: "replace", spaceId: jsonOrNull(spaceId), remote: jsonOrNull(remote) });
  return at.map((i) => remote[i]);
}

// ── Queries ──

export function getEntriesBySpace(spaceId: string): TimetableEntry[] {
  return JSON.parse(ask<string>({ q: "bySpace", spaceId: jsonOrNull(spaceId) }));
}

export function getEntriesBySpaceAndWeekday(
  spaceId: string,
  weekday: number,
): TimetableEntry[] {
  // NaN and ±Infinity do not cross as JSON — no stored lesson can match them.
  const never = typeof weekday === "number" && !Number.isFinite(weekday);
  return JSON.parse(ask<string>({ q: "byWeekday", spaceId: jsonOrNull(spaceId), ...(never ? { never } : { weekday: jsonOrNull(weekday) }) }));
}

/**
 * Returns timetable entries for a given date, mapping date to weekday (1-5).
 * Returns empty array for weekends (Sat/Sun).
 */
export function getEntriesForDay(
  spaceId: string,
  date: string,
): TimetableEntry[] {
  const d = new Date(date + "T00:00:00");
  const jsDay = d.getDay(); // 0=Sun, 1=Mon … 6=Sat
  if (jsDay === 0 || jsDay === 6) return []; // Weekend
  const weekday = jsDay; // 1=Mon … 5=Fri matches our schema
  return getEntriesBySpaceAndWeekday(spaceId, weekday);
}
