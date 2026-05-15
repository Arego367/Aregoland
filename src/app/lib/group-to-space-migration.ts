/** Einmal-Migration zur Räume-Konsolidierung (1160c).
 *
 * Aregoland hatte zwei strukturell verwaiste Group-Konstrukte —
 * `PersistedChat.isGroup` und `Contact.type='group'` — ohne Erstell-Flow und
 * ohne Member-Persistenz. Mit der Multi-Member-Chat-Welle (1160) ist die
 * einzige Multi-Party-Infrastruktur "Räume". Diese Migration konsolidiert:
 * jeder als Group markierte PersistedChat wird in einen impliziten Raum
 * (siehe `spaces-recycling.ts`, 1160a) überführt — Raum-Name = Group-Label,
 * eigene Identity = Gründer. Eingeladene Mitglieder bekommen die normale
 * Raum-Einladung über den bestehenden Sync-Pfad (1146).
 *
 * Hinweis: In heutigen Beständen führt `isGroup` nie eine Member-Liste — die
 * Stub-Infrastruktur hat sie nie persistiert. Die Migration arbeitet daher
 * mit leerem Member-Set (nur Gründer). Bei vorhandenem identischen Mitglieder-
 * Set wird der bestehende Raum wiederverwendet (kein Duplikat).
 *
 * Idempotent — Marker `aregoland_group_to_space_migration_v1_done` verhindert
 * Doppel-Lauf.
 */

import { loadPersistedChats, clearHistory, clearPendingMessages } from "@/app/lib/chats";
import {
  findSpaceByMemberSet,
  createImplicitSpace,
} from "@/app/lib/spaces-recycling";

const MIGRATION_KEY = "aregoland_group_to_space_migration_v1_done";
const CHATS_KEY = "aregoland_chats";

export function isGroupToSpaceMigrationDone(): boolean {
  if (typeof localStorage === "undefined") return false;
  return !!localStorage.getItem(MIGRATION_KEY);
}

/** Läuft pro Browser-Profil nur einmal. */
export function runGroupToSpaceMigrationOnce(): void {
  if (typeof localStorage === "undefined") return;
  if (localStorage.getItem(MIGRATION_KEY)) return;

  try {
    const chats = loadPersistedChats();
    const groupChats = chats.filter((c) => c.isGroup === true);

    if (groupChats.length === 0) {
      localStorage.setItem(MIGRATION_KEY, new Date().toISOString());
      return;
    }

    let migrated = 0;
    let reused = 0;
    let skipped = 0;

    for (const chat of groupChats) {
      const memberIds: string[] = [];
      const existing = findSpaceByMemberSet(memberIds);
      if (existing) {
        reused++;
        continue;
      }
      const created = createImplicitSpace(memberIds, chat.name);
      if (created) {
        migrated++;
      } else {
        skipped++;
        continue;
      }

      // Verwaiste P2P-History und Pending-Queue des Stub-Chats entfernen.
      if (chat.roomId && chat.roomId.includes(":")) {
        clearHistory(chat.roomId);
        clearPendingMessages(chat.roomId);
      }
    }

    // Alte Group-Chats aus der Liste streichen — kein Parallel-Bestand.
    const remaining = chats.filter((c) => c.isGroup !== true);
    localStorage.setItem(CHATS_KEY, JSON.stringify(remaining));

    localStorage.setItem(MIGRATION_KEY, new Date().toISOString());
    console.log(
      `[Group-to-Space-Migration v1] ${migrated} migriert, ${reused} bestehende Räume wiederverwendet, ${skipped} ohne Identity übersprungen`,
    );
  } catch (err) {
    console.warn("[Group-to-Space-Migration v1] Fehler:", err);
  }
}
