/**
 * „An diesem Tag" — the look back in „Alle Momente" (1490bh, card 0.1.105, Q216).
 *
 * The pictures of earlier years on today's date, as one large card on top of
 * the period list. On by default, never a notification (memories have hurt
 * people — the card is seen only by whoever opens the moments). A picture or
 * a whole day can be set to „nie mehr zeigen"; the list of those, the switch
 * and „Zeigen" live on Einstellungen › Kreis.
 *
 * Both values are a view of this device, like the tile size of the window:
 * nothing leaves it, and the moments themselves are never touched — a hidden
 * picture stays everywhere else, only this look back leaves it out.
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { momentHasMedia, isMomentRemoved, type Moment } from "@/app/lib/moments";

const ON_KEY = localKey("aregoland_moments_on_this_day", {
  stays: "device",
  why: "Ob „An diesem Tag“ oben in „Alle Momente“ steht, ist eine Ansicht dieses Geräts.",
});

const HIDDEN_KEY = localKey("aregoland_moments_on_this_day_hidden", {
  stays: "device",
  why: "Welche Bilder und Tage der Rückblick „An diesem Tag“ nie mehr zeigt, ist eine Ansicht dieses Geräts.",
});

/** Fired when the switch or the list changes — the window and the settings page read again. */
export const ON_THIS_DAY_EVENT = "aregoland-moments-on-this-day-changed";

/**
 * One entry of the never-show list: a single picture (`moment`, by the
 * moment's id) or a whole day of one year (`day`, `YYYY-MM-DD`). `year` names
 * the entry on the settings page.
 */
export type OnThisDayHidden =
  | { kind: "moment"; id: string; year: number }
  | { kind: "day"; date: string };

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(ON_THIS_DAY_EVENT)); } catch { /* noop */ }
}

/** On unless switched off (Q216: default on). */
export function loadOnThisDayOn(): boolean {
  return readLocal(ON_KEY) !== "0";
}

/** `false`: the device did not take it — the caller says so. */
export function saveOnThisDayOn(on: boolean): boolean {
  const ok = writeLocal(ON_KEY, on ? "1" : "0");
  if (ok) notify();
  return ok;
}

export function loadOnThisDayHidden(): OnThisDayHidden[] {
  try {
    const raw = JSON.parse(readLocal(HIDDEN_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((h): h is OnThisDayHidden =>
      (h?.kind === "moment" && typeof h.id === "string" && typeof h.year === "number")
      || (h?.kind === "day" && typeof h.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(h.date)));
  } catch {
    return [];
  }
}

function sameEntry(a: OnThisDayHidden, b: OnThisDayHidden): boolean {
  return a.kind === "moment" ? b.kind === "moment" && a.id === b.id : b.kind === "day" && a.date === b.date;
}

/** „nie mehr zeigen". `false`: the device did not take it. */
export function hideOnThisDay(entry: OnThisDayHidden): boolean {
  const list = loadOnThisDayHidden();
  if (list.some((h) => sameEntry(h, entry))) return true;
  const ok = writeLocal(HIDDEN_KEY, JSON.stringify([...list, entry]));
  if (ok) notify();
  return ok;
}

/** „Zeigen" on the settings page: the entry comes back into the look back. */
export function showOnThisDayAgain(entry: OnThisDayHidden): boolean {
  const ok = writeLocal(HIDDEN_KEY, JSON.stringify(loadOnThisDayHidden().filter((h) => !sameEntry(h, entry))));
  if (ok) notify();
  return ok;
}

/** `YYYY-MM-DD` of a date in local time. */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export interface OnThisDayYear {
  year: number;
  /** `YYYY-MM-DD` — the key of „Tag nie mehr zeigen". */
  date: string;
  /** Newest first within the day. */
  moments: Moment[];
}

/**
 * The pictures (photo or video) of earlier years on `today`'s month and day,
 * newest year first, without what the never-show list holds. Removed moments
 * and moments without a picture are not memories here. Pure, so it is proven
 * alone; the window passes warm and cold moments together.
 */
export function momentsOnThisDay(all: readonly Moment[], today: Date, hidden: readonly OnThisDayHidden[]): OnThisDayYear[] {
  const md = localDate(today).slice(5);
  const thisYear = today.getFullYear();
  const hiddenIds = new Set(hidden.flatMap((h) => (h.kind === "moment" ? [h.id] : [])));
  const hiddenDays = new Set(hidden.flatMap((h) => (h.kind === "day" ? [h.date] : [])));
  const byYear = new Map<number, OnThisDayYear>();
  const seen = new Set<string>();
  for (const m of all) {
    if (!m?.id || seen.has(m.id)) continue;
    seen.add(m.id);
    const at = new Date(m.createdAt);
    if (Number.isNaN(at.getTime())) continue;
    const date = localDate(at);
    if (date.slice(5) !== md || at.getFullYear() >= thisYear) continue;
    if (isMomentRemoved(m) || !(momentHasMedia(m) || m.mediaWaiting)) continue;
    if (hiddenIds.has(m.id) || hiddenDays.has(date)) continue;
    const year = at.getFullYear();
    let entry = byYear.get(year);
    if (!entry) { entry = { year, date, moments: [] }; byYear.set(year, entry); }
    entry.moments.push(m);
  }
  const years = [...byYear.values()].sort((a, b) => b.year - a.year);
  for (const y of years) y.moments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return years;
}
