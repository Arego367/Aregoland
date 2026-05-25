/**
 * Welt — Device-Sync (Aufgabe 1382).
 *
 * Verteilt Welt-Filter, Welt-Listen, Gesehen-Status und Welt-Einstellungen
 * zwischen verknüpften Geräten desselben EUDI-Hash über den
 * `device-sync.ts`-Kanal. Pattern wie `tasks-sync.ts` und `calendar-sync.ts`
 * (Welle 1226). Konfliktauflösung: Last-Write-Wins via `updatedAt`.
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
} from "./world-storage";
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
  broadcast({ type: "world_list_remove", listId, ts: nowIso() });
}

export function broadcastSeenAdd(record: WorldSeenRecord): void {
  broadcast({ type: "world_seen_add", record, ts: nowIso() });
}

export function broadcastSeenRemove(itemId: string): void {
  broadcast({ type: "world_seen_remove", itemId, ts: nowIso() });
}

export function broadcastSettings(settings: WorldSettings): void {
  broadcast({ type: "world_settings_update", settings, ts: nowIso() });
}

// ── Snapshot-Build (Antwort auf request_snapshot) ────────────────────────────

function buildSnapshot(): DeviceSyncEvent {
  return {
    type: "world_snapshot",
    filters: listFilters(),
    lists: listLists(),
    seen: listSeen(),
    settings: loadWorldSettings(),
    ts: nowIso(),
  };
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
        internalRemoveFilter(event.filterId);
        break;
      }
      case "world_list_add":
      case "world_list_update": {
        internalSaveList(event.list);
        break;
      }
      case "world_list_remove": {
        internalRemoveList(event.listId);
        break;
      }
      case "world_seen_add": {
        internalSaveSeen(event.record);
        break;
      }
      case "world_seen_remove": {
        internalRemoveSeen(event.itemId);
        break;
      }
      case "world_settings_update": {
        internalSaveSettings(event.settings);
        break;
      }
      case "world_snapshot": {
        for (const f of event.filters) internalSaveFilter(f);
        for (const l of event.lists) internalSaveList(l);
        for (const r of event.seen) internalSaveSeen(r);
        internalSaveSettings(event.settings);
        break;
      }
      case "request_snapshot": {
        sync.broadcast(buildSnapshot()).catch(() => {});
        break;
      }
    }
  });
}
