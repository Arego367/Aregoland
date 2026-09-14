import { loadIdentity } from "@/app/auth/identity";
import { isIconTone, isTileIconKey, type IconTone, type TileIconKey } from "./tile-personalization";
import { writeLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

export type DashboardTileId = "menschen" | "calendar" | "kreis" | "diary" | "community" | "world" | "discover" | "money" | "cloud";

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

export const DASHBOARD_TILE_DEFAULT_ORDER: DashboardTileId[] = [
  "menschen",
  "calendar",
  "kreis",
  "community",
  "world",
  "discover",
  "money",
  "cloud",
  // 749: Tagebuch liegt standardmäßig als LETZTE Kachel (Aras) — jeder kann sie
  // selbst nach vorn verschieben (Startbildschirm-Einstellung). Nur die Default-
  // Position; ein bereits gespeicherter Nutzer-Verlauf bleibt unberührt.
  "diary",
];

const ALL_IDS = new Set<DashboardTileId>(DASHBOARD_TILE_DEFAULT_ORDER);

/** Schluessel-Anfang der Kachel-Einstellungen (je Geraet einer, 1445s). */
export const DASHBOARD_TILES_PREFIX = "aregoland.dashboard.tiles.v1.";

const tilesKey = localKeyFamily(DASHBOARD_TILES_PREFIX, {
  stays: "unserved",
  why: "Die Kachel-Personalisierung gehört dem Menschen, liegt aber je Gerät und reist nicht.",
});

function storageKey(): LocalKey | null {
  const id = loadIdentity()?.deviceId;
  if (!id) return null;
  return tilesKey(id);
}

function defaultPrefs(): DashboardTilePref[] {
  return DASHBOARD_TILE_DEFAULT_ORDER.map((id) => ({ id, visible: true }));
}

export function loadDashboardTilePrefs(): DashboardTilePref[] {
  const key = storageKey();
  if (!key) return defaultPrefs();
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return defaultPrefs();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaultPrefs();
    const result: DashboardTilePref[] = [];
    const seen = new Set<DashboardTileId>();
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const id = entry.id as DashboardTileId;
      if (!ALL_IDS.has(id) || seen.has(id)) continue;
      seen.add(id);
      const pref: DashboardTilePref = { id, visible: entry.visible !== false };
      // 725: Personalisierung übernehmen (nur gültige Werte).
      if (typeof entry.customLabel === "string" && entry.customLabel.trim()) pref.customLabel = entry.customLabel;
      if (isIconTone(entry.customTone)) pref.customTone = entry.customTone;
      if (isTileIconKey(entry.customIcon)) pref.customIcon = entry.customIcon;
      if (entry.hasImage === true) pref.hasImage = true;
      result.push(pref);
    }
    // 609: Neue Kacheln (die seit Speicher-Zeitpunkt hinzukamen) an ihrer
    // Standard-Position einfügen (z.B. Kreis direkt nach Alltag), nicht ans
    // Ende — auch bei gespeicherter Reihenfolge. Anker ist der letzte
    // Standard-Vorgänger, der schon in der gespeicherten Liste steht.
    for (const id of DASHBOARD_TILE_DEFAULT_ORDER) {
      if (seen.has(id)) continue;
      seen.add(id);
      const defaultIdx = DASHBOARD_TILE_DEFAULT_ORDER.indexOf(id);
      let insertAt = 0;
      for (let i = 0; i < result.length; i++) {
        const posInDefault = DASHBOARD_TILE_DEFAULT_ORDER.indexOf(result[i].id);
        if (posInDefault !== -1 && posInDefault < defaultIdx) insertAt = i + 1;
      }
      result.splice(insertAt, 0, { id, visible: true });
    }
    return result;
  } catch {
    return defaultPrefs();
  }
}

export function saveDashboardTilePrefs(prefs: DashboardTilePref[]): void {
  const key = storageKey();
  if (!key) return;
  try {
    writeLocal(key, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent("aregoland-dashboard-tiles-changed"));
  } catch {
    // localStorage voll oder verweigert — Silent-Fail, Default greift.
  }
}

export function resetDashboardTilePrefs(): void {
  const key = storageKey();
  if (!key) return;
  try {
    localStorage.removeItem(key);
    window.dispatchEvent(new CustomEvent("aregoland-dashboard-tiles-changed"));
  } catch {
    // ignore
  }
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

function columnsKey(): LocalKey | null {
  const id = loadIdentity()?.deviceId;
  if (!id) return null;
  return columnsKeyOf(id);
}

export function loadDashboardColumns(): DashboardColumns {
  const key = columnsKey();
  if (!key) return DASHBOARD_COLUMNS_DEFAULT;
  try {
    const raw = localStorage.getItem(key);
    return raw === "3" ? 3 : DASHBOARD_COLUMNS_DEFAULT;
  } catch {
    return DASHBOARD_COLUMNS_DEFAULT;
  }
}

export function saveDashboardColumns(cols: DashboardColumns): void {
  const key = columnsKey();
  if (!key) return;
  try {
    writeLocal(key, String(cols));
    window.dispatchEvent(new CustomEvent(DASHBOARD_COLUMNS_EVENT));
  } catch {
    // localStorage voll oder verweigert — Silent-Fail, Default greift.
  }
}
