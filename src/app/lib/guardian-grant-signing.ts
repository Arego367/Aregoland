/**
 * EINE Quelle für die signierten Strings der Verwalter→Kind-Freigaben (836).
 *
 * Drei Stellen bilden exakt dieselbe Zeichenkette und MÜSSEN sie darum aus
 * genau einem Helfer beziehen — sonst driftet die Signatur bei der nächsten
 * Format-Änderung auseinander (genau der 811-Rattenschwanz, den diese Aufgabe
 * beendet):
 *  1. Verwalter signiert   — `contact-grants.ts` (und die anderen Freigaben)
 *  2. Kind prüft           — `use-child-actions.ts` (`applyApprovedContact`, …)
 *  3. Outbox-Selbst-Check  — `guardian-delivery-outbox.ts` `deliveryStaleness` (the core's `guardianOutbox`)
 *     prüft die EIGENE Unterschrift des gehaltenen Pakets gegen das HEUTIGE
 *     Format; passt sie nicht mehr, ist das Paket veraltet und fliegt raus.
 *
 * Weil (1)–(3) denselben Helfer nutzen, gilt exakt: der Selbst-Check verwirft
 * genau das, was ein heutiges Kind wegen Signatur ablehnen würde — ohne dass
 * das Kind es melden muss (eine Kind-Ablehnung ist nie Entscheider, 836b/c).
 *
 * Der verschlüsselte Anzeige-/Raum-Name gehört mit IN die Signatur (811e): ohne
 * ihn könnte der Server einen echten, für dieses Kind gültigen Namens-Blob aus
 * einer anderen Freigabe umhängen, ohne die Signatur zu brechen. Der leere
 * Ciphertext ('') wird mitsigniert.
 *
 * Reines Blatt-Modul (keine App-Importe) → zyklusfrei nutzbar von allen dreien.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

/** 3900g: the guardian setting's strings are the core's (card 2, part `guardianAdmission`). */
function admissionAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianAdmission: question });
}

// 3900t: the strings below are built in the core (card 2, part `guardianNotes`):
// the child id, the tag, then the parts — every part as `+` turned it into text.
function signed(kind: string, ...parts: unknown[]): string {
  return queryCard<string>(CoreCard.Account, { guardianNotes: { q: "signed", kind, args: parts.map((p) => String(p)) } });
}

/** Signierter String einer Kontakt-Freigabe (`child_contact_approved`). */
export function contactApprovalSignedData(
  childId: string,
  contactDeviceId: string,
  timestamp: string,
  displayNameEncrypted: string,
): string {
  return signed("contactApproval", childId, contactDeviceId, timestamp, displayNameEncrypted);
}

/**
 * Signierter String einer Haus-Beitritts-Zustimmung (`child_space_join_approved`,
 * 1129a).
 *
 * Trägt zwei Felder mehr als die anderen beiden, weil hier nicht nur eine
 * Freigabe zugestellt, sondern eine Beitrittsanfrage ERZEUGT wird:
 *  - `gruenderId` — sonst könnte der Server dieselbe Zustimmung gegen ein
 *    anderes Gegenüber laufen lassen.
 *  - `sealed` — der für den Gründer verschlossene Namens-/Kennungs-Blob des
 *    Kindes. Er reist nur durch (weder Verwalter noch Server können ihn lesen),
 *    ist aber mitsigniert: sonst könnte der Server dem Gründer einen fremden,
 *    echten Blob unterschieben, ohne die Signatur zu brechen (811e).
 * Leere Ciphertexte ('') zählen mit.
 */
export function spaceJoinApprovalSignedData(
  childId: string,
  spaceId: string,
  gruenderId: string,
  timestamp: string,
  sealed: string,
  spaceNameEncrypted: string,
): string {
  return signed("spaceJoinApproval", childId, spaceId, gruenderId, timestamp, sealed, spaceNameEncrypted);
}

/**
 * Signed string of a guardian's yes to a group invitation
 * (`child_group_join_approved`, 1730).
 *
 * Child, group, roster and time. No server is in between that could create
 * or redirect anything (**S2**). The child device holds the invitation itself
 * and needs to know that ITS guardian said yes to THIS group with THIS roster.
 *
 * 2950e: `rosterDigest` (`groupJoinRosterDigest`) binds the yes to the member
 * list the guardian was asked about, like the create digest does (card
 * 11.34). Before, a yes to one roster also took in a later invitation to the
 * same group with another. No name travels: the child already has it.
 */
