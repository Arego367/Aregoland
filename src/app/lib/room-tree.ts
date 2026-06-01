// Aufgabe 1195b — Rekursive Raum-Hierarchie.
//
// Räume leben als flaches Array `Space.rooms`. Verschachtelung kommt allein
// über das optionale Feld `Room.parentRoomId`: null/undef = direkt unterm
// Haus, sonst ID eines Geschwister-Raums im selben Space. Diese Datei stellt
// die Lese-Helpers (DFS-Walker, Children-/Descendants-/Ancestors-Lookup) plus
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

/** Wurzel-Räume (parentRoomId null/undef). */
export function getRootRooms<T extends RoomLike>(rooms: T[]): T[] {
  return getRoomChildren(rooms, null);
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
 * DFS-Walk vom Haus aus. `visit` bekommt jeden Raum mit seiner Tiefe
 * (0 = direkt unterm Haus).
 */
export function walkRoomTree<T extends RoomLike>(
  rooms: T[],
  visit: (room: T, depth: number) => void,
): void {
  const visited = new Set<string>();
  const recurse = (parentId: string | null, depth: number) => {
    for (const child of getRoomChildren(rooms, parentId)) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      visit(child, depth);
      recurse(child.id, depth + 1);
    }
  };
  recurse(null, 0);
}

/** Knoten in der baumförmigen Repräsentation. */
export interface RoomTreeNode<T extends RoomLike> {
  room: T;
  depth: number;
  children: RoomTreeNode<T>[];
}

/**
 * Baut aus der flachen Raum-Liste die Baum-Struktur (Wurzel = Räume direkt
 * unterm Haus). Räume mit unbekanntem oder zyklischem parentRoomId fallen
 * auf die Wurzel — so verliert die UI nie Daten, auch wenn der Sync mal
 * einen inkonsistenten Zwischen-Stand bringt.
 */
export function buildRoomTree<T extends RoomLike>(rooms: T[]): RoomTreeNode<T>[] {
  const known = new Set(rooms.map(r => r.id));
  const byId = new Map(rooms.map(r => [r.id, r]));

  // Effektiver Eltern-Raum: parentRoomId, sofern bekannt und der Raum nicht
  // selbst auf einem Zyklus liegt (Aufstieg kehrt zu ihm zurück). Sonst null =
  // Wurzel. So fallen unbekannte und zyklische Eltern-Verweise auf die Wurzel,
  // und kein Raum geht verloren.
  const effectiveParentId = (room: T): string | null => {
    const parentId = room.parentRoomId;
    if (!parentId || !known.has(parentId)) return null;
    const seen = new Set<string>([room.id]);
    let cursor: string | undefined = parentId;
    while (cursor && known.has(cursor)) {
      if (cursor === room.id) return null; // Raum liegt auf einem Zyklus → Wurzel
      if (seen.has(cursor)) break; // Zyklus weiter oben, betrifft diesen Raum nicht
      seen.add(cursor);
      cursor = byId.get(cursor)!.parentRoomId;
    }
    return parentId;
  };

  // Räume nach effektivem Eltern gruppieren — Eingabe-Reihenfolge bleibt erhalten.
  const roots: T[] = [];
  const childrenOf = new Map<string, T[]>();
  for (const room of rooms) {
    const parentId = effectiveParentId(room);
    if (parentId === null) {
      roots.push(room);
    } else {
      const list = childrenOf.get(parentId);
      if (list) list.push(room);
      else childrenOf.set(parentId, [room]);
    }
  }

  const placed = new Set<string>();
  const build = (room: T, depth: number): RoomTreeNode<T> => {
    placed.add(room.id);
    const children: RoomTreeNode<T>[] = [];
    for (const child of childrenOf.get(room.id) ?? []) {
      if (placed.has(child.id)) continue; // doppelte Aufnahme verhindern
      children.push(build(child, depth + 1));
    }
    return { room, depth, children };
  };

  return roots.map(room => build(room, 0));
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
