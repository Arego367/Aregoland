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
 *
 * 4013a (N2, 3642s): die Weiche selbst läuft im Kern (`core/src/cards/house/ids.rs`,
 * Teil `ids`); die Präfixe stehen dort und hier gleich — hier für den Erzeuger.
 */
import { houseAsk, houseText } from "@/app/lib/core/house-core";

/** Präfix normaler Chat-Gruppen (`menschen-group-members.ts` → `generateGroupId`). */
export const GROUP_ROOM_PREFIX = "group-";

type GroupRoomQuestion = "isGroupRoomId" | "isBoundGroupId" | "boundGroupBody" | "isLegacyFamilyGroupId";

function ask<T>(q: GroupRoomQuestion, id: unknown): T {
  return houseAsk<T>("ids", { q, id: houseText(id) });
}

/** Trägt die Id das Alt-Präfix einer zur normalen Gruppe gewordenen Familie? */
export function isLegacyFamilyGroupId(id: string): boolean {
  return ask<boolean>("isLegacyFamilyGroupId", id);
}

/** Trägt die Id den Gründer-Anker (neue Sorte, 1380)? */
export function isBoundGroupId(id: string): boolean {
  return ask<boolean>("isBoundGroupId", id);
}

/** Ist die `roomId` ein Gruppen-Raum (gleich welcher Sorte)? */
export function isGroupRoomId(roomId: string): boolean {
  return ask<boolean>("isGroupRoomId", roomId);
}
