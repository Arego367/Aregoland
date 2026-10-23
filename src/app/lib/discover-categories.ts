import { Heart, Users, Map, Globe, Calendar, Landmark, type LucideIcon } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import type { PaletteTone } from "@/app/lib/palette-color";
import { readLocal, writeLocal, dropLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

// 385j: which categories Entdecken shows and in which order — per device, the
// same shape as the dashboard tiles (`dashboard-tiles.ts`). Nothing of it
// leaves the device; Entdecken sends nothing (card 8).

export type DiscoverCategoryId = "dating" | "friends" | "travel" | "events" | "networking" | "politik";

export interface DiscoverCategoryPref {
  id: DiscoverCategoryId;
  visible: boolean;
}

export const DISCOVER_CATEGORY_DEFAULT_ORDER: DiscoverCategoryId[] = [
  "dating",
  "friends",
  "travel",
  "events",
  "networking",
  "politik",
];

/** Name, symbol and tone of each category — one source for Entdecken and its settings page. */
export const DISCOVER_CATEGORY_LOOK: Record<DiscoverCategoryId, { labelKey: string; icon: LucideIcon; tone: PaletteTone }> = {
  dating: { labelKey: "discover.dating", icon: Heart, tone: "pink" },
  friends: { labelKey: "discover.friendships", icon: Users, tone: "blue" },
  travel: { labelKey: "discover.travel", icon: Map, tone: "green" },
  events: { labelKey: "discover.events", icon: Calendar, tone: "violet" },
  networking: { labelKey: "discover.networking", icon: Globe, tone: "amber" },
  politik: { labelKey: "discover.politik", icon: Landmark, tone: "indigo" },
};

const ALL_IDS = new Set<DiscoverCategoryId>(DISCOVER_CATEGORY_DEFAULT_ORDER);

/** Fired after the category prefs of this device were saved or reset. */
export const DISCOVER_CATEGORIES_EVENT = "aregoland-discover-categories-changed";

/** Key prefix of the category prefs (one per device). */
export const DISCOVER_CATEGORIES_PREFIX = "aregoland.discover.categories.v1.";

const categoriesKey = localKeyFamily(DISCOVER_CATEGORIES_PREFIX, {
  stays: "device",
  why: "Welche Kategorien Entdecken zeigt und in welcher Reihenfolge, gilt ausdrücklich je Gerät (385i).",
});

function storageKey(): LocalKey | null {
  const id = loadIdentity()?.deviceId;
  if (!id) return null;
  return categoriesKey(id);
}

function defaultPrefs(): DiscoverCategoryPref[] {
  return DISCOVER_CATEGORY_DEFAULT_ORDER.map((id) => ({ id, visible: true }));
}

/**
 * The stored list, cleaned: unknown and repeated ids drop out, categories that
 * came after the save are appended at the end, visible.
 */
export function parseDiscoverCategoryPrefs(raw: string | null): DiscoverCategoryPref[] {
  if (!raw) return defaultPrefs();
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaultPrefs();
    const result: DiscoverCategoryPref[] = [];
    const seen = new Set<DiscoverCategoryId>();
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const id = entry.id as DiscoverCategoryId;
      if (!ALL_IDS.has(id) || seen.has(id)) continue;
      seen.add(id);
      result.push({ id, visible: entry.visible !== false });
    }
    for (const id of DISCOVER_CATEGORY_DEFAULT_ORDER) {
      if (!seen.has(id)) result.push({ id, visible: true });
    }
    return result;
  } catch {
    return defaultPrefs();
  }
}

export function loadDiscoverCategoryPrefs(): DiscoverCategoryPref[] {
  const key = storageKey();
  if (!key) return defaultPrefs();
  // Through the door: a refused write waits on the shelf only `readLocal` sees.
  return parseDiscoverCategoryPrefs(readLocal(key));
}

export function saveDiscoverCategoryPrefs(prefs: DiscoverCategoryPref[]): void {
  const key = storageKey();
  if (!key) return;
  writeLocal(key, JSON.stringify(prefs.map(({ id, visible }) => ({ id, visible }))));
  window.dispatchEvent(new CustomEvent(DISCOVER_CATEGORIES_EVENT));
}

export function resetDiscoverCategoryPrefs(): void {
  const key = storageKey();
  if (!key) return;
  dropLocal(key);
  window.dispatchEvent(new CustomEvent(DISCOVER_CATEGORIES_EVENT));
}

/** True when the list is the default: all visible, default order. */
export function isDefaultDiscoverCategoryPrefs(prefs: DiscoverCategoryPref[]): boolean {
  return prefs.length === DISCOVER_CATEGORY_DEFAULT_ORDER.length
    && prefs.every((p, i) => p.visible && p.id === DISCOVER_CATEGORY_DEFAULT_ORDER[i]);
}
