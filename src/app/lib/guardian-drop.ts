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

import { setKindStatus, getVerwalter } from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { GUARDIAN_ANCHORS_CHANGED_EVENT, isGuardianAnchored } from "@/app/lib/guardian-anchors";
import { clearPendingChildLink } from "@/app/lib/child-link-pending";
import { loadDroppedGuardians, forgetDroppedGuardian } from "@/app/lib/guardian-drop-note";

/**
 * Steht auf der Karte „Deine Familie" der Grund statt „Noch keine Verwalter
 * verknüpft."? Nur bei einem Kind-Konto mit leerer Liste — steht ein Verwalter
 * da, ist nichts zu sagen. Für sich genommen schaltet die Antwort nichts frei.
 */
export function isGuardianDropShown(): boolean {
  return isChildAccount() && getVerwalter().length === 0 && loadDroppedGuardians().length > 0;
}

/** Vermerkte Verwalter, die inzwischen bezeugt sind, übernehmen. */
function repairDroppedGuardians(): void {
  for (const g of loadDroppedGuardians()) {
    if (!isGuardianAnchored(g)) continue;
    setKindStatus(g);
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
