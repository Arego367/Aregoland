/**
 * Verwalter verworfen (1725, Karte 0.1.91) — der Weg zurück, sobald der Anker
 * nachgereicht ist.
 *
 * Kommt ein Anker für einen vermerkten Verwalter an — erneut gescannt
 * (`requestGuardianLink`) oder vom eigenen Zweitgerät abgeglichen —, ist genau
 * die Bedingung erfüllt, unter der `auth_ok` ihn übernommen hätte: der Server
 * hat ihn in seiner letzten bewiesenen Antwort genannt, und dieses Gerät hat
 * ihn jetzt out-of-band bezeugt. Hier passiert dasselbe sofort, statt erst beim
 * nächsten Anmelden — sonst stünde zwischen Scan und Neuverbindung „Noch keine
 * Verwalter verknüpft." da, und das wäre wieder unwahr.
 *
 * Nichts darüber hinaus: eine ID, die nicht im Vermerk steht (der Server hat
 * sie nicht genannt), wird hier nie Verwalter. Ein Lösen dazwischen nimmt sie
 * aus dem Vermerk (`child_unlinked` → {@link forgetDroppedGuardian}).
 */

import { setKindStatus } from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { GUARDIAN_ANCHORS_CHANGED_EVENT, getGuardianAnchorIds } from "@/app/lib/guardian-anchors";
import { clearPendingChildLink } from "@/app/lib/child-link-pending";
import { forgetDroppedGuardian } from "@/app/lib/guardian-drop-note";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 4456b: when the reason shows and which noted ids are taken over are the
// core's (card 2, part `guardianNotes`); the child flag (web runtime) and the
// anchor ids (card 4) are handed in, the three steps of a take-over stay here.

/**
 * Steht auf der Karte „Deine Familie" der Grund statt „Noch keine Verwalter
 * verknüpft."? Nur bei einem Kind-Konto mit leerer Liste — steht ein Verwalter
 * da, ist nichts zu sagen. Für sich genommen schaltet die Antwort nichts frei.
 */
export function isGuardianDropShown(): boolean {
  return queryCard<boolean>(CoreCard.Account, { guardianNotes: { q: "dropShown", child: isChildAccount() } });
}

/** Vermerkte Verwalter, die inzwischen bezeugt sind, übernehmen. */
function repairDroppedGuardians(): void {
  const adoptable = queryCard<string[]>(CoreCard.Account, { guardianNotes: { q: "adoptable", anchored: getGuardianAnchorIds() } });
  for (const g of adoptable) {
    setKindStatus(g, true);
    clearPendingChildLink(g);
    forgetDroppedGuardian(g);
  }
}

let installed = false;

/** Einmal beim Start; idempotent. */
export function initGuardianDropRepair(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener(GUARDIAN_ANCHORS_CHANGED_EVENT, repairDroppedGuardians);
  repairDroppedGuardians();
}
