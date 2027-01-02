/**
 * Kind-Geräte-Gedächtnis — Device-Sync (1403).
 *
 * Das Gedächtnis aus `child-device-aliases.ts` (welche Geräte-Kennungen EIN
 * Kind je hatte) ist der Weg zu allem, was ein Verwalter über sein Kind hält:
 * Profil, Taschengeld, Punkte. Diese Daten reisen zwischen den eigenen Geräten
 * des Verwalters — der Weg dorthin muss mit, sonst kommt auf einem neu
 * eingerichteten Gerät das Kassenbuch an und die Karte behauptet trotzdem,
 * es sei noch kein Taschengeld eingerichtet.
 *
 * Eigenes Modul, bewusst NICHT im Auflöser: der wird von den kind-gebundenen
 * Speichern ganz unten benutzt und darf den Abgleich-Baum nicht einfangen
 * (11 Circle Module 11.33). Er bietet dafür lesen / hineinfalten / melden an;
 * dieses Modul verkabelt es am Verteiler.
 *
 * Merge: VEREINIGUNG je Gerät (Gruppen-Geschichte, AL-ID), nicht LWW — siehe
 * `mergeChildAliasMemory`. Löschen reist nicht: jedes Gerät räumt selbst gegen
 * die Server-Liste auf (R6), und keine Lösch-Notiz eines Geräts mit halbem
 * Stand kappt den Weg auf den anderen.
 */

import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import {
  readChildAliasMemory,
  mergeChildAliasMemory,
  onChildAliasMemoryChange,
  type ChildAliasMemoryItem,
} from "@/app/lib/child-device-aliases";
import { loadLinkedChildren, reapplyChildOwnNamesToCache, reapplyChildProfilesToCache } from "@/app/lib/guardian-children";
import { SHARED_PROFILES_CHANGED_EVENT } from "@/app/lib/shared-contact-profiles";

const POT_CHILD_ALIAS_MEMORY = definePot<ChildAliasMemoryItem>("child_alias_memory");

/** Die Kind-Karten lesen neu, sobald ein Weg hereinkam (KreisScreen, FamilyTab). */
export const CHILD_ALIAS_MEMORY_EVENT = "aregoland-child-alias-memory-updated";

/** A burst of contacts from an own device is answered once. */
const NAMES_AFTER_MS = 300;

/**
 * 4476is: a child's name comes from its contact entry or shared profile. On a
 * freshly joined device the server's list of children is there before the own
 * devices sent the contacts, so the names are filled in when those arrive.
 */
function watchChildNames(): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = null;
      if (loadLinkedChildren().length > 0) reapplyChildOwnNamesToCache();
    }, NAMES_AFTER_MS);
  };
  window.addEventListener("aregoland-contacts-changed", soon);
  window.addEventListener(SHARED_PROFILES_CHANGED_EVENT, soon);
}

let childAliasMemorySyncWired = false;

export function initChildAliasMemorySync(): void {
  if (childAliasMemorySyncWired) return;
  childAliasMemorySyncWired = true;
  watchChildNames();

  registerSyncPot<ChildAliasMemoryItem>({
    pot: POT_CHILD_ALIAS_MEMORY,
    idOf: (item) => item.childId,
    updatedAtOf: (item) => item.changedAt ?? "",
    applyUpsert: (item) => mergeChildAliasMemory(item),
    applyRemove: () => false,
    readState: readChildAliasMemory,
    afterApply: (applied) => {
      if (!applied.length) return;
      // Ein neuer Weg kann einen Namen freilegen, der am alten Gerät hängt.
      reapplyChildProfilesToCache();
      window.dispatchEvent(new Event(CHILD_ALIAS_MEMORY_EVENT));
    },
  });

  onChildAliasMemoryChange((items) => {
    for (const item of items) syncUpsert(POT_CHILD_ALIAS_MEMORY, item);
  });
  // Was vor diesem Stand schon gemerkt war, kennt die Änderungs-Historie nicht.
  syncBackfillOnce(POT_CHILD_ALIAS_MEMORY, readChildAliasMemory);
}
