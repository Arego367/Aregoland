// Aufgabe 187l — Empfänger-seitige Erkennung von Rollen-/Sichtbarkeits-Änderungen.
//
// Wenn ein Voll-Sync (space_sync) ankommt, vergleicht der Empfänger seinen alten
// mit dem neuen Stand und leitet daraus die Hinweise ab, die der BETROFFENEN
// Person (= dem Empfänger selbst) angezeigt werden: welche Rolle sie dazu-/
// verloren hat und welcher Raum dadurch für sie sichtbar/unsichtbar wurde.
//
// Reine Funktion ohne Seiteneffekte, damit sie unabhängig vom Inbox-Listener
// getestet werden kann (siehe tests/space-access-notify.smoke.mjs).

//
// 2945: Die Texte kommen aus der Sprachdatei (`spaces.accessNotice.*`), nicht
// mehr fest auf Deutsch aus diesem Modul. Der Übersetzer ist ein Parameter
// (Vorgabe: die App-Sprache), damit die Funktion rein und testbar bleibt.

import { memberRoleList } from "./spaces-domain";
import { canAccessRoom, type RoomWithPrivacy, type MemberWithRoles } from "./room-membership";
import { memberHasDevice } from "@/app/lib/spaces-domain";
import i18n from "@/i18n/i18n";

/** Der Übersetzer, den diese Hinweise brauchen: Schlüssel + Werte → Text. */
export type AccessNoticeT = (key: string, values?: Record<string, unknown>) => string;

const appT: AccessNoticeT = (key, values) => i18n.t(key, values ?? {}) as string;

const BUILTIN_ROLES = new Set(["founder", "admin", "guest"]);

/** Anzeige-Label einer Rolle: Built-in übersetzt, Custom = ihr Name. */
export function roleLabel(roleId: string, t: AccessNoticeT = appT): string {
  return BUILTIN_ROLES.has(roleId) ? t(`spaces.role_${roleId}`) : roleId;
}

/**
 * Die Kopfzeile für Toast/Benachrichtigung: ein Hinweis allein, oder der erste
 * mit „(+n weitere)". Gehört hierher, damit auch dieser Zusatz übersetzt ist.
 */
export function accessNoticeHeadline(notices: readonly string[], t: AccessNoticeT = appT): string {
  if (notices.length <= 1) return notices[0] ?? "";
  return t("spaces.accessNotice.more", { first: notices[0], n: notices.length - 1 });
}

interface RoomSnapshot extends RoomWithPrivacy {
  name?: string;
}

interface SpaceSnapshot {
  members?: MemberWithRoles[];
  rooms?: RoomSnapshot[];
  subrooms?: RoomSnapshot[];
}

/**
 * Hinweise für den Empfänger `myId` aus dem Vorher/Nachher-Vergleich eines Hauses.
 *
 * Leeres Ergebnis, wenn kein alter Stand existiert (`oldSpace` undefined) — der
 * Erst-Sync eines Hauses soll nicht jede Bestands-Rolle/jeden Raum als „neu"
 * melden. Räume werden nur gemeldet, wenn sie in beiden Ständen existieren
 * (echter Wechsel verborgen↔sichtbar); ein brandneuer Raum ist Raum-Erstellung,
 * keine Sichtbarkeits-Änderung.
 */
export function computeAccessChangeNotices(
  oldSpace: SpaceSnapshot | undefined,
  newSpace: SpaceSnapshot,
  myId: string,
  t: AccessNoticeT = appT,
): string[] {
  if (!oldSpace || !myId) return [];

  const oldMembers = (oldSpace.members ?? []) as MemberWithRoles[];
  const newMembers = (newSpace.members ?? []) as MemberWithRoles[];
  const oldMember = oldMembers.find(m => memberHasDevice(m, myId));
  const newMember = newMembers.find(m => memberHasDevice(m, myId));
  const oldRoles = oldMember ? memberRoleList(oldMember as never) : [];
  const newRoles = newMember ? memberRoleList(newMember as never) : [];
  const gainedRoles = newRoles.filter(r => !oldRoles.includes(r));
  const lostRoles = oldRoles.filter(r => !newRoles.includes(r));

  const oldRooms = (oldSpace.rooms ?? oldSpace.subrooms ?? []) as RoomSnapshot[];
  const newRooms = (newSpace.rooms ?? newSpace.subrooms ?? []) as RoomSnapshot[];

  const newlyVisibleRooms: RoomSnapshot[] = [];
  const newlyHiddenRooms: RoomSnapshot[] = [];
  for (const nr of newRooms) {
    const or = oldRooms.find(o => o.id === nr.id);
    if (!or) continue; // brandneuer Raum → kein Wechsel
    const wasVisible = canAccessRoom(oldRooms, or, myId, oldMembers);
    const isVisible = canAccessRoom(newRooms, nr, myId, newMembers);
    if (isVisible && !wasVisible) newlyVisibleRooms.push(nr);
    else if (!isVisible && wasVisible) newlyHiddenRooms.push(nr);
  }

  const notices: string[] = [];
  const roomName = (r: RoomSnapshot) => r.name ?? t("spaces.accessNotice.roomFallback");
  for (const r of newlyVisibleRooms) {
    const viaRole = (r.visibleRoles ?? []).find(vr => gainedRoles.includes(vr))
      ?? (r.visibleRoles ?? []).find(vr => newRoles.includes(vr));
    notices.push(viaRole
      ? t("spaces.accessNotice.roomVisibleViaRole", { room: roomName(r), role: roleLabel(viaRole, t) })
      : t("spaces.accessNotice.roomVisible", { room: roomName(r) }));
  }
  for (const r of newlyHiddenRooms) {
    notices.push(t("spaces.accessNotice.roomHidden", { room: roomName(r) }));
  }

  // Rollen-Wechsel separat melden, sofern nicht schon über einen Raum-Hinweis
  // erklärt (eine Rolle, die genau einen sichtbar/unsichtbar gewordenen Raum
  // steuert, taucht dort bereits auf). `guest` ist die Grundstufe (Fallback beim
  // Verlust der letzten Rolle, siehe removeMemberRole) — kein meldenswerter
  // Grant/Entzug, darum aus den reinen Rollen-Hinweisen ausgenommen.
  const roomRoles = new Set<string>(
    [...newlyVisibleRooms, ...newlyHiddenRooms].flatMap(r => r.visibleRoles ?? []),
  );
  for (const role of gainedRoles) {
    if (role !== "guest" && !roomRoles.has(role)) notices.push(t("spaces.accessNotice.roleGained", { role: roleLabel(role, t) }));
  }
  for (const role of lostRoles) {
    if (role !== "guest" && !roomRoles.has(role)) notices.push(t("spaces.accessNotice.roleLost", { role: roleLabel(role, t) }));
  }

  return notices;
}