export function groupJoinApprovalSignedData(
  childId: string,
  groupId: string,
  rosterDigest: string,
  timestamp: string,
): string {
  return signed("groupJoinApproval", childId, groupId, rosterDigest, timestamp);
}

/**
 * 4175 (Aras 4175e): signed string of a guardian's yes to an appointment
 * invitation for a child under 12 (`child_calendar_invite_approved`).
 *
 * Child, appointment, the digest over what the guardian was shown
 * (`calendarInviteDigest`: title, day, time, place, who invites) and time. The
 * child holds the invitation itself and files it only when the one it holds
 * gives the same digest — a yes to one version never carries a changed one.
 */
export function calendarInviteApprovalSignedData(
  childId: string,
  eventId: string,
  inviteDigest: string,
  timestamp: string,
): string {
  return signed("calendarInviteApproval", childId, eventId, inviteDigest, timestamp);
}

/**
 * Signed string of a guardian's yes to a group a child wants to CREATE
 * (`child_group_create_approved`, 1730o).
 *
 * `contentDigest` binds the yes to the name and exactly the members the guardian
 * was shown (`groupCreationDigest`) — the request reached him through a relay
 * that does not prove its sender, so the child device compares it with what it
 * holds before anything is created.
 */
export function groupCreateApprovalSignedData(
  childId: string,
  requestId: string,
  contentDigest: string,
  timestamp: string,
): string {
  return signed("groupCreateApproval", childId, requestId, contentDigest, timestamp);
}

/**
 * 1375h — Die drei Verwalter-Handlungen, die dem Kind bis dahin GAR NICHT
 * zugestellt wurden, und ihre bereits vorhandenen signierten Strings.
 *
 * Der Verwalter-Verlauf zieht vom Server auf die Geräte (Aras 1375g). Damit muss
 * jede Handlung beim Kind ankommen — auch die drei, die es bisher nur aus der
 * Server-Zeile erfahren hätte und die ausgerechnet gegen das Kind gehen können:
 * jemand liest seinen Konto-Anker, ein Verwalter löst die Verknüpfung, ein
 * Verwalter lädt seine Daten herunter.
 *
 * WARUM KEIN EIGENER „NOTIZ"-STRING: Ein zweiter Aufruf von `signData` ist bei
 * einem schlüssel-gebundenen Konto (Passkey / Android-Keystore) ein zweiter
 * Fingerabdruck-Dialog — pro Handlung. Diese Strings sind längst unterschrieben,
 * weil der Server sie so verlangt; die Notiz reist mit genau dieser Unterschrift.
 *
 * Das ist obendrein der STRENGERE Nachweis: Eine eigene Notiz-Unterschrift
 * belegte nur, dass jemand eine Notiz geschrieben hat. Diese hier belegt, dass
 * er die HANDLUNG autorisiert hat — dieselbe Unterschrift, die der Server
 * annehmen musste, damit sie überhaupt geschah.
 *
 * Reines Blatt-Modul: Server (`server.js`), Verwalter-Gerät und Kind-Gerät
 * bilden dieselbe Zeichenkette und müssen sie aus einer Quelle beziehen.
 */

/** `POST /child-unlink` — der Verwalter löst die Verknüpfung (`removed_by_guardian`). */
export function childUnlinkSignedData(childId: string, timestamp: string): string {
  return signed("childUnlink", childId, timestamp);
}

/**
 * 1586 — Womit ein Verwalter den PLATZ DES ANDEREN räumt
 * (`POST /child-remove-co-guardian`).
 *
 * Der Geräumte steht IM String: sonst ließe sich ein abgefangener Aufruf im
 * 5-Minuten-Fenster auf den anderen Platz ummünzen (gleiche Härtung wie
 * `/child-settings/remove-guardian`, 986). Eigenes Verb, nicht `child_unlink` —
 * die beiden Handlungen tragen verschiedene Riegel: den eigenen Platz löst jeder
 * (**R12**), einen fremden nur ein bestätigtes Konto.
 */
