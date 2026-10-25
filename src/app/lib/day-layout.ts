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
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import { DAY_COLLAPSE_LEGACY_KEY } from "@/app/lib/day-preferences";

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

function defaultLayout(): DayLayout {
  // Who had „Sachen standardmäßig zugeklappt" set before keeps it — once,
  // as the starting state of every card (the setting itself is gone).
  const legacyClosed = readLocal(DAY_COLLAPSE_LEGACY_KEY) === "collapsed";
  const base: DayCardState = legacyClosed ? "closed" : "open";
  return {
    order: [...DAY_CARD_KEYS],
    cards: { events: base, meals: base, fromSpaces: base, children: base, tasks: base, lists: "closed" },
    weekPlan: true,
    birthdays: { show: true, reminders: [{ count: 1, unit: "weeks" }, { count: 1, unit: "days" }] },
    // On: what Alltag did before the option existed (suggestions, ingredients onto the list).
    cooking: { use: true, suggest: true, shop: true },
    // All on, in the order the page always had (3694).
    taskForm: defaultTaskForm(),
  };
}

function defaultTaskForm(): TaskFormLayout {
  const shown = {} as Record<TaskFormCardKey, boolean>;
  for (const k of TASK_FORM_CARD_KEYS) shown[k] = true;
  return { order: [...TASK_FORM_CARD_KEYS], shown };
}

function isTaskFormKey(v: unknown): v is TaskFormCardKey {
  return typeof v === "string" && (TASK_FORM_CARD_KEYS as readonly string[]).includes(v);
}

function cleanTaskForm(v: unknown): TaskFormLayout {
  const base = defaultTaskForm();
  if (!v || typeof v !== "object") return base;
  const f = v as Partial<TaskFormLayout>;
  const order: TaskFormCardKey[] = [];
  for (const k of Array.isArray(f.order) ? f.order : []) {
    if (isTaskFormKey(k) && !order.includes(k)) order.push(k);
  }
  for (const k of TASK_FORM_CARD_KEYS) if (!order.includes(k)) order.push(k);
  const shown = { ...base.shown };
  if (f.shown && typeof f.shown === "object") {
    for (const k of TASK_FORM_CARD_KEYS) {
      const on = (f.shown as Record<string, unknown>)[k];
      if (typeof on === "boolean") shown[k] = on;
    }
  }
  return { order, shown };
}

function isCardKey(v: unknown): v is DayCardKey {
  return typeof v === "string" && (DAY_CARD_KEYS as readonly string[]).includes(v);
}

function cleanRule(v: unknown): BirthdayReminderRule | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Partial<BirthdayReminderRule>;
  const count = typeof r.count === "number" && Number.isFinite(r.count) ? Math.round(r.count) : NaN;
  if (!(count >= 1 && count <= 99)) return null;
  if (!(BIRTHDAY_REMINDER_UNITS as readonly string[]).includes(r.unit as string)) return null;
  return { count, unit: r.unit as BirthdayReminderUnit };
}

function cleanCooking(v: unknown, base: DayCooking): DayCooking {
  if (!v || typeof v !== "object") return base;
  const c = v as Partial<DayCooking>;
  return {
    use: typeof c.use === "boolean" ? c.use : base.use,
    suggest: typeof c.suggest === "boolean" ? c.suggest : base.suggest,
    shop: typeof c.shop === "boolean" ? c.shop : base.shop,
  };
}

/** Do planned recipes put their ingredients onto the shopping list right now? */
export function cookingShopsIngredients(layout: DayLayout = loadDayLayout()): boolean {
  return layout.cooking.use && layout.cooking.shop;
}

