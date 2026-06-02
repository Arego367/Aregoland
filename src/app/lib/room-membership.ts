// Aufgabe 1195d — Vererbungs-Logik Haus → Raum.
//
// Members, Rollen, FSK und Pay-Status leben ausschließlich am Haus (Space).
// Räume haben keine eigene Mitglieder-Liste, keine eigenen Rollen-Definitionen
// und kein eigenes Abo — das alles wird vom Haus geerbt.
//
// Was ein Raum überschreibt, ist die **Privacy-Maske**: das Feld
// `Room.memberIds` listet die Teilmenge der Haus-Mitglieder, die in diesen
// Raum hineinsehen dürfen. Bei verschachtelten Räumen wird die Maske
// rekursiv geschnitten (Schnittmenge mit allen Eltern-Räumen) — ein Mitglied,
// das in irgendeinem Vorfahren ausgeschlossen ist, sieht auch den Sub-Raum
// nicht.
//
// Ausnahmen: der Raum-Creator und der explizit gesetzte Moderator umgehen
// die Maske des eigenen Raums (sie müssen ihr eigenes Werk verwalten können).
// Founder/Admin des Hauses bekommen keinen automatischen Bypass — wer
// einen Raum vor dem Gründer verstecken möchte, lässt ihn aus der Maske raus.
//
// Aufgabe 187j: Zusätzlich zur Personen-Maske `memberIds` kann ein Raum eine
// Rollen-Liste `visibleRoles` tragen. Wer eine dieser Rollen hält, passiert die
// Maske dieser Ebene — auch ohne in `memberIds` zu stehen. Dafür müssen die
// Helfer die Haus-Mitglieder (mit ihren Rollen) kennen; wird `members` nicht
// übergeben, bleibt `visibleRoles` wirkungslos (reine Personen-Maske wie zuvor).

import { getRoomAncestors, type RoomLike } from "./room-tree";

export interface RoomWithPrivacy extends RoomLike {
  memberIds: string[];
  creatorId?: string;
  moderatorId?: string;
  visibleRoles?: (string)[];
}

/** Mitglied-Form, die `getRoomPrivacyMaskIntersection` für die Rollen-Sicht braucht. */
export interface MemberWithRoles {
  aregolandId: string;
  role?: string;
  roles?: (string)[];
}

/** Rollen-Liste eines Mitglieds (Spiegel von `memberRoleList`, ohne Modul-Import). */
function rolesOf(member: MemberWithRoles): string[] {
  if (member.roles && member.roles.length > 0) return member.roles;
  return member.role ? [member.role] : [];
}

/**
 * Erlaubte aregolandIds einer einzelnen Raum-Ebene: die Personen-Maske
 * `memberIds` plus alle Mitglieder, die eine in `visibleRoles` gelistete Rolle
 * tragen (nur wenn `members` übergeben ist).
 */
function levelAllowedSet<T extends RoomWithPrivacy>(
  room: T,
  members?: ReadonlyArray<MemberWithRoles>,
): Set<string> {
  const set = new Set<string>(room.memberIds);
  if (members && room.visibleRoles && room.visibleRoles.length > 0) {
    const visible = room.visibleRoles;
    for (const m of members) {
      if (rolesOf(m).some(r => visible.includes(r))) set.add(m.aregolandId);
    }
  }
  return set;
}

/**
 * Schnittmenge der Privacy-Masken vom Raum bis zur Wurzel. Eine leere Menge
 * heißt: niemand darf rein (außer Creator/Moderator über den Bypass in
 * `canAccessRoom`). Unbekannte Raum-ID → leere Menge.
 */
export function getRoomPrivacyMaskIntersection<T extends RoomWithPrivacy>(
  rooms: T[],
  roomId: string,
  members?: ReadonlyArray<MemberWithRoles>,
): Set<string> {
  const room = rooms.find(r => r.id === roomId);
  if (!room) return new Set();
  let intersection = levelAllowedSet(room, members);
  for (const ancestor of getRoomAncestors(rooms, roomId)) {
    const next = new Set<string>();
    const ancestorMask = levelAllowedSet(ancestor, members);
    for (const id of intersection) {
      if (ancestorMask.has(id)) next.add(id);
    }
    intersection = next;
    if (intersection.size === 0) break;
  }
  return intersection;
}

/**
 * Darf `aregolandId` diesen Raum sehen? True, wenn die Person Creator oder
 * Moderator des Raums ist (Bypass), sonst nur, wenn sie die geschnittene
 * Privacy-Maske entlang aller Eltern passiert.
 */
export function canAccessRoom<T extends RoomWithPrivacy>(
  rooms: T[],
  room: T,
  aregolandId: string,
  members?: ReadonlyArray<MemberWithRoles>,
): boolean {
  if (!aregolandId) return false;
  if (room.creatorId === aregolandId) return true;
  if (room.moderatorId === aregolandId) return true;
  // 187j: `members` durchreichen — dann zählt auch die Rollen-Sicht
  // (`visibleRoles`) in der Masken-Schnittmenge. Ohne `members` reine Personen-Maske.
  const mask = getRoomPrivacyMaskIntersection(rooms, room.id, members);
  return mask.has(aregolandId);
}

/**
 * Effektive Mitglieder eines Raums = Haus-Mitglieder, die die Privacy-Maske
 * (Schnittmenge mit allen Eltern) passieren. Creator/Moderator werden hier
 * NICHT zusätzlich eingerechnet — wer für UI-Zwecke „Sicht-Berechtigte" sucht,
 * kombiniert diese Liste mit `canAccessRoom` für die jeweilige Person.
 */
export function getRoomEffectiveMembers<T extends RoomWithPrivacy, M extends MemberWithRoles>(
  rooms: T[],
  roomId: string,
  spaceMembers: M[],
): M[] {
  // 187j: die Mitglieder selbst speisen die Rollen-Sicht (`visibleRoles`) —
  // wer eine gelistete Rolle trägt, zählt zur effektiven Mitglieder-Menge.
  const mask = getRoomPrivacyMaskIntersection(rooms, roomId, spaceMembers);
  if (mask.size === 0) return [];
  return spaceMembers.filter(m => mask.has(m.aregolandId));
}
