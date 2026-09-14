/**
 * Welt — localStorage-Wrapper + Last-Write-Wins-Merge.
 *
 * Töpfe:
 *  - `aregoland_world_filters`  — WorldFilter[]
 *  - `aregoland_world_lists`    — WorldList[]
 *  - `aregoland_world_seen`     — WorldSeenRecord[]
 *  - `aregoland_world_settings` — WorldSettings (single object)
 *
 * Konfliktauflösung: LWW via `updatedAt`-Timestamp pro Datensatz. Datensätze
 * ohne `updatedAt` (Bestand) zählen als epoch und werden vom synchronisierten
 * Stand der anderen Geräte ersetzt sobald dieser eintrifft.
 *
 * UI-Reaktivität: nach jeder Mutation feuert die Funktion ein passendes
 * `aregoland-world-*-changed`-Window-Event, damit Hooks und Screens neu
 * rendern können.
 */

import type {
  WorldFilter,
  WorldList,
  WorldSeenRecord,
  WorldSettings,
  WorldDisplayMode,
} from "./world-types";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
} from "@/app/lib/device-sync-tombstones";
import { isPaletteTone, toPaletteTone, type PaletteTone } from "./palette-color";
import { readLocal, readLocalList, writeLocal, localKey, type LocalKey } from "@/app/lib/local-store";
import { definePot } from "@/app/lib/sync-engine";

// Lösch-Notiz-Töpfe (Aufgabe 370). Settings ist ein Einzel-Objekt ohne Löschung.
export const POT_WORLD_FILTER = definePot<WorldFilter>("world_filter");
export const POT_WORLD_LIST = definePot<WorldList>("world_list");
export const POT_WORLD_SEEN = definePot<WorldSeenRecord>("world_seen");

// ── Storage-Keys ─────────────────────────────────────────────────────────────

const FILTERS_KEY = localKey("aregoland_world_filters", { travels: "pot", pot: "world_filter" });
const LISTS_KEY = localKey("aregoland_world_lists", { travels: "pot", pot: "world_list" });
const SEEN_KEY = localKey("aregoland_world_seen", { travels: "pot", pot: "world_seen" });
const SETTINGS_KEY = localKey("aregoland_world_settings", { travels: "pot", pot: "world_settings" });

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
    tone: "green",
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
    tone: "cyan",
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
      tone: "blue",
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
      tone: "amber",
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
      tone: "violet",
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
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  return readLocalList<T>(key);
}

/** Ablegen — `false` heisst, der Stand liegt NICHT so da (1409g). */
function safeWrite(key: LocalKey, value: unknown): boolean {
  return writeLocal(key, JSON.stringify(value));
}

function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

/**
 * Bestand: Filter und Listen trugen früher ein Tailwind-Verlaufspaar
 * (`gradient`, z.B. `"from-emerald-500 to-teal-500"`) statt eines Palette-Tons.
 * Beim Lesen wird der nächstliegende Ton nachgetragen (0.1.42) und das tote Feld
 * abgeworfen — sonst stünde die Kachel ohne Farbe da.
 */
function withTone<T extends { tone?: PaletteTone }>(entry: T): T {
  if (isPaletteTone(entry.tone)) return entry;
  const { gradient, ...rest } = entry as T & { gradient?: unknown };
  return {
    ...(rest as T),
    tone: toPaletteTone(typeof gradient === "string" ? gradient : null),
  };
}

/**
 * Liest einen Topf und trägt fehlende Töne nach. Wurde etwas nachgetragen,
 * wird der Topf einmalig zurückgeschrieben — OHNE Änderungs-Ereignis und OHNE
 * `updatedAt` anzufassen: die Migration ist eine reine Lese-Ergänzung, sie darf
 * im Geräte-Abgleich keinen Vorrang gewinnen und kein Neu-Laden auslösen (das
 * liefe über die Ereignis-Hörer sonst im Kreis).
 */
function readToned<T extends { tone?: PaletteTone }>(key: LocalKey): T[] {
  const all = safeRead<T>(key);
  const migrated = all.map(withTone);
  if (migrated.some((entry, i) => entry !== all[i])) safeWrite(key, migrated);
  return migrated;
}

