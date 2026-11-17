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
 * All of it is the person's view, not the group's: it travels between their
 * own devices through one value pot (`setting_task_places`), never to members.
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";

export type AlltagStage = "none" | "mine" | "all";
export const ALLTAG_STAGES: readonly AlltagStage[] = ["none", "mine", "all"];
/** „Aufgaben auf einmal" — the choices and the default. */
export const TASKS_AT_ONCE: readonly number[] = [2, 3, 4, 5];
export const TASKS_AT_ONCE_DEFAULT = 3;
/** 5004: a group's appointments stand in Alltag „Nur meine" until the person picks otherwise. */
export const EVENT_STAGE_DEFAULT: AlltagStage = "mine";

export interface GroupTaskPlace {
  stage?: AlltagStage;
  atOnce?: number;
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

export function groupTaskPlace(groupId: string): Required<GroupTaskPlace> {
  const g = loadTaskPlaces().groups[groupId] ?? {};
  return { stage: g.stage ?? "none", atOnce: g.atOnce ?? TASKS_AT_ONCE_DEFAULT };
}

export function setGroupTaskPlace(groupId: string, patch: GroupTaskPlace): boolean {
  const all = loadTaskPlaces();
  all.groups[groupId] = { ...(all.groups[groupId] ?? {}), ...patch };
  return store(all);
}

/** 4699: a group's appointment place — stage (default „Nur meine", 5004) and how many the card shows. */
export function groupEventPlace(groupId: string): Required<GroupTaskPlace> {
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

export function alltagTasksAtOnce(): number {
  return loadTaskPlaces().alltagAtOnce ?? TASKS_AT_ONCE_DEFAULT;
}

export function setAlltagTasksAtOnce(n: number): boolean {
  const all = loadTaskPlaces();
  all.alltagAtOnce = atOnceOf(n) ?? TASKS_AT_ONCE_DEFAULT;
  return store(all);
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
