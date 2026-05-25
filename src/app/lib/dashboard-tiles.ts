import { loadIdentity } from "@/app/auth/identity";

export type DashboardTileId = "menschen" | "calendar" | "community" | "world" | "discover" | "money" | "cloud";

export interface DashboardTilePref {
  id: DashboardTileId;
  visible: boolean;
}

export const DASHBOARD_TILE_DEFAULT_ORDER: DashboardTileId[] = [
  "menschen",
  "calendar",
  "community",
  "world",
  "discover",
  "money",
  "cloud",
];

const ALL_IDS = new Set<DashboardTileId>(DASHBOARD_TILE_DEFAULT_ORDER);

function storageKey(): string | null {
  const id = loadIdentity()?.aregolandId;
  if (!id) return null;
  return `aregoland.dashboard.tiles.v1.${id}`;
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
      result.push({ id, visible: entry.visible !== false });
    }
    // Neue Kacheln (die seit Speicher-Zeitpunkt hinzukamen) ans Ende, sichtbar.
    for (const id of DASHBOARD_TILE_DEFAULT_ORDER) {
      if (!seen.has(id)) result.push({ id, visible: true });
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
    localStorage.setItem(key, JSON.stringify(prefs));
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
