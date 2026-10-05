// Aufgabe 1195b — Rekursive Raum-Hierarchie.
//
// Räume leben als flaches Array `Space.rooms`. Verschachtelung kommt allein
// über das optionale Feld `Room.parentRoomId`: null/undef = direkt unterm
// Haus, sonst ID eines Geschwister-Raums im selben Space. Diese Datei stellt
// die Lese-Helpers (Children-/Descendants-/Ancestors-Lookup) plus
// eine Cycle-/Cross-Space-Validierung bereit.
//
// Server-Sync braucht keinen separaten Pfad — der Payload reist transparent
// im `space_sync`-Feld `rooms[]` mit (siehe spaces-api.ts SpaceSyncPayload).

export interface RoomLike {
  id: string;
  spaceId: string;
  parentRoomId?: string;
}

/** Direkte Kinder von `parentId` (null = Wurzel-Räume unter dem Haus). */
export function getRoomChildren<T extends RoomLike>(rooms: T[], parentId: string | null): T[] {
  return rooms.filter(r => (r.parentRoomId ?? null) === parentId);
}

/** Lookup per ID. */
export function findRoomById<T extends RoomLike>(rooms: T[], roomId: string): T | null {
  return rooms.find(r => r.id === roomId) ?? null;
}

/**
 * Alle Nachfahren von `roomId` (rekursiv). Reihenfolge: pre-order DFS.
 * Zyklus-Schutz über visited-Set — defekte Daten (Zyklus) bringen den
 * Walker nicht zum Hängen.
 */
export function getRoomDescendants<T extends RoomLike>(rooms: T[], roomId: string): T[] {
  const out: T[] = [];
  const visited = new Set<string>([roomId]);
  const stack: string[] = [roomId];
  while (stack.length) {
    const current = stack.pop()!;
    for (const child of getRoomChildren(rooms, current)) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      out.push(child);
      stack.push(child.id);
    }
  }
  return out;
}

/**
 * Pfad von `roomId` zur Wurzel (ohne den Raum selbst). Reihenfolge: direkter
 * Elter zuerst, dann dessen Elter usw. Zyklus-Schutz wie oben.
 */
export function getRoomAncestors<T extends RoomLike>(rooms: T[], roomId: string): T[] {
  const out: T[] = [];
  const visited = new Set<string>([roomId]);
  let cursor = findRoomById(rooms, roomId);
  while (cursor && cursor.parentRoomId) {
    if (visited.has(cursor.parentRoomId)) break;
    visited.add(cursor.parentRoomId);
    const parent = findRoomById(rooms, cursor.parentRoomId);
    if (!parent) break;
    out.push(parent);
    cursor = parent;
  }
  return out;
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
  if (!parentRoomId) return null;
  if (roomId && parentRoomId === roomId) return 'self_parent';
  const parent = findRoomById(rooms, parentRoomId);
  if (!parent) return 'unknown_parent';
  if (parent.spaceId !== spaceId) return 'cross_space';
  if (roomId) {
    const descendants = getRoomDescendants(rooms, roomId);
    if (descendants.some(d => d.id === parentRoomId)) return 'cycle';
  }
  return null;
}