/** A stored or received value made whole: unknown keys dropped, missing ones filled. */
export function normalizeDayLayout(raw: unknown): DayLayout {
  const base = defaultLayout();
  if (!raw || typeof raw !== "object") return base;
  const v = raw as Partial<DayLayout>;
  const order: DayCardKey[] = [];
  for (const k of Array.isArray(v.order) ? v.order : []) {
    if (isCardKey(k) && !order.includes(k)) order.push(k);
  }
  // A card a newer version added lands at its default place's end.
  for (const k of DAY_CARD_KEYS) if (!order.includes(k)) order.push(k);
  const cards = { ...base.cards };
  if (v.cards && typeof v.cards === "object") {
    for (const k of DAY_CARD_KEYS) {
      const s = (v.cards as Record<string, unknown>)[k];
      if (s === "off" || s === "closed" || s === "open") cards[k] = s;
    }
  }
  const bd = v.birthdays && typeof v.birthdays === "object" ? v.birthdays : null;
  const reminders = Array.isArray(bd?.reminders)
    ? bd.reminders.map(cleanRule).filter((r): r is BirthdayReminderRule => r !== null).slice(0, BIRTHDAY_REMINDER_MAX)
    : base.birthdays.reminders;
  return {
    order,
    cards,
    weekPlan: typeof v.weekPlan === "boolean" ? v.weekPlan : base.weekPlan,
    birthdays: {
      show: typeof bd?.show === "boolean" ? bd.show : base.birthdays.show,
      reminders,
    },
    ...(typeof v.shoppingList === "boolean" ? { shoppingList: v.shoppingList } : {}),
    cooking: cleanCooking(v.cooking, base.cooking),
    taskForm: cleanTaskForm(v.taskForm),
  };
}

export function loadDayLayout(): DayLayout {
  try {
    return normalizeDayLayout(JSON.parse(readLocal(DAY_LAYOUT_KEY) ?? "null"));
  } catch {
    return defaultLayout();
  }
}

function writeLayout(next: DayLayout): boolean {
  const ok = writeLocal(DAY_LAYOUT_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DAY_LAYOUT_EVENT));
  return ok;
}

/** Change the layout; the change is computed from the stored state, never a stale copy. */
export function updateDayLayout(change: (current: DayLayout) => DayLayout): DayLayout {
  const next = normalizeDayLayout(change(loadDayLayout()));
  writeLayout(next);
  return next;
}

export function setDayCardState(key: DayCardKey, state: DayCardState): DayLayout {
  return updateDayLayout((l) => ({ ...l, cards: { ...l.cards, [key]: state } }));
}

export function moveDayCard(from: number, to: number): DayLayout {
  return updateDayLayout((l) => {
    const order = [...l.order];
    const [moved] = order.splice(from, 1);
    if (!moved) return l;
    order.splice(Math.max(0, Math.min(order.length, to)), 0, moved);
    return { ...l, order };
  });
}

/**
 * The cards the page „Neue Aufgabe" shows, in order (3694): creating follows
 * the person's choice, editing always shows every card in the page's order.
 */
export function taskFormCardOrder(layout: DayLayout, editing: boolean): TaskFormCardKey[] {
  if (editing) return [...TASK_FORM_CARD_KEYS];
  return layout.taskForm.order.filter((k) => layout.taskForm.shown[k]);
}

export function setTaskFormCardShown(key: TaskFormCardKey, shown: boolean): DayLayout {
  return updateDayLayout((l) => ({ ...l, taskForm: { ...l.taskForm, shown: { ...l.taskForm.shown, [key]: shown } } }));
}

export function moveTaskFormCard(from: number, to: number): DayLayout {
  return updateDayLayout((l) => {
    const order = [...l.taskForm.order];
    const [moved] = order.splice(from, 1);
    if (!moved) return l;
    order.splice(Math.max(0, Math.min(order.length, to)), 0, moved);
    return { ...l, taskForm: { ...l.taskForm, order } };
  });
}

let daySyncWired = false;
/** Registration at the shared data distributor (own devices, no server). */
export function initDayLayoutSync(): void {
  if (daySyncWired) return;
  daySyncWired = true;
  registerSyncedValue({
    pot: defineValuePot("setting_day_layout"),
    read: () => loadDayLayout(),
    apply: (value) => writeLayout(normalizeDayLayout(value)),
    changeEvents: [DAY_LAYOUT_EVENT],
  });
}
