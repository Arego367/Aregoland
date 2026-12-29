/**
 * Where a person sees tasks of their groups and houses (card 0.1.119, 4698).
 *
 * Three kinds of task: own (made in Alltag, no group, no house), group task
 * (`Task.groupId`) and house task (`RoomTask`). Group and house tasks stand
 * in their group / house only; they reach the person's Alltag by the stage
 * set here, per group and per house: „Keine" (default) · „Nur meine" · „Alle".
 *
 * Beside the stage, per group: how many tasks the group's card shows at once
 * (2 · 3 · 4 · 5, default 3 — the list is that high, the rest scrolls inside;
 * the card shows open ones only, 4871 — an old `showDone` is dropped on read).
 * And once for Alltag: how many the card „Aufgaben" shows at once.
 *
 * 4699 (card 0.1.121): the same two values per group for its appointments
 * („Sichtbare Termine in der Gruppe", „Im Alltag anzeigen"), beside the
 * task's — `eventGroups`, in the same pot. Their stage defaults to „Nur meine"
 * (Aras 5004c), not „Keine"; a stage the person chose stays.
 *
 * 5310 (Fassung 4): per group the filter of the part „Kommend" on the
 * group-tasks page — Zeitraum (Alles · 1 Woche · 2 Wochen · 1 Monat), Für wen
 * (Alle · Nur meine) and „Sichtbare Aufgaben" (any whole number ≥ 1, default
 * 3, or „Alle" = no cap) — in the same group place.
 *
 * All of it is the person's view, not the group's: it travels between their
 * own devices through one value pot (`setting_task_places`), never to members.
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { actDay, askDay } from "@/app/lib/day-core";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";

export type AlltagStage = "none" | "mine" | "all";
/** „Aufgaben auf einmal" — the choices and the default. */
export const TASKS_AT_ONCE: readonly number[] = [2, 3, 4, 5];
export const TASKS_AT_ONCE_DEFAULT = 3;
/** 5004: a group's appointments stand in Alltag „Nur meine" until the person picks otherwise. */
export const EVENT_STAGE_DEFAULT: AlltagStage = "mine";

/** 5310: the time span of „Kommend", counted from today. */
export type ComingRange = "all" | "w1" | "w2" | "m1";
export const COMING_RANGES: readonly ComingRange[] = ["all", "w1", "w2", "m1"];
/** Days a span reaches from today; „Alles" has no end. */
export const COMING_RANGE_DAYS: Record<ComingRange, number | undefined> = { all: undefined, w1: 7, w2: 14, m1: 30 };
/** 5310: whose tasks „Kommend" shows. */
export type ComingWho = "all" | "mine";
/** 5310: „Sichtbare Aufgaben" — a whole number ≥ 1, or „Alle" (no cap). */
export type ComingAtOnce = number | "all";
export const COMING_AT_ONCE_MAX = 999;

export interface GroupTaskPlace {
  stage?: AlltagStage;
  atOnce?: number;
  /** 5310: filter of „Kommend" (tasks only). */
  comingRange?: ComingRange;
  comingWho?: ComingWho;
  comingAtOnce?: ComingAtOnce;
}

export interface TaskPlaces {
  groups: Record<string, GroupTaskPlace>;
  houses: Record<string, { stage?: AlltagStage }>;
  /** 4699: a group's appointments — stage and „Sichtbare Termine in der Gruppe". */
  eventGroups: Record<string, GroupTaskPlace>;
  /** „Aufgaben auf einmal" of the Alltag card „Aufgaben". */
  alltagAtOnce?: number;
}

export const TASK_PLACES_KEY = localKey("aregoland_task_places", { travels: "pot", pot: "setting_task_places" });
export const TASK_PLACES_EVENT = "aregoland-task-places-changed";

