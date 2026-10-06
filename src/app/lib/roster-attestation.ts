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

import { verifyAccountKeyCertificate, verifyAccountKeyChain } from "@/app/lib/account-key-cert";
import { readLocal } from "@/app/lib/local-store";
import {
  absorbAccountKeySuccessions,
  accountKeyFingerprint,
  isAccountKeyContested,
  judgeAccountKeyAgainstPin,
  pinVerdictAccepts,
} from "@/app/lib/account-key-lineage";

/**
 * Kontakt-Store-Schlüssel (Spiegel von `CONTACTS_KEY` in `auth/contacts.ts`) —
 * direkt gelesen, aus demselben Grund wie im Personen-Index: dieses Modul soll
 * den schweren Baum von `contacts.ts` nicht mitziehen (siehe Kopf).
 */
const CONTACTS_STORE_KEY = "aregoland_contacts";

/** Der gebundene Konto-Schlüssel des Kontakts unter dieser Kennung — oder null. */
function boundAccountKeyOf(contactDeviceId: string): JsonWebKey | null {
  try {
    const all = JSON.parse(readLocal(CONTACTS_STORE_KEY) ?? "[]");
    if (!Array.isArray(all)) return null;
    const c = all.find((x: { deviceId?: unknown }) => x?.deviceId === contactDeviceId);
    return c?.accountKeyJwk && typeof c.accountKeyCert === "string" && c.accountKeyCert ? c.accountKeyJwk : null;
  } catch {
    return null;
  }
}

/**
 * 1843: Darf der Konto-Schlüssel dieser Liste für diesen Kontakt stehen?
 *
 * Mit gebundenem Schlüssel: nur derselbe, sein eindeutiger Nachfolger oder —
 * solange der gebundene nicht abgelöst ist — ein anderer, nicht abgelöster
 * (`unrelated`, Bestand vor 1843). Ist der gebundene abgelöst und hat mehr als
 * ein Ende, zählt KEINER: echter Wechsel und Gegen-Wechsel des entfernten Geräts
 * sind hier nicht zu unterscheiden (Card `4 People Module.md` 4.118).
 *
 * Ohne gebundenen Schlüssel (noch nicht gebunden, Verwalter-Linie): wenigstens
 * keiner, um den gestritten wird.
 */
async function accountKeyFitsContact(
  contactDeviceId: string,
  accountKeyJwk: JsonWebKey,
  lineage: readonly unknown[] | undefined,
): Promise<boolean> {
  const bound = boundAccountKeyOf(contactDeviceId);
  if (!bound) return !(await isAccountKeyContested(accountKeyJwk, lineage));
  const pin = await accountKeyFingerprint(bound);
  if (!pin) return false;
  return pinVerdictAccepts(await judgeAccountKeyAgainstPin(pin, accountKeyJwk, lineage));
}
import { type AccountDevice } from "@/app/lib/account-devices";
import type { DeviceRosterMessage } from "@/app/lib/p2p-manager";

/**
 * Domänen-Trenner des Herkunfts- und Geräte-Beweises (1500). Diese Signatur darf
 * mit keiner anderen verwechselbar sein — insbesondere nicht mit der über
 * {@link canonicalRoster}, die dieselben Geräte in anderer Form deckt.
 */
