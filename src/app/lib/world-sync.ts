/**
 * Welt — Device-Sync.
 *
 * Verteilt Welt-Filter, Welt-Listen, Gesehen-Status und Welt-Einstellungen
 * zwischen verknüpften Geräten desselben EUDI-Hash über den
 * `device-sync.ts`-Kanal. Konfliktauflösung: Last-Write-Wins via `updatedAt`.
 *
 * Snapshot-Antwort: auf `request_snapshot` (gefeuert von `device-sync.ts`
 * beim Connect eines neuen Geräts) sendet jedes Gerät einen
 * `world_snapshot` mit allen Töpfen — der Empfänger merged jedes Element
 * via LWW.
 */

import { getDeviceSync, type DeviceSyncEvent } from "@/app/lib/device-sync";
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
import {
  markTombstone,
  isResurrection,
  exportTombstones,
  mergeTombstones,
} from "@/app/lib/device-sync-tombstones";
import type {
  WorldFilter,
  WorldList,
  WorldSeenRecord,
  WorldSettings,
} from "./world-types";

function nowIso(): string {
  return new Date().toISOString();
}

// ── Broadcast-Helfer (Schreibseite) ──────────────────────────────────────────

function broadcast(event: DeviceSyncEvent): void {
  getDeviceSync().broadcast(event).catch(() => {});
}

export function broadcastFilterUpsert(filter: WorldFilter, mode: "add" | "update" = "update"): void {
  broadcast({
    type: mode === "add" ? "world_filter_add" : "world_filter_update",
    filter,
    ts: nowIso(),
  });
}

export function broadcastFilterRemove(filterId: string): void {
  // 370: Lösch-Notiz auch auf dem auslösenden Gerät (gegen Wiederbelebung). Idempotent.
  markTombstone(POT_WORLD_FILTER, filterId);
  broadcast({ type: "world_filter_remove", filterId, ts: nowIso() });
}

export function broadcastListUpsert(list: WorldList, mode: "add" | "update" = "update"): void {
  broadcast({
    type: mode === "add" ? "world_list_add" : "world_list_update",
    list,
    ts: nowIso(),
  });
}

export function broadcastListRemove(listId: string): void {
  markTombstone(POT_WORLD_LIST, listId);
  broadcast({ type: "world_list_remove", listId, ts: nowIso() });
}

export function broadcastSeenAdd(record: WorldSeenRecord): void {
  broadcast({ type: "world_seen_add", record, ts: nowIso() });
}

export function broadcastSeenRemove(itemId: string): void {
  markTombstone(POT_WORLD_SEEN, itemId);
  broadcast({ type: "world_seen_remove", itemId, ts: nowIso() });
}

export function broadcastSettings(settings: WorldSettings): void {
  broadcast({ type: "world_settings_update", settings, ts: nowIso() });
}

// ── Snapshot-Build (Antwort auf request_snapshot) ────────────────────────────

function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function buildSnapshot(): DeviceSyncEvent {
  return {
    type: "world_snapshot",
    filters: listFilters(),
    lists: listLists(),
    seen: listSeen(),
    settings: loadWorldSettings(),
    tombstones: exportTombstones([POT_WORLD_FILTER, POT_WORLD_LIST, POT_WORLD_SEEN]),
    ts: nowIso(),
  };
}

/** 370: lokale Einträge entfernen, die fremde Lösch-Notizen verdecken (kein Re-Broadcast). */
function pruneTombstonedWorld(): void {
  for (const f of listFilters()) {
    if (isResurrection(POT_WORLD_FILTER, f.id, ts(f.updatedAt))) internalRemoveFilter(f.id, ts(f.updatedAt));
  }
  for (const l of listLists()) {
    if (isResurrection(POT_WORLD_LIST, l.id, ts(l.updatedAt))) internalRemoveList(l.id, ts(l.updatedAt));
  }
  for (const r of listSeen()) {
    if (isResurrection(POT_WORLD_SEEN, r.itemId, ts(r.updatedAt))) internalRemoveSeen(r.itemId, ts(r.updatedAt));
  }
}

// ── Init: Empfangs-Listener am Device-Sync registrieren (idempotent) ─────────

let worldSyncWired = false;

export function initWorldSync(): void {
  if (worldSyncWired) return;
  worldSyncWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event) => {
    switch (event.type) {
      case "world_filter_add":
      case "world_filter_update": {
        internalSaveFilter(event.filter);
        break;
      }
      case "world_filter_remove": {
        internalRemoveFilter(event.filterId, Date.parse(event.ts) || Date.now());
        break;
      }
      case "world_list_add":
      case "world_list_update": {
        internalSaveList(event.list);
        break;
      }
      case "world_list_remove": {
        internalRemoveList(event.listId, Date.parse(event.ts) || Date.now());
        break;
      }
      case "world_seen_add": {
        internalSaveSeen(event.record);
        break;
      }
      case "world_seen_remove": {
        internalRemoveSeen(event.itemId, Date.parse(event.ts) || Date.now());
        break;
      }
      case "world_settings_update": {
        internalSaveSettings(event.settings);
        break;
      }
      case "world_snapshot": {
        mergeTombstones(event.tombstones);
        for (const f of event.filters) internalSaveFilter(f);
        for (const l of event.lists) internalSaveList(l);
        for (const r of event.seen) internalSaveSeen(r);
        internalSaveSettings(event.settings);
        // Lokale Einträge entfernen, die fremde Lösch-Notizen verdecken (257b).
        pruneTombstonedWorld();
        break;
      }
      case "request_snapshot": {
        sync.broadcast(buildSnapshot()).catch(() => {});
        break;
      }
    }
  });
}
