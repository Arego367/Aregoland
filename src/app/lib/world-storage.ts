/**
 * Welt — localStorage-Wrapper + Last-Write-Wins-Merge (Aufgabe 1382).
 *
 * Töpfe:
 *  - `aregoland_world_filters`  — WorldFilter[]
 *  - `aregoland_world_lists`    — WorldList[]
 *  - `aregoland_world_seen`     — WorldSeenRecord[]
 *  - `aregoland_world_settings` — WorldSettings (single object)
 *
 * Konfliktauflösung: LWW via `updatedAt`-Timestamp pro Datensatz. Datensätze
 * ohne `updatedAt` (Bestand) zählen als epoch und werden vom synchronisierten
 * Stand der anderen Geräte ersetzt sobald dieser eintrifft. Pattern wie
 * `tasks-sync.ts` und `calendar-sync.ts` (Welle 1226).
 *
 * UI-Reaktivität: nach jeder Mutation feuert die Funktion ein passendes
 * `aregoland-world-*-changed`-Window-Event, damit Hooks und Screens neu
 * rendern können.
 */

import type {
  WorldEntity,
  WorldFilter,
  WorldList,
  WorldSeenRecord,
  WorldSettings,
  WorldDisplayMode,
} from "./world-types";

// ── Storage-Keys ─────────────────────────────────────────────────────────────

const FILTERS_KEY = "aregoland_world_filters";
const LISTS_KEY = "aregoland_world_lists";
const SEEN_KEY = "aregoland_world_seen";
const SETTINGS_KEY = "aregoland_world_settings";

// ── Defaults ─────────────────────────────────────────────────────────────────

const FOR_LATER_ID = "world-list-for-later";
const MY_HOUSES_ID = "world-list-my-houses";

function nowIso(): string {
  return new Date().toISOString();
}

function epochIso(): string {
  return "1970-01-01T00:00:00.000Z";
}

/**
 * Default-Welt-Einstellungen. Anzeige-Form `cards` ist der natürlichste
 * Einstieg, weil sie die Mock-Vorschau-Bilder am besten zeigt.
 */
export function defaultWorldSettings(): WorldSettings {
  return {
    displayMode: "cards",
    startEntityId: undefined,
    updatedAt: epochIso(),
  };
}

/** Eingebaute Für-später-Liste. Wird beim ersten Lesen einmal angelegt. */
export function buildForLaterList(): WorldList {
  return {
    id: FOR_LATER_ID,
    kind: "list",
    name: "", // Anzeige-Name kommt aus i18n (`world.forLater.title`)
    icon: "Bookmark",
    gradient: "from-emerald-500 to-teal-500",
    builtin: "forLater",
    sort: "newest",
    contentTypes: [],
    hideSeen: false,
    itemIds: [],
    createdAt: epochIso(),
    updatedAt: epochIso(),
  };
}

/**
 * Eingebaute Meine-Häuser-Liste. Aggregiert Posts/News/Aktivitäten aus
 * Räumen, denen der Nutzer beigetreten ist. Nicht löschbar, nicht
 * umbenennbar, kein Filter-Editor. `itemIds` bleibt leer — Inhalt wird
 * dynamisch beim Öffnen aus der Raum-Aktivitäts-Schicht gezogen (Welle 2).
 */
export function buildMyHousesList(): WorldList {
  return {
    id: MY_HOUSES_ID,
    kind: "list",
    name: "", // Anzeige-Name kommt aus i18n (`world.myHouses.title`)
    icon: "Home",
    gradient: "from-sky-500 to-indigo-500",
    builtin: "myHouses",
    sort: "newest",
    contentTypes: [],
    hideSeen: false,
    itemIds: [],
    createdAt: epochIso(),
    updatedAt: epochIso(),
  };
}

/** Drei Beispiel-Filter beim ersten Öffnen. Nutzer kann sie löschen oder anpassen. */
export function buildExampleFilters(): WorldFilter[] {
  const created = epochIso();
  return [
    {
      id: "world-filter-example-tagesschau",
      kind: "filter",
      name: "ARD Tagesschau",
      icon: "Newspaper",
      gradient: "from-blue-500 to-cyan-500",
      source: "ard-zdf",
      broadcasters: ["das-erste"],
      categories: ["news"],
      shows: ["tagesschau"],
      hideKeywords: [],
      hideSeen: true,
      sort: "newest",
      contentTypes: [],
      createdAt: created,
      updatedAt: created,
    },
    {
      id: "world-filter-example-zdf-heute",
      kind: "filter",
      name: "ZDF heute",
      icon: "Newspaper",
      gradient: "from-orange-500 to-amber-500",
      source: "ard-zdf",
      broadcasters: ["zdf"],
      categories: ["news"],
      shows: ["heute"],
      hideKeywords: [],
      hideSeen: true,
      sort: "newest",
      contentTypes: [],
      createdAt: created,
      updatedAt: created,
    },
    {
      id: "world-filter-example-talk",
      kind: "filter",
      name: "Politische Talks",
      icon: "MessageSquare",
      gradient: "from-purple-500 to-pink-500",
      source: "ard-zdf",
      broadcasters: [],
      categories: ["politics"],
      shows: ["markus-lanz", "maybrit-illner", "anne-will"],
      hideKeywords: [],
      hideSeen: true,
      sort: "newest",
      contentTypes: [],
      createdAt: created,
      updatedAt: created,
    },
  ];
}

