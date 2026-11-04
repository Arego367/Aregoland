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
//
// 4013a (N2, 3642s): die Masken und die Sicht laufen im Kern
// (`core/src/cards/house/sync/rooms.rs`); der Kern nennt Plätze in den
// übergebenen Listen, diese Datei gibt die Objekte des Aufrufers zurück.

import type { RoomLike } from "./room-tree";
import { houseSync, houseSyncValue, houseText } from "@/app/lib/core/house-core";

export interface RoomWithPrivacy extends RoomLike {
  memberIds: string[];
  creatorId?: string;
  moderatorId?: string;
  visibleRoles?: (string)[];
}

/** Mitglied-Form, die `getRoomPrivacyMaskIntersection` für die Rollen-Sicht braucht. */
export interface MemberWithRoles {
  deviceId: string;
  role?: string;
  roles?: (string)[];
}

/**
 * Schnittmenge der Privacy-Masken vom Raum bis zur Wurzel. Eine leere Menge
 * heißt: niemand darf rein (außer Creator/Moderator über den Bypass in
 * `canAccessRoom`). Unbekannte Raum-ID → leere Menge. Ein Mitglied zählt über
 * `visibleRoles` nur, wenn `members` übergeben ist.
 */
export function getRoomPrivacyMaskIntersection<T extends RoomWithPrivacy>(
  rooms: T[],
  roomId: string,
  members?: ReadonlyArray<MemberWithRoles>,
): Set<string> {
  return new Set(houseSyncValue<string[]>("getRoomPrivacyMaskIntersection", {
    rooms: houseText(rooms), roomId: houseText(roomId), members: houseText(members),
  }));
}

/**
 * Darf `deviceId` diesen Raum sehen? True, wenn die Person Creator oder
 * Moderator des Raums ist (Bypass), sonst nur, wenn sie die geschnittene
 * Privacy-Maske entlang aller Eltern passiert (mit `members` auch die
 * Rollen-Sicht `visibleRoles`, 187j).
 */
export function canAccessRoom<T extends RoomWithPrivacy>(
  rooms: T[],
  room: T,
  deviceId: string,
  members?: ReadonlyArray<MemberWithRoles>,
): boolean {
  // Ein Raum der Liste reist als sein Platz, ein anderer (eine bearbeitete Kopie) als er selbst.
  const at = Array.isArray(rooms) ? rooms.indexOf(room) : -1;
  return houseSync<boolean>("canAccessRoom", {
    rooms: houseText(rooms),
    at: at >= 0 ? String(at) : undefined,
    room: at >= 0 ? undefined : houseText(room),
    deviceId: houseText(deviceId),
    members: houseText(members),
  });
}

/**
 * Effektive Mitglieder eines Raums = Haus-Mitglieder, die die Privacy-Maske
 * (Schnittmenge mit allen Eltern) passieren — die Mitglieder speisen dabei
 * auch die Rollen-Sicht. Creator/Moderator werden hier NICHT zusätzlich
 * eingerechnet — wer für UI-Zwecke „Sicht-Berechtigte" sucht, kombiniert
 * diese Liste mit `canAccessRoom` für die jeweilige Person.
 */
export function getRoomEffectiveMembers<T extends RoomWithPrivacy, M extends MemberWithRoles>(
  rooms: T[],
  roomId: string,
  spaceMembers: M[],
): M[] {
  const places = houseSyncValue<number[]>("getRoomEffectiveMembers", {
    rooms: houseText(rooms), roomId: houseText(roomId), spaceMembers: houseText(spaceMembers),
  });
  return places.map((i) => spaceMembers[i]);
}
