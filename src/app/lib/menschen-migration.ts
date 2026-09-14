/** Einmal-Migration zur Big-Bang-Menschen-Welle (siehe Aufgabe 1021n).
 *
 * Bestehende Chats (aregoland_chats), Anruf-Historie (aregoland_call_log)
 * und Kontakte (aregoland_contacts) werden NICHT angefasst — die Aggregation
 * in {@link buildMenschenEntries} liest sie zur Laufzeit. Der Flag
 * aregoland_menschen_migrated_v1 markiert, dass die Big-Bang-Welle für
 * dieses Profil durchgelaufen ist, und dient als Hook-Punkt für künftige
 * Schema-Änderungen (v2, v3 …).
 */

import { loadCallLog } from "@/app/lib/calls";
import { loadPersistedChats } from "@/app/lib/chats";
import { loadContacts } from "@/app/auth/contacts";
import { writeLocal, localKey } from "@/app/lib/local-store";

const MIGRATION_KEY = localKey("aregoland_menschen_migrated_v1", {
  stays: "marker",
  why: "Einmal-Merker: die Menschen-Umstellung ist auf diesem Gerät gelaufen.",
});

export function isMenschenMigrationDone(): boolean {
  if (typeof localStorage === "undefined") return false;
  return !!localStorage.getItem(MIGRATION_KEY);
}

/** Idempotent: läuft pro Browser-Profil nur einmal. */
export function runMenschenMigrationOnce(): void {
  if (typeof localStorage === "undefined") return;
  if (localStorage.getItem(MIGRATION_KEY)) return;

  try {
    const chats = loadPersistedChats().length;
    const calls = loadCallLog().length;
    const contacts = loadContacts().length;
    console.log(
      `[Menschen-Migration v1] ${chats} Chats + ${calls} Anrufe + ${contacts} Kontakte → Aggregation aktiv`,
    );
    writeLocal(MIGRATION_KEY, new Date().toISOString());
  } catch (err) {
    console.warn("[Menschen-Migration v1] Fehler:", err);
  }
}
