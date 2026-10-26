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

export function newUserTab(label: string): MenschenTab {
  return {
    id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label,
    isDefault: false,
    filter: emptyFilter(),
    sortMode: "activity",
  };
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

/** Sortier-Modus anwenden. */
export function sortByMode(entries: MenschenEntry[], mode: MenschenSortMode): MenschenEntry[] {
  const list = [...entries];
  switch (mode) {
    case "activity":
      return list.sort((a, b) => {
        const aPrio = a.missedCallCount > 0 || a.unreadCount > 0 ? 1 : 0;
        const bPrio = b.missedCallCount > 0 || b.unreadCount > 0 ? 1 : 0;
        if (aPrio !== bPrio) return bPrio - aPrio;
        const aTs = a.lastActivity?.timestamp ?? 0;
        const bTs = b.lastActivity?.timestamp ?? 0;
        if (aTs !== bTs) return bTs - aTs;
        return a.name.localeCompare(b.name);
      });
    case "calls":
      return list.sort((a, b) => {
        // Einträge ohne Anrufe nach unten
        if (a.lastCallAt === 0 && b.lastCallAt === 0) return a.name.localeCompare(b.name);
        if (a.lastCallAt === 0) return 1;
        if (b.lastCallAt === 0) return -1;
        return b.lastCallAt - a.lastCallAt;
      });
    case "az":
      return list.sort((a, b) => a.name.localeCompare(b.name));
    case "za":
      return list.sort((a, b) => b.name.localeCompare(a.name));
  }
}
