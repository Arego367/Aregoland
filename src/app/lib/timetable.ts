/**
 * Timetable (Stundenplan) — localStorage-based storage for timetable entries.
 * CRUD operations, filtering by space/weekday, and day-specific queries.
 */

import type { TimetableEntry } from "@/app/types";
import { writeLocal, localKey } from "@/app/lib/local-store";

const STORAGE_KEY = localKey("aregoland_timetable_entries", {
  travels: "space",
  how: "Der Haus-Stundenplan reist im Haus-Abgleich (timetableEntries).",
});

// ── CRUD ──

export function loadTimetableEntries(): TimetableEntry[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
  } catch { return []; }
}

export function saveTimetableEntries(entries: TimetableEntry[]): void {
  writeLocal(STORAGE_KEY, JSON.stringify(entries));
}

export function addTimetableEntry(
  entry: Omit<TimetableEntry, "id" | "updatedAt">,
): TimetableEntry {
  const all = loadTimetableEntries();
  const record: TimetableEntry = {
    ...entry,
    id: crypto.randomUUID(),
    updatedAt: new Date().toISOString(),
  };
  all.push(record);
  saveTimetableEntries(all);
  return record;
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
  const all = loadTimetableEntries();
  const idx = all.findIndex((e) => e.id === id);
  if (idx >= 0) {
    all[idx] = { ...all[idx], ...patch, updatedAt: new Date().toISOString() };
    saveTimetableEntries(all);
  }
}

export function deleteTimetableEntry(id: string): void {
  const all = loadTimetableEntries().filter((e) => e.id !== id);
  saveTimetableEntries(all);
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
 */
export function replaceTimetableForSpace(
  spaceId: string,
  remote: TimetableEntry[],
): TimetableEntry[] {
  const all = loadTimetableEntries();
  const prevById = new Map(
    all.filter((e) => e.spaceId === spaceId).map((e) => [e.id, e]),
  );
  const others = all.filter((e) => e.spaceId !== spaceId);
  const incoming = remote.filter((e) => e.spaceId === spaceId);
  saveTimetableEntries([...others, ...incoming]);

  const newlyDisrupted: TimetableEntry[] = [];
  for (const r of incoming) {
    const prev = prevById.get(r.id);
    if (
      prev &&
      prev.status !== r.status &&
      (r.status === "cancelled" || r.status === "substitution")
    ) {
      newlyDisrupted.push(r);
    }
  }
  return newlyDisrupted;
}

// ── Queries ──

export function getEntriesBySpace(spaceId: string): TimetableEntry[] {
  return loadTimetableEntries().filter((e) => e.spaceId === spaceId);
}

export function getEntriesBySpaceAndWeekday(
  spaceId: string,
  weekday: number,
): TimetableEntry[] {
  return loadTimetableEntries().filter(
    (e) => e.spaceId === spaceId && e.weekday === weekday,
  );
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
