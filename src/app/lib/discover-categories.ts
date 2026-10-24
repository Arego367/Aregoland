import { Heart, Users, Map, Globe, Calendar, Landmark, type LucideIcon } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import type { PaletteTone } from "@/app/lib/palette-color";
import { localKeyFamily } from "@/app/lib/local-store";
import { actCard, queryCard, readCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";
import { isScreenFskBlocked } from "@/app/lib/fsk-catalog";

// 385j: which categories Entdecken shows and in which order — per device, the
// same shape as the dashboard tiles (`dashboard-tiles.ts`). Nothing of it
// leaves the device; Entdecken sends nothing (card 8). Since 3642u the rules
// and the stored form run in the core (`core/src/cards/discover/mod.rs`); this
// file is the adapter, it keeps the look, the event and the key declaration.

export type DiscoverCategoryId = "dating" | "friends" | "travel" | "events" | "networking" | "politik";

export interface DiscoverCategoryPref {
  id: DiscoverCategoryId;
  visible: boolean;
}

/** The default order (the core's table, `DEFAULT_ORDER`; Politik last since 385). */
export const DISCOVER_CATEGORY_DEFAULT_ORDER: DiscoverCategoryId[] = filledOnTouch([] as DiscoverCategoryId[], (t) => {
  t.push(...readCard<{ defaultOrder: DiscoverCategoryId[] }>(CoreCard.Discover).defaultOrder);
});

/** Name, symbol and tone of each category — one source for Entdecken and its settings page. */
export const DISCOVER_CATEGORY_LOOK: Record<DiscoverCategoryId, { labelKey: string; icon: LucideIcon; tone: PaletteTone }> = {
  dating: { labelKey: "discover.dating", icon: Heart, tone: "pink" },
  friends: { labelKey: "discover.friendships", icon: Users, tone: "blue" },
  travel: { labelKey: "discover.travel", icon: Map, tone: "green" },
  events: { labelKey: "discover.events", icon: Calendar, tone: "violet" },
  networking: { labelKey: "discover.networking", icon: Globe, tone: "amber" },
  politik: { labelKey: "discover.politik", icon: Landmark, tone: "indigo" },
};

/** Fired after the category prefs of this device were saved or reset. */
export const DISCOVER_CATEGORIES_EVENT = "aregoland-discover-categories-changed";

/** Key prefix of the category prefs (one per device). */
export const DISCOVER_CATEGORIES_PREFIX = "aregoland.discover.categories.v1.";

// 3642u: the core writes the key (`core/src/cards/discover/mod.rs`); the
// declaration stays here, the door list is generated from it.
export const DISCOVER_CATEGORIES_KEY = localKeyFamily(DISCOVER_CATEGORIES_PREFIX, {
  stays: "device",
  why: "Welche Kategorien Entdecken zeigt und in welcher Reihenfolge, gilt ausdrücklich je Gerät (385i).",
});

function categoriesAsk<T>(question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Discover, { categories: question });
  } catch (err) {
    throw asThrown(err);
  }
}

function categoriesAct(action: Record<string, unknown>): boolean {
  try {
    return actCard<boolean>(CoreCard.Discover, { categories: action });
  } catch (err) {
    throw asThrown(err);
  }
}

/**
 * Where today's JavaScript threw, the core refuses with a named rule; the
 * adapter throws what the code threw (destructuring a `null` entry, reading
 * `null.visible`, `.map` of something that is no list).
 */
function asThrown(err: unknown): unknown {
  if (err instanceof CoreRefused && (err.rule === "discover-entry-null" || err.rule === "discover-prefs-not-a-list")) {
    return new TypeError(err.rule === "discover-entry-null"
      ? "Cannot read properties of null (a category entry is null)"
      : "prefs.map is not a function");
  }
  return err;
}

/** The device this choice belongs to (card 2's identity); none without one. */
function deviceId(): string | null {
  return loadIdentity()?.deviceId ?? null;
}

/**
 * The stored list, cleaned: unknown and repeated ids drop out, categories that
 * came after the save are appended at the end, visible.
 */
export function parseDiscoverCategoryPrefs(raw: string | null): DiscoverCategoryPref[] {
  return categoriesAsk<DiscoverCategoryPref[]>({ q: "parse", raw });
}

/**
 * Without an identity the default stands. Read through the door: a refused
 * write waits on the shelf only `readLocal` sees (the core reads that way).
 */
export function loadDiscoverCategoryPrefs(): DiscoverCategoryPref[] {
  return categoriesAsk<DiscoverCategoryPref[]>({ q: "load", deviceId: deviceId() });
}

/** Without an identity nothing is written and nothing announced. */
export function saveDiscoverCategoryPrefs(prefs: DiscoverCategoryPref[]): void {
  if (!categoriesAct({ op: "save", deviceId: deviceId(), prefs: JSON.stringify(prefs) })) return;
  window.dispatchEvent(new CustomEvent(DISCOVER_CATEGORIES_EVENT));
}

export function resetDiscoverCategoryPrefs(): void {
  if (!categoriesAct({ op: "reset", deviceId: deviceId() })) return;
  window.dispatchEvent(new CustomEvent(DISCOVER_CATEGORIES_EVENT));
}

/** True when the list is the default: all visible, default order. */
export function isDefaultDiscoverCategoryPrefs(prefs: DiscoverCategoryPref[]): boolean {
  return categoriesAsk<boolean>({ q: "isDefault", prefs: JSON.stringify(prefs) });
}

/**
 * The rows Entdecken shows, in this device's order — or `null`: 2947d, the
 * screen's own check behind App's render gate, so whoever mounts it, an
 * account below tile:discover sees nothing. The age gate is card 0's
 * (`isScreenFskBlocked`); its answer goes in.
 */
export function shownDiscoverCategories(prefs: DiscoverCategoryPref[]): DiscoverCategoryPref[] | null {
  return categoriesAsk<DiscoverCategoryPref[] | null>({
    q: "shown",
    prefs: JSON.stringify(prefs),
    screenBlocked: isScreenFskBlocked("discover"),
  });
}
