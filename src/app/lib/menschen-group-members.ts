/**
 * Lokale Mitglieder-Schicht für Chat-Gruppen (Aufgabe 1188).
 *
 * Eine Gruppe ist eine lokale Aggregations-Einheit: `groupId` (UUID),
 * Name, Avatar, Mitglieder-Liste. Persistiert ausschließlich pro Gerät —
 * Server-Sync für Gruppen folgt später. Beim Hinzufügen/Entfernen eines
 * Mitglieds passiert nichts auf der Gegenseite (keine Gruppen-Bekanntmachung
 * via P2P); ein Empfänger sieht eine Gruppe erst, sobald er die erste
 * Nachricht darin bekommt — der Sender hängt im `_t: 'group_msg'`-Paket
 * die Gruppen-Metadaten mit, und der Empfänger legt seinen lokalen Spiegel
 * der Gruppe an (siehe `applyGroupContext` in der P2P-Empfangs-Schicht).
 *
 * `aregoland_group_settings` (`menschen-groups.ts`) bleibt für die Pro-Gruppe-
 * Einstellungen aus 4.8 (hideCallButtons) zuständig; hier liegt nur die
 * Mitglieder- und Metadaten-Schicht.
 */
import { removeGroupEventPendingForGroup } from "@/app/lib/group-event-pending";
import { GROUP_ROOM_PREFIX, isGroupRoomId, isFamilyGroupRoomId } from "@/app/lib/room-id";

export type GroupMemberRole = "owner" | "admin" | "member";

export interface GroupMember {
  deviceId: string;
  displayName: string;
  avatar?: string;
  role?: GroupMemberRole;
}

export interface GroupMeta {
  id: string;
  name: string;
  avatar?: string;
  createdAt: string;
  /**
   * System-Gruppe (11.11): automatisch aus einer Beziehung abgeleitet und
   * verwaltet — Mitglieder/Name/Verlassen sind in der UI gesperrt.
   * `safe-space` = geschützter Raum Kind + Verwalter, `childId` ist das Kind.
   */
  system?: { kind: "safe-space"; childId: string } | { kind: "family" };
}

const MEMBERS_KEY = "aregoland_group_members";
const META_KEY = "aregoland_group_meta";
const CHANGED_EVENT = "aregoland-group-members-changed";

// ── Helpers ──────────────────────────────────────────────────────────────────

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

function dispatchChanged(groupId: string | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { groupId } }));
}

export function subscribeGroupMembersChanged(handler: (groupId: string | null) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (e: Event) => {
    const detail = (e as CustomEvent<{ groupId?: string }>).detail;
    handler(detail?.groupId ?? null);
  };
  window.addEventListener(CHANGED_EVENT, listener);
  return () => window.removeEventListener(CHANGED_EVENT, listener);
}

// ── Mitglieder ──────────────────────────────────────────────────────────────

function readAllMembers(): Record<string, GroupMember[]> {
  return readJson<Record<string, GroupMember[]>>(MEMBERS_KEY, {});
}

function writeAllMembers(map: Record<string, GroupMember[]>): void {
  writeJson(MEMBERS_KEY, map);
}

export function loadGroupMembers(groupId: string): GroupMember[] {
  return readAllMembers()[groupId] ?? [];
}

export function saveGroupMembers(groupId: string, members: GroupMember[]): void {
  const all = readAllMembers();
  all[groupId] = members;
  writeAllMembers(all);
  dispatchChanged(groupId);
}

export function addGroupMember(groupId: string, member: GroupMember): GroupMember[] {
  const current = loadGroupMembers(groupId);
  const idx = current.findIndex((m) => m.deviceId === member.deviceId);
  const next = current.slice();
  if (idx >= 0) {
    next[idx] = { ...current[idx], ...member, role: current[idx].role ?? member.role ?? "member" };
  } else {
    next.push({ role: "member", ...member });
  }
  saveGroupMembers(groupId, next);
  return next;
}

export function removeGroupMember(groupId: string, deviceId: string): GroupMember[] {
  const current = loadGroupMembers(groupId);
  const next = current.filter((m) => m.deviceId !== deviceId);
  if (next.length === current.length) return current;
  saveGroupMembers(groupId, next);
  return next;
}

export function setGroupMemberRole(groupId: string, deviceId: string, role: GroupMemberRole): void {
  const current = loadGroupMembers(groupId);
  const idx = current.findIndex((m) => m.deviceId === deviceId);
  if (idx < 0) return;
  const next = current.slice();
  next[idx] = { ...current[idx], role };
  saveGroupMembers(groupId, next);
}

export function deleteGroupMembers(groupId: string): void {
  const all = readAllMembers();
  if (!(groupId in all)) return;
  delete all[groupId];
  writeAllMembers(all);
  dispatchChanged(groupId);
}

export function isGroupOwner(groupId: string, deviceId: string): boolean {
  return loadGroupMembers(groupId).some((m) => m.deviceId === deviceId && m.role === "owner");
}

/**
 * 301-Gruppen-Ausnahme (4.12): true, wenn `deviceId` Mitglied IRGENDEINER
 * lokalen Chat-Gruppe ist. Scannt alle Mitglieder-Listen in
 * `aregoland_group_members`. Basis dafür, dass bei `unknown_policy === "block"`
 * die Gruppen-Pakete eines Mit-Mitglieds durchkommen, obwohl er kein direkter
 * Einzelkontakt ist (man teilt ja dieselbe Gruppe).
 */
export function isMemberOfAnyGroup(deviceId: string): boolean {
  if (!deviceId) return false;
  const all = readAllMembers();
  for (const members of Object.values(all)) {
    if (members.some((m) => m.deviceId === deviceId)) return true;
  }
  return false;
}

