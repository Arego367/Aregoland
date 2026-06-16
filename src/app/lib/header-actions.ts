import { loadIdentity } from "@/app/auth/identity";

// Aufgabe 465b: Pro-Nutzer-Einstellung „Schnellzugriff im Kopf". Schritt 465a
// hat die modul-spezifischen Header-Aktionen als Liste mit stabiler `id` an den
// AppHeader übergeben (Default: alles im Drei-Punkte-Menü). Hier wählt der Nutzer
// pro Modul, welche dieser Aktionen sichtbar oben im Kopf bleiben — der Rest
// bleibt im Menü. Gespeichert pro Gerät; leer = ruhiger Standard (alles im Menü).

/** Module, deren Header-Aktionen über die Aktions-Liste (465a) laufen und damit anheftbar sind. */
export type HeaderModuleId = "calendar" | "community" | "world" | "cloud";

export interface HeaderActionCatalogEntry {
  /** Muss der `AppHeaderAction.id` entsprechen, die der Screen emittiert. */
  id: string;
  /** i18n-Key für das Label in der Einstellungs-Liste. */
  labelKey: string;
}

export interface HeaderModuleCatalogEntry {
  module: HeaderModuleId;
  /** i18n-Key für den Modul-Titel der Sektion. */
  titleKey: string;
  actions: HeaderActionCatalogEntry[];
}

// Statischer Katalog der anheftbaren Aktionen pro Modul. Die ids spiegeln die
// im jeweiligen Screen typischerweise (Erwachsenen-Konto) emittierten Aktions-
// ids; zustandsabhängige Sonderfälle (z.B. Kind-Konto „Vorschlagen" statt
// „Hinzufügen") tragen eine andere id und bleiben dann im Menü.
export const HEADER_ACTION_CATALOG: HeaderModuleCatalogEntry[] = [
  {
    module: "calendar",
    titleKey: "dashboard.calendar",
    actions: [
      { id: "add", labelKey: "headerActions.calendar.add" },
      { id: "search", labelKey: "headerActions.calendar.search" },
      { id: "today", labelKey: "headerActions.calendar.today" },
    ],
  },
  {
    module: "community",
    titleKey: "dashboard.spacesLabel",
    actions: [
      { id: "create", labelKey: "headerActions.community.create" },
      { id: "createRoom", labelKey: "headerActions.community.createRoom" },
      { id: "search", labelKey: "headerActions.community.search" },
      { id: "sort", labelKey: "headerActions.community.sort" },
    ],
  },
  {
    module: "world",
    titleKey: "dashboard.world",
    actions: [
      { id: "create", labelKey: "headerActions.world.create" },
      { id: "edit", labelKey: "headerActions.world.edit" },
    ],
  },
  {
    module: "cloud",
    titleKey: "dashboard.cloud",
    actions: [
      { id: "add", labelKey: "headerActions.cloud.add" },
      { id: "filterDeletable", labelKey: "headerActions.cloud.filterDeletable" },
      { id: "viewMode", labelKey: "headerActions.cloud.viewMode" },
      { id: "wallet", labelKey: "headerActions.cloud.wallet" },
    ],
  },
];

type PinMap = Partial<Record<HeaderModuleId, string[]>>;

const VALID_MODULES = new Set<HeaderModuleId>(HEADER_ACTION_CATALOG.map((c) => c.module));

export const HEADER_ACTIONS_CHANGED_EVENT = "aregoland-header-actions-changed";

function storageKey(): string | null {
  const id = loadIdentity()?.deviceId;
  if (!id) return null;
  return `aregoland.header.actions.v1.${id}`;
}

/** Gesamte Pin-Karte (Modul → angeheftete Aktions-ids). */
export function loadHeaderActionPins(): PinMap {
  const key = storageKey();
  if (!key) return {};
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const result: PinMap = {};
    for (const mod of VALID_MODULES) {
      const arr = (parsed as Record<string, unknown>)[mod];
      if (Array.isArray(arr)) {
        const ids = arr.filter((x): x is string => typeof x === "string");
        if (ids.length > 0) result[mod] = ids;
      }
    }
    return result;
  } catch {
    return {};
  }
}

/** Angeheftete Aktions-ids eines Moduls als Set. */
export function loadHeaderActionPinsFor(module: HeaderModuleId): Set<string> {
  return new Set(loadHeaderActionPins()[module] ?? []);
}

function save(map: PinMap): void {
  const key = storageKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent(HEADER_ACTIONS_CHANGED_EVENT));
  } catch {
    // localStorage voll oder verweigert — Silent-Fail, Default (alles im Menü) greift.
  }
}

/** Aktion an-/abheften. Leere Modul-Listen werden entfernt (zurück zum ruhigen Standard). */
export function setHeaderActionPin(module: HeaderModuleId, actionId: string, pinned: boolean): void {
  const map = loadHeaderActionPins();
  const current = new Set(map[module] ?? []);
  if (pinned) current.add(actionId);
  else current.delete(actionId);
  if (current.size > 0) map[module] = [...current];
  else delete map[module];
  save(map);
}

/** Alle Pins löschen — überall zurück zum ruhigen Standard. */
export function resetHeaderActionPins(): void {
  const key = storageKey();
  if (!key) return;
  try {
    localStorage.removeItem(key);
    window.dispatchEvent(new CustomEvent(HEADER_ACTIONS_CHANGED_EVENT));
  } catch {
    // ignore
  }
}
