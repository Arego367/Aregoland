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
 * nichts. Ein Fingerabdruck-Konto (Passkey; der Android-Keystore signiert seit 3712 still) kann das nicht: es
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
 *    (726) greift nur in der Verwalter-Beziehung.
 *  * `"groups"` — das Konto ist in einer gemeinsamen Gruppe, hat aber weder
 *    Kinder noch Kontakte. Was von diesem Gerät aus in der Gruppe getan wird,
 *    wird bei den anderen nicht angewendet.
 *
 * ⚠️ DIE DRITTE ZEILE IST NEU, UND SIE IST DER GRUND, WARUM DER SATZ OBEN
 * GEKÜRZT WURDE (1606j). Bis dahin stand dort, der Gruppen-Beleg (1477) greife
 * „bei gemeinsamer Gruppe" — also: die Gruppe sei ein Netz, das den fehlenden
 * Beweis auffängt. **Seit 1606f ist sie keines mehr.** Der Beleg verlangt jetzt
 * die eigene Beglaubigung des handelnden Geräts, und genau die fehlt hier; ein
 * Fingerabdruck-Konto baute nach einer Konto-Schlüssel-Konvergenz gar keinen
 * Beleg mehr (gemessen vom Tester in 1606j, unabhängig nachgestellt). Für das
 * reine ZUSAMMENLAUFEN trägt seit 1622 die `merge`-Aussage die alte
 * Beglaubigung ({@link account-key-cert} `verifyActorAccountKeyCertificate`);
 * nach einem Wechsel beim Entfernen, am Mitglieds-Eintrag, an der Geräte-Liste
 * und bei Empfängern alten Stands fehlt sie weiter — darum bleibt der Fall.
 *
 * DAMIT WAR DER AUSFALL LAUTLOS — und das ist die eigentliche Reparatur hier.
 * Wer in einer Gruppe ist, aber weder Kinder noch Kontakte hat, fiel durch alle
 * vier Vorbedingungen hindurch auf `"none"`: gemessen `beleg: false` und
 * `hinweis: "none"` in derselben Lage. Der Verlust war da, der Hinweis nicht.
 * Genau das verbietet **P14**.
 *
 * Hat jemand mehreres, gewinnt `"guardian"`, dann `"contacts"`: das ist die
 * Reihenfolge des schwereren Ausfalls, und **eine** Geste behebt ohnehin alle.
 * Zwei Hinweise nebeneinander wären zweimal dieselbe Bitte (**P13**).
 *
 * ⚠️ EIN KIND-KONTO SCHWEIGT NUR NOCH BEIM VERWALTER-FALL (1657). Bis dahin war
 * „kein Kind-Konto" eine VIERTE Vorbedingung und schnitt alle drei Fälle ab. Der
 * Grund trug nur für einen davon: ein Kind ist kein Verwalter, also darf ihm der
 * Verwalter-Text nicht erscheinen — die Bedingung stand vor 1562 an der
 * Render-Stelle in der Familien-Sicht und ist beim Umzug unbesehen mitgewandert,
 * eine Ebene zu weit oben. `"contacts"` und `"groups"` handeln von etwas ganz
 * anderem: ob dieses Gerät für die Gegenseite überhaupt zum Konto gehört. Daran
 * ändert das Alter nichts (**R12**).
 *
 * WAS DAS KOSTETE, ist gemessen (1657, echte Module, Fall H5b des Prüfers) — und
 * es ist der EINZIGE Fall, der auf heutigem Code still ausfällt UND nicht von
 * selbst heilt. Die Tabelle ist die ganze Begründung, darum steht sie hier:
 *
 *   Konto (je mit Zweitgerät, ohne Beglaubigung)  Hinweis   heilt ohne Touch?
 *   ───────────────────────────────────────────────────────────────────────────
 *   Software (`jwk`), Kontakt oder Kreis          "none"    JA — von selbst
 *   Kind + Software (`jwk`), im Kreis             "none"    JA — von selbst
 *   Erwachsen + Fingerabdruck, im Kreis           "groups"  nein → EIN Tipp
 *   KIND + Fingerabdruck, im Kreis                "none"    nein  ← der Ausfall
 *   KIND + Fingerabdruck, mit Kontakt             "none"    nein  ← der Ausfall
 *
 * Ein SOFTWARE-Konto schweigt zu Recht: `ensureAccountKeyCert` legt dort
 * touch-frei an, und der App-Start nimmt diesen Weg auch wirklich
 * (`initSpaceMemberDevices`, ebenso jeder Listen-Versand) — der Zustand schließt
 * sich also von selbst, ein Hinweis darüber wäre Tapete. Ein
 * Fingerabdruck-Konto kann es nicht: dort heilt NICHTS ohne die eine Geste. Das
 * Kind auf Android ist genau so ein Konto (834: Verwalter UND Kind sind
 * Fingerabdruck-Konten) — es fiel aus den Kreis-Zielen, und niemand sagte es ihm.
 *
 * UND DER AUFLÖSE-WEG IST GEMESSEN, NICHT ANGENOMMEN (**A17**, **P14** verlangt
 * eine WAHRE Angabe, wer auflösen kann): es ist derselbe eine Tipp wie beim
 * Erwachsenen, auf dem eigenen Gerät, ohne Verwalter dazwischen. Gäbe es ihn
 * nicht, müsste hier ein anderer Text stehen — ein erfundener Weg schickt
 * jemanden los.
 *
 * WAS DAMIT NICHT GEDECKT IST, und das gehört danebengeschrieben: eine
 * Gegenseite, die gar keine Beglaubigung KENNT (App-Fassung vor 834). Dort läuft
 * dieser Code nicht, also kann er dort auch nichts sagen — kein Hinweis von uns
 * erreicht ein fremdes Alt-Gerät. Das ist der ehrliche Rest von H5b.
 *
 * DREI VORBEDINGUNGEN, alle nötig — sonst `"none"`:
 *  1. Das Konto verlangt pro Signatur einen Touch. Sonst entsteht die
 *     Beglaubigung ohnehin von selbst.
 *  2. Es gibt überhaupt ein WEITERES eigenes Gerät. Mit nur einem Gerät ist
 *     nichts zu verlieren, was dieser Text verspricht: der Weg zum Gegenüber
 *     läuft über die Kanal-Gleichheit und braucht keinen Beweis. (Verworfen wird
 *     dann zwar die geteilte Geräte-LISTE als ganze — gemessen —, aber darin
 *     reisen nur Steckbriefe und vergebene Namen.) Ein app-weiter Hinweis, der
 *     für einen Teil der Leute nicht stimmt, wird Tapete.
 *  3. Es liegt keine gültige Beglaubigung vor. Nach einer Konto-Schlüssel-
 *     Konvergenz zählt eine alt-gebundene als fehlend — der Fall aus 1500n
 *     landet also von selbst hier.
 *
 * Alles rein lokal gelesen; kein Server wird dafür gefragt (**S2**). Und es geht
 * ausschließlich um den EIGENEN Zustand: was das Gerät der Gegenseite mit einer
 * Nachricht gemacht hat, steht hier nirgends und darf hier nirgends stehen
 * (**P9**).
 */
