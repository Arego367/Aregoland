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
import { houseAsk, houseText, houseValue } from "@/app/lib/core/house-core";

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
 * Anker selbst: `group-g<24 Hex Fingerabdruck des Gründer-Konto-Schlüssels><24
 * Hex Zufall>`. Wer einen leeren Spiegel mit einer solchen Gruppe füllen will,
 * muss den Gründer-Nachweis mitbringen (`group-founder-binding.ts`) — die
 * Selbst-Auskunft „ich bin owner" aus einer mitgeschickten Liste zählt dort
 * nicht mehr.
 *
 * **Die neue Sorte liegt INNERHALB des alten Präfixes, nicht daneben.** Eine
 * App-Fassung von vor 1380 prüft hier stumpf `startsWith("group-")` — sie hält
 * `group-g…` darum für eine ganz normale Gruppe, und Verlauf, Verbindung und
 * Senden laufen bei ihr weiter. Ein danebengestelltes Präfix (`gb-`, die erste
 * Fassung dieser Card) fiel bei ihr überall durch: die Einladung legte eine
 * sichtbare Gruppe an, in der nichts ging und die auch nichts erklärte — genau
 * die `fg-`-Falle von oben, und schlimmer als ein sauberes Nein (**P14**).
 * Das `g` ist der Kniff: es ist kein Hex-Zeichen, eine Kennung der alten Sorte
 * (`group-` + 24 Hex) kann an dieser Stelle also nie ein `g` tragen.
 *
 * Sicherheit verliert das nichts: eine alte Fassung kennt den Nachweis ohnehin
 * nicht und prüft ihn nicht — sie ist bei einer neuen Gruppe genauso ungeschützt
 * wie bei einer alten, also nicht schlechter als vorher. Neue Fassungen erkennen
 * die Sorte am längeren Präfix und bleiben fail-closed.
 *
 * Auch hier kein Format-Wechsel an der alten Sorte: bestehende Gruppen behalten
 * ihre `group-`/`fg-`-Kennung samt Verlauf, Momenten und geteilten Inhalten und
 * ziehen nirgends um. Was dafür bei ihnen offen bleibt, steht in Card 11.35
 * unter „bewusst nicht abgedeckt".
 */
export const BOUND_GROUP_ROOM_PREFIX = "group-g";

/**
 * Erste, kurzlebige Fassung des gebundenen Präfixes (stand neben `group-`
 * statt darin). Wird nicht mehr erzeugt, gilt aber weiter — eine in diesem
 * Fenster angelegte Gruppe bleibt gültig und behält ihren Verlauf.
 */
export const LEGACY_BOUND_GROUP_ROOM_PREFIX = "gb-";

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

/**
 * Was hinter dem gebundenen Präfix steht (Anker + Zufall), oder `null` bei
 * einer Kennung anderer Sorte. Eine Stelle für beide Präfix-Fassungen — wer
 * selbst abschneidet, schneidet früher oder später die falsche Zahl Zeichen ab.
 */
export function boundGroupBody(id: string): string | null {
  return houseValue<string | null>(ask<string>("boundGroupBody", id));
}

/** Ist die `roomId` ein Gruppen-Raum (gleich welcher Sorte)? */
export function isGroupRoomId(roomId: string): boolean {
  return ask<boolean>("isGroupRoomId", roomId);
}
