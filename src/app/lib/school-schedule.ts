/**
 * School Schedule — localStorage-based storage for child schedule configs
 * (OGS/Hort/Bus), school holidays, and day-plan aggregation.
 */

import type {
  ChildScheduleConfig,
  SchoolHoliday,
  DayPlanEntry,
} from "@/app/types";
import { getEntriesForDay } from "@/app/lib/timetable";
import { writeLocal, localKey } from "@/app/lib/local-store";

const CONFIGS_KEY = localKey("aregoland_child_schedule_configs", {
  travels: "space",
  how: "Tagesplan-Konfigurationen reisen je Haus im Haus-Abgleich (childScheduleConfigs).",
});
const HOLIDAYS_KEY = localKey("aregoland_school_holidays", {
  travels: "space",
  how: "Ferien und Schließtage reisen je Haus im Haus-Abgleich (schoolHolidays).",
});

// ── ChildScheduleConfig CRUD ──

export function loadScheduleConfigs(): ChildScheduleConfig[] {
  try {
    return JSON.parse(localStorage.getItem(CONFIGS_KEY) ?? "[]");
  } catch { return []; }
}

export function saveScheduleConfigs(configs: ChildScheduleConfig[]): void {
  writeLocal(CONFIGS_KEY, JSON.stringify(configs));
}

export function addScheduleConfig(
  config: Omit<ChildScheduleConfig, "id" | "updatedAt">,
): ChildScheduleConfig {
  const all = loadScheduleConfigs();
  const record: ChildScheduleConfig = {
    ...config,
    id: crypto.randomUUID(),
    updatedAt: new Date().toISOString(),
  };
  all.push(record);
  saveScheduleConfigs(all);
  return record;
}

export function updateScheduleConfig(
  id: string,
  patch: Partial<Pick<ChildScheduleConfig,
    | "ogsStart" | "ogsEnd" | "busArrival" | "busDeparture"
    | "hortStart" | "hortEnd" | "notes" | "updatedBy"
  >>,
): void {
  const all = loadScheduleConfigs();
  const idx = all.findIndex((c) => c.id === id);
  if (idx >= 0) {
    all[idx] = { ...all[idx], ...patch, updatedAt: new Date().toISOString() };
    saveScheduleConfigs(all);
  }
}

export function getConfigByChild(
  childId: string,
  spaceId: string,
): ChildScheduleConfig | undefined {
  return loadScheduleConfigs().find(
    (c) => c.childId === childId && c.spaceId === spaceId,
  );
}

export function getConfigsBySpace(spaceId: string): ChildScheduleConfig[] {
  return loadScheduleConfigs().filter((c) => c.spaceId === spaceId);
}

/**
 * Aufgabe 218c: Voll-Ersetzung der Kind-Konfigs EINES Hauses beim Empfang
 * eines Space-Vollsyncs — gleiches Muster wie `replaceTimetableForSpace`
 * (6.40, Aufgabe 214b). Nur Einträge mit `spaceId` werden ersetzt; Konfigs
 * anderer Häuser im gemeinsamen localStorage-Topf bleiben unberührt. LWW-Schutz
 * liegt eine Ebene höher über `versionMeta` — darum reine Ersetzung, so
 * propagieren auch Löschungen.
 */
export function replaceConfigsForSpace(
  spaceId: string,
  remote: ChildScheduleConfig[],
  keepLocal?: (config: ChildScheduleConfig) => boolean,
): void {
  const all = loadScheduleConfigs();
  const others = all.filter((c) => c.spaceId !== spaceId);
  const incoming = remote.filter((c) => c.spaceId === spaceId);
  // 3404: the sender only sends the configs this device may hold, and a
  // manager's device does not know who a child's guardians are — so a
  // guardian's (or the child's) own config may be missing from the sync. It is
  // kept unless the sync brings the same config in a version at least as new.
  const byId = new Map(incoming.map((c) => [c.id, c] as const));
  const incomingIsNewer = (c: ChildScheduleConfig): boolean => {
    const inc = byId.get(c.id);
    return !!inc && (inc.updatedAt ?? "") >= (c.updatedAt ?? "");
  };
  const kept = keepLocal
    ? all.filter((c) => c.spaceId === spaceId && keepLocal(c) && !incomingIsNewer(c))
    : [];
  const keptIds = new Set(kept.map((c) => c.id));
  saveScheduleConfigs([...others, ...incoming.filter((c) => !keptIds.has(c.id)), ...kept]);
}

// ── SchoolHoliday CRUD ──

export function loadHolidays(): SchoolHoliday[] {
  try {
    return JSON.parse(localStorage.getItem(HOLIDAYS_KEY) ?? "[]");
  } catch { return []; }
}

export function saveHolidays(holidays: SchoolHoliday[]): void {
  writeLocal(HOLIDAYS_KEY, JSON.stringify(holidays));
}

export function addHoliday(
  holiday: Omit<SchoolHoliday, "id">,
): SchoolHoliday {
  const all = loadHolidays();
  const record: SchoolHoliday = {
    ...holiday,
    id: crypto.randomUUID(),
  };
  all.push(record);
  saveHolidays(all);
  return record;
}