import { loadIdentity } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { isChildAccount } from "@/app/lib/child-lock";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { getAccountRoster } from "@/app/lib/account-devices";
import { isMemberOfAnyGroup } from "@/app/lib/menschen-group-members";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

/** Welcher Hinweis ist fällig — und damit, welcher Verlust droht. */
export type CertHintCase = "none" | "guardian" | "contacts" | "groups";

/**
 * 4455b: the three preconditions and the order of the cases run in the core's
 * account card (part `deviceNotes`, `core/src/cards/account/device_notes.rs`),
 * which reads the own roster and the cert itself. What other cards answer goes
 * in with the question (card 0.134.3): a child account, the linked children,
 * the contacts, and which own devices are in a shared group — asked of the
 * ACCOUNT's devices, not this one (1606j).
 */
export function deviceCertHintCase(): CertHintCase {
  const identity = loadIdentity();
  return queryCard<CertHintCase>(CoreCard.Account, {
    deviceNotes: {
      q: "certHint",
      ...(identity ? { device: identity.deviceId, keyType: identity.keyType ?? null } : {}),
      child: isChildAccount(),
      children: loadLinkedChildren().length,
      contacts: loadContacts().length,
      inGroup: getAccountRoster().map((d) => d.deviceId).filter((id) => !!id && isMemberOfAnyGroup(id)),
    },
  });
}