function dispatch(name: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── Filter-Listen ────────────────────────────────────────────────────────────

export function listFilters(): WorldFilter[] {
  return readToned<WorldFilter>(FILTERS_KEY);
}

/** True, wenn die lokale Liste durch diesen Aufruf verändert wurde. */
export function internalSaveFilter(filter: WorldFilter): boolean {
  if (isResurrection(POT_WORLD_FILTER, filter.id, ts(filter.updatedAt))) return false;
  const all = safeRead<WorldFilter>(FILTERS_KEY);
  const idx = all.findIndex((f) => f.id === filter.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(filter.updatedAt)) return false;
    all[idx] = filter;
  } else {
    all.push(filter);
  }
  // Erst ablegen, dann die Loesch-Notiz raeumen und „uebernommen" melden
  // (1409g): sonst verbucht dieses Geraet einen Stand, den es nicht hat.
  if (!safeWrite(FILTERS_KEY, all)) return false;
  clearTombstone(POT_WORLD_FILTER, filter.id);
  dispatch("aregoland-world-filters-changed");
  return true;
}

export function internalRemoveFilter(filterId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_WORLD_FILTER, filterId, deletedAtMs);
  const all = safeRead<WorldFilter>(FILTERS_KEY);
  const filtered = all.filter((f) => f.id !== filterId);
  if (filtered.length === all.length) return false;
  // Die Loesch-Notiz steht schon — bleibt der Satz liegen, holt ihn der naechste
  // Durchgang. Gemeldet wird trotzdem ehrlich (1409g).
  if (!safeWrite(FILTERS_KEY, filtered)) return false;
  dispatch("aregoland-world-filters-changed");
  return true;
}

// ── Listen-Listen ────────────────────────────────────────────────────────────

export function listLists(): WorldList[] {
  const all = readToned<WorldList>(LISTS_KEY);
  // Sicherstellen, dass beide eingebaute Listen vorhanden sind (lazy create).
  const hasForLater = all.some((l) => l.builtin === "forLater");
  const hasMyHouses = all.some((l) => l.builtin === "myHouses");
  if (!hasForLater || !hasMyHouses) {
    const prepended: WorldList[] = [];
    if (!hasForLater) prepended.push(buildForLaterList());
    if (!hasMyHouses) prepended.push(buildMyHousesList());
    const next = [...prepended, ...all];
    // Auch wenn das Ablegen scheitert, gilt fuer DIESEN Lauf die vollstaendige
    // Liste: die eingebauten Listen entstehen beim naechsten Lesen wieder (1409g).
    safeWrite(LISTS_KEY, next);
    return next;
  }
  return all;
}

export function findForLaterList(): WorldList {
  return listLists().find((l) => l.builtin === "forLater") ?? buildForLaterList();
}

export function internalSaveList(list: WorldList): boolean {
  if (isResurrection(POT_WORLD_LIST, list.id, ts(list.updatedAt))) return false;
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
  // Erst ablegen, dann die Loesch-Notiz raeumen und „uebernommen" melden
  // (1409g): sonst verbucht dieses Geraet einen Stand, den es nicht hat.
  if (!safeWrite(LISTS_KEY, all)) return false;
  clearTombstone(POT_WORLD_LIST, list.id);
  dispatch("aregoland-world-lists-changed");
  return true;
}

export function internalRemoveList(listId: string, deletedAtMs = Date.now()): boolean {
  const all = listLists();
  const target = all.find((l) => l.id === listId);
  // Eingebaute Liste ist nicht löschbar — auch keine Lösch-Notiz dafür.
  if (target?.builtin) return false;
  markTombstone(POT_WORLD_LIST, listId, deletedAtMs);
  if (!target) return false;
  const filtered = all.filter((l) => l.id !== listId);
  if (filtered.length === all.length) return false;
  // Die Loesch-Notiz steht schon — bleibt der Satz liegen, holt ihn der naechste
  // Durchgang. Gemeldet wird trotzdem ehrlich (1409g).
  if (!safeWrite(LISTS_KEY, filtered)) return false;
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
  if (isResurrection(POT_WORLD_SEEN, record.itemId, ts(record.updatedAt))) return false;
  const all = safeRead<WorldSeenRecord>(SEEN_KEY);
  const idx = all.findIndex((r) => r.itemId === record.itemId);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  // Erst ablegen, dann die Loesch-Notiz raeumen und „uebernommen" melden
  // (1409g): sonst verbucht dieses Geraet einen Stand, den es nicht hat.
  if (!safeWrite(SEEN_KEY, all)) return false;
  clearTombstone(POT_WORLD_SEEN, record.itemId);
  dispatch("aregoland-world-seen-changed");
  return true;
}