export function updateHoliday(
  id: string,
  patch: Partial<Pick<SchoolHoliday, "title" | "startDate" | "endDate" | "type">>,
): void {
  const all = loadHolidays();
  const idx = all.findIndex((h) => h.id === id);
  if (idx >= 0) {
    all[idx] = { ...all[idx], ...patch };
    saveHolidays(all);
  }
}

export function deleteHoliday(id: string): void {
  const all = loadHolidays().filter((h) => h.id !== id);
  saveHolidays(all);
}

export function getHolidaysBySpace(spaceId: string): SchoolHoliday[] {
  return loadHolidays().filter((h) => h.spaceId === spaceId);
}

/**
 * Aufgabe 218c: Voll-Ersetzung der Ferien/Schließtage EINES Hauses beim Empfang
 * eines Space-Vollsyncs — analog zu `replaceConfigsForSpace`. Ohne diesen Sync
 * waren Ferien (vom Moderator angelegt) bei Eltern/Kindern nie sichtbar:
 * `getHolidayForDate` blieb leer, das „Schulfrei"-Banner erschien nicht und an
 * echten Ferientagen zeigte `buildDayPlan` fälschlich den normalen Stundenplan.
 */
export function replaceHolidaysForSpace(
  spaceId: string,
  remote: SchoolHoliday[],
): void {
  const all = loadHolidays();
  const others = all.filter((h) => h.spaceId !== spaceId);
  const incoming = remote.filter((h) => h.spaceId === spaceId);
  saveHolidays([...others, ...incoming]);
}

export function getHolidayForDate(
  spaceId: string,
  date: string,
): SchoolHoliday | undefined {
  return getHolidaysBySpace(spaceId).find(
    (h) => h.startDate <= date && h.endDate >= date,
  );
}

// ── Schedule Summary ──

/**
 * Aufgabe 219b: Single source of truth for which care blocks count as "active"
 * for a child config. The parent list summary badge AND `buildDayPlan` both read
 * this, so the short badge and the full day plan can never disagree again:
 * - OGS/Hort need BOTH start and end — a lone time can't form a block.
 * - Bus counts as active if arrival OR departure is set — each is a point in time.
 */
export function getScheduleSummary(config: ChildScheduleConfig): {
  ogs: boolean;
  hort: boolean;
  bus: boolean;
} {
  return {
    ogs: !!(config.ogsStart && config.ogsEnd),
    hort: !!(config.hortStart && config.hortEnd),
    bus: !!(config.busArrival || config.busDeparture),
  };
}

// ── Day Plan Aggregation ──

/**
 * Builds a sorted day plan for a child on a given date by merging:
 * - Timetable entries (lessons) for the space/weekday
 * - OGS/Hort/Bus blocks from the child's schedule config
 *
 * Returns empty array on holidays/closures.
 */
export function buildDayPlan(
  childId: string,
  date: string,
  spaceId: string,
): DayPlanEntry[] {
  // Check for holiday — no school on holidays
  const holiday = getHolidayForDate(spaceId, date);
  if (holiday) return [];

  const entries: DayPlanEntry[] = [];

  // Timetable lessons (sorted so gaps can be derived as breaks)
  const lessons = getEntriesForDay(spaceId, date)
    .slice()
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  for (const lesson of lessons) {
    entries.push({
      time: lesson.startTime,
      endTime: lesson.endTime,
      type: "lesson",
      label: lesson.subject,
      detail: lesson.status === "substitution"
        ? `Vertretung: ${lesson.substituteTeacherName ?? "?"} (${lesson.substituteRoom ?? lesson.room})`
        : `${lesson.teacherName} — ${lesson.room}`,
      status: lesson.status,
    });
  }

  // Breaks: any gap between two consecutive lessons is a Pause. For primary-
  // school children there are no free periods, so a gap means recess.
  for (let i = 0; i < lessons.length - 1; i++) {
    const gapStart = lessons[i].endTime;
    const gapEnd = lessons[i + 1].startTime;
    if (gapStart < gapEnd) {
      entries.push({
        time: gapStart,
        endTime: gapEnd,
        type: "break",
        label: "Pause",
      });
    }
  }

  // Child schedule config (OGS/Bus/Hort) — gated through getScheduleSummary so
  // the day plan and the parent list badge stay in lockstep (Aufgabe 219b).
  const config = getConfigByChild(childId, spaceId);
  if (config) {
    const summary = getScheduleSummary(config);
    if (config.busArrival) {
      entries.push({
        time: config.busArrival,
        endTime: config.busArrival,
        type: "bus",
        label: "Bus Ankunft",
      });
    }
    if (summary.ogs) {
      entries.push({
        time: config.ogsStart!,
        endTime: config.ogsEnd!,
        type: "ogs",
        label: "OGS",
      });
    }
    if (summary.hort) {
      entries.push({
        time: config.hortStart!,
        endTime: config.hortEnd!,
        type: "hort",
        label: "Hort",
      });
    }
    if (config.busDeparture) {
      entries.push({
        time: config.busDeparture,
        endTime: config.busDeparture,
        type: "bus",
        label: "Bus Abfahrt",
      });
    }
  }

  // Sort by start time
  entries.sort((a, b) => a.time.localeCompare(b.time));

  return entries;
}
