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
 * — die schreiben lokal, reichern den linked-children-Cache an und verteilen.
 *
 * Merge/Lösch-Notizen/Abgleich: zentral im gemeinsamen Daten-Verteiler
 * (sync-engine.ts, Topf `child_profile`).
 */

import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import {
  loadChildProfiles,
  writeChildProfileEntry,
  mergeIncomingChildProfile,
  removeChildProfileLocal,
  reapplyChildProfilesToCache,
  type ChildProfileEntry,
} from "@/app/lib/guardian-children";

// Topf-Name (zugleich Lösch-Notiz-Topf).
const POT_CHILD = definePot<ChildProfileItem>("child_profile");

/** Wire-Gestalt: das Profil reist mit seiner Kind-ID als Topf-Eintrag. */
interface ChildProfileItem {
  childId: string;
  profile: ChildProfileEntry;
}

// ── Schreibseite (lokale Verwalter-Aktion → lokal speichern + verteilen) ─────

/**
 * Schreibt einen Kind-Profil-Patch lokal, reichert den linked-children-Cache an
 * und verteilt den gespeicherten Stand an die eigenen Geräte. Einziger
 * Schreib-Chokepoint für Verwalter-seitige Profil-Änderungen.
 */
export function persistChildProfile(childId: string, patch: ChildProfileEntry): void {
  const stored = writeChildProfileEntry(childId, patch);
  if (!stored) return;
  reapplyChildProfilesToCache();
  syncUpsert(POT_CHILD, { childId, profile: stored } satisfies ChildProfileItem);
}

/** Entfernt ein Kind-Profil lokal und verteilt das Entfernen. */
export function removeChildProfile(childId: string): void {
  removeChildProfileLocal(childId);
  syncRemove(POT_CHILD, childId);
}

// ── Registrierung am Verteiler ────────────────────────────────────────────────

let childProfileSyncWired = false;

export function initChildProfileSync(): void {
  if (childProfileSyncWired) return;
  childProfileSyncWired = true;

  registerSyncPot<ChildProfileItem>({
    pot: POT_CHILD,
    idOf: (item) => item.childId,
    updatedAtOf: (item) => item.profile?.updatedAt ?? "",
    applyUpsert: (item) => mergeIncomingChildProfile(item.childId, item.profile),
    applyRemove: (childId) => removeChildProfileLocal(childId),
    readState: () =>
      Object.entries(loadChildProfiles()).map(([childId, profile]) => ({ childId, profile })),
    afterApply: (applied, removedIds) => {
      if (applied.length) reapplyChildProfilesToCache();
      if (removedIds.length) window.dispatchEvent(new Event("aregoland-child-profile-updated"));
    },
  });
}
