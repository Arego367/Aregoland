/**
 * Raum-Kennungs-Weiche — die EINE Stelle, die entscheidet, welche `roomId`
 * ein Gruppen-Raum ist.
 *
 * Vorher rieten zwei Stellen unabhängig per String-Präfix (`chats.ts` →
 * `isStorableRoom`, `menschen-group-members.ts` → `isGroupId`) und kannten
 * beide nur `group-` — die Familien-Gruppe (`fg-…`) fiel überall durch: kein
 * Verlauf, keine Verbindung beim Öffnen, kein Senden. Eine neue Gruppen-Sorte
 * bekommt ihr Präfix HIER und ist damit überall zugleich bekannt; die
 * Erzeuger (`generateGroupId`, `newGroupId`) ziehen dieselben Konstanten.
 *
 * Zum Kontrast: eine 1:1-Pair-Room heißt `idA:idB` (mit `:`); ein
 * Gruppen-Raum trägt ein Sorten-Präfix und hat kein `:`.
 */

/** Präfix normaler Chat-Gruppen (`menschen-group-members.ts` → `generateGroupId`). */
export const GROUP_ROOM_PREFIX = "group-";

/**
 * Präfix der Familien-Gruppen (`family-group.ts` → `newGroupId`). Als reguläre
 * Gruppen-Karte materialisiert (`family-group-materialize.ts`: PersistedChat +
 * GroupMeta(family) + Mitglieder) — der Chat läuft danach über den normalen
 * Gruppen-Pfad (Fanout über die Mitglieder-Pair-Rooms, Verlauf lokal).
 */
export const FAMILY_GROUP_ROOM_PREFIX = "fg-";

/** Ist die `roomId` speziell ein Familien-Gruppen-Raum? */
export function isFamilyGroupRoomId(roomId: string): boolean {
  return roomId.startsWith(FAMILY_GROUP_ROOM_PREFIX);
}

/** Ist die `roomId` ein Gruppen-Raum (gleich welcher Sorte)? */
export function isGroupRoomId(roomId: string): boolean {
  return roomId.startsWith(GROUP_ROOM_PREFIX) || isFamilyGroupRoomId(roomId);
}