const ROSTER_ATTEST_DOMAIN = "aregoland-contact-device-roster:v1:";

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
  if (!Array.isArray(devices)) return [];
  return devices.filter((d) => !!d?.deviceId && !!d.publicKeyJwk && !!d.accountKeyCert);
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
  const sorted = devices
    .map((d) => ({
      id: d.deviceId,
      key: JSON.stringify({ kty: d.publicKeyJwk?.kty, crv: d.publicKeyJwk?.crv, x: d.publicKeyJwk?.x, y: d.publicKeyJwk?.y }),
      cert: d.accountKeyCert,
      main: d.isMain === true,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return ROSTER_ATTEST_DOMAIN + JSON.stringify({ sender: senderDeviceId, devices: sorted, updatedAt });
}

/**
 * 1500: DER BEWEIS. Liefert die Geräte-Kennungen, die diese Liste BELEGT — leer,
 * wenn sie nur behauptet.
 *
 * Verankert wird auf `contactDeviceId`, der Kennung des authentifizierten
 * Kanal-Partners. Was der Absender über sich selbst in die Nachricht schreibt
 * (`msg.senderDeviceId`), geht in diese Prüfung NICHT ein — es ist eine
 * Behauptung, und die gilt nicht (**S17**).
 *
 * DER ANKER IST DIE TRAGENDE ZEILE: `attestable.find(d => d.deviceId ===
 * contactDeviceId)`. Wer ausliefert, muss beglaubigt in der Liste STEHEN, die er
 * ausliefert — und in der Liste stehen kann nur, wer den privaten Geräte-
 * Schlüssel zu seiner Kanal-Kennung hält (die Kennung ist dessen Fingerabdruck,
 * und die Leitung ist daran gebunden). Damit fällt die weitergereichte Liste,
 * ohne dass irgendetwas an ihrem Inhalt geprüft sein müsste. Gemessen: Anker
 * weg → 3 rote Prüfungen; `sender` aus der signierten Form weg → alles grün.
 *
 * Vier Glieder, wie beim Haus-Beweis (`space-member-devices.ts`, 1221k):
 *  1. Die KANAL-Kennung hasht self-zertifizierend zum Geräte-Schlüssel ihres
 *     Eintrags — der Anker, siehe oben.
 *  2. Dieser Geräte-Schlüssel hat GENAU DIESEN Konto-Schlüssel beglaubigt.
 *  3. Der Konto-Schlüssel unterschreibt die kanonische Form (in der zusätzlich
 *     die Kanal-Kennung steht).
 *  4. JEDES aufgeführte Gerät belegt seine Konto-Zugehörigkeit SELBST. Das kann
 *     der Aussteller nicht für ein fremdes Gerät erfinden — dafür bräuchte er
 *     dessen privaten Geräte-Schlüssel.
 *
 * Glied 1 schließt das Weiterreichen (1477x/1501d), Glied 4 das Einkopieren
 * fremder Geräte (1414bn — Glied 4 ausgebaut: 2 rote Prüfungen). Beides in EINER
 * Signatur, weil beide Hälften dieselbe kanonische Form decken.
 */
export async function verifyRosterAttestation(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
): Promise<string[]> {
  if (!msg.rosterAttestation || !msg.accountKeyJwk || !contactDeviceId) return [];
  // 1843: erst lernen, welche Konto-Schlüssel abgelöst sind — dann prüfen.
  // Abgelegt unter der Kanal-Kennung (1843s) — der Speicher ruft das auch beim
  // App-Start mit dem abgelegten Beleg, dort ist `contactDeviceId` dieselbe.
  await absorbAccountKeySuccessions(msg.accountKeyLineage, contactDeviceId);
  if (!(await accountKeyFitsContact(contactDeviceId, msg.accountKeyJwk, msg.accountKeyLineage))) return [];
  const attestable = attestableDevices(msg.devices);
  // Glied 1 braucht den Eintrag des Ausliefernden. Fehlt er, ist die Liste nicht
  // seine — dann bleibt sie eine Behauptung (und wird trotzdem gespeichert).
  const anchor = attestable.find((d) => d.deviceId === contactDeviceId);
  if (!anchor) return [];
  if (!(await verifyAccountKeyChain({
    senderDeviceId: contactDeviceId,
    identityPublicKeyJwk: anchor.publicKeyJwk,
    accountKeyJwk: msg.accountKeyJwk,
    accountKeyCert: anchor.accountKeyCert,
    payload: canonicalRosterAttestation(contactDeviceId, attestable, msg.updatedAt),
    accountSignature: msg.rosterAttestation,
  }))) return [];
  // Glied 4 je Gerät. Wer durchfällt, verliert SEINEN Beweis — nicht den der
  // anderen (1500n). Vorher stand hier ein `return []`, und damit kostete ein
  // einziger nicht aufgehender Eintrag die ganze Liste ihren Beweis.
  //
  // WARUM DAS DEN ANGRIFF NICHT ÖFFNET (gemessen, nicht abgeleitet): 1414bn ist
  // das Einkopieren eines FREMDEN Geräts. Dessen Beglaubigung läuft über ein
  // fremdes Konto und fällt hier durch — es kommt also gar nicht erst in die
  // Menge hinein. Der Angreifer gewinnt durch das Weiterlaufen nichts, was er
  // vorher nicht hatte; er behält nur den Beweis für seine EIGENEN Geräte, und
  // der war nie strittig.
  //
  // WARUM ES NÖTIG IST: Ein Geschwister mit einer STEHENGEBLIEBENEN
  // Beglaubigung über einen alten Konto-Schlüssel fällt hier ebenfalls durch —
  // und dieser Zustand entsteht im Alltag, ohne dass jemand etwas falsch macht.
  // Laufen zwei Konto-Schlüssel zusammen (`mergeAccountKey`, ältester gewinnt),
  // ist die Beglaubigung des unterlegenen Geräts alt-gebunden; sein neuer
  // Eintrag geht ohne Beglaubigung hinaus, aber `mergeDevice` lässt die alte im
  // Speicher stehen (1221k, dort mit Absicht). Ein Fingerabdruck-Konto kann ohne
  // Nutzer-Geste nicht neu beglaubigen — und Verwalter wie Kind sind beide
  // Fingerabdruck-Konten. Mit dem alten `return []` verlor dort das ganze Konto
  // seinen Beweis, bis jemand einen Finger auflegt: ein abgeschnittener
  // EHRLICHER Weg auf **R2**-Fläche (Befund des Testers, 1500n).
  //
  // Der ANKER bleibt die Ausnahme — fällt SEINE Beglaubigung durch, ist oben
  // schon `return []` passiert. Wer ausliefert, muss sich ausweisen, sonst wäre
  // der Weiterreich-Weg wieder offen.
  const proven: string[] = [contactDeviceId];
  for (const d of attestable) {
    if (d.deviceId === contactDeviceId) continue; // Anker: in Glied 1+2 schon geprüft
    if (await verifyAccountKeyCertificate({
      deviceId: d.deviceId,
      identityPublicKeyJwk: d.publicKeyJwk,
      accountKeyJwk: msg.accountKeyJwk,
      accountKeyCert: d.accountKeyCert,
    })) proven.push(d.deviceId);
  }
  return proven;
}
