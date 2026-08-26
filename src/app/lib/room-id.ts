/**
 * Raum-Kennungs-Weiche — die EINE Stelle, die entscheidet, welche `roomId`
 * ein Gruppen-Raum ist.
 *
 * Vorher rieten zwei Stellen unabhängig per String-Präfix (`chats.ts` →
 * `isStorableRoom`, `menschen-group-members.ts` → `isGroupId`) und kannten
 * beide nur `group-` — Gruppen mit `fg-`-Kennung fielen überall durch: kein
 * Verlauf, keine Verbindung beim Öffnen, kein Senden. Eine neue Gruppen-Sorte
 * bekommt ihr Präfix HIER und ist damit überall zugleich bekannt; der Erzeuger
 * (`generateGroupId`) zieht dieselbe Konstante.
 *
 * Zum Kontrast: eine 1:1-Pair-Room heißt `idA:idB` (mit `:`); ein
 * Gruppen-Raum trägt ein Sorten-Präfix und hat kein `:`.
 */

/** Präfix normaler Chat-Gruppen (`menschen-group-members.ts` → `generateGroupId`). */
export const GROUP_ROOM_PREFIX = "group-";

/**
 * Alt-Präfix der früheren Familien-Gruppen. Die Sorte selbst gibt es seit dem
 * Rückbau (Aras 1039b) nicht mehr — bestehende Familien sind zu NORMALEN Gruppen
 * geworden (`family-group-migrate.ts`) und behalten dabei ihre Kennung, damit
 * Chat-Verlauf, Momente und geteilte Inhalte hängen bleiben. Das Präfix wird
 * darum nicht mehr erzeugt, muss aber weiter als Gruppen-Raum gelten.
 */
export const LEGACY_FAMILY_GROUP_ROOM_PREFIX = "fg-";

/**
 * Präfix der an ihre Gründerin GEBUNDENEN Gruppen (1380). Die Kennung trägt den
 * Anker selbst: `gb-<24 Hex Fingerabdruck des Gründer-Konto-Schlüssels><24 Hex
 * Zufall>`. Wer einen leeren Spiegel mit einer solchen Gruppe füllen will, muss
 * den Gründer-Nachweis mitbringen (`group-founder-binding.ts`) — die
 * Selbst-Auskunft „ich bin owner" aus einer mitgeschickten Liste zählt dort
 * nicht mehr.
 *
 * Eine NEUE Sorte statt eines Format-Wechsels an der alten: bestehende Gruppen
 * behalten ihre `group-`/`fg-`-Kennung samt Verlauf, Momenten und geteilten
 * Inhalten und ziehen nirgends um. Was dafür bei ihnen offen bleibt, steht in
 * Card 4.83 unter „bewusst nicht abgedeckt".
 */
export const BOUND_GROUP_ROOM_PREFIX = "gb-";

/** Trägt die Id das Alt-Präfix einer zur normalen Gruppe gewordenen Familie? */
export function isLegacyFamilyGroupId(id: string): boolean {
  return id.startsWith(LEGACY_FAMILY_GROUP_ROOM_PREFIX);
}

/** Trägt die Id den Gründer-Anker (neue Sorte, 1380)? */
export function isBoundGroupId(id: string): boolean {
  return typeof id === "string" && id.startsWith(BOUND_GROUP_ROOM_PREFIX);
}

/** Ist die `roomId` ein Gruppen-Raum (gleich welcher Sorte)? */
export function isGroupRoomId(roomId: string): boolean {
  return roomId.startsWith(GROUP_ROOM_PREFIX)
    || isLegacyFamilyGroupId(roomId)
    || isBoundGroupId(roomId);
}
