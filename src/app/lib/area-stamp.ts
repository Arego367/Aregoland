/**
 * LWW-Stempel der Gruppen-Bereiche — EINE Lesart für alle (2950c). Die Regel
 * steht im Kern (`core/src/cards/circle/stamp.rs`); Pinnwand, Wer-bringt-was,
 * Abstimmung und die Bereichs-Schalter lesen sie dort. Diese Datei lesen noch
 * Kosten, Budget, Stundenplan, Essen, Kochens geteilte Mahlzeiten und das
 * Taschengeld; sie geht mit dem letzten von ihnen.
 *
 * Bis 2950 verglichen die Bereiche ihre `updatedAt` als Zeichenketten. Ein
 * Mitglied, das `"z"` oder `"9999-…"` schickte, gewann damit jede spätere
 * Änderung und fror den Stand für die ganze Gruppe ein. Jetzt gilt:
 *  * Ein EINGEHENDER Stempel muss ein gültiges ISO-Datum sein und darf höchstens
 *    {@link FUTURE_TOLERANCE_MS} vor der Uhr dieses Geräts liegen — dieselbe
 *    Toleranz wie beim Gründer-Nachweis. Sonst wird das Stück nicht übernommen.
 *  * Ein schon LIEGENDER Stempel, der ungültig ist oder zu weit in der Zukunft
 *    liegt (aus der Zeit vor 2950), zählt als der älteste — die nächste echte
 *    Änderung löst den eingefrorenen Stand also wieder.
 * Verglichen wird in Millisekunden, nicht als Text.
 */
import { FUTURE_TOLERANCE_MS } from "@/app/lib/group-founder-binding";

/** Millisekunden eines Stempels; ungültig oder zu weit voraus → 0 (der älteste). */
export function areaStampMs(iso: unknown, now: number = Date.now()): number {
  if (typeof iso !== "string" || !iso) return 0;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || ms > now + FUTURE_TOLERANCE_MS) return 0;
  return ms;
}

/** Darf ein eingehender Stempel übernommen werden? Gültiges ISO, nicht zu weit voraus. */
export function isAcceptableAreaStamp(iso: unknown, now: number = Date.now()): iso is string {
  if (typeof iso !== "string" || !iso) return false;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms <= now + FUTURE_TOLERANCE_MS;
}

/** Ist `a` echt neuer als `b`? (beide über {@link areaStampMs} gelesen) */
export function isAreaStampNewer(a: unknown, b: unknown): boolean {
  if (!isAcceptableAreaStamp(a)) return false;
  return areaStampMs(a) > areaStampMs(b);
}
