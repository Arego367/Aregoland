/**
 * School Schedule — the children's care configs (OGS/Hort/Bus), the school
 * holidays and a child's day plan (Spaces 6.40).
 *
 * Since 4459c the records, their writers, the house sync's replacement of
 * one house's records, which care blocks count and the day plan run in the
 * core (`core/src/cards/circle/school.rs`, card 11 part `school`, in the
 * START module: `spaces-domain.ts` reads a house's configs and holidays
 * synchronously for its full sync). This file is the adapter: it keeps the
 * exported API, draws the ids (`crypto.randomUUID`), reads the weekday of a
 * date on the device's calendar, and asks the caller's `keepLocal` rule for
 * the configs the core names. Where the web code threw a `TypeError` (a
 * stored text that is no list, a `null` entry), the core refuses and this
 * file throws the `TypeError`.
 */

import type {
  ChildScheduleConfig,
  SchoolHoliday,
  DayPlanEntry,
} from "@/app/types";
import { localKey } from "@/app/lib/local-store";
import { CoreRefused } from "@/app/lib/core/app-core";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

/** The records the core reads and writes (declared here for the store's key list). */
localKey("aregoland_child_schedule_configs", {
  travels: "space",
  how: "Tagesplan-Konfigurationen reisen je Haus im Haus-Abgleich (childScheduleConfigs).",
});
localKey("aregoland_school_holidays", {
  travels: "space",
  how: "Ferien und Schließtage reisen je Haus im Haus-Abgleich (schoolHolidays).",
});

// ── The core (card 11, `school`) ──

/** The core's refusal where JavaScript threw a `TypeError`. */
function typeErrorOf(err: unknown): unknown {
  if (err instanceof CoreRefused && err.rule === "people-type-error") {
    return new TypeError("A stored school record has a shape the code cannot read");
  }
  return err;
}

function ask<T>(question: Record<string, unknown>): T {
  try {
    return circleRead<T>("school", question);
  } catch (err) {
    throw typeErrorOf(err);
  }
}

function act<T>(action: Record<string, unknown>): T {
  try {
    return circleAct<T>("school", action);
  } catch (err) {
    throw typeErrorOf(err);
  }
}

/** `Object.keys` of a caller's object (members set to `undefined` are only there). */
// `...undefined` spreads nothing, as `...null` does: an absent object crosses as `null`.
function keysOf(v: unknown): string[] | null {
  return v && typeof v === "object" ? Object.keys(v) : null;
}

/** A JSON-text answer back as a value (`null` answer = `undefined`). */
function valueOf<T>(answer: string | null): T {
  return (answer === null ? undefined : JSON.parse(answer)) as T;
}

// ── ChildScheduleConfig CRUD ──

export function loadScheduleConfigs(): ChildScheduleConfig[] {
  return JSON.parse(ask<string>({ q: "loadConfigs" }));
}

export function saveScheduleConfigs(configs: ChildScheduleConfig[]): void {
  act({ op: "saveConfigs", text: JSON.stringify(configs) });
}

export function addScheduleConfig(
  config: Omit<ChildScheduleConfig, "id" | "updatedAt">,
): ChildScheduleConfig {
  const id = crypto.randomUUID();
  return JSON.parse(act<string>({ op: "addConfig", entry: JSON.stringify(config ?? null), keys: keysOf(config), id }));
}

export function updateScheduleConfig(
  id: string,
  patch: Partial<Pick<ChildScheduleConfig,
    | "ogsStart" | "ogsEnd" | "busArrival" | "busDeparture"
    | "hortStart" | "hortEnd" | "notes" | "updatedBy"
  >>,
): void {
  act({ op: "updateConfig", id: jsonOrNull(id), patch: JSON.stringify(patch ?? null), keys: keysOf(patch) });
}

export function getConfigByChild(
  childId: string,
  spaceId: string,
): ChildScheduleConfig | undefined {
  return valueOf(ask<string | null>({ q: "configByChild", childId: jsonOrNull(childId), spaceId: jsonOrNull(spaceId) }));
}

export function getConfigsBySpace(spaceId: string): ChildScheduleConfig[] {
  return JSON.parse(ask<string>({ q: "configsBySpace", spaceId: jsonOrNull(spaceId) }));
}

