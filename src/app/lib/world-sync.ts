/**
 * Welt — Registrierung der Töpfe am gemeinsamen Daten-Verteiler (sync-engine.ts).
 *
 * Verteilt Welt-Filter, Welt-Listen, Gesehen-Status und die Welt-Einstellungen
 * (Singleton-Wert) zwischen den eigenen verknüpften Geräten. LWW-Merge,
 * Lösch-Notizen und Voll-/Delta-Abgleich liegen zentral in der Engine; dieses
 * Modul liefert nur die Speicher-Anbindung (world-storage.ts).
 */

import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import {
  listFilters,
  listLists,
  listSeen,
  loadWorldSettings,
  internalSaveFilter,
  internalRemoveFilter,
  internalSaveList,
  internalRemoveList,
  internalSaveSeen,
  internalRemoveSeen,
  internalSaveSettings,
  POT_WORLD_FILTER,
  POT_WORLD_LIST,
  POT_WORLD_SEEN,
} from "./world-storage";
import type {
  WorldFilter,
  WorldList,
  WorldSeenRecord,
  WorldSettings,
} from "./world-types";

/** Welt-Einstellungen sind ein Singleton-Topf mit fester ID. */
const POT_WORLD_SETTINGS = definePot<WorldSettings>("world_settings");
const SETTINGS_ID = "v";

// ── Broadcast-Helfer (Schreibseite — Aufrufer haben lokal schon gespeichert) ─

export function broadcastFilterUpsert(filter: WorldFilter, _mode: "add" | "update" = "update"): void {
  syncUpsert(POT_WORLD_FILTER, filter);
}

export function broadcastFilterRemove(filterId: string): void {
  syncRemove(POT_WORLD_FILTER, filterId);
}

export function broadcastListUpsert(list: WorldList, _mode: "add" | "update" = "update"): void {
  syncUpsert(POT_WORLD_LIST, list);
}

export function broadcastListRemove(listId: string): void {
  syncRemove(POT_WORLD_LIST, listId);
}

export function broadcastSeenAdd(record: WorldSeenRecord): void {
  syncUpsert(POT_WORLD_SEEN, record);
}

export function broadcastSeenRemove(itemId: string): void {
  syncRemove(POT_WORLD_SEEN, itemId);
}

export function broadcastSettings(settings: WorldSettings): void {
  syncUpsert(POT_WORLD_SETTINGS, settings);
}

// ── Registrierung am Verteiler ────────────────────────────────────────────────

let worldSyncWired = false;

export function initWorldSync(): void {
  if (worldSyncWired) return;
  worldSyncWired = true;

  registerSyncPot<WorldFilter>({
    pot: POT_WORLD_FILTER,
    idOf: (f) => f.id,
    updatedAtOf: (f) => f.updatedAt ?? "",
    applyUpsert: internalSaveFilter,
    applyRemove: (id) => internalRemoveFilter(id),
    readState: listFilters,
  });

  registerSyncPot<WorldList>({
    pot: POT_WORLD_LIST,
    idOf: (l) => l.id,
    updatedAtOf: (l) => l.updatedAt ?? "",
    applyUpsert: internalSaveList,
    applyRemove: (id) => internalRemoveList(id),
    readState: listLists,
  });

  registerSyncPot<WorldSeenRecord>({
    pot: POT_WORLD_SEEN,
    idOf: (r) => r.itemId,
    updatedAtOf: (r) => r.updatedAt ?? "",
    applyUpsert: internalSaveSeen,
    applyRemove: (id) => internalRemoveSeen(id),
    readState: listSeen,
  });

  registerSyncPot<WorldSettings>({
    pot: POT_WORLD_SETTINGS,
    idOf: () => SETTINGS_ID,
    updatedAtOf: (s) => s.updatedAt ?? "",
    applyUpsert: internalSaveSettings,
    applyRemove: () => false, // Einstellungen werden nie gelöscht, nur überschrieben
    readState: () => [loadWorldSettings()],
  });
}
