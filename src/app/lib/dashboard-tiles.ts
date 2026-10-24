/**
 * The start page's tiles per device (card 3 3.3 „Tile configuration").
 *
 * Since 3642q the rules run in the core (`core/src/cards/dashboard/tiles.rs`:
 * the stored list, its loader with the merge of new tiles at their standard
 * place, the label rule, the column count). This file is the adapter: the
 * exports keep their names, the change events and the image sweep (IndexedDB)
 * stay here. The device id is card 2's (`loadIdentity`) and goes in with each
 * call.
 */
import { loadIdentity } from "@/app/auth/identity";
import { pruneTileImages, type IconTone, type TileIconKey } from "./tile-personalization";
import { localKeyFamily } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";

export type DashboardTileId = "menschen" | "calendar" | "kreis" | "diary" | "community" | "world" | "discover" | "money" | "cloud" | "passwords" | "cooking";

export interface DashboardTilePref {
  id: DashboardTileId;
  visible: boolean;
  // 725: Personalisierung (überschreibt den Standard pro Nutzer+Kachel).
  /** Eigener Name statt Standard-Beschriftung. */
  customLabel?: string;
  /** Eigener Palette-Ton statt Modul-Standardfarbe. */
  customTone?: IconTone;
  /** Eigenes Symbol aus dem kuratierten Icon-Set (Schlüssel). */
  customIcon?: TileIconKey;
  /** Flag: hat der Nutzer ein eigenes Bild hochgeladen (Bild liegt in IndexedDB). */
  hasImage?: boolean;
}

interface TileTables { defaultOrder: DashboardTileId[]; labelMax: number; tones: string[]; icons: string[] }

/**
 * The tiles in their standard order — the core's table (`DEFAULT_ORDER`,
 * with the reasons for each place: Kochen beside Alltag, the diary last
 * (749), the vault after it (597)). Filled on first touch: modules load
 * before the core is up.
 */
export const DASHBOARD_TILE_DEFAULT_ORDER: DashboardTileId[] = filledOnTouch([] as DashboardTileId[], (t) => {
  t.push(...queryCard<TileTables>(CoreCard.Dashboard, { tiles: { q: "tables" } }).defaultOrder);
});

/** Fired after the tile prefs of this device were saved or reset. */
export const DASHBOARD_TILES_EVENT = "aregoland-dashboard-tiles-changed";

/**
 * Longest own tile name (the input caps at the same length). The core's
 * `LABEL_MAX`; `vectors/dashboard.json` holds both equal.
 */
export const TILE_LABEL_MAX = 24;

/**
 * An own tile name as it is stored: trimmed, at most {@link TILE_LABEL_MAX}
 * characters, and `undefined` when nothing is left (then the default name
 * shows). The same rule on save and on load, so a whitespace-only or overlong
 * name looks the same in this session as after a restart (2942k). The rule is
 * the core's; the name crosses as JSON text (it may hold half a surrogate pair).
 */
export function normalizeTileLabel(label: unknown): string | undefined {
  const text = label === undefined ? undefined : JSON.stringify(label);
  const out = queryCard<string | null>(CoreCard.Dashboard, { tiles: { q: "label", label: text } });
  return out === null ? undefined : (JSON.parse(out) as string);
}

/** Schluessel-Anfang der Kachel-Einstellungen (je Geraet einer, 1445s). */
export const DASHBOARD_TILES_PREFIX = "aregoland.dashboard.tiles.v1.";

const tilesKey = localKeyFamily(DASHBOARD_TILES_PREFIX, {
  stays: "unserved",
  why: "Die Kachel-Personalisierung gehört dem Menschen, liegt aber je Gerät und reist nicht.",
});

// Declared here for the door list (card 0.78); the core names the key itself.
void tilesKey;

/** Card 2's device id, as the core takes it (none without an identity). */
function deviceId(): string | null {
  return loadIdentity()?.deviceId ?? null;
}

/** A number JSON cannot carry (NaN, ±Infinity) crosses as its text. */
function num(v: unknown): unknown {
  return typeof v === "number" && !Number.isFinite(v) ? String(v) : v;
}