/**
 * Aufgabe 218c: Voll-Ersetzung der Kind-Konfigs EINES Hauses beim Empfang
 * eines Space-Vollsyncs (Kern). 3404: mit `keepLocal` bleibt eine Konfig des
 * Hauses, die die Regel behält, sofern der Sync dieselbe nicht mindestens so
 * neu bringt. Der Kern nennt die Plätze, die die Regel beurteilt; ihre
 * Antworten gehen mit der Ersetzung zurück.
 */
export function replaceConfigsForSpace(
  spaceId: string,
  remote: ChildScheduleConfig[],
  keepLocal?: (config: ChildScheduleConfig) => boolean,
): void {
  const args = { spaceId: jsonOrNull(spaceId), remote: jsonOrNull(remote) };
  let keep: boolean[] | undefined;
  if (keepLocal) {
    const places = ask<number[]>({ q: "configsKeep", ...args });
    const all = places.length ? loadScheduleConfigs() : [];
    keep = places.map((i) => !!keepLocal(all[i]));
  }
  act({ op: "replaceConfigs", ...args, ...(keep ? { keep } : {}) });
}

// ── SchoolHoliday CRUD ──

export function loadHolidays(): SchoolHoliday[] {
  return JSON.parse(ask<string>({ q: "loadHolidays" }));
}

export function saveHolidays(holidays: SchoolHoliday[]): void {
  act({ op: "saveHolidays", text: JSON.stringify(holidays) });
}

export function addHoliday(
  holiday: Omit<SchoolHoliday, "id">,
): SchoolHoliday {
  const id = crypto.randomUUID();
  return JSON.parse(act<string>({ op: "addHoliday", entry: JSON.stringify(holiday ?? null), keys: keysOf(holiday), id }));
}

export function updateHoliday(
  id: string,
  patch: Partial<Pick<SchoolHoliday, "title" | "startDate" | "endDate" | "type">>,
): void {
  act({ op: "updateHoliday", id: jsonOrNull(id), patch: JSON.stringify(patch ?? null), keys: keysOf(patch) });
}

export function deleteHoliday(id: string): void {
  act({ op: "deleteHoliday", id: jsonOrNull(id) });
}

export function getHolidaysBySpace(spaceId: string): SchoolHoliday[] {
  return JSON.parse(ask<string>({ q: "holidaysBySpace", spaceId: jsonOrNull(spaceId) }));
}

/**
 * Aufgabe 218c: Voll-Ersetzung der Ferien/Schließtage EINES Hauses beim Empfang
 * eines Space-Vollsyncs (Kern) — ohne sie zeigte `buildDayPlan` an echten
 * Ferientagen fälschlich den normalen Stundenplan.
 */
export function replaceHolidaysForSpace(
  spaceId: string,
  remote: SchoolHoliday[],
): void {
  act({ op: "replaceHolidays", spaceId: jsonOrNull(spaceId), remote: jsonOrNull(remote) });
}

export function getHolidayForDate(
  spaceId: string,
  date: string,
): SchoolHoliday | undefined {
  return valueOf(ask<string | null>({ q: "holidayForDate", spaceId: jsonOrNull(spaceId), date: jsonOrNull(date) }));
}

// ── Schedule Summary ──

/**
 * Aufgabe 219b: which care blocks count as "active" for a child config (the
 * core's rule; the parent list badge and `buildDayPlan` both read it):
 * OGS/Hort need both start and end, the bus counts with arrival or departure.
 */
export function getScheduleSummary(config: ChildScheduleConfig): {
  ogs: boolean;
  hort: boolean;
  bus: boolean;
} {
  return JSON.parse(ask<string>({ q: "summary", config: jsonOrNull(config) }));
}

// ── Day Plan Aggregation ──

/**
 * A child's sorted day plan on a date (the core): the lessons of the
 * weekday, a break in every gap between two lessons, the bus and the care
 * blocks of the child's config; empty on a holiday. The weekday is the
 * device's calendar's (`getDay`); the weekend has no lessons.
 */
export function buildDayPlan(
  childId: string,
  date: string,
  spaceId: string,
): DayPlanEntry[] {
  const jsDay = new Date(date + "T00:00:00").getDay(); // 0=Sun, 1=Mon … 6=Sat
  const day = jsDay === 0 || jsDay === 6
    ? {}
    : Number.isFinite(jsDay) ? { weekday: JSON.stringify(jsDay) } : { never: true };
  try {
    return JSON.parse(circleAsk<string>("school", {
      q: "dayPlan", childId: jsonOrNull(childId), date: jsonOrNull(date), spaceId: jsonOrNull(spaceId), ...day,
    }));
  } catch (err) {
    throw typeErrorOf(err);
  }
}