export function childRemoveCoGuardianSignedData(
  childId: string,
  targetGuardianId: string,
  timestamp: string,
): string {
  return signed("childRemoveCoGuardian", childId, targetGuardianId, timestamp);
}

/**
 * `POST /child-settings/account-anchor` — der Verwalter holt den Konto-Anker
 * seines Kindes (`account_anchor_read` / `account_anchor_created`).
 *
 * EHRLICHE GRENZE: Ob der Anker beim Abruf ANGELEGT oder nur GELESEN wurde,
 * entscheidet der Server (`minted`) und steht darum nicht in dieser
 * Unterschrift. Ein bösartiges Relay könnte die beiden Arten also vertauschen.
 * Beide sagen dem Kind dasselbe Wesentliche — „jemand hat meinen Anker geholt,
 * und zwar dann" —, und das ist gedeckt. Es zu decken hieße ein zweites Mal zu
 * unterschreiben, also einen zweiten Fingerabdruck-Dialog pro Notfall-Abruf.
 */
export function childAccountAnchorSignedData(childId: string, timestamp: string): string {
  return signed("childAccountAnchor", childId, timestamp);
}

/** `GET /child-settings/export/:child_id` — der Verwalter lädt die Daten (`art20_export`). */
export function childExportSignedData(childId: string, timestamp: string): string {
  return signed("childExport", childId, timestamp);
}

/**
 * `POST /child-settings/update` — eine Verwalter-Einstellung (`update`).
 *
 * Deckt Kind, Kategorie, Zeit UND DEN WERT — beide Gestalten, in denen er reist:
 *  - `payloadEncrypted` — der für das Kind verschlossene Wert, den es übernimmt;
 *  - `fskLevel` — die blanke Stufe, die der Server bei `kategorie:'fsk'` als
 *    Anker schreibt ({@link guardianSettingFskField}; leer bei allen anderen).
 *
 * WARUM DER WERT HINEINGEHÖRT (1855): Der PWCv1/ECIES-Umschlag ist
 * Verschwiegenheit, keine Absender-Authentisierung — ihn baut jeder, der den
 * öffentlichen Schlüssel des Kindes kennt. Ohne den Wert im String trug ein
 * echtes Tripel aus Verwalter-Kennung, Unterschrift und Zeitstempel jeden
 * fremden Umschlag derselben Kategorie, und am Server jede andere Stufe: eine
 * Unterschrift für „6" setzte, gemessen, auch „12". Das Tripel erreicht
 * mindestens das Kind selbst — es reist im Paket. Dieselbe Begründung wie beim
 * Namen der Kontakt-Freigabe (811e), nur hier nie gezogen.
 *
 * `guardian_setting` als eigene Domäne und `|` zwischen den hinteren Feldern:
 * Zeit, Stufe und Umschlag (ISO, Ziffern, Base64) tragen nie ein `|`, der
 * String lässt sich also von hinten nur auf eine Weise zerlegen — auch wenn der
 * Server die Kategorie frei annimmt. Die Fassung davor (`childId + kategorie +
 * timestamp`) gilt nirgends mehr; der Server erkennt sie und sagt es
 * (`client_outdated`), statt sie als falsche Unterschrift abzuweisen.
 *
 * Zeichengleich mit `guardianSettingSignedData` in `signaling-server/server.js`.
 */
export function guardianSettingSignedData(
  childId: string,
  kategorie: string,
  timestamp: string,
  fskLevel: string,
  payloadEncrypted: string,
): string {
  // 3900g: the string is the core's (card 2, part `guardianAdmission`).
  return admissionAsk<string>({
    q: "signedData", childId: String(childId), kategorie: String(kategorie), timestamp: String(timestamp),
    fskLevel: String(fskLevel), payloadEncrypted: String(payloadEncrypted),
  });
}