export function loadDashboardTilePrefs(): DashboardTilePref[] {
  // Through the door: a refused write waits on the shelf only `readLocal` sees.
  // 609: tiles added since the list was stored land at their standard place.
  return JSON.parse(queryCard<string>(CoreCard.Dashboard, { tiles: { q: "prefs", device: deviceId() } })) as DashboardTilePref[];
}

export function saveDashboardTilePrefs(prefs: DashboardTilePref[]): void {
  try {
    if (actCard<boolean>(CoreCard.Dashboard, { tiles: { op: "save", device: deviceId(), prefs: JSON.stringify(prefs) } })) {
      window.dispatchEvent(new CustomEvent(DASHBOARD_TILES_EVENT));
    }
  } catch {
    // localStorage voll oder verweigert — Silent-Fail, Default greift.
  }
}

export function resetDashboardTilePrefs(): void {
  if (actCard<boolean>(CoreCard.Dashboard, { tiles: { op: "reset", device: deviceId() } })) {
    window.dispatchEvent(new CustomEvent(DASHBOARD_TILES_EVENT));
  }
}

/**
 * 2942k: Drop stored tile images that no tile pref points to any more (the
 * prefs were lost or reset elsewhere, the image stayed in IndexedDB). Without
 * an identity there are no prefs to compare with — then nothing is touched.
 * Neither when the prefs cannot be read in full (storage locked, not a JSON
 * list): the defaults `loadDashboardTilePrefs` falls back to name no image, and
 * every image would count as an orphan. The decision is the core's
 * (`imageKeep`); the probe and the sweep are the browser's.
 */
export function pruneOrphanTileImages(): Promise<void> {
  const device = deviceId();
  if (!device) return Promise.resolve();
  try {
    // A probe: throws when the storage is locked (`readLocal` would hide that).
    // eslint-disable-next-line no-restricted-properties
    localStorage.getItem("");
  } catch {
    return Promise.resolve();
  }
  const keep = queryCard<DashboardTileId[] | null>(CoreCard.Dashboard, { tiles: { q: "imageKeep", device } });
  if (!keep) return Promise.resolve();
  return pruneTileImages(keep);
}

// 725: Raster-Spaltenzahl der Startseite — 2 oder 3, vom Nutzer unter
// Erscheinungsbild wählbar, pro Gerät gespeichert. Default 2.
export type DashboardColumns = 2 | 3;
export const DASHBOARD_COLUMNS_DEFAULT: DashboardColumns = 2;
export const DASHBOARD_COLUMNS_EVENT = "aregoland-dashboard-columns-changed";

/** Schluessel-Anfang der Spaltenzahl (je Geraet einer, 1445s). */
export const DASHBOARD_COLUMNS_PREFIX = "aregoland.dashboard.columns.v1.";

const columnsKeyOf = localKeyFamily(DASHBOARD_COLUMNS_PREFIX, {
  stays: "device",
  why: "Die Spaltenzahl der Startseite hängt an der Bildschirmgröße dieses Geräts.",
});

void columnsKeyOf;

export function loadDashboardColumns(): DashboardColumns {
  return queryCard<DashboardColumns>(CoreCard.Dashboard, { tiles: { q: "columns", device: deviceId() } });
}

export function saveDashboardColumns(cols: DashboardColumns): void {
  try {
    if (actCard<boolean>(CoreCard.Dashboard, { tiles: { op: "saveColumns", device: deviceId(), cols: num(cols) } })) {
      window.dispatchEvent(new CustomEvent(DASHBOARD_COLUMNS_EVENT));
    }
  } catch {
    // localStorage voll oder verweigert — Silent-Fail, Default greift.
  }
}

/**
 * Does a `storage` event (other tab/window) touch the start-page settings of
 * this module? `null` is a cleared storage. Listeners use this so a write to an
 * unrelated key does not re-parse the tile prefs (2942k).
 */
export function isDashboardStorageKey(key: string | null): boolean {
  return queryCard<boolean>(CoreCard.Dashboard, { tiles: { q: "storageKey", key } });
}
