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

import { getRoomAncestors, type RoomLike } from "./room-tree";

export interface RoomWithPrivacy extends RoomLike {
  memberIds: string[];
  creatorId?: string;
  moderatorId?: string;
}

/**
 * Schnittmenge der Privacy-Masken vom Raum bis zur Wurzel. Eine leere Menge
 * heißt: niemand darf rein (außer Creator/Moderator über den Bypass in
 * `canAccessRoom`). Unbekannte Raum-ID → leere Menge.
 */
export function getRoomPrivacyMaskIntersection<T extends RoomWithPrivacy>(
  rooms: T[],
  roomId: string,
): Set<string> {
  const room = rooms.find(r => r.id === roomId);
  if (!room) return new Set();
  let intersection = new Set<string>(room.memberIds);
  for (const ancestor of getRoomAncestors(rooms, roomId)) {
    const next = new Set<string>();
    const ancestorMask = new Set(ancestor.memberIds);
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
): boolean {
  if (!aregolandId) return false;
  if (room.creatorId === aregolandId) return true;
  if (room.moderatorId === aregolandId) return true;
  const mask = getRoomPrivacyMaskIntersection(rooms, room.id);
  return mask.has(aregolandId);
}

/**
 * Effektive Mitglieder eines Raums = Haus-Mitglieder, die die Privacy-Maske
 * (Schnittmenge mit allen Eltern) passieren. Creator/Moderator werden hier
 * NICHT zusätzlich eingerechnet — wer für UI-Zwecke „Sicht-Berechtigte" sucht,
 * kombiniert diese Liste mit `canAccessRoom` für die jeweilige Person.
 */
export function getRoomEffectiveMembers<T extends RoomWithPrivacy, M extends { aregolandId: string }>(
  rooms: T[],
  roomId: string,
  spaceMembers: M[],
): M[] {
  const mask = getRoomPrivacyMaskIntersection(rooms, roomId);
  if (mask.size === 0) return [];
  return spaceMembers.filter(m => mask.has(m.aregolandId));
}
