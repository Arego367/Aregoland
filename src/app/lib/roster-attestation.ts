/**
 * Der Herkunfts- und Geräte-Beweis einer geteilten Kontakt-Geräte-Liste (1500) —
 * die kanonische Form, die beide Seiten bilden, und die Prüfung, die aus einer
 * behaupteten Liste eine BELEGTE macht.
 *
 * WARUM DAS EIN EIGENES MODUL IST (1606). Bis dahin stand die Prüfung in
 * {@link device-roster-share} und ihr ERGEBNIS — die Liste der belegten
 * Kennungen — wurde als Parameter an {@link contact-device-rosters} gereicht.
 * Damit war das Feld, das den Beweis-Index füttert, eine Angabe des Aufrufers:
 * `saveContactRoster(…, attestedIds)` glaubte, was ihm gesagt wurde. Gemessen
 * (1606) stellte ein Aufruf mit frei erfundenen Kennungen — ohne eine einzige
 * Unterschrift — einen Fremden in die Sende-Ziele, und `isSenderAccountProven`
 * sagte ja.
 *
 * Die Prüfung wohnt darum jetzt so, dass der SPEICHER sie selbst rufen kann, und
 * die Sende-Seite holt sich die kanonische Form von hier. Der Zuschnitt ist der
 * Punkt: {@link device-roster-share} zieht den halben Baum (Kontakte, Identität,
 * Steckbriefe), der Speicher soll das nicht mitschleppen — hier steht nur, was
 * beide brauchen.
 *
 * Am Verfahren selbst ist NICHTS geändert. Die vier Glieder, die Anker-Zeile,
 * die Teilmengen-Entscheidung von 1500n und die Warnungen darüber, welche Zeile
 * was hält, stehen unverändert unten — sie sind gemessen, und wer sie hier neu
 * formulierte, verlöre die Messung.
 */

import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { type AccountDevice } from "@/app/lib/account-devices";
import type { DeviceRosterMessage } from "@/app/lib/p2p-manager";

/**
 * Domänen-Trenner des Herkunfts- und Geräte-Beweises (1500). Diese Signatur darf
 * mit keiner anderen verwechselbar sein — insbesondere nicht mit der über
 * {@link canonicalRoster}, die dieselben Geräte in anderer Form deckt.
 */

/**
 * 1500: WELCHE Geräte einer Liste beglaubigt werden können — genau die, die ihre
 * eigene Konto-Beglaubigung mitbringen. Die Menge wird auf beiden Seiten GLEICH
 * abgeleitet (Sender beim Signieren, Empfänger beim Prüfen), darum steht sie
 * nicht eigens in der Nachricht.
 *
 * Warum eine Teilmenge und nicht alles-oder-nichts: Ein einzelnes Geschwister
 * ohne Beglaubigung (Alt-Gerät, Fingerabdruck-Konto vor seinem Einrichtungs-
 * Moment) darf nicht den Beweis für alle anderen kosten — dieselbe Entscheidung
 * wie in `buildOwnMemberDevices` („lieber ein Gerät zu wenig"). Es bleibt in der
 * Liste, es ist nur nicht bewiesen.
 *
 * Und weil die Menge aus dem Inhalt folgt, ist sie manipulations-fest: wer eine
 * Beglaubigung wegnimmt oder eine dazuerfindet, ändert die Menge und damit die
 * kanonische Form — die Signatur geht dann nicht mehr auf. Das kostet den
 * Beweis (Behauptung statt Beweis), es erschleicht keinen.
 */
export function attestableDevices(devices: AccountDevice[]): AccountDevice[] {
  // 3906p: the rule and the canonical form below run in the core's account
  // card (part `rosters`, start module, `core/src/cards/account/rosters.rs`).
  const text = JSON.stringify(devices);
  if (text === undefined) return [];
  return JSON.parse(queryCard<string>(CoreCard.Account, { rosters: { q: "attestable", devices: text } })) as AccountDevice[];
}

