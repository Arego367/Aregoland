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
 * eingehender `child_profile_self_edit`/`_updated` vom Kind) laufen über
 * {@link persistChildProfile} / {@link removeChildProfile} — die schreiben lokal,
 * reichern den linked-children-Cache an und verteilen. Was ein ANDERER Verwalter
 * gesetzt hat, meldet das Kind zurück ({@link adoptReportedChildProfile}, 1707).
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
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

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

/**
 * 1707: Das Profil, das das KIND zurückmeldet — also der Stand, den ein
 * Verwalter zuletzt gesetzt und das Kind übernommen hat. LWW über `updatedAt`
 * (der Zeitpunkt des setzenden Verwalters), das ganze Profil auf einmal: es wird
 * nie aus zwei Ständen zusammengesetzt. Landet im Kind-Profil-Speicher — dort,
 * woraus der Familien-Reiter, die Verwalter-Meldungen und die Kalender-Pillen
 * den Namen lesen (`getChildDisplayName`) — und reist an die eigenen Geräte.
 *
 * `childId` ist die Kennung des meldenden Kind-Geräts; abgelegt wird unter dem
 * Eintrag, den dieses Kind schon hat, sonst unter seiner Gruppen-Kennung.
 * `true`, wenn sich etwas geändert hat.
 */
export function adoptReportedChildProfile(childId: string, profile: ChildProfileEntry, storeKey: string): boolean {
  // 3900af: the guard is the core's (card 2, `childAccount`); the profiles are card 4's.
  if (!queryCard<boolean>(CoreCard.Account, { childAccount: { q: "profileGuard", child: String(childId ?? ""), storeKey: String(storeKey ?? ""), updatedAt: profile?.updatedAt ?? null } })) return false;
  if (!mergeIncomingChildProfile(storeKey, profile)) return false;
  reapplyChildProfilesToCache();
  syncUpsert(POT_CHILD, { childId: storeKey, profile } satisfies ChildProfileItem);
  return true;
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