const GROUP_TRAFFIC_TYPES = new Set([
  "group_msg",
  "group_file_start",
  "group_file_chunk",
  "group_event",
]);

/**
 * 301-Gruppen-Ausnahme (4.12): Post-Decrypt-Filter. Erkennt anhand des inneren
 * `_t`-Typs, ob ein entschlüsseltes P2P-Paket ein Gruppen-Paket ist
 * (`group_msg`, `group_file_start`, `group_file_chunk`, `group_event`). Wird
 * im P2P-Receiver genutzt, um bei einem unbekannten Gruppen-Mitglied-Sender
 * nur dessen Gruppen-Pakete durchzulassen und seine 1:1-Pakete zu verwerfen.
 */
export function isGroupTraffic(text: string): boolean {
  try {
    const parsed = JSON.parse(text) as { _t?: unknown };
    return typeof parsed?._t === "string" && GROUP_TRAFFIC_TYPES.has(parsed._t);
  } catch {
    return false;
  }
}

// ── Meta (Name, Avatar) ─────────────────────────────────────────────────────

function readAllMeta(): Record<string, GroupMeta> {
  return readJson<Record<string, GroupMeta>>(META_KEY, {});
}

function writeAllMeta(map: Record<string, GroupMeta>): void {
  writeJson(META_KEY, map);
}

export function loadGroupMeta(groupId: string): GroupMeta | null {
  return readAllMeta()[groupId] ?? null;
}

export function saveGroupMeta(meta: GroupMeta): void {
  // Familien-Gruppen (`fg-…`, room-id.ts) sind IMMER System-Gruppen: ihre
  // Verwaltung liegt bei `family-group.ts` (Ersteller-Autorität), nicht bei
  // der Gruppen-UI. Hier zentral erzwungen, weil das Wire-Format der
  // Gruppen-Pakete nur `{name, avatar}` trägt — der Empfangs-Bootstrap
  // (use-p2p-handlers legt unbekannte Gruppen aus dem Paket an) würde eine
  // Familien-Gruppe sonst als normale Gruppe anlegen: sie erschiene in der
  // Menschen-Liste statt im Kreis, und „Gruppe verlassen" stünde offen —
  // dessen `left`-Event beschnitte die materialisierten Mitglieder-Spiegel
  // der anderen, bis deren nächster Kreis-Besuch sie zurückschreibt.
  const normalized: GroupMeta =
    !meta.system && isFamilyGroupRoomId(meta.id)
      ? { ...meta, system: { kind: "family" } }
      : meta;
  const all = readAllMeta();
  all[normalized.id] = normalized;
  writeAllMeta(all);
  dispatchChanged(normalized.id);
}

export function deleteGroupMeta(groupId: string): void {
  const all = readAllMeta();
  if (!(groupId in all)) return;
  delete all[groupId];
  writeAllMeta(all);
  dispatchChanged(groupId);
}

// ── Group-ID-Format ─────────────────────────────────────────────────────────
// Das Präfix kommt aus der zentralen Raum-Kennungs-Weiche (`room-id.ts`),
// damit Erzeuger und Erkenner nie auseinanderlaufen.

export function generateGroupId(): string {
  const random = crypto.getRandomValues(new Uint8Array(12));
  const hex = Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${GROUP_ROOM_PREFIX}${hex}`;
}

/**
 * Ist die Id ein Gruppen-Raum? Delegiert an die zentrale Weiche (`room-id.ts`)
 * und schließt damit auch Familien-Gruppen (`fg-…`) ein — die sind als
 * reguläre Gruppen materialisiert (Meta + Mitglieder + Chat,
 * `family-group-materialize.ts`) und laufen über denselben Mitglieder-Fanout.
 */
export function isGroupId(id: string): boolean {
  return isGroupRoomId(id);
}

// ── Erstellen / Verlassen / Löschen ─────────────────────────────────────────

/**
 * Legt eine neue Gruppe an. `myMember` ist der Owner; `initialMembers`
 * (ohne `myMember`) werden als reguläre Mitglieder eingetragen.
 */
export function createGroup(args: {
  name: string;
  owner: GroupMember;
  members: GroupMember[];
  avatar?: string;
}): GroupMeta {
  const id = generateGroupId();
  const meta: GroupMeta = {
    id,
    name: args.name,
    avatar: args.avatar,
    createdAt: new Date().toISOString(),
  };
  saveGroupMeta(meta);
  const dedup = new Map<string, GroupMember>();
  dedup.set(args.owner.deviceId, { ...args.owner, role: "owner" });
  for (const m of args.members) {
    if (m.deviceId === args.owner.deviceId) continue;
    if (!dedup.has(m.deviceId)) dedup.set(m.deviceId, { role: "member", ...m });
  }
  saveGroupMembers(id, Array.from(dedup.values()));
  return meta;
}

/**
 * „Gruppe verlassen": eigenes Mitglied entfernen, Meta + Member-Liste
 * lokal löschen. Hat keine Server-Seite — die anderen Mitglieder bekommen
 * den Austritt erst mit, wenn der Verlassen-Sender ein `_t: 'group_event'`-
 * Paket schickt (siehe `sendGroupEvent` im p2p-manager).
 */
export function leaveGroup(groupId: string): void {
  deleteGroupMembers(groupId);
  deleteGroupMeta(groupId);
  // 541a: noch wartende Events dieser Gruppe aus den Outboxen räumen, sonst
  // bekäme ein beim Auflösen offline gewesenes Mitglied später eine Geister-
  // Einladung oder ein Geister-Update in die längst aufgelöste Gruppe. Das
  // eigene `left`-Event wird erst NACH dem Sende-Versuch eingereiht (also nach
  // diesem Aufräumen) und bleibt damit erhalten.
  removeGroupEventPendingForGroup(groupId);
}
