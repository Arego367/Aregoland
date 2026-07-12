/**
 * Safe-Space-Chat (11.11): der abgeschirmte Direkt-Raum je Kind als
 * SYSTEM-Gruppe über der bestehenden Gruppen-Mechanik.
 *
 * Kern-Trick: die Gruppen-Id ist DETERMINISTISCH aus der Kind-Id abgeleitet —
 * Kind- und Verwalter-Geräte legen ihren lokalen Spiegel unabhängig an und
 * landen trotzdem im selben Raum, ganz ohne Anlege-Abstimmung (und ohne
 * Server, eiserne Regel). Das KIND ist Owner und die Autorität über die volle
 * Runde: es kennt beide Verwalter (`getVerwalter`) und announced die
 * 3er-Liste über das bestehende `group_announce` (mit Offline-Outbox) — so
 * lernt jeder Verwalter auch den jeweils anderen. Ein Verwalter kennt aus
 * eigener Quelle nur sich + Kind (`aregoland_linked_children`) und legt genau
 * diesen Spiegel an; der Rest kommt vom Kind.
 *
 * Mitglieder folgen ausschließlich der Verwalter-Beziehung — der
 * GroupProfileScreen blendet bei `GroupMeta.system` alle Mitglieder-/
 * Verlassen-/Umbenennen-Aktionen aus.
 */
import {
  loadGroupMembers, saveGroupMembers, loadGroupMeta, saveGroupMeta,
  deleteGroupMembers, deleteGroupMeta,
  type GroupMember, type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { savePersistedChat, loadPersistedChats, removePersistedChat } from "@/app/lib/chats";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { getVerwalter, isChildAccount } from "@/app/auth/identity";
import { resolveSenderDisplayName } from "@/app/lib/app-helpers";
import i18n from "@/i18n/i18n";

const NAMESPACE = "aregoland-safe-space|";

/**
 * Leitet die Safe-Space-Gruppen-Id eines Kindes ab: SHA-256 über einen festen
 * Namensraum + die Kind-Geräte-Id, erste 12 Bytes hex → `group-<24hex>`
 * (dasselbe Format wie `generateGroupId`, aber reproduzierbar auf allen
 * beteiligten Geräten).
 */
export async function deriveSafeSpaceGroupId(childId: string): Promise<string> {
  const bytes = new TextEncoder().encode(NAMESPACE + childId);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(hash.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
  return `group-${hex}`;
}

/** Sync-Suche: Safe-Space-Gruppe eines Kindes über das `system`-Flag der Meta. */
export function findSafeSpaceGroupId(childId: string): string | null {
  try {
    const all = JSON.parse(localStorage.getItem("aregoland_group_meta") ?? "{}") as Record<string, GroupMeta>;
    for (const meta of Object.values(all)) {
      if (meta?.system?.kind === "safe-space" && meta.system.childId === childId) return meta.id;
    }
  } catch { /* korrupter Speicher → wie nicht vorhanden */ }
  return null;
}

function safeSpaceName(childName: string): string {
  return i18n.t("kreis.safeSpaceChatName", { name: childName });
}

function ensurePersistedChat(groupId: string, name: string): void {
  if (loadPersistedChats().some((c) => c.id === groupId)) return;
  savePersistedChat({
    id: groupId,
    name,
    avatarUrl: "",
    isGroup: true,
    lastMessage: "",
    roomId: groupId,
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    sortKey: Date.now(),
    unreadCount: 0,
  });
}

/**
 * Legt den lokalen Spiegel EINES Safe-Space-Raums an bzw. zieht ihn nach.
 * Gibt true zurück, wenn der Raum neu entstanden ist (→ announce fällig,
 * nur relevant auf der Kind-Seite).
 */
async function ensureOne(childId: string, childName: string, members: GroupMember[]): Promise<boolean> {
  const groupId = await deriveSafeSpaceGroupId(childId);
  const existing = loadGroupMeta(groupId);
  const created = !existing;
  const meta: GroupMeta = {
    id: groupId,
    name: existing?.name ?? safeSpaceName(childName),
    avatar: existing?.avatar,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    system: { kind: "safe-space", childId },
  };
  // Auch bei Bestand speichern: patcht das `system`-Flag nach, falls der
  // Raum zuerst über den announce-Bootstrap (ohne Flag) entstanden ist.
  if (created || !existing?.system) saveGroupMeta(meta);
  const current = loadGroupMembers(groupId);
  // Nur FEHLENDE Beziehungs-Mitglieder ergänzen, nichts überschreiben —
  // die vom Kind announcete Liste (z.B. der zweite Verwalter) bleibt erhalten.
  const missing = members.filter((m) => !current.some((c) => c.deviceId === m.deviceId));
  if (missing.length > 0) saveGroupMembers(groupId, [...current, ...missing]);
  ensurePersistedChat(groupId, meta.name);
  return created;
}

/**
 * App-Start-Hook (und bei `aregoland-linked-children-updated`): leitet alle
 * Safe-Space-Räume aus der Verwalter-Beziehung ab und räumt verwaiste weg.
 * Rückgabe: Gruppen-Ids, die frisch entstanden sind UND announced werden
 * sollen (nur die Kind-Seite announced — sie kennt die volle Runde).
 */
export async function ensureSafeSpaceGroups(me: { deviceId: string; displayName: string }): Promise<string[]> {
  const toAnnounce: string[] = [];
  const validChildIds = new Set<string>();
  if (isChildAccount()) {
    // Kind: EIN Raum für mich selbst, mit meinen Verwaltern als Mitgliedern.
    validChildIds.add(me.deviceId);
    const members: GroupMember[] = [
      { deviceId: me.deviceId, displayName: me.displayName, role: "owner" },
      ...getVerwalter().map((gid) => ({
        deviceId: gid,
        displayName: resolveSenderDisplayName(gid),
        role: "member" as const,
      })),
    ];
    const created = await ensureOne(me.deviceId, me.displayName, members);
    if (created) toAnnounce.push(await deriveSafeSpaceGroupId(me.deviceId));
  } else {
    // Verwalter: je verknüpftem Kind ein Raum. Das Kind steht als Owner im
    // Spiegel — sein announce darf so später die volle Runde nachziehen.
    for (const child of loadLinkedChildren()) {
      validChildIds.add(child.childId);
      await ensureOne(child.childId, child.displayName, [
        { deviceId: child.childId, displayName: child.displayName, role: "owner" },
        { deviceId: me.deviceId, displayName: me.displayName, role: "member" },
      ]);
    }
  }
  // Verwaiste Räume (Beziehung gelöst) NUR LOKAL abbauen — kein P2P-Event,
  // die Gegenseite räumt über ihren eigenen Ensure-Lauf.
  try {
    const all = JSON.parse(localStorage.getItem("aregoland_group_meta") ?? "{}") as Record<string, GroupMeta>;
    for (const meta of Object.values(all)) {
      if (meta?.system?.kind !== "safe-space") continue;
      if (validChildIds.has(meta.system.childId)) continue;
      deleteGroupMembers(meta.id);
      deleteGroupMeta(meta.id);
      removePersistedChat(meta.id);
    }
  } catch { /* korrupter Speicher → nichts abzubauen */ }
  return toAnnounce;
}
