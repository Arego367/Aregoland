/** Reiter-System für Menschen-Liste — Filter + Sortier-Modus pro Reiter, mit localStorage-Persistenz.
 *
 * 3882x: the tab store and the filter run in the core (card 4,
 * `core/src/cards/people/menschen.rs`). Here: a new tab's id (time and the
 * platform's random) and the sorting (`localeCompare` is the platform's
 * collation, the same reason the date words stay, `message-when.ts`).
 */

import type { MenschenEntry, MenschenKind } from "@/app/lib/menschen";
import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";

export type MenschenSortMode = "activity" | "calls" | "az" | "za";

export interface MenschenTabFilter {
  /** Eintrags-Typen die im Reiter sichtbar sind. Leer = alle. */
  kinds: MenschenKind[];
  /** Kontakt-Kategorien-Filter (greift nur auf Person-Einträge). Leer = keine Einschränkung. */
  categories: string[];
  /** Spezifische Räume (Space-IDs). Leer = keine Einschränkung. */
  roomIds: string[];
}

export interface MenschenTab {
  id: string;
  /** Name des Reiters (leer beim Default — Anzeige nutzt i18n). */
  label: string;
  /** Default-Reiter „Aktivität" — fest, nicht löschbar. */
  isDefault: boolean;
  filter: MenschenTabFilter;
  sortMode: MenschenSortMode;
}

export const DEFAULT_TAB_ID = "default-activity";

const TABS_KEY = localKey("aregoland_menschen_tabs", {
  stays: "unserved",
  why: "Selbst angelegte Menschen-Reiter sind eine Einstellung des Menschen, kein Topf trägt sie.",
});
const ACTIVE_TAB_KEY = localKey("aregoland_menschen_active_tab", {
  stays: "device",
  why: "Welcher Reiter auf DIESEM Gerät gerade offen ist.",
});

// Declared here for the door list (card 0.78); the core names the keys itself.
void TABS_KEY;
void ACTIVE_TAB_KEY;

export function emptyFilter(): MenschenTabFilter {
  return { kinds: [], categories: [], roomIds: [] };
}

/**
 * The fixed tab first, then the own tabs in stored order; an old tab's shape
 * is repaired on reading (2943: a kind that no longer exists falls away, so a
 * tab saved with "group" still matches rows) — the core's.
 */
export function loadTabs(): MenschenTab[] {
  return JSON.parse(peopleAsk<string>("menschen", { q: "tabs" })) as MenschenTab[];
}

/**
 * 2943 (K LOW 10): says whether the tabs really lie in the store. `false` =
 * the store refused them; they wait on the catch-up shelf (`readLocal` still
 * returns them this session) and the key shows up in `localWriteFailure`.
 */
export function saveTabs(tabs: MenschenTab[]): boolean {
  return peopleAct<boolean>("menschen", { op: "saveTabs", tabs: JSON.stringify(tabs) });
}

export function loadActiveTabId(): string {
  return peopleAsk<string>("menschen", { q: "active" });
}

/** 2943 (K LOW 10): result as {@link saveTabs}. */
export function saveActiveTabId(id: string): boolean {
  return peopleAct<boolean>("menschen", { op: "saveActive", id });
}

/** 4458ac: a new own tab's defaults are the core's (`listOrder`); the clock and the random draw are the platform's. */
export function newUserTab(label: string): MenschenTab {
  return JSON.parse(peopleAsk<string>("listOrder", { q: "newTab", label, now: Date.now(), rand: Math.random().toString(36).slice(2, 6) })) as MenschenTab;
}

/**
 * Filter anwenden: gibt true zurück wenn Eintrag im Reiter sichtbar ist.
 *
 * 2943: `liveRoomIds` = the rooms that exist right now (the room rows of the
 * list). A saved tab keeps the ids of rooms that were left or deleted since;
 * matched raw, a tab whose rooms are all gone hid EVERY room although the
 * editor shows "all rooms" for it. Only the ids that still exist count.
 */
export function entryMatchesFilter(entry: MenschenEntry, filter: MenschenTabFilter, liveRoomIds?: ReadonlySet<string>): boolean {
  // 2943 (Tile 4 audit K4): a row that waits for MY answer — incoming contact
  // request, contact recommendation, open share, a child's Bitte — shows in
  // every tab; the rule is the core's.
  return peopleAsk<boolean>("menschen", {
    q: "match", entry: JSON.stringify(entry), filter: JSON.stringify(filter),
    ...(liveRoomIds ? { live: JSON.stringify([...liveRoomIds]) } : {}),
  });
}

/**
 * Sortier-Modus anwenden. 4458ac: the orders are the core's (`listOrder`,
 * `sort`); the name's place comes from the platform's collation
 * (`localeCompare`), handed in as one rank per row — equal names share it.
 */
export function sortByMode(entries: MenschenEntry[], mode: MenschenSortMode): MenschenEntry[] {
  const list = [...entries];
  const byName = list.map((_, i) => i).sort((a, b) => list[a].name.localeCompare(list[b].name));
  const rank = new Array<number>(list.length);
  byName.forEach((at, n) => {
    rank[at] = n > 0 && list[byName[n - 1]].name.localeCompare(list[at].name) === 0 ? rank[byName[n - 1]] : n;
  });
  const order = peopleAsk<number[] | null>("listOrder", {
    q: "sort",
    mode,
    rows: list.map((e, i) => [e.missedCallCount ?? null, e.unreadCount ?? null, e.lastActivity?.timestamp ?? null, e.lastCallAt ?? null, rank[i]]),
  });
  return (order ? order.map((i) => list[i]) : undefined) as MenschenEntry[];
}
