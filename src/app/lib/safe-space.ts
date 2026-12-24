/**
 * Rückbau des früheren Safe-Space-Chats (war 11.11). Die deterministische
 * System-Gruppe je Kind wird NICHT mehr erzeugt — der Kind-Chat ist wieder der
 * normale 1:1-Chat (Aras 609cu: kein „Geschützt"-Überbau, kein separater Raum).
 *
 * Diese Funktion räumt schon entstandene Safe-Space-Räume beim App-Start
 * restlos ab (Meta + Mitglieder + persistierter Chat) — sonst bliebe der Raum
 * als Geister-Kontakt „Geschützter Raum <Kind>" unter Menschen stehen (der Bug
 * aus 609cu). Rein lokal, kein Server.
 */
import {
  deleteGroupMembers, deleteGroupMeta, type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { removePersistedChat } from "@/app/lib/chats";
import { readLocal } from "@/app/lib/local-store";

export function purgeSafeSpaceGroups(): void {
  try {
    const all = JSON.parse(readLocal("aregoland_group_meta") ?? "{}") as Record<string, GroupMeta>;
    for (const meta of Object.values(all)) {
      if (meta?.system?.kind !== "safe-space") continue;
      deleteGroupMembers(meta.id);
      deleteGroupMeta(meta.id);
      removePersistedChat(meta.id);
    }
  } catch { /* korrupter Speicher → nichts abzubauen */ }
}
