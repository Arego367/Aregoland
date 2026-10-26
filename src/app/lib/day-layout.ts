/**
 * Settings → Alltag (5.71): what the Alltag view shows and how.
 *
 *  - `cards`     — every card of the Alltag view: its place in the order and
 *                  whether it is off, closed or open when the view comes up.
 *  - `weekPlan`  — whether „Neue Woche – kurz planen?" offers itself once a week.
 *  - `birthdays` — whether birthdays show at all, and the reminders that hold
 *                  for every birthday („Erinnere mich 1 Woche vorher").
 *  - `shoppingList` — whether the shopping list stands under „Listen" (3300b:
 *                  it is a kind of list now). `undefined` = as soon as it has
 *                  something on it or is shared.
 *  - `taskForm`  — which cards the page „Neue Aufgabe" shows and in which order
 *                  (3694). Only creating follows it; editing shows every card.
 *
 * One value that belongs to the person, so it travels between their own
 * devices through one value pot (`setting_day_layout`) — not per device.
 *
 * 3897a: the defaults (with the old collapse key), the normaliser over any
 * stored or received value, the writers and the task form's cards run in the
 * core (card 5, `core/src/cards/day/layout.rs`); the functions here are
 * adapters. The types, the key lists, the change callback of
 * `updateDayLayout`, the event and the sync registration stay here; the sync
 * registers once the cards module stands (`BackgroundPiece.tsx`).
 */

import { localKey } from "@/app/lib/local-store";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import { DAY_COLLAPSE_LEGACY_KEY } from "@/app/lib/day-preferences";
import { actDay, askDay } from "@/app/lib/day-core";

export type DayCardKey = "events" | "meals" | "fromSpaces" | "children" | "tasks" | "lists";
export type DayCardState = "off" | "closed" | "open";
export type BirthdayReminderUnit = "days" | "weeks" | "months";
/** The cards of the page „Neue Aufgabe" under the title (3694). */
export type TaskFormCardKey =
  | "dueDate" | "priority" | "timeBlock" | "list" | "description"
  | "color" | "reminder" | "recurrence" | "waitsOn" | "invite";

export interface TaskFormLayout {
  /** Every card key once, in display order. */
  order: TaskFormCardKey[];
  /** Whether the card stands on the page when a task is created. */
  shown: Record<TaskFormCardKey, boolean>;
}

export interface BirthdayReminderRule {
  /** How many units before the birthday, 1..99. */
  count: number;
  unit: BirthdayReminderUnit;
}

export interface DayLayout {
  /** Every card key once, in display order. */
  order: DayCardKey[];
  cards: Record<DayCardKey, DayCardState>;
  weekPlan: boolean;
  birthdays: {
    show: boolean;
    reminders: BirthdayReminderRule[];
  };
  shoppingList?: boolean;
  /** Einstellungen › Alltag › Kochen (0.1.106). */
  cooking: DayCooking;
  /** Einstellungen › Alltag › Neue Aufgabe (3694). */
  taskForm: TaskFormLayout;
}

/**
 * Alltag uses Kochen only as an option. `use` off: the Essen card is Alltag's
 * own meal list, nothing is suggested and nothing projected onto the shopping
 * list. The two below only work while `use` is on.
 */
export interface DayCooking {
  use: boolean;
  /** Recipe names offered while typing in the Essen card. */
  suggest: boolean;
  /** Ingredients of planned recipes go onto the shopping list (minus what is „da" in Vorräte). */
  shop: boolean;
}

export const DAY_CARD_KEYS: readonly DayCardKey[] = ["events", "meals", "fromSpaces", "children", "tasks", "lists"];
export const TASK_FORM_CARD_KEYS: readonly TaskFormCardKey[] = [
  "dueDate", "priority", "timeBlock", "list", "description",
  "color", "reminder", "recurrence", "waitsOn", "invite",
];
export const BIRTHDAY_REMINDER_UNITS: readonly BirthdayReminderUnit[] = ["days", "weeks", "months"];
/** More reminders than this make no sense for one day a year. */
export const BIRTHDAY_REMINDER_MAX = 5;

export const DAY_LAYOUT_KEY = localKey("aregoland_day_layout", { travels: "pot", pot: "setting_day_layout" });
export const DAY_LAYOUT_EVENT = "aregoland-day-layout-changed";

// Declared for the door list (card 0.78); the core names both keys itself.
void DAY_COLLAPSE_LEGACY_KEY;

/** Do planned recipes put their ingredients onto the shopping list right now? */
export function cookingShopsIngredients(layout?: DayLayout): boolean {
  return askDay<boolean>("layout", "cookingShops", { layout });
}

/** A stored or received value made whole: unknown keys dropped, missing ones filled. */
export function normalizeDayLayout(raw: unknown): DayLayout {
  return askDay<DayLayout>("layout", "normalize", { raw });
}

export function loadDayLayout(): DayLayout {
  return askDay<DayLayout>("layout", "load", {});
}

/** Normalised and stored; `ok` when the store took it. */
function writeLayout(value: unknown): { layout: DayLayout; ok: boolean } {
  const done = actDay<{ layout: DayLayout; ok: boolean }>("layout", "save", { value });
  notify();
  return done;
}

function notify(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DAY_LAYOUT_EVENT));
}

/** Change the layout; the change is computed from the stored state, never a stale copy. */
export function updateDayLayout(change: (current: DayLayout) => DayLayout): DayLayout {
  return writeLayout(change(loadDayLayout())).layout;
}

function written(q: string, args: Record<string, unknown>): DayLayout {
  const next = actDay<DayLayout>("layout", q, args);
  notify();
  return next;
}

export function setDayCardState(key: DayCardKey, state: DayCardState): DayLayout {
  return written("setCard", { key, state });
}

export function moveDayCard(from: number, to: number): DayLayout {
  return written("moveCard", { from, to });
}

/**
 * The cards the page „Neue Aufgabe" shows, in order (3694): creating follows
 * the person's choice, editing always shows every card in the page's order.
 */
export function taskFormCardOrder(layout: DayLayout, editing: boolean): TaskFormCardKey[] {
  return askDay<TaskFormCardKey[]>("layout", "cardOrder", { layout, editing });
}

export function setTaskFormCardShown(key: TaskFormCardKey, shown: boolean): DayLayout {
  return written("setTaskFormShown", { key, shown });
}

export function moveTaskFormCard(from: number, to: number): DayLayout {
  return written("moveTaskForm", { from, to });
}

let daySyncWired = false;
/** Registration at the shared data distributor (own devices, no server). */
export function initDayLayoutSync(): void {
  if (daySyncWired) return;
  daySyncWired = true;
  registerSyncedValue({
    pot: defineValuePot("setting_day_layout"),
    read: () => loadDayLayout(),
    apply: (value) => writeLayout(value).ok,
    changeEvents: [DAY_LAYOUT_EVENT],
  });
}