/**
 * 1979f: Which signed string and which value shapes a guardian setting package
 * uses. Whoever changes {@link guardianSettingSignedData} or the shape of a
 * value raises this number — an older child app then recognises „I am too
 * old" instead of „forged" (**P18**). A package without it is format 1.
 *
 * ── WER DIESE ZAHL ANHEBT, NIMMT SIE IN DIE WERT-UNTERSCHRIFT MIT (1979ai) ──
 *
 * `format` entscheidet, WELCHE Prüfung läuft — und ist heute das einzige Feld,
 * das keine Unterschrift deckt. {@link guardianSettingHeadSignedData} deckt es,
 * aber `admitGuardianSetting` sieht den Kopf nur an, wenn `format` GRÖSSER ist
 * als diese Zahl. Ein Rahmen, der das bekannte Format BEHAUPTET, wird also nie
 * gegen seinen eigenen Kopf gemessen — **S17**: was ein Aufrufer über sich
 * selbst behauptet, darf nicht entscheiden, was geprüft wird.
 *
 * Gemessen (1979ai): dasselbe Paket dreimal, nur `format` im Rahmen verschieden
 * (Wert-Unterschrift, versiegelter Wert und Kopf byteweise gleich) — als `2`
 * wird nichts übernommen und der sichere Zustand geschrieben, als `1` und ohne
 * das Feld wird der Wert übernommen UND quittiert. Das Paket reist als offenes
 * JSON durch den Relay (`relayToInbox`), nur der Wert ist versiegelt: wer es
 * weiterreicht, kann die Zahl zurückdrehen.
 *
 * **Heute unerreichbar, und nur darum steht hier eine Regel statt einer
 * Änderung:** diese Zahl ist 1, keine App sendet 2, also gibt es nichts
 * herunterzudrehen. Die Wert-Unterschrift JETZT zu ändern, hieße jede
 * unterwegs gehaltene Zustellung ungültig zu machen — genau der Bruch von
 * 1855a, gegen den 1979f gebaut wurde.
 *
 * **Also, am Tag der Anhebung:** `format` gehört in
 * {@link guardianSettingSignedData}. Dann scheitert ein zurückgedrehtes
 * Format-2-Paket an der Wert-Unterschrift, statt unter alten Regeln zu gelten.
 * Ein Smoke wurde an dem Tag rot, an dem es vergessen wurde; der Schnitt
 * 2870a69d hat ihn gelöscht, die Regel hält seither nur dieser Satz (**S12**).
 *
 * (Der Kopf IMMER zu prüfen wäre der andere Weg und ist heute falsch: Pakete
 * von vor 1979f tragen gar keinen, sie würden dauerhaft abgewiesen und kämen
 * nie an. Sobald keine solchen mehr unterwegs sind, wird er möglich.)
 */
export const GUARDIAN_SETTING_FORMAT = 1;

/**
 * 1979f: The HEAD of a guardian setting — FROZEN, it may never change. It is the
 * one thing an app older than the package can still verify: that this guardian
 * really set this category at this time, in a format the app does not know.
 * It says nothing about the value, so nothing is ever applied from it; it only
 * separates a newer package from a forged one. The format is inside, so a
 * forger cannot lift a genuine format-1 head into „newer".
 *
 * ONE head per sending, over all target devices (sorted, comma-joined — device
 * ids never carry a comma), not one per device: on a passkey or keystore
 * account every signature is a fingerprint prompt, and a second one per device
 * would double them (**P13**). The receiving device checks that its own id is
 * in the list, so a head cannot be carried to another child.
 */
export function guardianSettingHeadSignedData(
  childDeviceIds: readonly string[],
  format: number,
  kategorie: string,
  timestamp: string,
): string {
  return admissionAsk<string>({ q: "headData", devices: [...childDeviceIds].map(String), format, kategorie: String(kategorie), timestamp: String(timestamp) });
}

/**
 * Die Stufe, wie sie in {@link guardianSettingSignedData} steht: fehlt sie
 * (`undefined`/`null`), zählt sie als leer, sonst als Text — `6` und `"6"` sind
 * derselbe Wert. Sender, Kind und Server rechnen sie auf dieselbe Weise, egal
 * ob die Zahl aus JSON oder aus dem Aufruf kommt.
 */
export function guardianSettingFskField(value: unknown): string {
  return admissionAsk<string>({ q: "fskField", ...(value === undefined ? {} : { value }) });
}

