/**
 * Where a person sees tasks of their groups and houses (card 0.1.119, 4698).
 *
 * Three kinds of task: own (made in Alltag, no group, no house), group task
 * (`Task.groupId`) and house task (`RoomTask`). Group and house tasks stand
 * in their group / house only; they reach the person's Alltag by the stage
 * set here, per group and per house: „Keine" (default) · „Nur meine" · „Alle".
 *
 * Beside the stage, per group: how many tasks the group's card shows at once
 * (2 · 3 · 4 · 5, default 3 — the list is that high, the rest scrolls inside)
 * and whether done ones stand on the card. And once for Alltag: how many the
 * card „Aufgaben" shows at once.
 *
 * All of it is the person's view, not the group's: it travels between their
 * own devices through one value pot (`setting_task_places`), never to members.
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";

export type AlltagStage = "none" | "mine" | "all";
export const ALLTAG_STAGES: readonly AlltagStage[] = ["none", "mine", "all"];
/** „Aufgaben auf einmal" — the choices and the default. */
export const TASKS_AT_ONCE: readonly number[] = [2, 3, 4, 5];
export const TASKS_AT_ONCE_DEFAULT = 3;

export interface GroupTaskPlace {
  stage?: AlltagStage;
  atOnce?: number;
  showDone?: boolean;
}

export interface TaskPlaces {
  groups: Record<string, GroupTaskPlace>;
  houses: Record<string, { stage?: AlltagStage }>;
  /** „Aufgaben auf einmal" of the Alltag card „Aufgaben". */
  alltagAtOnce?: number;
}

export const TASK_PLACES_KEY = localKey("aregoland_task_places", { travels: "pot", pot: "setting_task_places" });
export const TASK_PLACES_EVENT = "aregoland-task-places-changed";

const isStage = (v: unknown): v is AlltagStage => v === "none" || v === "mine" || v === "all";
const atOnceOf = (v: unknown): number | undefined => (typeof v === "number" && TASKS_AT_ONCE.includes(v) ? v : undefined);

function normalize(raw: unknown): TaskPlaces {
  const out: TaskPlaces = { groups: {}, houses: {} };
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  if (r.groups && typeof r.groups === "object") {
    for (const [id, v] of Object.entries(r.groups as Record<string, unknown>)) {
      if (!v || typeof v !== "object") continue;
      const g = v as Record<string, unknown>;
      const place: GroupTaskPlace = {};
      if (isStage(g.stage)) place.stage = g.stage;
      const n = atOnceOf(g.atOnce);
      if (n !== undefined) place.atOnce = n;
      if (typeof g.showDone === "boolean") place.showDone = g.showDone;
      if (Object.keys(place).length) out.groups[id] = place;
    }
  }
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
  return { stage: g.stage ?? "none", atOnce: g.atOnce ?? TASKS_AT_ONCE_DEFAULT, showDone: g.showDone ?? false };
}

export function setGroupTaskPlace(groupId: string, patch: GroupTaskPlace): boolean {
  const all = loadTaskPlaces();
  all.groups[groupId] = { ...(all.groups[groupId] ?? {}), ...patch };
  return store(all);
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
      return Object.keys(v.groups).length || Object.keys(v.houses).length || v.alltagAtOnce !== undefined ? v : null;
    },
    apply: (value) => {
      const ok = writeLocal(TASK_PLACES_KEY, JSON.stringify(normalize(value)));
      notify();
      return ok;
    },
    changeEvents: [TASK_PLACES_EVENT],
  });
}
