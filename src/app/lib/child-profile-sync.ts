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

function nowIso(): string {
  return new Date().toISOString();
}

function broadcast(event: DeviceSyncEvent): void {
  getDeviceSync().broadcast(event).catch(() => {});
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
  reapplyChildProfilesToCache();
  broadcast({ type: "child_profile_upsert", childId, profile: stored, ts: nowIso() });
}

/** Entfernt ein Kind-Profil lokal und broadcastet das Entfernen. */
export function removeChildProfile(childId: string): void {
  if (removeChildProfileLocal(childId)) {
    broadcast({ type: "child_profile_remove", childId, ts: nowIso() });
  }
}

// ── Snapshot-Build (Antwort auf request_snapshot) ────────────────────────────

function buildSnapshot(): DeviceSyncEvent {
  return { type: "child_profile_snapshot", profiles: loadChildProfiles(), ts: nowIso() };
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
        if (mergeIncomingChildProfile(event.childId, event.profile)) {
          reapplyChildProfilesToCache();
        }
        break;
      }
      case "child_profile_remove": {
        if (removeChildProfileLocal(event.childId)) {
          window.dispatchEvent(new Event("aregoland-child-profile-updated"));
        }
        break;
      }
      case "child_profile_snapshot": {
        let changed = false;
        for (const [childId, profile] of Object.entries(event.profiles)) {
          if (mergeIncomingChildProfile(childId, profile)) changed = true;
        }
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
