// Aufgabe 1195b — Rekursive Raum-Hierarchie.
//
// Räume leben als flaches Array `Space.rooms`. Verschachtelung kommt allein
// über das optionale Feld `Room.parentRoomId`: null/undef = direkt unterm
// Haus, sonst ID eines Geschwister-Raums im selben Space. Diese Datei stellt
// die Lese-Helpers (Children-/Descendants-/Ancestors-Lookup) plus
// eine Cycle-/Cross-Space-Validierung bereit.
//
// 4013a (N2, 3642s): die Regeln laufen im Kern (`core/src/cards/house/sync/rooms.rs`,
// Teil `sync` des Start-Moduls); hier bleibt die Übersetzung: der Kern nennt
// Plätze in der übergebenen Liste, diese Datei gibt die Objekte des Aufrufers
// zurück.
//
// Server-Sync braucht keinen separaten Pfad — der Payload reist transparent
// im `space_sync`-Feld `rooms[]` mit (siehe spaces-api.ts SpaceSyncPayload).

import { houseSyncValue, houseText } from "@/app/lib/core/house-core";

export interface RoomLike {
  id: string;
  spaceId: string;
  parentRoomId?: string;
}

/** The caller's own objects at the places the core named. */
function at<T>(list: T[], places: number[]): T[] {
  return places.map((i) => list[i]);
}

/** Direkte Kinder von `parentId` (null = Wurzel-Räume unter dem Haus). */
export function getRoomChildren<T extends RoomLike>(rooms: T[], parentId: string | null): T[] {
  return at(rooms, houseSyncValue<number[]>("getRoomChildren", { rooms: houseText(rooms), parentId: houseText(parentId) }));
}

/** Lookup per ID. */
export function findRoomById<T extends RoomLike>(rooms: T[], roomId: string): T | null {
  const i = houseSyncValue<number>("findRoomById", { rooms: houseText(rooms), roomId: houseText(roomId) });
  return i >= 0 ? rooms[i] : null;
}

/**
 * Alle Nachfahren von `roomId` (rekursiv). Reihenfolge: pre-order DFS.
 * Zyklus-Schutz über visited-Set — defekte Daten (Zyklus) bringen den
 * Walker nicht zum Hängen.
 */
export function getRoomDescendants<T extends RoomLike>(rooms: T[], roomId: string): T[] {
  return at(rooms, houseSyncValue<number[]>("getRoomDescendants", { rooms: houseText(rooms), roomId: houseText(roomId) }));
}

/**
 * Pfad von `roomId` zur Wurzel (ohne den Raum selbst). Reihenfolge: direkter
 * Elter zuerst, dann dessen Elter usw. Zyklus-Schutz wie oben.
 */
export function getRoomAncestors<T extends RoomLike>(rooms: T[], roomId: string): T[] {
  return at(rooms, houseSyncValue<number[]>("getRoomAncestors", { rooms: houseText(rooms), roomId: houseText(roomId) }));
}

/**
 * Prüft, ob `parentRoomId` als Eltern-Raum für einen neuen oder umgehängten
 * Raum zulässig ist. Liefert einen Fehler-Code oder null (= OK).
 *
 * - `unknown_parent`: parentRoomId zeigt auf einen Raum, den dieser Space nicht kennt
 * - `cross_space`: parentRoomId zeigt auf einen Raum in einem anderen Space
 * - `self_parent`: Raum würde sich selbst als Eltern bekommen
 * - `cycle`: parentRoomId zeigt auf einen Nachfahren — würde Zyklus erzeugen
 */
export type RoomParentError = 'unknown_parent' | 'cross_space' | 'self_parent' | 'cycle';

export function validateRoomParent<T extends RoomLike>(
  rooms: T[],
  spaceId: string,
  roomId: string | null,
  parentRoomId: string | null | undefined,
): RoomParentError | null {
  return houseSyncValue<RoomParentError | null>("validateRoomParent", {
    rooms: houseText(rooms), spaceId: houseText(spaceId), roomId: houseText(roomId), parentRoomId: houseText(parentRoomId),
  });
}