const isStage = (v: unknown): v is AlltagStage => v === "none" || v === "mine" || v === "all";
const atOnceOf = (v: unknown): number | undefined => (typeof v === "number" && TASKS_AT_ONCE.includes(v) ? v : undefined);
const comingAtOnceOf = (v: unknown): ComingAtOnce | undefined =>
  v === "all" ? "all" : typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= COMING_AT_ONCE_MAX ? v : undefined;

function groupPlacesOf(raw: unknown): Record<string, GroupTaskPlace> {
  const out: Record<string, GroupTaskPlace> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const g = v as Record<string, unknown>;
    const place: GroupTaskPlace = {};
    if (isStage(g.stage)) place.stage = g.stage;
    const n = atOnceOf(g.atOnce);
    if (n !== undefined) place.atOnce = n;
    if (COMING_RANGES.includes(g.comingRange as ComingRange)) place.comingRange = g.comingRange as ComingRange;
    if (g.comingWho === "all" || g.comingWho === "mine") place.comingWho = g.comingWho;
    const c = comingAtOnceOf(g.comingAtOnce);
    if (c !== undefined) place.comingAtOnce = c;
    if (Object.keys(place).length) out[id] = place;
  }
  return out;
}

function normalize(raw: unknown): TaskPlaces {
  const out: TaskPlaces = { groups: {}, houses: {}, eventGroups: {} };
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  out.groups = groupPlacesOf(r.groups);
  out.eventGroups = groupPlacesOf(r.eventGroups);
  if (r.houses && typeof r.houses === "object") {
    for (const [id, v] of Object.entries(r.houses as Record<string, unknown>)) {
      const stage = v && typeof v === "object" ? (v as Record<string, unknown>).stage : undefined;
      if (isStage(stage)) out.houses[id] = { stage };
    }
  }
  const a = atOnceOf(r.alltagAtOnce);
  if (a !== undefined) out.alltagAtOnce = a;
  return out;
}

export function loadTaskPlaces(): TaskPlaces {
  const text = readLocal(TASK_PLACES_KEY);
  if (!text) return normalize(null);
  try {
    return normalize(JSON.parse(text));
  } catch {
    return normalize(null);
  }
}

function notify(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(TASK_PLACES_EVENT));
}

function store(value: TaskPlaces): boolean {
  const ok = writeLocal(TASK_PLACES_KEY, JSON.stringify(value));
  notify();
  return ok;
}

export function groupTaskPlace(groupId: string): { stage: AlltagStage; atOnce: number } {
  const g = loadTaskPlaces().groups[groupId] ?? {};
  return { stage: g.stage ?? "none", atOnce: g.atOnce ?? TASKS_AT_ONCE_DEFAULT };
}

export function setGroupTaskPlace(groupId: string, patch: GroupTaskPlace): boolean {
  const all = loadTaskPlaces();
  all.groups[groupId] = { ...(all.groups[groupId] ?? {}), ...patch };
  return store(all);
}

/** 5310: the filter of „Kommend" on a group's tasks page, defaults filled in. */
export interface ComingFilter {
  range: ComingRange;
  who: ComingWho;
  atOnce: ComingAtOnce;
}

export function comingFilterOf(place: GroupTaskPlace | undefined): ComingFilter {
  return { range: place?.comingRange ?? "all", who: place?.comingWho ?? "all", atOnce: place?.comingAtOnce ?? TASKS_AT_ONCE_DEFAULT };
}

/**
 * 5310: what the filter of „Kommend" lets through — by span from today
 * (a waiting one always stays) and by person. The order stays.
 */