export function internalRemoveSeen(itemId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_WORLD_SEEN, itemId, deletedAtMs);
  const all = safeRead<WorldSeenRecord>(SEEN_KEY);
  const filtered = all.filter((r) => r.itemId !== itemId);
  if (filtered.length === all.length) return false;
  // Die Loesch-Notiz steht schon — bleibt der Satz liegen, holt ihn der naechste
  // Durchgang. Gemeldet wird trotzdem ehrlich (1409g).
  if (!safeWrite(SEEN_KEY, filtered)) return false;
  dispatch("aregoland-world-seen-changed");
  return true;
}

// ── Settings ─────────────────────────────────────────────────────────────────

export function loadWorldSettings(): WorldSettings {
  try {
    const raw = readLocal(SETTINGS_KEY);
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
  if (!safeWrite(SETTINGS_KEY, settings)) return false; // nicht abgelegt ⇒ nicht uebernommen
  dispatch("aregoland-world-settings-changed");
  return true;
}

// ── Wrapper für Aufruf aus der UI (mit Auto-Stamp) ───────────────────────────

export function saveFilter(filter: WorldFilter): WorldFilter {
  const stamped = { ...filter, updatedAt: nowIso() };
  internalSaveFilter(stamped);
  return stamped;
}

export function removeFilter(filterId: string): void {
  internalRemoveFilter(filterId);
}

export function saveList(list: WorldList): WorldList {
  const stamped = { ...list, updatedAt: nowIso() };
  internalSaveList(stamped);
  return stamped;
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
  // `internalSaveSettings` verwirft per `>=` jede Speicherung mit gleichem oder
  // älterem Zeitstempel (Last-Write-Wins für Sync). Zwei lokale Speicherungen in
  // derselben Millisekunde hätten denselben `nowIso()` — die zweite fiele still
  // weg. Darum den Stempel strikt über den aktuellen anheben, falls die Uhr nicht
  // weitergesprungen ist.
  const now = nowIso();
  const updatedAt =
    ts(now) > ts(current.updatedAt) ? now : new Date(ts(current.updatedAt) + 1).toISOString();
  internalSaveSettings({
    displayMode: patch.displayMode ?? current.displayMode,
    // `'startEntityId' in patch` unterscheidet "Schlüssel nicht im Patch" von
    // "Schlüssel mit explizitem undefined" — letzteres ist der Reset auf Default
    // ("Aus — zeige erst die Auswahl") und muss erhalten bleiben.
    startEntityId: "startEntityId" in patch ? patch.startEntityId : current.startEntityId,
    updatedAt,
  });
}

// ── First-Run-Setup ──────────────────────────────────────────────────────────

const FIRST_RUN_KEY = localKey("aregoland_world_seeded_v1", {
  stays: "marker",
  why: "Einmal-Merker: die Beispiel-Filter wurden auf diesem Gerät angelegt.",
});

/**
 * Beim ersten Öffnen die drei Beispiel-Filter + Für-später-Liste anlegen.
 * Idempotent über einen `aregoland_world_seeded_v1`-Marker — wird die App
 * komplett zurückgesetzt, läuft das Seeding wieder durch.
 */
export function ensureWorldSeeded(): void {
  if (readLocal(FIRST_RUN_KEY)) return;
  const existingFilters = listFilters();
  if (existingFilters.length === 0) {
    const examples = buildExampleFilters();
    if (!safeWrite(FILTERS_KEY, examples)) return; // nichts angelegt ⇒ kein Marker
    dispatch("aregoland-world-filters-changed");
  }
  // Für-später-Liste wird über listLists() lazy angelegt.
  listLists();
  // Der Marker ZULETZT: geht er nicht hinein, laeuft das Anlegen beim naechsten
  // Start noch einmal — idempotent und harmlos. Andersherum stuende der Marker
  // ohne die Beispiel-Filter, und die kaemen nie (1409g).
  writeLocal(FIRST_RUN_KEY, "1");
}