/**
 * 1375r — Signierter String, um eine Verlaufs-Notiz an ein ERSATZGERÄT des
 * Kindes neu zu binden.
 *
 * ── Warum das eine eigene Domäne braucht und nicht die Handlungs-Unterschrift ──
 *
 * Eine Notiz erreicht nur das Gerät, für das sie unterschrieben wurde: Die
 * Kennung steckt im signierten String der HANDLUNG, und das Kind nimmt nur an,
 * was auf seine eigene Kennung lautet. Hat ein Kind nur ein Gerät und geht genau
 * das verloren, kommt die Notiz nirgends an — beim Konto-Anker ist das der
 * Regelfall, weil „Gerät meines Kindes ersetzen" ihn mit der Kennung des
 * verlorenen Handys holt (1375o/1375q).
 *
 * Der naheliegende Weg wäre, die Handlungs-Unterschrift einfach für die NEUE
 * Kennung noch einmal zu erzeugen. **Das darf nicht passieren.** Ein solcher
 * String ist kein Beiwerk, sondern genau das, was der Server als Berechtigung
 * annimmt: `childId + 'child_account_anchor' + timestamp` unterschrieben zu
 * haben HEISST, einen Anker-Abruf für dieses Gerät autorisiert zu haben. Wer ihn
 * fürs Umhängen erzeugt, prägt eine echte, einlösbare Vollmacht für ein Gerät,
 * an dem nie jemand gehandelt hat — und legt sie auch noch in ein Paket, das
 * über einen offenen Relay reist.
 *
 * Darum diese eigene Domäne (`guardian_audit_rebind`), die KEIN Endpunkt kennt.
 *
 * ── Was der Nachweis dadurch schwächer macht, offen gesagt ──
 *
 * Eine frische Notiz belegt, dass die Handlung wirklich geschah: sie trägt die
 * Unterschrift, die der Server annehmen musste. Eine neu gebundene belegt nur,
 * dass der Verwalter es SAGT. Das ist hinnehmbar, aber es soll dastehen:
 *
 *  - Eine Notiz beschreibt immer die Handlung des Unterzeichners selbst. Wer
 *    hier etwas erfindet, erfindet es über sich — er könnte die Handlung ebenso
 *    gut wirklich tun.
 *  - Einem ANDEREN Verwalter etwas anzuhängen geht nicht: `guardianId` steckt im
 *    String, und die Empfangsseite prüft die Unterschrift gegen genau diese
 *    Kennung (**S17**).
 *  - Die Gegenrichtung — das Kind erfährt gar nichts — ist der schlechtere
 *    Fehler (**G1**: Kinderschutz vor Beweiskraft).
 *
 * Der ursprüngliche Zeitpunkt steckt mit im String: Der Eintrag soll die Zeit
 * des echten Vorgangs tragen, nicht die des Umhängens, und beide Seiten rechnen
 * daraus dieselbe Kennung — eine neu gebundene Notiz steht damit neben einer
 * frisch zugestellten NICHT doppelt.
 *
 * `eintraege` ist die kanonische Form der ganzen Liste (siehe
 * {@link guardianAuditRebindListe}): EINE Unterschrift für alle offenen Notizen
 * eines Kindes, damit ein schlüssel-gebundenes Konto nicht je Notiz einen
 * Fingerabdruck-Dialog bekommt.
 */
export function guardianAuditRebindSignedData(
  childId: string,
  guardianId: string,
  eintraege: string,
): string {
  return signed("guardianAuditRebind", childId, guardianId, eintraege);
}

/**
 * Die kanonische Form der Notiz-Liste für {@link guardianAuditRebindSignedData}.
 *
 * Sortiert, damit Sender und Empfänger unabhängig voneinander dieselbe
 * Zeichenkette bilden — sonst hinge die Unterschrift an der Reihenfolge, in der
 * die Pakete zufällig im Speicher lagen.
 */
export function guardianAuditRebindListe(
  eintraege: { kategorie: string; aktion: string; timestamp: string }[],
): string {
  return queryCard<string>(CoreCard.Account, {
    guardianNotes: { q: "rebindList", entries: eintraege.map((e) => ({ kategorie: String(e.kategorie), aktion: String(e.aktion), timestamp: String(e.timestamp) })) },
  });
}