export function filterComing<T extends { day?: string; waiting: boolean; mine: boolean }>(entries: T[], filter: ComingFilter, today: string): T[] {
  const days = COMING_RANGE_DAYS[filter.range];
  let last: string | undefined;
  if (days !== undefined) {
    const d = new Date(`${today}T00:00:00`);
    d.setDate(d.getDate() + days);
    last = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  return entries.filter((e) => (filter.who === "all" || e.mine) && (e.waiting || !last || !e.day || e.day <= last));
}

/** 5310: stores one part of the „Kommend" filter; a number outside 1–999 is not kept. */
export function setGroupComingFilter(groupId: string, patch: Partial<ComingFilter>): boolean {
  const next: GroupTaskPlace = {};
  if (patch.range && COMING_RANGES.includes(patch.range)) next.comingRange = patch.range;
  if (patch.who === "all" || patch.who === "mine") next.comingWho = patch.who;
  if (patch.atOnce !== undefined) {
    const c = comingAtOnceOf(patch.atOnce);
    if (c === undefined) return false;
    next.comingAtOnce = c;
  }
  return setGroupTaskPlace(groupId, next);
}

/** 4699: a group's appointment place — stage (default „Nur meine", 5004) and how many the card shows. */
export function groupEventPlace(groupId: string): { stage: AlltagStage; atOnce: number } {
  const g = loadTaskPlaces().eventGroups[groupId] ?? {};
  return { stage: g.stage ?? EVENT_STAGE_DEFAULT, atOnce: g.atOnce ?? TASKS_AT_ONCE_DEFAULT };
}

export function setGroupEventPlace(groupId: string, patch: GroupTaskPlace): boolean {
  const all = loadTaskPlaces();
  all.eventGroups[groupId] = { ...(all.eventGroups[groupId] ?? {}), ...patch };
  return store(all);
}

/**
 * 4699 (card 0.1.121 „Not mixed"): does an appointment stand in Alltag? One
 * without a group always does (as far as `inMyCalendar` says); a group's only
 * by the stage — „Nur meine" when I attend it, „Alle" every one of the group.
 */
export function eventShownInAlltag(
  ev: { groupId?: string; organizerAttending?: boolean; viewOnly?: boolean },
  places: TaskPlaces,
  currentGroup: (id: string) => string = (id) => id,
): boolean {
  // The rule is the core's (card 11 part `round`, `alltagShown`); here only
  // the person's stage for the group is looked up.
  // 5004: a group without a chosen stage reads as „Nur meine".
  const stage = ev.groupId ? (places.eventGroups[currentGroup(ev.groupId)]?.stage ?? EVENT_STAGE_DEFAULT) : undefined;
  return queryCard<boolean>(CoreCard.Circle, {
    round: {
      q: "alltagShown",
      grouped: !!ev.groupId,
      ...(stage ? { stage } : {}),
      attending: ev.organizerAttending !== false,
      viewOnly: ev.viewOnly === true,
    },
  });
}

export function houseTaskStage(spaceId: string): AlltagStage {
  return loadTaskPlaces().houses[spaceId]?.stage ?? "none";
}

export function setHouseTaskStage(spaceId: string, stage: AlltagStage): boolean {
  const all = loadTaskPlaces();
  all.houses[spaceId] = { stage };
  return store(all);
}

/** „Aufgaben auf einmal" and what stands to choose — the core's (card 5 `layout` `atOnce`, 4477ahg). */
export function alltagAtOnce(): { value: number; choices: number[] } {
  return askDay("layout", "atOnce", {});
}

export function alltagTasksAtOnce(): number {
  return alltagAtOnce().value;
}

export function setAlltagTasksAtOnce(n: number): boolean {
  const stored = actDay<TaskPlaces | null>("layout", "atOnce", { n });
  notify();
  return stored !== null;
}

let wired = false;
/** Registration at the shared data distributor (own devices, no server). */
export function initTaskPlacesSync(): void {
  if (wired) return;
  wired = true;
  registerSyncedValue({
    pot: defineValuePot("setting_task_places"),
    read: () => {
      const v = loadTaskPlaces();
      return Object.keys(v.groups).length || Object.keys(v.houses).length || Object.keys(v.eventGroups).length || v.alltagAtOnce !== undefined ? v : null;
    },
    apply: (value) => {
      const ok = writeLocal(TASK_PLACES_KEY, JSON.stringify(normalize(value)));
      notify();
      return ok;
    },
    changeEvents: [TASK_PLACES_EVENT],
  });
}
