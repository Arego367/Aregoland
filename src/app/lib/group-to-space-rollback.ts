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
import { writeLocal, localKey } from "@/app/lib/local-store";
import { SPACES_KEY } from "@/app/lib/spaces-domain";

const ROLLBACK_KEY = localKey("aregoland_group_to_space_rollback_v1_done", {
  stays: "marker",
  why: "Einmal-Merker: das Aufräumen der Stub-Räume ist auf diesem Gerät gelaufen.",
});

interface StoredSpace {
  id: string;
  isImplicit?: boolean;
  members?: Array<{ deviceId: string }>;
  [key: string]: unknown;
}

export function runGroupToSpaceRollbackOnce(): void {
  if (typeof localStorage === "undefined") return;
  if (localStorage.getItem(ROLLBACK_KEY)) return;

  try {
    const raw = localStorage.getItem(SPACES_KEY);
    if (!raw) {
      writeLocal(ROLLBACK_KEY, new Date().toISOString());
      return;
    }
    const all = JSON.parse(raw) as StoredSpace[];
    if (!Array.isArray(all) || all.length === 0) {
      writeLocal(ROLLBACK_KEY, new Date().toISOString());
      return;
    }

    let removed = 0;
    let kept = 0;
    const remaining = all.filter((sp) => {
      if (sp.isImplicit !== true) return true;
      const memberCount = Array.isArray(sp.members) ? sp.members.length : 0;
      if (memberCount <= 1) {
        removed++;
        return false;
      }
      kept++;
      return true;
    });

    if (removed > 0) {
      writeLocal(SPACES_KEY, JSON.stringify(remaining));
      notifySpacesChanged();
    }

    writeLocal(ROLLBACK_KEY, new Date().toISOString());

    if (removed > 0 || kept > 0) {
      console.log(
        `[Group-to-Space-Rollback v1] ${removed} Stub-Räume entfernt, ${kept} mehrgliedrige implizite Räume belassen`,
      );
    }
  } catch (err) {
    console.warn("[Group-to-Space-Rollback v1] Fehler:", err);
  }
}
