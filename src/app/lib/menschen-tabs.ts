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
import { knownContactCategoryIds } from "@/app/lib/contact-categories";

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

export const TABS_KEY = localKey("aregoland_menschen_tabs", {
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

/** The id an own tab gets (`listOrder` `newTab`: `user-<time>-<random>`). */
const OWN_TAB_ID_PREFIX = "user-";

/** 6416d: an id an own tab carries (also one of another device). */
export function isOwnTabId(id: string): boolean {
  return id.startsWith(OWN_TAB_ID_PREFIX);
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** 6084: the own tabs a contact can be sorted into — every tab but „Aktivität", in the order of Einstellungen › Menschen. */
export function loadOwnTabs(): MenschenTab[] {
  return loadTabs().filter((tab) => !tab.isDefault && tab.id !== DEFAULT_TAB_ID);
}

/**
 * 6084: the name a contact's category shows under. An own tab's id shows by
 * the tab's label. The tabs stay on their device while the sorting travels to
 * the own devices, so a tab id can arrive here whose tab does not exist on
 * this device: it shows nowhere (null), never as a raw id. A circle name
 * („friends", „family") shows translated, as before.
 */
export function categoryLabel(id: string, tabs: readonly MenschenTab[], t: Translate): string | null {
  const tab = tabs.find((x) => x.id === id);
  if (tab) return tab.label.trim() || null;
  if (id.startsWith(OWN_TAB_ID_PREFIX) || id === DEFAULT_TAB_ID) return null;
  return t(`menschen.categories.${id}`, { defaultValue: id });
}

/**
 * 6084: what a „who sees it" choice offers — the categories contacts carry,
 * the own tabs (each by its label), and `keep` (a choice already made). An id
 * without a name here is left out (see {@link categoryLabel}).
 */
export function categoryChoices(keep: readonly string[], t: Translate): { id: string; label: string }[] {
  const tabs = loadOwnTabs();
  return knownContactCategoryIds([...keep, ...tabs.map((tab) => tab.id)])
    .map((id) => ({ id, label: categoryLabel(id, tabs, t) }))
    .filter((c): c is { id: string; label: string } => c.label !== null);
}

/**
 * 6084 (Aras Q1481, Q1480 = 0): the filter the Menschen list applies for a
 * tab. An own tab somebody is sorted into shows only the persons sorted into
 * it — no houses; a row that waits for my answer still shows (the core's rule
 * in {@link entryMatchesFilter}). An own tab nobody is sorted into keeps its
 * own filter (everyone, as before); „Aktivität" always shows everyone.
 */
export function tabRowFilter(tab: MenschenTab, entries: readonly MenschenEntry[]): MenschenTabFilter {
  if (tab.isDefault || tab.id === DEFAULT_TAB_ID) return tab.filter;
  const sortedIn = entries.some((e) => e.kind === "person" && (e.categories ?? []).includes(tab.id));
  return sortedIn ? { kinds: ["person"], categories: [tab.id], roomIds: [] } : tab.filter;
}
