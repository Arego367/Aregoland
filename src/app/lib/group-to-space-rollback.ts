/** Einmal-Rollback der 1160c Group-Chat → impliziter Raum-Migration (1167a).
 *
 * Die 1160c-Migration hat aus jedem `PersistedChat` mit `isGroup=true` einen
 * impliziten Raum erzeugt — ohne Mitglieder-Liste, da die Stub-Infrastruktur
 * nie eine persistiert hat. Ergebnis im Bestand: implizite Räume mit nur dem
 * Gründer. Die Vision „alle Gruppen sind Räume" ist verworfen — diese Stubs
 * werden einmalig weggeräumt.
 *
 * Safety-Net: Räume mit `isImplicit=true` UND ≥2 Mitgliedern werden NICHT
 * gelöscht. Sie sind nach Faktenlage nicht möglich, aber falls doch — Sub c
 * räumt das `isImplicit`-Flag eh weg, dann sind sie reguläre Räume.
 *
 * Idempotent über Marker `aregoland_group_to_space_rollback_v1_done`.
 */

import { notifySpacesChanged } from "./spaces-events";
import { localKey } from "@/app/lib/local-store";
import { houseRolesAct } from "@/app/lib/core/house-core";

const ROLLBACK_KEY = localKey("aregoland_group_to_space_rollback_v1_done", {
  stays: "marker",
  why: "Einmal-Merker: das Aufräumen der Stub-Räume ist auf diesem Gerät gelaufen.",
});

// 4012h: der Lauf geht im Kern (`core/src/cards/house/rollback_notices.rs`,
// Start-Modul) über den Haus-Speicher und den Merker; hier bleiben das
// Ereignis und die Protokollzeilen.
void ROLLBACK_KEY;

type Rolled = { changed?: boolean; removed?: number; kept?: number; failed?: boolean };

export function runGroupToSpaceRollbackOnce(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const out = houseRolesAct<Rolled>("runGroupToSpaceRollbackOnce", {});
    if (out.failed) {
      console.warn("[Group-to-Space-Rollback v1] Fehler: der Haus-Speicher ließ sich nicht lesen");
      return;
    }
    if (out.changed) notifySpacesChanged();
    const removed = out.removed ?? 0, kept = out.kept ?? 0;
    if (removed > 0 || kept > 0) {
      console.log(
        `[Group-to-Space-Rollback v1] ${removed} Stub-Räume entfernt, ${kept} mehrgliedrige implizite Räume belassen`,
      );
    }
  } catch (err) {
    console.warn("[Group-to-Space-Rollback v1] Fehler:", err);
  }
}
