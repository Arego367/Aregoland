/**
 * Braucht dieses Gerät seine Konto-Beglaubigung — und wem gegenüber?
 * (Aufgabe 1562.)
 *
 * Die Beglaubigung ({@link account-key-cert}) ist das, was die anderen Geräte
 * EINES Kontos für Fremde nachweisbar zusammenhält. Fehlt sie, bleiben die
 * Geschwister-Geräte für die Gegenseite Behauptung — und seit 1561 hängen daran
 * nicht mehr nur Berechtigungen, sondern die SENDE-ZIELE selbst
 * (`delivery-targets.ts`, `buildDeliveryIndex` baut mit `provenOnly`).
 *
 * Ein Software-Konto erzeugt sie beim ersten Versand touch-frei und merkt davon
 * nichts. Ein Fingerabdruck-Konto (Android-Keystore/Passkey) kann das nicht: es
 * braucht eine Geste, und ohne sie fällt der Ausfall LAUTLOS aus — genau das,
 * wogegen **P14** steht. Diese Datei entscheidet, ob ein Hinweis fällig ist; wie
 * er aussieht, entscheidet {@link GuardianCertBanner}.
 *
 * ZWEI FÄLLE, WEIL ZWEI VERSCHIEDENE SACHEN VERLOREN GEHEN — und das ist keine
 * Verdopplung, sondern der Grund, warum ein Satz für beide gelogen wäre:
 *
 *  * `"guardian"` — das Konto hat verknüpfte Kinder. Was der Verwalter von einem
 *    unbewiesenen Gerät an sein Kind schickt, wird beim GESPERRTEN Kind (FSK 6)
 *    still verworfen (`gateIncomingShare` → `dropped`); es gibt dort kein
 *    „Annehmen", das Kind sieht nichts.
 *  * `"contacts"` — das Konto hat Kontakte (mit oder ohne Kinder). Ruft jemand
 *    an, klingelt es nur auf dem Gerät, über das er die Person kennt; die
 *    unbewiesenen Geschwister bleiben still. Gemessen in 1561e (Zeile H5) und
 *    1561s: beim normalen Kontakt gibt es dafür KEIN Netz — der Familien-Verbund
 *    (726) greift nur in der Verwalter-Beziehung, der Gruppen-Beleg (1477) nur
 *    bei gemeinsamer Gruppe.
 *
 * Hat jemand beides, gewinnt `"guardian"`: das ist der schwerere Ausfall (still
 * verworfen statt bloß nicht geklingelt), und **eine** Geste behebt ohnehin
 * beides. Zwei Hinweise nebeneinander wären zweimal dieselbe Bitte (**P13**).
 *
 * VIER VORBEDINGUNGEN, alle nötig — sonst `"none"`:
 *  1. Das Konto verlangt pro Signatur einen Touch. Sonst entsteht die
 *     Beglaubigung ohnehin von selbst.
 *  2. Kein Kind-Konto. Ein Kind ist kein Verwalter; die Bedingung stand vor 1562
 *     an der Render-Stelle in der Familien-Sicht und ist mit hierher gewandert,
 *     damit der Umzug niemandem etwas Neues zeigt.
 *  3. Es gibt überhaupt ein WEITERES eigenes Gerät. Mit nur einem Gerät ist
 *     nichts zu verlieren, was dieser Text verspricht: der Weg zum Gegenüber
 *     läuft über die Kanal-Gleichheit und braucht keinen Beweis. (Verworfen wird
 *     dann zwar die geteilte Geräte-LISTE als ganze — gemessen —, aber darin
 *     reisen nur Steckbriefe und vergebene Namen.) Ein app-weiter Hinweis, der
 *     für einen Teil der Leute nicht stimmt, wird Tapete.
 *  4. Es liegt keine gültige Beglaubigung vor. Nach einer Konto-Schlüssel-
 *     Konvergenz zählt eine alt-gebundene als fehlend — der Fall aus 1500n
 *     landet also von selbst hier.
 *
 * Alles rein lokal gelesen; kein Server wird dafür gefragt (**S2**). Und es geht
 * ausschließlich um den EIGENEN Zustand: was das Gerät der Gegenseite mit einer
 * Nachricht gemacht hat, steht hier nirgends und darf hier nirgends stehen
 * (**P9**).
 */
import { loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { isChildAccount } from "@/app/lib/child-lock";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { getAccountRoster } from "@/app/lib/account-devices";
import { getAccountKeyCertSig } from "@/app/lib/account-key-cert";

/** Welcher Hinweis ist fällig — und damit, welcher Verlust droht. */
export type CertHintCase = "none" | "guardian" | "contacts";

export function deviceCertHintCase(): CertHintCase {
  const identity = loadIdentity();
  if (!identity || !requiresTouchToSign(identity)) return "none";
  if (isChildAccount()) return "none";
  if (getAccountRoster().filter((d) => d.deviceId !== identity.deviceId).length === 0) return "none";
  if (getAccountKeyCertSig()) return "none";
  if (loadLinkedChildren().length > 0) return "guardian";
  if (loadContacts().length > 0) return "contacts";
  // Weder Kinder noch Kontakte: es gibt niemanden, dem gegenüber die Geräte
  // zusammengehören müssten. Kommt später einer dazu, greift der Hinweis von
  // selbst — die Bedingung wird bei jedem Listen-Ereignis neu gerechnet.
  return "none";
}