// ── Read/Write-Helpers ───────────────────────────────────────────────────────

function safeRead<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Speicher voll oder verweigert — Silent-Fail, beim nächsten Versuch ggf. wieder
  }
}

function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function dispatch(name: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── Filter-Listen ────────────────────────────────────────────────────────────

export function listFilters(): WorldFilter[] {
  return safeRead<WorldFilter>(FILTERS_KEY);
}

/** True, wenn die lokale Liste durch diesen Aufruf verändert wurde. */
export function internalSaveFilter(filter: WorldFilter): boolean {
  const all = safeRead<WorldFilter>(FILTERS_KEY);
  const idx = all.findIndex((f) => f.id === filter.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(filter.updatedAt)) return false;
    all[idx] = filter;
  } else {
    all.push(filter);
  }
  safeWrite(FILTERS_KEY, all);
  dispatch("aregoland-world-filters-changed");
  return true;
}

export function internalRemoveFilter(filterId: string): boolean {
  const all = safeRead<WorldFilter>(FILTERS_KEY);
  const filtered = all.filter((f) => f.id !== filterId);
  if (filtered.length === all.length) return false;
  safeWrite(FILTERS_KEY, filtered);
  dispatch("aregoland-world-filters-changed");
  return true;
}

// ── Listen-Listen ────────────────────────────────────────────────────────────

export function listLists(): WorldList[] {
  const all = safeRead<WorldList>(LISTS_KEY);
  // Sicherstellen, dass beide eingebaute Listen vorhanden sind (lazy create).
  const hasForLater = all.some((l) => l.builtin === "forLater");
  const hasMyHouses = all.some((l) => l.builtin === "myHouses");
  if (!hasForLater || !hasMyHouses) {
    const prepended: WorldList[] = [];
    if (!hasForLater) prepended.push(buildForLaterList());
    if (!hasMyHouses) prepended.push(buildMyHousesList());
    const next = [...prepended, ...all];
    safeWrite(LISTS_KEY, next);
    return next;
  }
  return all;
}

export function findList(listId: string): WorldList | null {
  return listLists().find((l) => l.id === listId) ?? null;
}

export function findForLaterList(): WorldList {
  return listLists().find((l) => l.builtin === "forLater") ?? buildForLaterList();
}

export function findMyHousesList(): WorldList {
  return listLists().find((l) => l.builtin === "myHouses") ?? buildMyHousesList();
}

export function internalSaveList(list: WorldList): boolean {
  const all = listLists();
  const idx = all.findIndex((l) => l.id === list.id);
  // Eingebaute Liste darf nicht umbenannt werden — Name-Override beim Speichern
  if (idx >= 0 && all[idx].builtin) {
    list = { ...list, builtin: all[idx].builtin, name: all[idx].name };
  }
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(list.updatedAt)) return false;
    all[idx] = list;
  } else {
    all.push(list);
  }
  safeWrite(LISTS_KEY, all);
  dispatch("aregoland-world-lists-changed");
  return true;
}

export function internalRemoveList(listId: string): boolean {
  const all = listLists();
  // Eingebaute Liste ist nicht löschbar.
  const target = all.find((l) => l.id === listId);
  if (!target || target.builtin) return false;
  const filtered = all.filter((l) => l.id !== listId);
  if (filtered.length === all.length) return false;
  safeWrite(LISTS_KEY, filtered);
  dispatch("aregoland-world-lists-changed");
  return true;
}

/**
 * Item zur Liste hinzufügen (Idempotent — keine Doppel). Setzt `updatedAt`
 * neu und stößt den Sync-Broadcast über `world-sync.ts` an.
 */
export function addItemToList(listId: string, itemId: string): WorldList | null {
  const all = listLists();
  const idx = all.findIndex((l) => l.id === listId);
  if (idx < 0) return null;
  const target = all[idx];
  if (target.itemIds.includes(itemId)) return target;
  const next: WorldList = {
    ...target,
    itemIds: [itemId, ...target.itemIds],
    updatedAt: nowIso(),
  };
  all[idx] = next;
  safeWrite(LISTS_KEY, all);
  dispatch("aregoland-world-lists-changed");
  return next;
}

export function removeItemFromList(listId: string, itemId: string): WorldList | null {
  const all = listLists();
  const idx = all.findIndex((l) => l.id === listId);
  if (idx < 0) return null;
  const target = all[idx];
  if (!target.itemIds.includes(itemId)) return target;
  const next: WorldList = {
    ...target,
    itemIds: target.itemIds.filter((id) => id !== itemId),
    updatedAt: nowIso(),
  };
  all[idx] = next;
  safeWrite(LISTS_KEY, all);
  dispatch("aregoland-world-lists-changed");
  return next;
}

