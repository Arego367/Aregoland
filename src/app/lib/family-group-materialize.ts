/**
 * Familien-Gruppen als reguläre Gruppen-Karten projizieren (757l Teil 2).
 *
 * Die Familien-Gruppe (`family-group.ts`, das explizite Momente-Publikum, 11.15)
 * ist bisher KEIN Gruppen-Chat — sie taucht nie in der Gruppen-Liste auf. Damit
 * die Familie als NORMALE Gruppen-Karte läuft (Gruppen-Chat/Momente/geteilte
 * Inhalte + die 757-Bereiche), spiegeln wir jede Familien-Gruppe, in der ich
 * Mitglied bin, LOKAL in die Gruppen-Engine: ein `PersistedChat` (isGroup) +
 * `GroupMeta` mit `system.kind:"family"` (gesperrt wie eine System-Gruppe) +
 * `aregoland_group_members`. Der Gruppen-Chat/-Fanout nutzt danach die Familien-
 * Mitglieder — die 609cc-Runde bleibt die Grenze.
 *
 * REIN LOKAL, kein Server, kein P2P: die Familien-Gruppe selbst reist bereits
 * P2P (`family-group.ts`); dies ist nur die lokale Projektion in die Engine.
 * Die Mitglied-Namen liefert der Aufrufer (`resolveName`), damit dieses Modul
 * keinen UI-Resolver importiert. Idempotent.
 */
import { groupsForMember, type FamilyGroup } from "@/app/lib/family-group";
import { savePersistedChat, loadPersistedChats, removePersistedChat } from "@/app/lib/chats";
import {
  saveGroupMeta,
  loadGroupMeta,
  deleteGroupMeta,
  saveGroupMembers,
  deleteGroupMembers,
  type GroupMember,
} from "@/app/lib/menschen-group-members";

/** Ist diese Gruppen-/Chat-Id eine (materialisierte) Familien-Gruppe? */
export function isFamilyGroup(id: string): boolean {
  return loadGroupMeta(id)?.system?.kind === "family";
}

function projectOne(
  g: FamilyGroup,
  myDeviceId: string,
  resolveName: (deviceId: string) => string,
  defaultName: string,
  formatFamilyName: (creatorName: string) => string,
): void {
  const members: GroupMember[] = g.members.map((m) => ({
    deviceId: m.deviceId,
    displayName: m.deviceId === myDeviceId ? defaultName : resolveName(m.deviceId),
    role: m.deviceId === g.creatorId ? "owner" : m.role === "guardian" ? "admin" : "member",
  }));
  // Karten-/Gruppen-Name aus dem ERSTELLER ableiten (NICHT aus meinem eigenen
  // Namen): ein Kind getrennter Eltern hat ZWEI Familien-Karten — die müssen
  // unterscheidbar sein („Familie von Mama" vs. „Familie von Papa"), sonst trügen
  // beim Kind beide den eigenen Kind-Namen. Ein selbst gesetzter Name (g.name) sticht.
  const creatorName = g.creatorId === myDeviceId ? defaultName : resolveName(g.creatorId);
  const groupName = g.name || formatFamilyName(creatorName);
  // Reihenfolge zählt (757bh): savePersistedChat ZUERST — es dispatcht selbst KEIN
  // Event. saveGroupMeta/saveGroupMembers feuern dagegen synchron „group-members-
  // changed", was den KreisScreen-Refresh auslöst. Käme der Chat zuletzt, läse der
  // Refresh (durch die früheren Saves) einen noch fehlenden Chat → beim Kind bliebe
  // „Noch keine Gruppe" bis zum Reload, obwohl die Daten gleich danach da sind.
  savePersistedChat({
    id: g.id,
    name: groupName,
    avatarUrl: "",
    isGroup: true,
    lastMessage: "",
    time: "",
    sortKey: Date.now(),
    unreadCount: 0,
    roomId: g.id,
  });
  saveGroupMeta({
    id: g.id,
    name: groupName,
    createdAt: loadGroupMeta(g.id)?.createdAt || new Date().toISOString(),
    system: { kind: "family" },
  });
  // ZULETZT — dispatcht „group-members-changed" → KreisScreen-Refresh; Chat + Meta
  // sind dann schon geschrieben, also zieht der Refresh die Karte sofort nach.
  saveGroupMembers(g.id, members);
}

/**
 * Spiegelt alle Familien-Gruppen, in denen `myDeviceId` Mitglied ist, in die
 * Gruppen-Engine (PersistedChat + GroupMeta(family) + Mitglieder) und ENTFERNT
 * die Projektion von Familien, in denen ich nicht mehr bin. Liefert true, wenn
 * mindestens eine Familie projiziert oder eine verwaiste entfernt wurde.
 */
export function materializeFamilyGroups(
  myDeviceId: string,
  resolveName: (deviceId: string) => string,
  defaultName: string,
  formatFamilyName: (creatorName: string) => string,
): boolean {
  if (!myDeviceId) return false;
  const groups = groupsForMember(myDeviceId);
  const wanted = new Set(groups.map((g) => g.id));
  for (const g of groups) projectOne(g, myDeviceId, resolveName, defaultName, formatFamilyName);

  // Verwaiste Familien-Projektionen entfernen (Familie aufgelöst / ich raus).
  let removed = false;
  for (const c of loadPersistedChats()) {
    if (loadGroupMeta(c.id)?.system?.kind === "family" && !wanted.has(c.id)) {
      removePersistedChat(c.id);
      deleteGroupMeta(c.id);
      deleteGroupMembers(c.id);
      removed = true;
    }
  }
  return groups.length > 0 || removed;
}