/**
 * 1500: Kanonische Form des Herkunfts- und Geräte-Beweises.
 *
 * `sender` ist die Kennung dessen, der die Liste AUSLIEFERT. Der Empfänger setzt
 * dort seine eigene Sicht ein — die Kennung des authentifizierten Kanal-Partners
 * —, nicht das frei gesetzte `msg.senderDeviceId`. Eine weitergereichte Liste
 * bildet darum beim Empfänger einen anderen String als beim Aussteller.
 *
 * ⚠️ DIE KANAL-KENNUNG BINDET DREIFACH. Wer eine der drei Zeilen ausbaut, weil
 * eine andere dasteht, bekommt kein einziges Rot — und beim zweiten Griff ist
 * Weg 2α offen. Gemessen gegen 65ff3fd2, jeder Mutant vorher im Baum belegt:
 *
 *  1. **Anker-Nachschlag** ({@link verifyRosterAttestation}: `find(d.deviceId
 *     === contactDeviceId)` + `if (!anchor) return []`) — der Kurzschluss.
 *     ALLEIN heraus → 0 von 4 rot.
 *  2. **`senderDeviceId: contactDeviceId` in der Kette** (Glied 1) — die Zeile,
 *     die wirklich RECHNET: der genommene Eintrag muss zur Kanal-Kennung hashen.
 *     ALLEIN heraus → 0 von 4 rot.
 *  3. **`sender` in dieser kanonischen Form** — die Nicht-Übertragbarkeit.
 *     ALLEIN heraus → 4 von 4 rot (2 Prüfungen).
 *
 * 1 und 2 sind mit Zusicherungen prinzipiell NICHT trennbar: der Nachschlag
 * garantiert `anchor.deviceId === contactDeviceId`, beide rechnen also immer
 * dasselbe. Wer nur „Anker und `sender`" als Paar schützt, lässt ausgerechnet 2
 * ungedeckt — und das ist die, die rechnet.
 *
 * ZU 3 GEHÖRT EINE ABGRENZUNG, sonst liest der Nächste hier eine Gefahr, die es
 * nicht gibt. Der Satz, der hier bis 1501r stand — `sender` sei „unter
 * Geschwister-Geräten desselben Kontos folgenlos" — war RICHTIG: was er dort
 * verhindert, ist harmlos, Handy und PC sind ohnehin dieselbe Person. Gegen den
 * FREMDEN greifen 1 und 2. Falsch war nur der Schluss, man dürfe ihn deshalb
 * ausbauen: fällt der Anker, hält `sender` allein (gemessen — Anker ganz heraus,
 * beide Läufe grün; alle drei zusammen heraus, 8 rote Prüfungen).
 *
 * Die einzige Lage, in der man 3 überhaupt arbeiten SIEHT, ist das
 * Geschwister-Weiterreichen: das ZWEITgerät liefert die Liste des ERSTgeräts aus,
 * der Anker ist dabei erfüllt, und es fällt allein an Glied 3. Genau das hielt
 * ein Smoke fest (Abschnitt 8, im Schnitt 2870a69d gelöscht) — als
 * RIEGEL-ISOLIERUNG, nicht als Angriff.
 *
 * ⚠️ UND DORT VERSAGEN 1 UND 2 NICHT, sie sind ERFÜLLT (Präzisierung des Testers,
 * 1501v). `sender` ist dort nicht der einzige Riegel, der greift, sondern der
 * einzige, der das ERGEBNIS ändert — die anderen beiden haben nichts zu
 * beanstanden. Der Unterschied ist keine Wortklauberei: „die anderen zwei
 * versagen hier" lädt dazu ein, einen Riegel gegen Geschwister-Geräte zu bauen,
 * und der wäre ein zweites Loch (ein Konto erreicht seine eigenen Geräte nicht
 * mehr).
 *
 * WAS DABEI AUF DEM SPIEL STEHT, ist ohnehin nur der BEWEIS, nicht die Liste:
 * der Eintrag wird so oder so abgelegt (gemessen: 2 Geräte abgelegt, 0
 * beglaubigt), `sender` entscheidet allein, ob er als Beweis zählt. Und was der
 * Beweis behaupten würde, wäre wahr — beide Einträge tragen dieselbe
 * Konto-Beglaubigung. Wer dagegen NICHT selbst beglaubigt in der ausgelieferten
 * Liste steht, gewinnt auch ohne `sender` nichts: Fremder liefert dieselbe Liste
 * aus → 2 abgelegt, 0 beglaubigt, kein Bypass. Dort greift der Anker.
 *
 * Die alte Zahl „Anker weg → 3 rote Prüfungen" reproduziert nicht mehr; das
 * `return []` ersatzlos zu streichen läuft in einen Null-Zugriff und bricht den
 * Lauf ab (0 Prüfungen), statt Zusicherungen umzuwerfen.
 *
 * Je Gerät stehen ID, Schlüssel und Beglaubigung drin — die Form aus
 * `space-member-devices.ts` (1221k), damit an der Liste nichts austauschbar ist,
 * ohne die Unterschrift zu brechen. `main` kommt mit, weil daran die kanonische
 * Personen-Kennung hängt.
 */
export function canonicalRosterAttestation(
  senderDeviceId: string,
  devices: AccountDevice[],
  updatedAt: string,
): string {
  return queryCard<string>(CoreCard.Account, {
    rosters: { q: "canonAttestation", sender: JSON.stringify(senderDeviceId), devices: JSON.stringify(devices), updatedAt: JSON.stringify(updatedAt) },
  });
}

/**
 * 1500/1606/1843: which devices of a contact's roster are PROVEN — the anchor
 * (the channel's id) first; `[]` = a claim. 6147cq: the whole check runs in the
 * core's account card (part `rosterTrust`, `core/src/cards/account/roster_trust.rs`):
 * learn the carried successions, the account key must fit the contact (bound
 * pin's verdict, or not contested), the anchor's live chain over
 * {@link canonicalRosterAttestation} with the CHANNEL's id, then each other
 * device's certificate on its own (1500n). The measured reasons for each step
 * stand in the core file and above.
 */
export async function verifyRosterAttestation(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
): Promise<string[]> {
  if (!msg.rosterAttestation || !msg.accountKeyJwk || !contactDeviceId) return [];
  return actCard<string[]>(CoreCard.Account, {
    rosterTrust: { op: "attest", contact: contactDeviceId, msg: JSON.stringify(msg) },
  });
}
