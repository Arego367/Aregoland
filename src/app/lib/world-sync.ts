/**
 * Welt — Registrierung der Töpfe am gemeinsamen Daten-Verteiler (sync-engine.ts).
 *
 * Verteilt Welt-Filter, Welt-Listen, Gesehen-Status und die Welt-Einstellungen
 * (Singleton-Wert) zwischen den eigenen verknüpften Geräten. LWW-Merge,
 * Lösch-Notizen und Voll-/Delta-Abgleich liegen zentral in der Engine; dieses
 * Modul liefert nur die Speicher-Anbindung (world-storage.ts).
 */

import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { whenCards } from "@/app/lib/core/app-core";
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

export function broadcastFilterUpsert(filter: WorldFilter): void {
  syncUpsert(POT_WORLD_FILTER, filter);
}

export function broadcastFilterRemove(filterId: string): void {
  syncRemove(POT_WORLD_FILTER, filterId);
}

export function broadcastListUpsert(list: WorldList): void {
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

/**
 * 2949t: A remote remove keeps the SENDER's delete time. The engine has set the
 * delete note with it before `applyRemove` runs; stamping it again with
 * `Date.now()` moved it to the receive time, and an edit the other device made
 * between the delete and its arrival was then refused as a resurrection.
 */
function remoteDeletedAt(pot: string, id: string): number {
  return tombstonedAt(pot, id) || Date.now();
}

/**
 * 3642t: the world's pots read and write through card 7 in the core's cards
 * module (card 0.134.5), which loads after the first paint — so they register
 * once it stands. A world entry that arrives before is „missed" by the engine
 * (unknown pot): the marker stays and the next exchange brings it again
 * (3630f), nothing is lost.
 */
export function initWorldSync(): Promise<void> {
  if (worldSyncWired) return Promise.resolve();
  worldSyncWired = true;
  return whenCards().then(registerWorldPots);
}

function registerWorldPots(): void {
  registerSyncPot<WorldFilter>({
    pot: POT_WORLD_FILTER,
    idOf: (f) => f.id,
    updatedAtOf: (f) => f.updatedAt ?? "",
    applyUpsert: internalSaveFilter,
    applyRemove: (id) => internalRemoveFilter(id, remoteDeletedAt(POT_WORLD_FILTER, id)),
    readState: listFilters,
  });

  registerSyncPot<WorldList>({
    pot: POT_WORLD_LIST,
    idOf: (l) => l.id,
    updatedAtOf: (l) => l.updatedAt ?? "",
    applyUpsert: internalSaveList,
    applyRemove: (id) => internalRemoveList(id, remoteDeletedAt(POT_WORLD_LIST, id)),
    readState: listLists,
  });

  registerSyncPot<WorldSeenRecord>({
    pot: POT_WORLD_SEEN,
    idOf: (r) => r.itemId,
    updatedAtOf: (r) => r.updatedAt ?? "",
    applyUpsert: internalSaveSeen,
    applyRemove: (id) => internalRemoveSeen(id, remoteDeletedAt(POT_WORLD_SEEN, id)),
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
