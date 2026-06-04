/**
 * Kind-Profil — Device-Sync (Aufgabe 368i / A2).
 *
 * Verteilt die Verwalter-seitigen Kind-Profile (`aregoland_child_profiles`,
 * 2.5.7 — Name, Avatar, Adressen …) Ende-zu-Ende zwischen den eigenen
 * verknüpften Geräten desselben EUDI-Hash über den `device-sync.ts`-Kanal. Das
 * macht den lokal gepflegten Profil-Speicher zur DAUERHAFTEN Namensquelle des
 * Verwalters — unabhängig vom Server (der ab A3/368j keine Kind-Namen mehr im
 * Klartext hält). Konfliktauflösung: Last-Write-Wins via `updatedAt`.
 *
 * Quelle der Wahrheit für die VERKNÜPFUNG (welche Kinder existieren) bleibt der
 * Server (`auth_ok.linked_children`). Hier läuft nur das PROFIL mit. Überlebt
 * Reinstall, sobald ein anderes eigenes Gerät online ist (oder das Kind P2P
 * nachsynct) — der bestätigte Reinstall-Trade-off, kein Server-Block.
 *
 * Schreibseite: alle Verwalter-seitigen Profil-Schreibstellen (FamilyTab-Editor,
 * eingehender `child_profile_sync`/`_self_edit`/`_updated` vom Kind oder zweiten
 * Verwalter) laufen über {@link persistChildProfile} / {@link removeChildProfile}
 * — die schreiben lokal, reichern den linked-children-Cache an und broadcasten.
 *
 * Empfangsseite: `child_profile_upsert/_remove/_snapshot` mergen via LWW (kein
 * Re-Broadcast → keine Schleife). Auf `request_snapshot` antwortet jedes Gerät
 * mit dem kompletten Profil-Stand.
 */

import { getDeviceSync, type DeviceSyncEvent } from "@/app/lib/device-sync";
import {
  loadChildProfiles,
  writeChildProfileEntry,
  mergeIncomingChildProfile,
  removeChildProfileLocal,
  reapplyChildProfilesToCache,
  type ChildProfileEntry,
} from "@/app/lib/guardian-children";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
  exportTombstones,
  mergeTombstones,
} from "@/app/lib/device-sync-tombstones";

// Lösch-Notiz-Topf (Aufgabe 370).
const POT_CHILD = "child_profile";

function nowIso(): string {
  return new Date().toISOString();
}

function broadcast(event: DeviceSyncEvent): void {
  getDeviceSync().broadcast(event).catch(() => {});
}

/** LWW-Merge mit Lösch-Notiz-Schutz (257b): verdeckt eine Notiz den Stand, kein Annehmen. */
function mergeProfileGuarded(childId: string, profile: ChildProfileEntry): boolean {
  const tsMs = Date.parse(profile.updatedAt ?? "") || 0;
  if (isResurrection(POT_CHILD, childId, tsMs)) return false;
  if (mergeIncomingChildProfile(childId, profile)) {
    clearTombstone(POT_CHILD, childId);
    return true;
  }
  return false;
}

// ── Schreibseite (lokale Verwalter-Aktion → lokal speichern + broadcasten) ────

/**
 * Schreibt einen Kind-Profil-Patch lokal, reichert den linked-children-Cache an
 * und broadcastet den gespeicherten Stand an die eigenen Geräte. Einziger
 * Schreib-Chokepoint für Verwalter-seitige Profil-Änderungen.
 */
export function persistChildProfile(childId: string, patch: ChildProfileEntry): void {
  const stored = writeChildProfileEntry(childId, patch);
  if (!stored) return;
  clearTombstone(POT_CHILD, childId); // frischer (jüngerer) Stand überholt eine alte Lösch-Notiz
  reapplyChildProfilesToCache();
  broadcast({ type: "child_profile_upsert", childId, profile: stored, ts: nowIso() });
}

/** Entfernt ein Kind-Profil lokal und broadcastet das Entfernen. */
export function removeChildProfile(childId: string): void {
  markTombstone(POT_CHILD, childId, Date.now());
  if (removeChildProfileLocal(childId)) {
    broadcast({ type: "child_profile_remove", childId, ts: nowIso() });
  }
}

// ── Snapshot-Build (Antwort auf request_snapshot) ────────────────────────────

function buildSnapshot(): DeviceSyncEvent {
  return {
    type: "child_profile_snapshot",
    profiles: loadChildProfiles(),
    tombstones: exportTombstones([POT_CHILD]),
    ts: nowIso(),
  };
}

/** 370: lokale Profile entfernen, die fremde Lösch-Notizen verdecken. */
function pruneTombstonedChildProfiles(): boolean {
  let changed = false;
  for (const [childId, profile] of Object.entries(loadChildProfiles())) {
    if (isResurrection(POT_CHILD, childId, Date.parse(profile.updatedAt ?? "") || 0)) {
      if (removeChildProfileLocal(childId)) changed = true;
    }
  }
  return changed;
}

// ── Init: Empfangs-Listener am Device-Sync registrieren (idempotent) ─────────

let childProfileSyncWired = false;

export function initChildProfileSync(): void {
  if (childProfileSyncWired) return;
  childProfileSyncWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event) => {
    switch (event.type) {
      case "child_profile_upsert": {
        if (mergeProfileGuarded(event.childId, event.profile)) {
          reapplyChildProfilesToCache();
        }
        break;
      }
      case "child_profile_remove": {
        markTombstone(POT_CHILD, event.childId, Date.parse(event.ts) || Date.now());
        if (removeChildProfileLocal(event.childId)) {
          window.dispatchEvent(new Event("aregoland-child-profile-updated"));
        }
        break;
      }
      case "child_profile_snapshot": {
        mergeTombstones(event.tombstones);
        let changed = false;
        for (const [childId, profile] of Object.entries(event.profiles)) {
          if (mergeProfileGuarded(childId, profile)) changed = true;
        }
        if (pruneTombstonedChildProfiles()) changed = true;
        if (changed) reapplyChildProfilesToCache();
        break;
      }
      case "request_snapshot": {
        if (Object.keys(loadChildProfiles()).length > 0) {
          sync.broadcast(buildSnapshot()).catch(() => {});
        }
        break;
      }
    }
  });
}
