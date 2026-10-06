/** Reiter-System für Menschen-Liste — Filter + Sortier-Modus pro Reiter, mit localStorage-Persistenz. */

import type { MenschenEntry, MenschenKind } from "@/app/lib/menschen";
import { writeLocal, readLocal, localKey } from "@/app/lib/local-store";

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

export function emptyFilter(): MenschenTabFilter {
  return { kinds: [], categories: [], roomIds: [] };
}

function defaultTab(): MenschenTab {
  return {
    id: DEFAULT_TAB_ID,
    label: "",
    isDefault: true,
    filter: emptyFilter(),
    sortMode: "activity",
  };
}

export function loadTabs(): MenschenTab[] {
  try {
    const raw = readLocal(TABS_KEY);
    if (!raw) return [defaultTab()];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [defaultTab()];
    const tabs = parsed
      .map((t) => migrateTab(t))
      .filter((t): t is MenschenTab => t !== null);
    if (!tabs.some((t) => t.isDefault && t.id === DEFAULT_TAB_ID)) {
      tabs.unshift(defaultTab());
    }
    // Default zuerst, danach User-Reiter in gespeicherter Reihenfolge
    const def = tabs.find((t) => t.id === DEFAULT_TAB_ID)!;
    const user = tabs.filter((t) => t.id !== DEFAULT_TAB_ID);
    return [def, ...user];
  } catch {
    return [defaultTab()];
  }
}

function migrateTab(raw: unknown): MenschenTab | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id : null;
  if (!id) return null;
  const isDefault = id === DEFAULT_TAB_ID || r.isDefault === true;
  const f = (r.filter ?? {}) as Record<string, unknown>;
  return {
    id,
    label: typeof r.label === "string" ? r.label : "",
    isDefault,
    filter: {
      // 2943: only kinds that still exist — an old tab saved with "group" would
      // otherwise match no row at all.
      kinds: Array.isArray(f.kinds) ? f.kinds.filter((k): k is MenschenKind => k === "person" || k === "room") : [],
      categories: Array.isArray(f.categories) ? (f.categories as string[]) : [],
      roomIds: Array.isArray(f.roomIds) ? (f.roomIds as string[]) : [],
    },
    sortMode: validSortMode(r.sortMode),
  };
}

function validSortMode(v: unknown): MenschenSortMode {
  if (v === "activity" || v === "calls" || v === "az" || v === "za") return v;
  return "activity";
}

/**
 * 2943 (K LOW 10): says whether the tabs really lie in the store. `false` =
 * the store refused them; they wait on the catch-up shelf (`readLocal` still
 * returns them this session) and the key shows up in `localWriteFailure`.
 */
export function saveTabs(tabs: MenschenTab[]): boolean {
  return writeLocal(TABS_KEY, JSON.stringify(tabs));
}

export function loadActiveTabId(): string {
  return readLocal(ACTIVE_TAB_KEY) ?? DEFAULT_TAB_ID;
}

/** 2943 (K LOW 10): result as {@link saveTabs}. */
export function saveActiveTabId(id: string): boolean {
  return writeLocal(ACTIVE_TAB_KEY, id);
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
  // request, contact recommendation, open share, a child's Bitte — has no
  // category yet (it is nobody's contact) and would vanish in any tab with a
  // category or kind filter. Nobody chose to hide those; they show in every tab.
  if (entry.contactRequest || entry.contactShare || entry.pendingShare || entry.guardianBitte) return true;
  if (filter.kinds.length > 0 && !filter.kinds.includes(entry.kind)) return false;

  if (entry.kind === "person" && filter.categories.length > 0) {
    const own = entry.categories ?? [];
    if (!filter.categories.some((c) => own.includes(c))) return false;
  }


  if (entry.kind === "room") {
    const roomIds = liveRoomIds ? filter.roomIds.filter((id) => liveRoomIds.has(id)) : filter.roomIds;
    if (roomIds.length > 0 && !roomIds.includes(entry.id)) return false;
  }

  return true;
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
