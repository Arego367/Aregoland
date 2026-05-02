/** Reiter-System für Menschen-Liste — Filter + Sortier-Modus pro Reiter, mit localStorage-Persistenz. */

import type { MenschenEntry, MenschenKind } from "@/app/lib/menschen";

export type MenschenSortMode = "activity" | "calls" | "az" | "za";

export interface MenschenTabFilter {
  /** Eintrags-Typen die im Reiter sichtbar sind. Leer = alle. */
  kinds: MenschenKind[];
  /** Kontakt-Kategorien-Filter (greift nur auf Person-Einträge). Leer = keine Einschränkung. */
  categories: string[];
  /** Spezifische Gruppen (chat-IDs mit isGroup). Leer = keine Einschränkung. */
  groupIds: string[];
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
export const MAX_USER_TABS = 4;

const TABS_KEY = "aregoland_menschen_tabs";
const ACTIVE_TAB_KEY = "aregoland_menschen_active_tab";

export function emptyFilter(): MenschenTabFilter {
  return { kinds: [], categories: [], groupIds: [], roomIds: [] };
}

export function defaultTab(): MenschenTab {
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
    const raw = localStorage.getItem(TABS_KEY);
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
    const user = tabs.filter((t) => t.id !== DEFAULT_TAB_ID).slice(0, MAX_USER_TABS);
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
      kinds: Array.isArray(f.kinds) ? (f.kinds as MenschenKind[]) : [],
      categories: Array.isArray(f.categories) ? (f.categories as string[]) : [],
      groupIds: Array.isArray(f.groupIds) ? (f.groupIds as string[]) : [],
      roomIds: Array.isArray(f.roomIds) ? (f.roomIds as string[]) : [],
    },
    sortMode: validSortMode(r.sortMode),
  };
}

function validSortMode(v: unknown): MenschenSortMode {
  if (v === "activity" || v === "calls" || v === "az" || v === "za") return v;
  return "activity";
}

export function saveTabs(tabs: MenschenTab[]): void {
  try { localStorage.setItem(TABS_KEY, JSON.stringify(tabs)); } catch { /* ignorieren */ }
}

export function loadActiveTabId(): string {
  try { return localStorage.getItem(ACTIVE_TAB_KEY) ?? DEFAULT_TAB_ID; } catch { return DEFAULT_TAB_ID; }
}

export function saveActiveTabId(id: string): void {
  try { localStorage.setItem(ACTIVE_TAB_KEY, id); } catch { /* ignorieren */ }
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

/** Filter anwenden: gibt true zurück wenn Eintrag im Reiter sichtbar ist. */
export function entryMatchesFilter(entry: MenschenEntry, filter: MenschenTabFilter): boolean {
  if (filter.kinds.length > 0 && !filter.kinds.includes(entry.kind)) return false;

  if (entry.kind === "person" && filter.categories.length > 0) {
    const own = entry.categories ?? [];
    if (!filter.categories.some((c) => own.includes(c))) return false;
  }

  if (entry.kind === "group" && filter.groupIds.length > 0) {
    if (!filter.groupIds.includes(entry.id)) return false;
  }

  if (entry.kind === "room" && filter.roomIds.length > 0) {
    if (!filter.roomIds.includes(entry.id)) return false;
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