// ── Gesehen-Status ───────────────────────────────────────────────────────────

export function listSeen(): WorldSeenRecord[] {
  return safeRead<WorldSeenRecord>(SEEN_KEY);
}

export function isSeen(itemId: string): boolean {
  return listSeen().some((r) => r.itemId === itemId);
}

export function internalSaveSeen(record: WorldSeenRecord): boolean {
  const all = safeRead<WorldSeenRecord>(SEEN_KEY);
  const idx = all.findIndex((r) => r.itemId === record.itemId);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  safeWrite(SEEN_KEY, all);
  dispatch("aregoland-world-seen-changed");
  return true;
}

export function internalRemoveSeen(itemId: string): boolean {
  const all = safeRead<WorldSeenRecord>(SEEN_KEY);
  const filtered = all.filter((r) => r.itemId !== itemId);
  if (filtered.length === all.length) return false;
  safeWrite(SEEN_KEY, filtered);
  dispatch("aregoland-world-seen-changed");
  return true;
}

// ── Settings ─────────────────────────────────────────────────────────────────

export function loadWorldSettings(): WorldSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaultWorldSettings();
    const parsed = JSON.parse(raw) as Partial<WorldSettings>;
    return {
      displayMode: (parsed.displayMode ?? "cards") as WorldDisplayMode,
      startEntityId: parsed.startEntityId,
      updatedAt: parsed.updatedAt ?? epochIso(),
    };
  } catch {
    return defaultWorldSettings();
  }
}

export function internalSaveSettings(settings: WorldSettings): boolean {
  const current = loadWorldSettings();
  if (ts(current.updatedAt) >= ts(settings.updatedAt)) return false;
  safeWrite(SETTINGS_KEY, settings);
  dispatch("aregoland-world-settings-changed");
  return true;
}

// ── Wrapper für Aufruf aus der UI (mit Auto-Stamp) ───────────────────────────

export function saveFilter(filter: WorldFilter): void {
  internalSaveFilter({ ...filter, updatedAt: nowIso() });
}

export function removeFilter(filterId: string): void {
  internalRemoveFilter(filterId);
}

export function saveList(list: WorldList): void {
  internalSaveList({ ...list, updatedAt: nowIso() });
}

export function removeList(listId: string): void {
  internalRemoveList(listId);
}

export function markSeen(itemId: string): void {
  const now = nowIso();
  internalSaveSeen({ itemId, seenAt: now, updatedAt: now });
}

export function unmarkSeen(itemId: string): void {
  internalRemoveSeen(itemId);
}

export function saveSettings(patch: Partial<WorldSettings>): void {
  const current = loadWorldSettings();
  internalSaveSettings({
    displayMode: patch.displayMode ?? current.displayMode,
    // `'startEntityId' in patch` unterscheidet "Schlüssel nicht im Patch" von
    // "Schlüssel mit explizitem undefined" — letzteres ist der Reset auf Default
    // ("Aus — zeige erst die Auswahl") und muss erhalten bleiben.
    startEntityId: "startEntityId" in patch ? patch.startEntityId : current.startEntityId,
    updatedAt: nowIso(),
  });
}

// ── First-Run-Setup ──────────────────────────────────────────────────────────

const FIRST_RUN_KEY = "aregoland_world_seeded_v1";

/**
 * Beim ersten Öffnen die drei Beispiel-Filter + Für-später-Liste anlegen.
 * Idempotent über einen `aregoland_world_seeded_v1`-Marker — wird die App
 * komplett zurückgesetzt, läuft das Seeding wieder durch.
 */
export function ensureWorldSeeded(): void {
  try {
    if (localStorage.getItem(FIRST_RUN_KEY)) return;
    const existingFilters = listFilters();
    if (existingFilters.length === 0) {
      const examples = buildExampleFilters();
      safeWrite(FILTERS_KEY, examples);
      dispatch("aregoland-world-filters-changed");
    }
    // Für-später-Liste wird über listLists() lazy angelegt.
    listLists();
    localStorage.setItem(FIRST_RUN_KEY, "1");
  } catch {
    // ignore
  }
}

// ── Convenience für UI ───────────────────────────────────────────────────────

/**
 * Liefert die Liste aller Welt-Entitäten in der UI-Reihenfolge: zuerst alle
 * Filter (chronologisch nach Anlage), dann Für-später, dann Meine Häuser,
 * dann alle Nutzer-Listen.
 */
export function listEntities(): WorldEntity[] {
  const filters: WorldEntity[] = listFilters();
  const lists = listLists();
  const forLater = lists.filter((l) => l.builtin === "forLater");
  const myHouses = lists.filter((l) => l.builtin === "myHouses");
  const custom = lists.filter((l) => !l.builtin);
  return [...filters, ...forLater, ...myHouses, ...custom];
}

export const WORLD_FOR_LATER_ID = FOR_LATER_ID;
export const WORLD_MY_HOUSES_ID = MY_HOUSES_ID;
