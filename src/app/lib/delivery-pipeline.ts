/**
 * Die Zustell-Tür — EIN Weg hinaus, und die Inhalts-Sorte ist Pflicht
 * (Deckblatt 1661, Sollform in Card 0.56).
 *
 * DAS PROBLEM, gezählt statt behauptet. Ein Feature, das etwas an einen anderen
 * Menschen schickt, beantwortet heute FÜNF Fragen an fünf verschiedenen Stellen:
 * wer bekommt es · was weckt ihn · was passiert, wenn niemand da ist · was
 * bekommen meine anderen Geräte · was bekommen seine. Genau EINE davon ist als
 * TÜR gebaut ({@link delivery-targets}, „wer bekommt es") — und die ist von
 * sieben verstreuten Sende-Stellen auf eine gefallen und bei einer geblieben.
 * Die vier anderen sind LISTEN, in die ein Feature seinen Eintrag schreibt oder
 * eben nicht: die Weck-Sorten sind von 7 auf 12 gewachsen (eine davon tot), und
 * Termin und Aufgabe standen im Menü nebeneinander und waren in drei von fünf
 * Spalten verschieden. Dieselben Menschen haben beides geschrieben — der
 * Unterschied liegt nicht an der Sorgfalt, sondern an der Bauform (**S12**: ein
 * Schalter ist kein Schutz). Der Termin-Unterschied ist mit 1645a behoben, und
 * zwar als geänderte ZEILE; dass das ging, ohne zwei Sende-Stellen
 * nebeneinanderzulegen, ist der Ertrag dieser Tabelle.
 *
 * DIE SOLLFORM IST DARUM KEINE SECHSTE LISTE. Der naheliegende Griff wäre eine
 * Deklarations-Tabelle daneben, in die jedes Feature seine Zeile einträgt — das
 * ist genau die Bauform, die bei den Weck-Sorten versagt hat: wer seine Zeile
 * vergisst, verschickt trotzdem. Hier ist stattdessen **die Deklaration der
 * Sende-Aufruf**: ein Feature ruft nicht erst einen Sende-Weg und meldet daneben
 * seine Sorte an, es ruft {@link deliver} mit der Sorte als Pflicht-Argument.
 * Alles Weitere leitet die Tür aus der Sorte ab.
 *
 * ZWEI BAUTEILE MACHEN DARAUS EINEN RIEGEL STATT EINER BITTE:
 *
 *  1. **{@link DELIVERY_RULES} ist ein vollständiger Datensatz, keine Union.**
 *     `Record<DeliveryKind, DeliveryRule>` verlangt vom Übersetzer bei JEDER
 *     neuen Sorte JEDE Spalte. Eine Union verlangt nichts — wer `| 'moment'`
 *     anhängt, ist fertig, und genau so wurden aus 7 Weck-Sorten 12. Eine halb
 *     deklarierte Sorte übersetzt hier gar nicht erst.
 *  2. **Kein Schalter.** Dieselbe Form, die {@link delivery-targets} schon trägt
 *     und die dort gemessen gehalten hat (**A13** — die Bauform ist da und wird
 *     übernommen, nicht neu erfunden). Wo eine Spalte LEER ist, verlangt ihr
 *     Datentyp einen Satz (`why`), statt ein `false` durchzulassen: ein „gibt es
 *     hier nicht" ohne Grund ist keine Antwort (**P14**).
 *
 * WAS DIE TÜR TUT UND WAS DER AUFRUFER TUT. Die Tür macht die POLITIK — sie löst
 * die Ziele auf, entscheidet die Reihenfolge (vormerken vor oder nach dem
 * Senden), weckt die nicht erreichten und stößt den eigenen Spiegel an. Der
 * Aufrufer liefert nur die BYTES und die feature-eigenen Speicher-Griffe
 * ({@link DeliveryWire}). Das ist die eigentliche Reduktion: die Spalten
 * kommen aus der Tabelle, nicht aus dem Feature.
 *
 * EINE SPALTE LIEST DIE TÜR SELBST NICHT, und das ist richtig so: `ask` (seit
 * 1816) sagt, ob die Warteschlange einer Sorte die Gegenseite fragt, bevor sie
 * NACHSENDET. Die Tür sendet je Ziel genau einmal; das Nachsenden läuft über die
 * Warteschlangen beim nächsten Verbinden (`delivery-ask.ts`), und dort wird die
 * Spalte gelesen — für jeden wartenden Eintrag über die Zeile seiner Sorte, nicht
 * über eine Liste daneben (Card 0.69).
 *
 * DIE ZEILEN SIND DER IST-ZUSTAND, NICHT DER WUNSCH. Jede Zeile sagt, was ihre
 * Sorte HEUTE tut — samt der bekannten Defekte. Das ist Absicht und die
 * Reihenfolge des Umbaus: erst die Tür samt vollständiger Tabelle, dann Sorte
 * für Sorte umhängen, ohne jede Verhaltensänderung. Danach ist ein Defekt eine
 * GEÄNDERTE ZEILE statt eines neuen Riegels (**A20**) — und genau so ist 1645
 * behoben worden: die Termin-Haltbarkeit und die des Listen-Rückzugs sind
 * GEÄNDERTE ZEILEN, kein neuer Riegel an zwei Sende-Stellen. Mit 1758 gilt das
 * für die FÜNF Kreis-Zeilen ebenso — und dort ist zusätzlich der Spalten-WERT
 * gefallen, der den Defekt trug (`after-failed-send`, siehe {@link
 * DurabilityRule}). Die übrigen bekannten Defekte haben eigene Deckblätter und
 * werden dort entschieden, nicht hier: Kreis-Live-Spiegel
 * 1649, Kreis-Bereiche 1655, Herkunft der Bereichs-Kennungen 1648.
 *
 * WAS HIER NOCH NICHT DURCHGEHT — benannt statt verschwiegen:
 *
 *  - **Zwei Sorten gehen nur mit ZWEI Spalten durch: Anruf und Klingeln.**
 *    Haltbarkeit, Spiegel und Offline sind in ihrer Zeile ohnehin
 *    `none`/`drop` — es bleiben Ziele und Weckruf, und genau die kommen seit dem
 *    Umhängen aus der Zeile ({@link deliveryTargetsFor}, {@link deliveryWakeChannels}).
 *    Der Transport selbst läuft weiter beim Feature, und das ist gemessen und
 *    nicht bequem: ein Anruf legt ALLE Ziel-Manager an, bevor der erste Offer
 *    hinausgeht, und fächert die Offers dann gleichzeitig auf; das
 *    Gruppen-Klingeln schickt seinen Weckruf VOR dem ersten Ring und wiederholt
 *    ihn in einem eigenen Fenster. Die Schleife von {@link deliver} sendet je
 *    Ziel nacheinander und weckt danach — sie durch sie hindurchzuzwingen wäre
 *    keine Umhängung, sondern eine Verhaltensänderung an einem klingelnden
 *    Telefon. Was daran fehlt, ist keine fünfte Spalte, sondern eine sechste
 *    Frage, die die Card nicht stellt: **wird je Ziel nacheinander gesendet
 *    oder alles auf einmal?** Sie ist hier benannt und nicht beantwortet.
 *  - **The circle timeline goes through the door since 1758m** — all columns,
 *    not two. Until then it fanned out live and settled beside the door, and its
 *    durability row was only DESCRIBED by what the caller did; a rebuild of the
 *    settlement could have made the row lie without anything turning red. Now
 *    the door parks, clears per target and wakes; what stays with the caller is
 *    the 1484 order (`group-fanout.ts`: the recipients are read synchronously,
 *    the dispatch runs after the first `await`, so `leaveGroup` cannot clear the
 *    own `left`) and the P16 answer „is every recipient served" read off the
 *    outcome (`groupFanoutServed`).
 *  - **Der eigene Spiegel bleibt beim Feature.** Für Text und Datei sagt die
 *    Zeile `pot chat_message`, und das stimmt — nur läuft er nicht im
 *    Sende-Weg, sondern eine Ebene tiefer beim ABLEGEN der Nachricht: seit
 *    1649a am Speicher-Punkt selbst (`chats.ts` → `saveHistory` meldet jede neu
 *    geschriebene Nachricht an `chat-mirror-sync`), vorher an einem Effekt im
 *    `ChatScreen`, den vier andere Schreiber schlicht nicht hatten. Damit ist
 *    auch der Gruppen-Fall gedeckt, den dieser Sende-Weg gar nicht sieht. Wer
 *    hier `mirror()` nicht mitgibt, bekommt darum kein stilles Ja:
 *    {@link DeliveryOutcome.mirrored} bleibt `false`, obwohl die Zeile einen
 *    Spiegel deklariert (**P16**).
 *  - **Das Haus ist ausgenommen.** Seine Zeile steht in der Tabelle (der
 *    gemessene Ist-Zustand gehört dazu), aber es wird hier nicht umgehängt: Aras
 *    hat den Haus-Transport grundsätzlich in Frage gestellt („der Haus-Beitrag
 *    geht an den Server, also an uns — das will ich grundsätzlich nicht", 1641v)
 *    und das Thema nach 1646 gegeben. Wer es hier mit umhängt, baut womöglich
 *    weg, was danach ohnehin wegfällt.
 *  - **Der Stream gehört nicht hierher.** Live-Bild und -Ton an viele ist keine
 *    Nachricht: es gibt nichts nachzuholen, und diese Tür trüge es auch nicht.
 *    Er hat keine Sorte und bekommt keine.
 *  - **Nicht jede Sendung im Baum steht in dieser Tabelle.** Gemessen sind die
 *    Sorten aus Card 0.56 — und seit 1874 die zwölf, die in ihrem Topf lagen,
 *    ohne dass ihre Sorte eine Zeile hatte (Termin-Antwort, -Wunsch und dessen
 *    Antwort, Terminanfrage und ihre Antwort, Gegenvorschlag, Aufgaben-Status,
 *    Listen-Eintrags-Status, Austritt, Erledigungs-Meldung,
 *    Freigabe-Entscheidung, Familien-Belohnung). Ohne Zeile trug ihr Eintrag
 *    keine Frist, und das hieß: das Versuchen endete nie.
 *
 *    **Was hier weiterhin NICHT steht**, ist alles, was nicht in diesem Topf
 *    wartet. Die Kontakt-Anfrage und die Verwalter-Bridge in beide Richtungen
 *    haben eigene Speicher — und seit 1874 auch eine Antwort auf die
 *    Frist-Frage, nur nicht als Zeile hier: die Kontakt-Anfrage holt sich
 *    dieselben sieben Tage aus {@link SEVEN_DAYS_MS}
 *    (`contact-outbox.ts`), die Bridge deklariert die dritte Form der Spalte
 *    neben ihrem Speicher (`GUARDIAN_RELAY_EXPIRY`,
 *    `GUARDIAN_DELIVERY_EXPIRY`). Warum keine Zeile: bei der Kontakt-Anfrage
 *    passen vier Spalten nicht ehrlich, bei der Bridge drei bzw. eine — und
 *    eine geratene Spalte ist schlimmer als keine Zeile (**A17**). **Welche
 *    vier, und ab wann sie doch hereinkommt, steht in Card 0.57** („Die
 *    Kontakt-Anfrage steht draußen — mit Schwelle, nicht auf Dauer"): sobald
 *    eine ZWEITE Sorte eine dieser Formen braucht, ist die Form ein echter
 *    Spalten-Wert und die Zeile kommt mit ihr. Daneben
 *    daneben liegen die Warteschlangen von Buchung, Abwesenheit,
 *    Raum-Aufgaben, Bearbeitung, Gruppen-Ereignissen und weiteren — sie sind
 *    hier ABSICHTLICH nicht deklariert: eine geratene Zeile ist schlimmer als
 *    keine, sie sagt dem nächsten Leser, worauf er sich verlassen darf, und
 *    liegt daneben (**A17**). Wer eine davon durch diese Tür schickt, misst
 *    ihre Spalten vorher und trägt sie ein.
 *
 * SECHS ZEILEN MEHR ALS IN CARD 0.56 — UND DAS IST DER ERSTE ERTRAG. Die Card
 * hat zehn Zeilen; hier standen danach sechzehn (die sechste kam mit 1645a
 * dazu, siehe `calendar-revoke` unten), und seit 1874 sind es achtundzwanzig —
 * die zwölf Nachzügler oben sind ein anderer Fall als die sechs hier und stehen
 * darum oben. Nichts davon ist eine neue Sorte: Beim
 * Nachmessen hat sich jedes Mal gezeigt, dass EINE Card-Zeile für eine Spalte
 * ZWEI Antworten geben müsste. In einer Prosa-Tabelle geht das (dort steht der
 * Halbsatz daneben); in einem `Record` geht es nicht — die Tabelle müsste sich
 * für eine Antwort entscheiden und die andere still verlieren. Genau diese Sorte
 * Verlust hat das Deckblatt eingesammelt, darum sind es fünf Aufteilungen
 * geworden:
 *
 *  - **`call` / `group-call`** — die Card führt „Anruf / Klingeln" als eine
 *    Zeile. Gemessen unterscheiden sie sich in ZWEI Spalten: der 1:1-Anruf löst
 *    über {@link resolveCallTargets} auf und weckt allein mit dem nativen
 *    Anruf-Push, das Gruppen-Klingeln löst über {@link deliveryFanOut} auf und
 *    schickt Anruf-Push UND gewöhnlichen Weckruf.
 *  - **`task` / `task-list`** — die Card führt „Aufgabe" mit „`task` / `list`"
 *    in einer Zelle. Zwei Weck-Sorten und zwei Töpfe (`task`, `task_list`).
 *  - **`group-area` / `group-moment`** — die Card führt die sieben Kreis-Bereiche
 *    als eine Zeile und muss für den Spiegel „nur Momente" dazuschreiben.
 *    Gemessen ist der Moment der einzige angemeldete Bereich UND hat eine eigene
 *    Weck-Sorte samt stillem Rückzug.
 *  - **`task` / `task-revoke`**, **`task-list` / `task-list-revoke`** und (seit
 *    1645a) **`calendar` / `calendar-revoke`** — sie haben einen
 *    ausgesprochenen MASSSTAB statt eines Einzelfall-Urteils (Entscheidung
 *    1661m): *ein Rückzug teilt die Zeile seiner Einladung nur, wenn er sich in
 *    KEINER Spalte von ihr unterscheidet.* Die Momente-Rücknahme tut das — ihr
 *    Unterschied steckt allein in der Weck-Sorte, und dafür hat `wake` mit
 *    `onRevoke` schon einen Platz IN der Zeile; sie geht darum weiter als
 *    `deliver("group-moment", …, revoke: true)` hinaus. Die drei anderen nicht:
 *    jeder von ihnen weicht in der Haltbarkeit von seiner Einladung ab (keine
 *    Sende-Historie, kein Delta-Nachlieferer — nach dem Löschen fehlt der
 *    Absender-Kontext, aus dem sich ein Paket rekonstruieren ließe).
 *
 *    DIE TERMIN-ABSAGE IST DABEI ERST 1645a HERÜBERGEWANDERT, und das ist der
 *    Beleg, dass der Maßstab misst statt zu beschreiben: bis dahin teilte sie
 *    die Zeile ihrer Einladung zu Recht — beide waren gleich schlecht gehalten.
 *    Sobald die Einladung einen Delta-Nachlieferer bekam, den die Absage nicht
 *    haben kann, fielen sie auseinander. Eine Zeile mehr, weil eine Spalte sich
 *    geändert hat, nicht weil jemand die Einteilung neu empfunden hat.
 *
 *    Kein Rückzugs-WERT in der Haltbarkeits-Spalte, und das ist der Grund: bei
 *    `wake` ist `onRevoke` ein kleiner Wert aus einer Handvoll Sorten, bei
 *    `durability` müsste er eine ganze {@link DurabilityRule} sein — eine zweite
 *    vollständige Zeile, versteckt in einer Zeile. Dieselbe Bauform, die aus der
 *    Datei-Spalte herausgeholt wurde, nur eine Ebene höher (**A20**).
 *

 * Zwei Angaben der Card sind dabei schärfer geworden, beide am Code nachgelesen:
 * der Aufgaben-Topf heißt `task`/`task_list` (nicht `tasks`), und der Spiegel
 * der Kreis-Nachricht war nicht bloß „gedeckelt und spät", sondern
 * `full-state-only` — sie trug sich nie in die Änderungs-Historie ein, aus der
 * das Delta gebaut wird, also bekam ein Gerät, das schon einmal abgeglichen
 * hatte, sie gar nicht mehr. **Seit 1649a ist diese Zeile `live`**, und
 * `full-state-only` steht heute in keiner Zeile mehr — die Stufe bleibt in der
 * Sorten-Liste stehen, weil sie den Unterschied benennt, den die nächste Sorte
 * wieder haben kann.
 */

import { deriveRoomId } from "@/app/auth/share";
import { claimSendRoomIssuer, sendRoomRefused, sendRoomRejections, type SendRoom } from "@/app/lib/send-room";
import { resolveCallTargets } from "@/app/lib/call-targets";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { noteDirectFanout, openDeliveryProbe, type ReceiptExpectation } from "@/app/lib/delivery-diag";
import type { WakeupKind } from "@/app/lib/signal/push-wakeup";
import { noteDoorSend } from "@/app/lib/resend-spacing";
import { absenceHoldUntil } from "@/app/lib/contact-absence";
import { absencesOfPerson } from "@/app/lib/contact-absence-store";

/**
 * DER AUSSTELLER DER TÜR ({@link claimSendRoomIssuer}). Geholt beim Laden und
 * nur hier: jede Herkunft gibt es genau einmal, wer „door" nach diesem Modul
 * holen will, bekommt einen Fehler. Im Entwicklungs-Server gibt ein Neuladen
 * dieses Moduls die Herkunft vorher zurück.
 */
const doorIssuer = claimSendRoomIssuer("door");
if (import.meta.hot) import.meta.hot.dispose(() => doorIssuer.release());

/**
 * Die Sende-Ack-Kennung (`_ob`) EINER Zustellung an EIN Ziel — oder `null`.
 *
 * `null` heißt nicht „vergessen", sondern: die Zeile dieser Sorte räumt ihren
 * Warteschlangen-Eintrag NICHT über die Empfangs-Quittung
 * ({@link ClearRule} `own-send-ok`). Ein Aufrufer, der trotzdem eine Kennung ins
 * Paket schriebe, behauptete eine Haltbarkeit, die seine Zeile nicht hat.
 */
export type AckId = string | null;

/**
 * Erzeugt eine Sende-Ack-Kennung. Der Empfänger echot sie im generischen
 * `pkt_ack` zurück, der Absender räumt daraufhin den Warteschlangen-Eintrag
 * (802/4.77).
 *
 * STEHT SEIT 1645a HIER UND NICHT MEHR BEI DEN SENDE-STELLEN. Vorher mintete
 * jede Stelle ihre Kennung selbst — und ob sie das tat, war eine Eigenschaft
 * der STELLE statt der Sorte. Genau daran ist der Termin gescheitert: die
 * Aufgabe daneben mintete, der Termin nicht, und man sah es nur, wenn man beide
 * Blöcke nebeneinanderlegte. Jetzt entscheidet {@link deliver} anhand der Zeile,
 * OB es eine Kennung gibt, und reicht dieselbe an `park` und `send` durch —
 * beide bekommen damit bauartbedingt dieselbe.
 */
export function makeAckId(): string {
  return `ob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Die Sorten
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Die Inhalts-Sorte — das Pflicht-Argument von {@link deliver}.
 *
 * Eine neue Sorte hier anzuhängen genügt NICHT: {@link DELIVERY_RULES} ist ein
 * `Record` über genau diese Union, also verlangt der Übersetzer im selben Zug
 * eine vollständige Zeile mit allen Spalten. Genau das ist der Punkt.
 */
export type DeliveryKind =
  | "message"
  | "file"
  | "calendar"
  | "calendar-revoke"
  | "task"
  | "task-list"
  | "task-revoke"
  | "task-list-revoke"
  // 1874 (Schritt E): die zwölf Sorten, die bis dahin im Topf der Tür lagen,
  // ohne dass ihre Sorte eine Zeile hatte — und damit ohne Frist. Vier davon
  // warten auf eine Quittung (die Termin-Antwort seit 1740), acht nicht; das entscheidet nur die Deckel-Hälfte
  // ihrer Frist-Spalte, die sieben Tage gelten für alle.
  | "task-status"
  | "task-list-item-status"
  | "task-decline"
  | "task-approval-report"
  | "task-approval-decision"
  | "family-reward"
  | "calendar-rsvp"
  | "calendar-proposal"
  | "calendar-proposal-response"
  | "calendar-counter"
  | "call"
  | "group-call"
  | "space"
  // 3386: the member's signed leave request to the founder and the admins.
  | "space-leave"
  | "group-message"
  | "group-file"
  | "group-timeline"
  | "group-area"
  | "group-moment"
  // 0.1.106: „Mahlzeiten teilen" — my meals with their times as a suggestion.
  | "meal-suggestion"
  // 4348d: which areas a group has switched on (the owner's switch, 11.17).
  | "group-area-switch"
  // 4349: the three chat signals that until then went without a row — the
  // corrected text of a 1:1 message, „delete" of one message for both, and
  // „delete for both" of a whole 1:1 chat.
  | "message-edit"
  | "message-delete"
  | "chat-clear"
  // 4349b: „Verlauf zurückholen" — the ask of an empty device and the contact's yes.
  | "history-restore-ask"
  | "history-restore-grant"
  // 4349c: the shared appointments back to that same asking device.
  | "calendar-resync"
  // 4350a: a Haus's booking and absence sync (6.12, 6.11) between a member and
  // the moderator / founder — until then queues of their own without a row.
  | "booking"
  | "absence"
  // 4350b: a Haus room task to the room's members — the task or its comment,
  // and its removal (the removal wakes silently, as `task-revoke`).
  | "room-task"
  | "room-task-revoke"
  // 4350c: the household's shopping list (5.62) to the household's devices.
  | "shopping-list"
  // 4350d: a child's pocket money (11.14) — the setting, a booking, a wish —
  // between the child's devices and its guardians.
  | "pocket-money"
  // 4350e: a child's family round (11.15) — its guardians, to its guardians' devices.
  | "family-round"
  // 4350g: a Haus file's copy into a member's own cloud (10.7, cross-owner).
  | "space-file-copy"
  // 4351a: the own profile (name, picture, status) and the own device list to
  // each contact — rows that say why nothing waits: every device sends them
  // again on every connect.
  | "profile-share"
  | "device-roster"
  // 4351k: the contact request and the recommendation (4.36) — rows since the
  // send box holds for them too (card 0.57 „The contact request has a row").
  | "contact-request"
  | "contact-share";

/**
 * 2912x — RESERVED VOCABULARY. Some values of the column types below are used
 * by no row today: WakeRule `none`, ResendRule `none`, MirrorTiming
 * `next-exchange` and `full-state-only`, OfflineRule `wake-only`. They stay as
 * the words a future row may need (the `via === "none"` branches that read
 * them are unreachable until then); `full-state-only` is explained at its
 * type. The `space` row is read only by the card labels and the tests —
 * `deliver("space")` throws by design.
 */

/* ────────────────────────────────────────────────────────────────────────────
 * Spalte 1 — wer bekommt es
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Wie aus den ANKERN des Aufrufers Ziel-Geräte werden.
 *
 * Anker heißt: an wen der Nutzer sich gerichtet hat. Das ist keine Behauptung
 * und fällt nie weg (**P16**) — enger oder weiter wird ausschließlich der Kreis
 * der Geschwister-Geräte, die niemand genannt hat.
 */
export type TargetRule =
  /**
   * Anker + seine BELEGTEN Geschwister-Geräte, aufgelöst über die Empfänger-Tür
   * ({@link resolveCallTargets} → {@link delivery-targets}). Der aufgeschriebene
   * Weg.
   */
  | { how: "anchor-fanout" }
  /**
   * Genau die übergebenen Kennungen, kein Fan-out. Zeigt eine davon auf ein
   * totes Gerät, erreicht die Sendung niemanden, und einen zweiten Weg gibt es
   * nicht — darum verlangt diese Form einen Satz, warum das hier so ist.
   */
  | { how: "anchor-only"; why: string }
  /**
   * Jedes BELEGTE Gerät jeder übergebenen Person, aufgelöst über die
   * Empfänger-Tür. Anders als `anchor-fanout` sind die Anker hier mehrere
   * Menschen, nicht einer.
   */
  | { how: "person-devices" }
  /**
   * Kein Geräte-Fan-out beim Absender — die Sendung geht einmal hinaus, ein
   * Relay fächert auf. Verlangt einen Satz, weil damit ein Dritter zwischen
   * Absender und Empfänger steht.
   */
  | { how: "server-relay"; why: string };

/* ────────────────────────────────────────────────────────────────────────────
 * Spalte 2 — was weckt ihn
 * ──────────────────────────────────────────────────────────────────────────── */

/** An wen der Weckruf geht. */
export type WakeAudience =
  /** Nur an Ziele, die live nicht erreicht wurden. Der Regelfall. */
  | "unreached"
  /** An jedes Ziel, unabhängig vom Live-Erfolg. */
  | "all";

/** Was diese Sorte auslöst, wenn sie ein Gerät wecken will. */
export type WakeRule =
  /**
   * Der inhaltsfreie Weckruf über `/push/wakeup`. `onRevoke` ist die Sorte für
   * einen Rückzug/eine Absage — `null` heißt: diese Sorte kennt keinen Rückzug.
   * `capPerSend` deckelt, wie viele Empfänger EINE Sendung überhaupt weckt.
   */
  | {
      via: "wakeup";
      kind: WakeupKind;
      onRevoke: WakeupKind | null;
      audience: WakeAudience;
      capPerSend: number | null;
      /**
       * 4351k: at most one wake call per ORDER within this many ms, however
       * often the order is sent again — the contact request (1377f, one a day:
       * a target that does not answer is not rung at every own connect). Absent
       * = no gap per order; `capPerSend` still bounds one send.
       */
      oncePerOrderMs?: number;
    }
  /** Der native Anruf-Push (`/push/call`) statt des Weckrufs. */
  | { via: "call-push"; audience: WakeAudience; why: string }
  /**
   * BEIDES nebeneinander — der native Anruf-Push für das gesperrte Gerät und
   * zusätzlich der gewöhnliche Weckruf für die Web-Seite. Verlangt einen Satz,
   * weil zwei Wege für dieselbe Sache zwei Drosseln und zwei Fehlerbilder
   * bedeuten.
   */
  | { via: "call-push+wakeup"; kind: WakeupKind; audience: WakeAudience; why: string }
  /** Gar kein Weckruf. */
  | { via: "none"; why: string };

/* ────────────────────────────────────────────────────────────────────────────
 * Spalte 3 — Haltbarkeit beim Absender
 * ──────────────────────────────────────────────────────────────────────────── */

/** Was den Outbox-Eintrag wieder wegnimmt. */
export type ClearRule =
  /** Die Empfangs-Quittung der Gegenseite. Der einzige echte Beleg. */
  | "ack"
  /**
   * Der eigene Sende-Erfolg — „gesendet = raus". Das ist KEIN Beleg: der
   * Rückgabewert sagt nur, dass der Datenkanal die Bytes genommen hat.
   *
   * Seit 1758 räumt ihn die TÜR, nicht der nächste Nachsende-Lauf: sie ruft
   * {@link DeliveryWire.unpark}, sobald `send()` für dieses Ziel `true` gab.
   * Das ist die Gegenseite des Vormerkens vorab — ohne sie bliebe der Eintrag
   * nach einer vollständig gelungenen Sendung liegen und ginge beim nächsten
   * Verbinden ein zweites Mal komplett hinaus. Eine Warteschlange, die nie
   * leer wird, ist der Preis, den ein halber Umbau an dieser Stelle kostet
   * (1758b).
   */
  | "own-send-ok";

/**
 * Ob und WANN die Sendung in der Sende-Historie des Paar-Raums gebucht wird.
 *
 * DASS es sie gibt, war bis Schritt C ein `boolean` — und genau das reichte
 * nicht: `message` bucht „gesendet", NACHDEM der Kanal die Bytes genommen hat,
 * `file` und `task` buchen es schon beim VORMERKEN. Zwei Zeilen mit demselben
 * `true` taten also Verschiedenes, und der Unterschied stand in keiner Spalte —
 * dieselbe Bauform, die dieses Deckblatt einsammelt (**A20**).
 */
export type SendHistoryRule =
  /** Gar keine Sende-Historie. */
  | false
  /**
   * Eingereiht beim Vormerken, als GESENDET gebucht, wenn der Kanal die Bytes
   * genommen hat. Der aufgeschriebene Weg.
   */
  | "on-send"
  /**
   * BEIDES schon beim Vormerken. Der „gesendet"-Marker ist hier keine Aussage
   * über den Erfolg, sondern eine RESEND-DROSSEL: er verhindert, dass eine
   * parallele Delta-Nachlieferung dieselbe Sache ein zweites Mal komplett
   * überträgt, während der Versuch noch läuft. Folgenlos, weil die Outbox die
   * Sendung ohnehin bis zur Quittung hält — aber es ist etwas anderes als
   * `on-send`, und darum steht es hier statt in einem Kommentar.
   */
  | "upfront";

/** Ob und wie eine liegengebliebene Sendung noch einmal losgeschickt wird. */
export type ResendRule =
  /** Die lokale Warteschlange wird beim Verbinden abgearbeitet. */
  | "flush"
  /** Zusätzlich das Delta „was kam seit X?" über einen Rebuilder. */
  | "flush+delta"
  /** Nichts — was liegenbleibt, bleibt liegen. */
  | "none";

/** Wann und wie lange die Sendung beim Absender aufgehoben wird. */
export type DurabilityRule =
  | {
      /**
       * `before-send` — vorgemerkt, BEVOR gesendet wird. Und zwar für JEDES
       * Ziel, bevor das ERSTE etwas bekommt: bei einem Fanout über sechzehn
       * Mitglieder ist „vor dem Senden" je Ziel eine leere Zusage, weil die
       * Sendung bei Mitglied vier abbrechen kann und die Mitglieder fünf bis
       * sechzehn dann nie in die Schleife kommen — gemessen 1846 (Abbruch nach
       * 3/6/9 s: 14/11/9 Mitglieder bekamen nichts, die Warteschlange war
       * leer). Die Tür merkt darum in einem eigenen ersten Durchgang vor
       * ({@link deliverToTargets}).
       *
       * **`after-failed-send` gibt es nicht mehr** (1758). Die Form „nur
       * vorgemerkt, wenn der Sende-Aufruf `false` gab" war die Ursache von
       * 1641h (Termin), 1758b (Kreis-Chat) und 1846 (Abbruch im Fanout) — immer
       * dieselbe: `send()` gibt `true` zurück, sobald der Datenkanal die Bytes
       * angenommen hat, nicht wenn die Gegenseite sie hat, und dieser
       * Halb-Erfolg wurde als Voll-Erfolg gebucht. Sie steht nicht mehr als
       * Spalten-Wert zur Wahl, statt danebenzustehen und verboten zu sein
       * (**S12**).
       */
      parkAt: "before-send";
      clearedBy: ClearRule;
      /** Ob und wann die Sendung in der Sende-Historie gebucht wird. */
      sendHistory: SendHistoryRule;
      resend: ResendRule;
    }
  | {
      /**
       * PARKED BEFORE SENDING FOR EVERY TARGET; WHAT CLEARS THE ENTRY IS
       * DECIDED PER TARGET (1758h). A target that acknowledges this kind is
       * cleared by its receipt (`ack`); one that does not is cleared by the
       * door itself once `send()` returned `true` (`own-send-ok`, via
       * {@link DeliveryWire.unpark}). Only the caller knows which a target is —
       * it says so through {@link DeliveryWire.acknowledges}; without an answer
       * the target counts as not acknowledging.
       *
       * WHY THE PER-TARGET HALF MOVED FROM `parkAt` TO HERE. Until 1758h the
       * column read `parkAt: "before-send-if-acked"`: a peer without receipts
       * was parked only AFTER a failed send, because parked upfront its entry
       * would never clear and a file would go out again on every reconnect.
       * That is the old `after-failed-send` for exactly those peers — and it
       * lost them the same way: a fan-out killed mid-way left every member
       * behind the kill in no queue (measured 1846d against peers without
       * `groupAckCapable`: 16 members, 1-MB photo, kill after 6 s → queue 0,
       * lost 12 and 11). Parking is not what differs between the two peers;
       * clearing is. So parking is the same for everyone, and the column that
       * differs is the one that says so.
       *
       * THE SECOND THING THIS DECIDES: whether an entry may travel to a sister
       * device (1817, {@link travellingKind}). An entry cleared by its own send
       * success must not — the delete note would make a half-success final on
       * every device of the account. Per target, a receipt-clearing entry can
       * travel and the entry for an old peer stays with its creator.
       */
      parkAt: "before-send";
      clearedBy: "ack-if-acknowledged";
      /** Ob und wann die Sendung in der Sende-Historie gebucht wird. */
      sendHistory: SendHistoryRule;
      resend: ResendRule;
      /** Why a peer without receipts exists for this kind, and what it costs. */
      why: string;
    }
  | { parkAt: "none"; why: string };

/**
 * WHAT CLEARS THIS KIND'S ENTRY FOR ONE TARGET — the one place the per-target
 * half of the durability column is resolved (1758h). Door, resend flush and
 * travel gate all read it here; a second reading of the column beside it would
 * be the next place to drift.
 *
 * `acknowledges`: does THIS target acknowledge this kind? Only read for
 * `ack-if-acknowledged`. `null`: the kind does not wait at all.
 */
export function clearedByFor(kind: DeliveryKind, acknowledges: boolean): ClearRule | null {
  const d = DELIVERY_RULES[kind].durability;
  if (d.parkAt === "none") return null;
  if (d.clearedBy === "ack-if-acknowledged") return acknowledges ? "ack" : "own-send-ok";
  return d.clearedBy;
}

/**
 * THE RECEIPT ID A PARKED ENTRY MAY GO OUT WITH TOWARDS THIS PEER — or `null`
 * when the own send success clears it (1975).
 *
 * The door answers this question once per delivery ({@link deliverToTargets});
 * a queue that resends later has to answer it AGAIN, and that is why it stands
 * here instead of in each flush. Two things change between parking and the
 * resend: an entry parked while the line was down knows no capability at all,
 * and a peer can be replaced by a newer or older build of its app between two
 * runs. Reading the column at the moment of sending is the only reading that
 * matches what really goes out.
 *
 * `null` therefore means exactly one thing to every caller: clear this entry
 * when the channel took the bytes. An entry without an `ackId` (parked before
 * this row waited at all, **S15**) answers the same way — it has no id a
 * receipt could name.
 */
export function receiptIdToward(kind: DeliveryKind, ackId: string | null | undefined, acknowledges: boolean): AckId {
  if (typeof ackId !== "string" || !ackId) return null;
  return clearedByFor(kind, acknowledges) === "ack" ? ackId : null;
}

/**
 * Can an entry of this kind be cleared by a receipt for ANY target? The
 * question of everything that is decided per kind rather than per target: does
 * the kind ask before resending, does it carry the cap of unacknowledged runs.
 */
export function waitsForReceipt(kind: DeliveryKind): boolean {
  return clearedByFor(kind, true) === "ack";
}

/* ────────────────────────────────────────────────────────────────────────────
 * Spalte 4 — was meine eigenen Geräte bekommen
 * ──────────────────────────────────────────────────────────────────────────── */

/** WANN die Sendung auf den eigenen weiteren Geräten ankommt. */
export type MirrorTiming =
  /** Im selben Moment. Der aufgeschriebene Weg. */
  | "live"
  /**
   * Erst beim nächsten Stand-Austausch. Es kommt nach, aber es ist nicht da —
   * genau das ist „nicht flüssig".
   */
  | "next-exchange"
  /**
   * Nur im VOLL-Stand, nicht im Delta. Ein Gerät, das schon einmal abgeglichen
   * hat, bekommt es damit gar nicht mehr — die Sendung trägt sich nie in die
   * Änderungs-Historie ein, aus der das Delta gebaut wird. Sieht von außen aus
   * wie „kommt später", ist aber „kommt nie".
   */
  | "full-state-only";

/** WAS vom Spiegel wirklich mitreist. */
export type MirrorPayload =
  /** Alles, was die Sorte ausmacht. */
  | "full"
  /**
   * Die Bytes laufen nur LIVE mit; wer gerade nicht da war, bekommt sie nie
   * nach. Absicht — die Warteschlange ist ein Speicher-Topf, und eine 5-MB-Datei
   * sprengt ihn.
   */
  | "live-bytes-only";

/** Ob und wie die Sendung auf den EIGENEN weiteren Geräten landet. */
export type MirrorRule =
  | {
      via: "pot";
      /** Die Töpfe am Geräte-Abgleich, unter denen diese Sorte reist. */
      pots: string[];
      timing: MirrorTiming;
      payload: MirrorPayload;
    }
  | { via: "none"; why: string };

/* ────────────────────────────────────────────────────────────────────────────
 * Spalte 5 — was passiert, wenn niemand da ist
 * ──────────────────────────────────────────────────────────────────────────── */

/** Was mit der Sendung geschieht, wenn kein Ziel live erreicht wird. */
export type OfflineRule =
  /** Sie wartet lokal, das Ziel wird geweckt, der Nachlieferer schickt sie. */
  | { then: "queue-and-wake" }
  /** Das Ziel wird geweckt, aber es wartet nichts — der Weckruf ist alles. */
  | { then: "wake-only"; why: string }
  /** Sie wird verworfen. */
  | { then: "drop"; why: string }
  /** Das Relay puffert nicht — was niemand hört, ist weg. */
  | { then: "relay-drops"; why: string };

/* ────────────────────────────────────────────────────────────────────────────
 * Spalte 6 — wird vor dem Nachsenden gefragt?
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Fragt die Warteschlange dieser Sorte die Gegenseite, was sie schon hat, BEVOR
 * sie die Nutzlast noch einmal schickt (Deckblatt 1816, Card 0.69)?
 *
 * DIE ANTWORT IST DIE QUITTUNG, DIE EIN NACHSENDEN AUSLÖSEN WÜRDE — nicht mehr.
 * Die Gegenseite antwortet allein aus dem Gedächtnis der Quittungen, die sie in
 * diesem Raum schon ausgestellt hat; der Absender räumt, was dort steht, über
 * denselben Weg wie eine Quittung. Die Antwort nennt nur Kennungen, nach denen
 * gefragt wurde — also nur, was der Fragende selbst geschickt hat —, und sie
 * sagt „quittiert", nie „gelesen", „geöffnet", „gelöscht" oder „weitergegeben"
 * (**P9**). Aus dem Verlauf der Gegenseite wird bewusst NICHT geantwortet: das
 * machte die Frage zum Orakel darüber, was der Mensch dort getan hat.
 *
 * DARUM FRAGT NUR, WER EINE QUITTUNG HAT. Eine Sorte, die ihren Eintrag über den
 * eigenen Sende-Erfolg räumt (`own-send-ok`), hat keinen Quittungs-Weg; eine
 * Frage müsste ihn erst erfinden. Diese Spalte ist trotzdem eine eigene und kein
 * Ableitungs-Ergebnis aus `clearedBy`: sie sagt, WELCHE Quittung die Antwort
 * ersetzt (`by`), und ein Nein trägt seinen Grund. Dass „fragt" und
 * „quittiert" zusammenpassen, hielt ein Smoke fest, den der Schnitt 2870a69d
 * gelöscht hat.
 *
 * Gemessen ist dabei auch, was die Frage NICHT tut: Doppel beim Menschen
 * verhindert sie nicht — die gab es nie, die Gegenseite räumt eine zweite
 * Zustellung derselben Kennung beim Ablegen weg (Prüfer, 1801s §1, für
 * Nachricht, Termin, Aufgabe und Datei). Ihr Gewinn sind Bytes.
 */
export type AskRule =
  | {
      asks: "before-resend";
      /**
       * WELCHE Quittung die Antwort ersetzt — und damit, unter welcher Kennung
       * gefragt wird.
       *
       * `message-ack` — die msgId, auf die `msg_ack` quittiert (Text und Datei).
       * Eine Datei-Quittung entsteht erst, wenn die Bytes zusammengesetzt sind;
       * ein „quittiert" heißt bei ihr also „die Bytes kamen an".
       *
       * `door-ack` — die Quittungs-Kennung der Tür (`pkt_ack`, `_ob`).
       */
      by: "message-ack" | "door-ack";
    }
  | { asks: "never"; why: string };

/* ────────────────────────────────────────────────────────────────────────────
 * Spalte 7 — wann das Versuchen endet
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Sieben Tage. Die Frist einer Sendung zwischen Menschen (**S2**).
 *
 * Die Zahl ist gegriffen und nicht errechnet — Aras, 1801w: „30 Tage ist viel
 * zu lang denke ich, keiner bleibt solange offline […] Ich würde hier 7 Tage
 * vorschlagen aber das nur nach meinem Gefühl." Sie steht hier EINMAL und wird
 * von den Zeilen geholt; eine zweite Zahl daneben liefe von dieser weg.
 */
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Der Deckel gegen eine Gegenseite, die NIMMT und nie quittiert.
 *
 * Stand bis hierher als `MAX_UNACKED_SEND_ATTEMPTS` in `contact-delivery.ts` —
 * eine Zahl für alle Sorten, neben der Tabelle. Jetzt ist er ein SPALTEN-WERT:
 * jede Zeile sagt selbst, ob er für sie gilt, und eine Sorte ohne
 * Quittungs-Weg kann ihn gar nicht erst behaupten (**A20**).
 */
export const UNACKED_SEND_CAP = 8;

/**
 * Wann hört das Gerät auf, diese Sorte zuzustellen?
 *
 * BIS HIERHER GAB DIE TABELLE AUF DIESE FRAGE KEINE ANTWORT, und das war nicht
 * dasselbe wie „es hört nie auf": Gegen eine Gegenseite, die verbunden ist und
 * schweigt, war nach acht Durchläufen Schluss — still, und bei einer Datei
 * waren die Bytes dann weg, weil die Datei-Warteschlange der Byte-Speicher ist
 * (gemessen, 1801s §2 und 1801t §6). Nur der ehrlich Abwesende hatte keine
 * Frist. Ein Ende gab es also, es stand nur nirgends, und niemand erfuhr davon.
 *
 * DREI MECHANIKEN GEHEN IN DIESE SPALTE AUF, statt nebeneinander zu stehen
 * (**A20**): der Acht-Versuche-Deckel (hing an `clearedBy: "ack"`, nicht an der
 * Sorte), die Kreis-Sorten auf `own-send-ok` (deren Eintrag der erste
 * Sende-Erfolg räumt) und der ungedeckelte Delta-Nachlieferer. Keine davon
 * WIRFT den Eintrag noch weg — sie beenden nur das Versuchen.
 *
 * WAS DANACH PASSIERT, UND DAS IST DER UNTERSCHIED ZU VORHER: Die Sendung
 * bleibt beim Absender liegen, samt Datei-Bytes, und steht dort als „nicht
 * zugestellt" (**P16**, 1831d/1834). „Erneut senden" beginnt eine neue Frist.
 * Einen GRUND trägt der Zustand nicht — auch nicht maschinenlesbar, den eine
 * Oberfläche später doch zeigen könnte.
 *
 * DAS ENDE HAT DREI AUSLÖSER, UND ALLE DREI SCHREIBEN DASSELBE FELD
 * (`triesUntil`, siehe {@link triesUntilFor}): die Frist läuft ab, der Deckel
 * ist erreicht, oder die Gegenseite hat den Absender gesperrt — dann sofort
 * (**S2** „Warten hat eine Frist — ein Nein kommt sofort", Aras 1831h). Weil
 * alle drei dasselbe Feld setzen, gibt es hinterher kein Datum, an dem sich
 * ablesen ließe, WELCHER es war.
 */
export type ExpiryRule =
  | {
      /** Es gibt eine Frist — nach ihr wird nicht mehr versucht. */
      ends: "deadline";
      /** Die Frist ab dem Vormerken, in Millisekunden. */
      afterMs: number;
      /**
       * Nach so vielen ERFOLGREICHEN Sende-Durchläufen OHNE Quittung ist
       * ebenfalls Schluss — eine Gegenseite, die die Bytes nimmt und nie
       * quittiert, bekäme sonst bis zum Frist-Ende bei jedem Verbinden alles
       * noch einmal. Offline-Fehlversuche zählen NICHT mit; wer weg war und
       * zurückkommt, bekommt es (**S2**).
       *
       * `null` heißt: diese Zeile hat keinen Quittungs-Weg, an dem sich ein
       * unquittierter Durchlauf überhaupt erkennen ließe — dann trägt sie
       * einen Satz, warum.
       */
      quietAfter: number | null;
      /**
       * Does an absence of the recipient hold the clock? (cover sheet 1827, S12:
       * the exception stands in this column, not beside it.) See {@link AbsenceHold}.
       */
      absence: AbsenceHold;
      why: string;
    }
  /** Diese Sorte wartet gar nicht — es gibt nichts, dessen Versuchen enden könnte. */
  | { ends: "nothing-waits"; why: string }
  /**
   * Sie wartet, und ihr Ende ist kein Datum, sondern ein EREIGNIS (1874 G).
   *
   * Die dritte Form gibt es, weil die ersten beiden für die Verwalter-Bridge
   * beide falsch sind: sie wartet sehr wohl (also nicht `nothing-waits`), und
   * eine Uhr trüge dort nicht. Drei Gründe, die zusammen entscheiden, und sie
   * stehen hier, damit der nächste Leser sie nicht neu aufmacht:
   *
   *  - **Sie hat schon ein Ende, es ist nur keine Uhr** — die signierte
   *    Quittung des Kindes, der Selbst-Check des Verwalters, das Lösen der
   *    Verknüpfung. Das Ende hängt an der Beziehung: endet die Verknüpfung,
   *    endet die Warteschlange mit.
   *  - **Sieben Tage stehen auf einer Annahme, die hier nicht gilt.** Die Zahl
   *    ist gegriffen mit „keiner bleibt so lange offline". Ein Kind-Gerät ist
   *    genau das: Ferien, kaputtes Display, eingezogenes Telefon.
   *  - **Eine Uhr nähme und gäbe nichts.** In der Warteschlange
   *    Verwalter→Kind warten drei verschiedene Dinge: eine verfallende FREIGABE
   *    lässt den sicheren Zustand stehen (gut, **P16** und **P1**), eine
   *    verfallende VERLAUFS-NOTIZ nimmt dem KIND, was es erfahren soll (die
   *    Gegenrichtung, **R2**). Eine Frist über die ganze Schlange träfe beide
   *    gleich; je Eintrag eine eigene wäre die zweite Liste neben der Tabelle
   *    (**A20**).
   *
   * `by` nennt das Ereignis, nach dem Schluss ist — ohne das wäre diese Form
   * ein „hat keine Frist" ohne Grund, und das ist keine Antwort (**P14**).
   */
  | { ends: "event"; by: string; why: string };

/**
 * THE ABSENCE HOLDS THE CLOCK — the one exception to the seven days, and it
 * stands in this column (cover sheet 1827, Aras' go 1827y; **S12**).
 *
 * A person who is away on purpose sets an absence in Mein Profil, and the
 * contacts it reached carry it (`profile_share`). While it lasts, what they
 * send that person keeps waiting instead of ending after seven days — the
 * draft's rule „Nachrichten an den Abwesenden bleiben liegen, solange sie gilt
 * (nur bei denen, die sie haben)". At a contact without it nothing changes,
 * and that is **P9**: the expiry looks the same as with anyone.
 *
 * HOW IT IS READ, AND WHY NOT WRITTEN. The stamped `triesUntil` stays the
 * clock; the hold is applied where „has the trying ended?" is asked
 * ({@link heldTriesUntil}, {@link tryingEndedFor}). Writing it into the field
 * would fight the merge of two copies (`Math.min` within a round) and a sister
 * device that has not seen the absence yet would pull it back down. Read, it
 * follows the absence by itself: withdrawn by its owner, the next share takes it
 * away and the clock stands again.
 *
 * TWO ENDS IT DOES NOT LIFT. The cap (eight runs without a receipt: the other
 * side is there and silent, an absence explains nothing) and a No — the No
 * takes the absence off this device (`forgetAbsenceOf`, `delivery-refusal.ts`),
 * so nothing is left that could hold.
 *
 * - `while-absent` — held to the end of the last day of an absence that has
 *   begun by the time the clock ends (absences without a gap chain).
 * - `never` — the clock alone; `why` says why the absence does not reach here.
 */
export type AbsenceHold =
  | { holds: "while-absent" }
  | { holds: "never"; why: string };

/** Why the rows besides 1:1 text and file are not held — one reason, said once. */
const ABSENCE_NOT_HELD_WHY =
  "Die Abwesenheit hält, was an den Abwesenden selbst geht: den 1:1-Text und die 1:1-Datei (1827). Diese Sorte wartet bei ihrer eigenen Frist — ob ein Termin, eine Aufgabe oder ein Kreis-Eintrag für einen Abwesenden länger liegen bleibt, ist nicht entschieden, und die Abwesenheit sagt der Absender seinen Kontakten, nicht einem Kreis.";

/**
 * Warum sieben Tage — derselbe Grund für jede Sorte, die zwischen Menschen
 * wartet, darum einmal (wie {@link PLAN_ACK_WHY}).
 */
const SEVEN_DAYS_WHY =
  "Die Frist einer Sendung zwischen Menschen — sieben Tage, gegriffen von Aras (1801w). Sie ist für alle Empfänger gleich: dass die Gegenseite abwesend ist, sieht der Absender nicht, auch nicht am Verfall (**P9**). Wer länger weg ist, sagt es mit einer Abwesenheits-Antwort; solange sie gilt, wartet die Sendung. Was hier NICHT unter die Frist fällt, ist die Sperre: bei ihr weiß das Gerät, dass nichts ankommt, und hört sofort auf (**S2**).";

/** Die Frist-Zeile jeder Sorte, die auf eine Quittung wartet. */
const DEADLINE_WITH_CAP = {
  ends: "deadline",
  afterMs: SEVEN_DAYS_MS,
  quietAfter: UNACKED_SEND_CAP,
  absence: { holds: "never", why: ABSENCE_NOT_HELD_WHY },
  why: SEVEN_DAYS_WHY,
} as const satisfies ExpiryRule;

/** The same deadline, held while the recipient's absence lasts (1827) — 1:1 text and file. */
const DEADLINE_HELD_BY_ABSENCE = {
  ends: "deadline",
  afterMs: SEVEN_DAYS_MS,
  quietAfter: UNACKED_SEND_CAP,
  absence: { holds: "while-absent" },
  why: SEVEN_DAYS_WHY,
} as const satisfies ExpiryRule;

/* ────────────────────────────────────────────────────────────────────────────
 * Spalte 8 — hört der Absender auf, sobald EIN Gerät belegt hat?
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Sendet der Absender an JEDES Gerät des Empfängers — oder an eines, und die
 * übrigen bekommen es über dessen eigenen Abgleich? (Deckblatt 1818, Card 0.81)
 *
 * WAS DIE SPALTE SPART, GEZÄHLT. Heute bekommt jedes weitere Gerät des
 * Empfängers denselben Text ZWEIMAL: einmal aus dem Fan-out des Absenders,
 * einmal aus dem Spiegel des Geräts, das ihn empfangen hat — denn der läuft
 * ohnehin, für jede neu abgelegte Nachricht, gesendet wie empfangen
 * (`chats.ts` → `setHistoryMirror`). Drüben stirbt die zweite an der
 * Entdopplung. Aus N Sendungen des Absenders plus (N−1) Spiegel-Sendungen des
 * Empfängers werden damit 1 plus (N−1). Gespart sind vor allem die N−1
 * Paar-Räume samt Sitzungs-Aufbau am Gerät des ABSENDERS — nicht Bytes im Netz.
 *
 * ZWEI BEDINGUNGEN, UND BEIDE SIND GEMESSEN, NICHT GEGRIFFEN:
 *
 *  1. **Die Ziel-Liste ist EIN Mensch.** Nur `anchor-fanout` löst einen Anker in
 *     dessen eigene Geräte auf. `anchor-only` und `person-devices` führen
 *     MEHRERE MENSCHEN in einer Liste — dort ließe ein Stopp nicht ein
 *     Zweitgerät aus, sondern einen Empfänger. Darum hält die Tür den Halt
 *     ausdrücklich innerhalb einer BELEGTEN Personengruppe
 *     ({@link DeliveryIndex.sameAccount}), und ein Ziel, das zu keinem Anker
 *     gehört, wird nie zurückgehalten.
 *  2. **Die Sorte hat einen eigenen Spiegel, der die Sache GANZ trägt**
 *     (`mirror.via: "pot"` mit `payload: "full"`). Ein Spiegel ohne Bytes
 *     (`live-bytes-only`) trägt ein Foto nicht — bei ihm wäre der Halt ein
 *     Zustellverlust, den der Absender nicht sieht (**P16**).
 *
 * DASS EINE ZEILE BEIDE ERFÜLLT, HÄLT KEIN ÜBERSETZER — das ist der benannte
 * Unterschied zu den anderen sieben Spalten. Ein `Record` erzwingt, dass die
 * Spalte DASTEHT; dass ihr „ja" zu `targets` und `mirror` derselben Zeile passt,
 * ist eine Beziehung zwischen Feldern. Sie misst `tests/stopp-beim-beleg.smoke.mjs`
 * und wird rot, sobald eine Zeile „ja" sagt, ohne sie zu erfüllen.
 *
 * UND DER HALT IST NICHT DIE GANZE SACHE. Ein blosses Auslassen im Sende-Gang
 * spart NICHTS: der erste Durchgang merkt jedes Ziel vor und stösst jede Leitung
 * an, und sobald die steht, schickt der Nachsende-Flush die Nachricht doch
 * dorthin. Zum Halt gehört darum beides — die Leitung des zurückgehaltenen
 * Geräts NICHT anzustossen, und seinen vorgemerkten Eintrag wegzunehmen, sobald
 * der Beleg da ist. Das ist die Bewegung, die `device-sync.ts`
 * (`removeDeviceSyncOutbox`) schon fährt, eine Ebene höher (**A13**).
 */
export type SpreadRule =
  | {
      /**
       * Der Absender sendet an den ANKER und hält die übrigen Geräte DESSELBEN
       * Menschen zurück, bis dessen Beleg da ist.
       *
       * Der Beleg ist die Empfangs-Quittung mit ihrer zweiten Aussage: abgelegt
       * (1844) UND von dort geht es in den Abgleich des Empfängers
       * ({@link DeliveryWire.awaitSpread}). Kommt er, fällt der vorgemerkte
       * Eintrag der übrigen Geräte weg und keines wird geweckt. Kommt er nicht —
       * Frist um, ältere Gegenseite, gedrückter Spiegel-Topf drüben —, laufen
       * genau diese Ziele nachträglich durch denselben Sende-Gang wie heute,
       * samt Weckruf. **Der Rückfall ist der heutige Zustand**, und er braucht
       * keine eigene Entscheidung (**S10**).
       *
       * Der Absender WARTET dabei nie: `deliver` kommt zurück, sobald der Anker
       * versorgt ist; der Halt löst sich daneben auf.
       */
      stops: "at-first-filed";
    }
  /** Diese Sorte fächert auf wie bisher — `why` sagt, warum ein Halt hier nicht trüge. */
  | { stops: "never"; why: string };

/**
 * Warum eine Sorte mit mehreren Menschen in der Ziel-Liste nie stoppt — derselbe
 * Grund für sieben Zeilen, darum einmal (wie {@link PLAN_ACK_WHY}).
 */
const MANY_PEOPLE_SPREAD_WHY =
  "In der Ziel-Liste dieser Sorte stehen MEHRERE MENSCHEN, keine Geschwister-Geräte eines Menschen (`anchor-only` bzw. `person-devices`). Ein Halt liesse hier keine Zweitgeräte aus, sondern Empfänger — und niemandes Abgleich holte das nach, weil der Abgleich nur zwischen den EIGENEN Geräten läuft.";

/** Warum ein Spiegel ohne Bytes keinen Halt trägt — derselbe Grund für drei Zeilen. */
const NO_BYTES_SPREAD_WHY =
  "Der Spiegel dieser Sorte trägt die Bytes nicht über die Warteschlange (`live-bytes-only`) — ein weiteres Gerät, das gerade nicht da war, bekäme sie nie nach. Ein Halt wäre damit genau der Zustellverlust, den der Absender nicht sieht (**P16**). Ob und wie eine Datei die übrigen Geräte erreicht, ist eine eigene Entscheidung (Aras, 1801w: erst Text, über Dateien wird nach der Diagnose entschieden — 1828/1829/1830).";

/** 4349: why the three chat signals clear by the receipt only where the other side acknowledges them. */
const CHAT_SIGNAL_ACK_WHY =
  "An app version before 4349 does not acknowledge a correction, a deleted message or a deleted chat (`chatSignalAckCapable` absent from its handshake). Towards it the door clears the entry once the channel took the bytes, as before; towards every device that acknowledges, only its receipt clears it — a signal that never arrived stays queued.";
/** 4349: why the chat signals have no mirror of their own. */
const CHAT_SIGNAL_MIRROR_WHY =
  "Only the waiting order travels to my own devices (pot `delivery_order`). My own copy of the changed chat does not: the chat mirror carries a message when it first enters a history (`mirrorNewlyStored`), a later correction or deletion stays on the device where it was made.";
/** 4349: why a chat signal is never held back for a sibling device. */
const CHAT_SIGNAL_SPREAD_WHY =
  "The signal changes a message that lies on every device of the person it went to; no mirror on that side carries the change on (a correction or deletion is not a new message there). Each device gets it itself.";

/** 4349b: why the history restore goes to one device. */
const RESTORE_ANCHOR_WHY =
  "One device: the ask goes to the contact's device the chat is with, the yes to the one device that asked (its id travels in the ask) — the history is restored on the empty device, nowhere else.";
/** 4349b: why the restore clears by the receipt only where the other side acknowledges it. */
const RESTORE_ACK_WHY =
  "An app version before 4349b does not acknowledge an ask or a restored history (`restoreAckCapable` absent from its handshake). Towards it the door clears the entry once the channel took the bytes (for the yes: all its packets), as before; towards a device that acknowledges, only its receipt does — for the yes the receipt comes once the last packet completed the history there.";
/** 4349b: why the restore has no mirror of its own. */
const RESTORE_MIRROR_WHY =
  "Only the waiting order travels to my own devices (pot `delivery_order`). The proof that THIS device asked stays on it (`aregoland_history_restore_ask_`), and a restored history is not mirrored (1649).";

/** 4350a: whom a Haus booking or absence goes to. */
const HOUSE_RELAY_ANCHOR_WHY =
  "One device: the one the Haus sync names. A member's action (book, cancel, ask, report, withdraw, the ask for the current view) goes to the moderator's or founder's device; their view goes to each member device they list (`distributeBookingState`, `distributeAbsenceState`). No sibling devices are resolved here — the authority side already answers every listed device with its own view.";
/** 4350a: why a booking or absence clears by the receipt only where the other side acknowledges it. */
const HOUSE_RELAY_ACK_WHY =
  "An app version before 4350a does not acknowledge a booking or an absence (`houseRelayAckCapable` absent from its handshake). Towards it the send success clears the entry, as before; towards a device that acknowledges, only its receipt does — it comes once the Haus handler took the message in.";
/** 4350a: what of a booking or absence reaches my own devices. */
const HOUSE_RELAY_MIRROR_WHY =
  "Only the waiting order travels to my own devices (pot `delivery_order`), so any of them may deliver it. The moderator's templates and the full booking list stay on the device that moderates (`aregoland_booking_templates`, `stays: \"unserved\"`), the founder's absence list on the founder's devices; a member's own view comes to each of its devices from the moderator or founder.";

/** 4350b: whom a Haus room task goes to. */
const ROOM_TASK_ANCHOR_WHY =
  "Every device the sender's room lists for the room's members (`recipientDeviceIds`, the house roster's devices of each member) — no sibling resolved here: the roster already names each member's devices.";
/** 4350b: why a room task clears by the receipt only where the other side acknowledges it. */
const ROOM_TASK_ACK_WHY =
  "An app version before 4350b does not acknowledge a room task (`roomTaskAckCapable` absent from its handshake). Towards it the send success clears the entry, as before; towards a device that acknowledges, only its receipt does — it comes once the room-task rules judged the packet (taken in, or refused for good by the room's rules).";
/** 4350b: what of a room task reaches my own devices. */
const ROOM_TASK_MIRROR_WHY =
  "Only the waiting order travels to my own devices (pot `delivery_order`), so any of them may deliver it. The room's tasks themselves are the house's (`aregoland_room_tasks_<house>`) and reach my other devices with the house (`own_house`); this row adds no second copy.";

/** 4350c: whom the shopping list goes to, and why one waiting copy per line is enough. */
const SHOPPING_ANCHOR_WHY =
  "Every device the household roster lists (`recipientDeviceIds`, members with their devices) but my own — no sibling resolved here: the roster already names each member's devices.";
const SHOPPING_ACK_WHY =
  "An app version before 4350c does not acknowledge the shopping list (`shoppingAckCapable` absent from its handshake). Towards it the send success clears the entry, as before; towards a device that acknowledges, only its receipt does — it comes once the list was taken in (or refused for good: the sender is no member of that household). One entry per line: the whole list travels, so a newer version replaces the waiting one.";
const SHOPPING_MIRROR_WHY =
  "Only the waiting order travels to my own devices (pot `delivery_order`), so any of them may deliver it. The list itself reaches my other devices through its own pots (`shopping_item`, the roster); this row adds no second copy.";

/** 4350d: whom pocket money goes to, and what clears it. */
const POCKET_MONEY_ANCHOR_WHY =
  "Every device of the child's round the sender names (`targetDeviceIds`: the child's devices and the co-guardians') but my own — no sibling resolved here: the round already lists each device.";
const POCKET_MONEY_ACK_WHY =
  "An app version before 4350d does not acknowledge pocket money (`pocketMoneyAckCapable` absent from its handshake). Towards it the send success clears the entry, as before; towards a device that acknowledges, only its receipt does — it comes once the child's or guardian's device took it in (or for good refused it).";
const POCKET_MONEY_MIRROR_WHY =
  "Only the waiting order travels to my own devices (pot `delivery_order`), so any of them may deliver it. The setting, the ledger and the wishes reach my other devices through their own pots (`pocket_money_config`, `_entry`, `_request`); this row adds no second copy.";

/** 4350e: whom the family round goes to, and what clears it. */
const FAMILY_ROUND_ANCHOR_WHY =
  "Every device the sender names (`targetDeviceIds`: the guardians' devices, or the child's) but my own — no sibling resolved here: the list already names each device.";
const FAMILY_ROUND_ACK_WHY =
  "An app version before 4350e does not acknowledge the family round (`familyRoundAckCapable` absent from its handshake). Towards it the send success clears the entry, as before; towards a device that acknowledges, only its receipt does — it comes once the round was judged (taken in, or for good refused: not from the child, or the child is none of mine).";
const FAMILY_ROUND_MIRROR_WHY =
  "Only the waiting order travels to my own devices (pot `delivery_order`), so any of them may deliver it. The round itself reaches my other devices through its own pot (`family_round`); this row adds no second copy.";

/** Warum eine Sorte ohne eigenen Spiegel nie stoppt. */
const NO_MIRROR_SPREAD_WHY =
  "Diese Sorte hat gar keinen eigenen Spiegel (`mirror.via: \"none\"`) — es gibt keinen Abgleich, an den der Absender die übrigen Geräte abgeben könnte.";

/* ────────────────────────────────────────────────────────────────────────────
 * Die Zeile
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Eine vollständige Sorten-Zeile: alle acht Spalten, keine optional.
 *
 * Kein Feld ist `?`. Das ist der Riegel — wer eine Sorte anlegt und eine Spalte
 * offen lässt, bekommt einen Übersetzungsfehler, keine stille Vorgabe. Die
 * sechste (`ask`) kam mit 1816 dazu, die siebte (`expiry`) mit 1831, die achte
 * (`spread`) mit 1818 — alle drei genau so: jede Zeile musste sie im selben Zug
 * beantworten, auch die, die nicht fragt, die gar nicht wartet und die, die
 * ihren Halt nicht tragen kann.
 */
export interface DeliveryRule {
  targets: TargetRule;
  wake: WakeRule;
  durability: DurabilityRule;
  mirror: MirrorRule;
  offline: OfflineRule;
  ask: AskRule;
  expiry: ExpiryRule;
  spread: SpreadRule;
}

/**
 * Warum die zwölf Sorten aus 1874 dieselbe Ziel-Spalte tragen — einmal, statt
 * zwölfmal abgeschrieben.
 */
const PAIR_ANCHOR_WHY =
  "Genau die Kennungen, an die der Mensch sich gerichtet hat: der Organisator des Termins, der Verwalter, das Kind, die eingeladenen Mitglieder. Der Aufrufer baut je Kennung einen Paar-Raum (`deriveRoomId`) und löst keine Geschwister-Geräte auf — wer auf einem zweiten Gerät sitzt, bekommt es über den eigenen Abgleich oder gar nicht. Diese Zeile TREIBT ihr Senden nicht (sie ist eine der zwölf, deren Transport beim Feature bleibt); sie zu drehen änderte kein Verhalten, sondern machte die Zeile unwahr. Geschlossen ist die Lücke dort, wo die Tür sendet: bei der Termin-Einladung (1645k) und bei der Aufgabe (1967b).";

/**
 * Warum die fünf Aufgaben-Antworten bei den Ankern bleiben, obwohl Einladung
 * und Rückzug der Aufgabe seit 1967b auf die belegten Geräte des Menschen
 * gehen — die Frage, die 1967b ausdrücklich am Fall entscheiden ließ.
 *
 * GEMESSEN, NICHT ABGELEITET. Die fünf gehen nicht durch diese Tür: ihr
 * Sende-Haken in `use-calendar-sync-outbox.ts` läuft `for (const peerId of
 * detail.recipientDeviceIds)` und baut je Kennung selbst einen Paar-Raum
 * (`onSendTaskStatusUpdate`, `onSendTaskInviteDecline`, die beiden
 * Freigabe-Haken, `task_list_item_status`). Ihre Spalte BESCHREIBT also, sie
 * entscheidet nicht. `person-devices` hier hinzuschreiben fächerte niemanden
 * auf, es machte nur die Zeile unwahr — und die Tabelle ist als vollständiger,
 * wahrer Datensatz gebaut, nicht als Wunschliste.
 *
 * WAS DER MENSCH DAVON HAT, UND WAS NICHT. Die Antwort trifft beim Empfänger
 * seit 1967a den Eintrag des MENSCHEN statt einer wörtlichen Kennung
 * (`answererEntries`, `tasks.ts`) — sie landet also richtig, wenn sie ankommt.
 * Offen bleibt der Weg dahin: ist die eingebackene Kennung des Zuweisers tot,
 * erreicht die Antwort niemanden. Bei `task-decline` und den beiden
 * Freigabe-Sorten trägt der Empfang die Antwort danach selbst auf die eigenen
 * Geräte weiter (`broadcastTaskUpsert` mit Stempel-Bump bzw. beim eigenen
 * Eintrag); beim Status NICHT — `applyRemoteMemberStatus` bumpt bewusst nicht,
 * und der Topf merged wholesale per LWW auf `task.updatedAt` mit `>=`
 * (`internalSaveTask`, `tasks-sync.ts`), also bleibt ein fremder Status auf dem
 * Gerät liegen, das ihn empfangen hat. Das ist der Rest, den diese Entscheidung
 * offen lässt, und er steht hier, statt verschwiegen zu werden (**P14**).
 */
const TASK_REPLY_ANCHOR_WHY =
  PAIR_ANCHOR_WHY
  + " Für die Aufgaben-Antworten heißt das (1967b, am Fall entschieden): der Sende-Haken sendet je eingebackener Kennung selbst, die Zeile beschreibt das nur. Beim Empfänger trifft die Antwort seit 1967a den Eintrag des MENSCHEN, nicht die wörtliche Kennung.";

/**
 * WHY A PEER WITHOUT RECEIPTS EXISTS FOR THESE EIGHT ROWS, AND WHAT IT COSTS —
 * one sentence for all eight (1975).
 *
 * Until 1975 these eight said the opposite: they carried no receipt id at all,
 * their entry was cleared by the own send success, and the column said so as a
 * reason. `send()` returns `true` as soon as the data channel took the bytes,
 * not when the peer has them — so a child's appointment wish, its guardian's
 * answer, a personal slot request and its yes or no, a counter-proposal, a
 * family point and the two approval ways all disappeared from the queue while
 * nobody on the other side had filed them, and no resend looked for them again
 * (**P16**, the finding of 1758 in eight more places).
 *
 * Now they carry the built form: parked for every target before sending, and
 * WHAT clears the entry is decided per target (`ack-if-acknowledged`, 1758h).
 * Towards a peer that acknowledges these eight (`planAckCapable`) only its
 * receipt clears; towards one that does not — an app from before 1975 — the
 * door clears the entry once the channel took the bytes, exactly as before.
 * That is not a forgotten case but the one that keeps an old peer whole: it
 * loses nothing it did not lose yesterday, and it gets no queue that never
 * empties.
 */
const PLAN_ACK_WHY =
  "Eine Gegenseite von vor 1975 quittiert diese Sorte nicht (sie echot `_ob` in keinem `pkt_ack` zurück). Ihr Eintrag wird darum von der Tür geräumt, sobald der Kanal die Bytes genommen hat — auf ihre Quittung zu warten hieße, ihn bis zum Deckel zu halten und die Sendung achtmal umsonst zu wiederholen. Vorgemerkt wird für beide gleich, vor dem Senden; verschieden ist allein, was den Eintrag räumt. Welche von beiden ein Ziel ist, sagt der Aufrufer über `acknowledges`; ohne Antwort gilt „quittiert nicht\".";

/**
 * Warum der eigene Spiegel bei den Termin-Nebensorten fehlt — einmal für vier
 * Zeilen. Der Satz steht so schon an den Schlüsseln selbst
 * (`calendar-proposals.ts`, `stays: "unserved"`); hier
 * steht er als Spalten-Wert, damit die Zeile nicht schweigt, wo der Schlüssel
 * redet.
 */
const UNSERVED_MIRROR_WHY =
  "Kein Spiegel: Vorschläge liegen unter einem Schlüssel, der ausdrücklich nicht reist (`stays: \"unserved\"`). Der Vorschlag geht an EIN Gerät des Verwalters; auf den eigenen weiteren Geräten steht weder die Sendung noch ihr Stand. Das ist ein bekannter Defekt und keine Absicht dieser Zeile — er hängt an den Schlüsseln, nicht an der Zustellung.";

/* ────────────────────────────────────────────────────────────────────────────
 * Die Tabelle — der Ist-Zustand, Zeile für Zeile
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Was jede Sorte heute tut. Gemessen an den echten Modulen (Deckblatt 1661,
 * Schritt A), nicht aus Card 0.56 abgeschrieben — die Card war die Vorlage, die
 * Zeilen sind nachgefahren.
 *
 * ZUERST DIE BEDIENUNGSANLEITUNG FÜR DIE NÄCHSTE SORTE. Wer hier eine Zeile
 * anlegt, misst ihre Spalten, statt sie zu schätzen — eine geratene Zeile
 * ist schlimmer als keine (**A17**). Und wo eine Spalte leer bleibt, verlangt
 * ihr Datentyp einen Satz: nicht als Formalie, sondern weil genau diese Sätze
 * die Stellen sind, an denen bisher niemand hingesehen hat.
 */
export const DELIVERY_RULES: Record<DeliveryKind, DeliveryRule> = {
  /**
   * 1:1-Text. Der aufgeschriebene Weg — die einzige Sorte, bei der alle fünf
   * Spalten so aussehen, wie man es sich denken würde.
   */
  message: {
    targets: { how: "anchor-fanout" },
    wake: { via: "wakeup", kind: "message", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: "on-send", resend: "flush+delta" },
    mirror: { via: "pot", pots: ["chat_message"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "message-ack" },
    expiry: DEADLINE_HELD_BY_ABSENCE,
    // 1818: die EINZIGE Zeile, die heute halten darf — und sie erfüllt beide
    // Bedingungen aus `SpreadRule`: `anchor-fanout` löst EINEN Menschen in seine
    // Geräte auf, und der Spiegel trägt den Text GANZ (`payload: "full"`, über
    // die Warteschlange, seit der Speicher-Tür 1685f auch dauerhaft).
    spread: { stops: "at-first-filed" },
  },

  /**
   * 1:1-Datei. Wie die Nachricht, mit einer Ausnahme in der Haltbarkeit — und
   * die Ausnahme steht in der SPALTE statt daneben: gegen eine Gegenseite, die
   * Dateien nicht quittiert (Alt-Client), räumt der eigene Sende-Erfolg den
   * Eintrag, sonst würde die Datei bei jedem Verbinden komplett neu übertragen
   * (`ack-if-acknowledged`, 1758h). In Schritt A stand hier `before-send` und
   * der Vorbehalt als Halbsatz in diesem Kommentar; das ist genau die Bauform,
   * die das Deckblatt einsammelt (**A20**).
   */
  file: {
    targets: { how: "anchor-fanout" },
    wake: { via: "wakeup", kind: "file", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: "upfront",
      resend: "flush+delta",
      why: "An old client never acknowledges a file (no `msg_ack` on the chunkId). Its entry is therefore cleared by the door once the channel took the bytes — cleared by a receipt it would stay until the cap and the whole file would go out again on every reconnect. Parked upfront it is all the same, so a send killed mid-way leaves it in the queue. The caller says through `acknowledges` which of the two a target is.",
    },
    mirror: { via: "pot", pots: ["chat_message"], timing: "live", payload: "live-bytes-only" },
    offline: { then: "queue-and-wake" },
    // Die Sorte, an der die Frage am meisten spart: ein Nachsenden überträgt die
    // ganze Datei noch einmal (gemessen 2,77 Byte auf der Leitung je Byte Datei,
    // Prüfer, 1801s §3; seit dem schlanken Umschlag, Card 0.70, rund 1,01) — und
    // das, obwohl die Gegenseite sie hat, wenn nur ihre Quittung verlorenging.
    ask: { asks: "before-resend", by: "message-ack" },
    expiry: DEADLINE_HELD_BY_ABSENCE,
    spread: { stops: "never", why: NO_BYTES_SPREAD_WHY },
  },

  /**
   * Termin-Einladung. Die Zeile, an der die ganze Card hing — sie stand im Menü
   * neben der Aufgabe und war in drei von fünf Spalten anders. SEIT 1645a IST
   * DIE HALTBARKEIT DIESELBE wie bei der Aufgabe; verschieden sind nur noch
   * Weckruf und Töpfe, und das ist gewollt (ein Termin ist keine Aufgabe).
   *
   * Was sich geändert hat und warum: `send()` gibt `true` zurück, sobald der
   * Datenkanal die Bytes angenommen hat — nicht, wenn die Gegenseite sie hat.
   * Vorgemerkt wurde aber erst NACH einem Fehlschlag und geräumt auf ebendieses
   * `true` hin. Zuckte die Leitung im Quittungs-Fenster, war der Termin weg:
   * nichts in der Warteschlange, nichts in der Sende-Historie, kein
   * Nachlieferer. Jetzt wie die Aufgabe — vorgemerkt VOR dem Senden, geräumt
   * allein von der Empfangs-Quittung (`_ob` → `pkt_ack`).
   *
   * THE APPOINTMENT INVITES A PERSON, NOT A DEVICE (1645k): `person-devices`.
   * The picker offers one row per person (`person-picker.ts`), so the
   * delivery has to reach that person's proven devices — otherwise the fold
   * would be a promise the delivery does not keep (**P16**). Before, the row
   * was `anchor-only`: an invitation baked onto a dead device reached nobody,
   * and there was no second way. The fan-out goes through the recipient door
   * (proof mode only); what is merely claimed does not become a target.
   *
   * DER RÜCKWEG TRÄGT DIE UMSTELLUNG SEIT 1740. Eine Antwort wird an die
   * Leitung gebunden und dem MENSCHEN zugeordnet (`applyReceivedRsvp`,
   * `calendar-events-store.ts`): ein belegtes Geschwister-Gerät trifft den
   * Eintrag des Eingeladenen. Und eine Antwort, die auf keinen Eintrag passt,
   * ist nicht mehr still weg — sie wird nicht quittiert und bleibt beim
   * Antwortenden liegen (Zeile `calendar-rsvp`, `clearedBy: "ack"`). Vorher
   * suchte der Empfang geräte-genau nach der behaupteten Kennung, und diese
   * Spalte umzustellen hätte den stillen Verlust am Rückweg zum Regelfall
   * gemacht.
   */
  calendar: {
    targets: { how: "person-devices" },
    // `onRevoke` bleibt gesetzt, obwohl die Absage seit 1645a eine eigene Zeile
    // hat — genau wie bei `task`/`task-list`. Es geloescht zu haben hiesse: ein
    // Aufrufer, der weiter `revoke: true` gaebe, stuende STILL ohne Weckruf da.
    wake: { via: "wakeup", kind: "calendar", onRevoke: "revoke", audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: "upfront", resend: "flush+delta" },
    mirror: { via: "pot", pots: ["cal_event", "cal_invitation"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Termin-Absage (der Organizer hat den Termin gelöscht oder mich entfernt).
   *
   * EIGENE ZEILE SEIT 1645a — vorher teilte sie die Zeile der Einladung und ging
   * als `revoke: true` hinaus. Der Maßstab dafür ist unverändert (Entscheidung
   * 1661m): ein Rückzug teilt die Zeile seiner Einladung nur, wenn er sich in
   * KEINER Spalte von ihr unterscheidet. Bis 1645a stimmte das für die Absage;
   * seitdem nicht mehr, denn die Einladung hat einen Delta-Nachlieferer bekommen
   * und die Absage kann keinen haben: nach dem Löschen fehlt der
   * Absender-Kontext, aus dem sich das Paket rekonstruieren ließe (genau die
   * Begründung, mit der auch der Aufgaben-Rückzug ohne Rebuilder dasteht).
   *
   * Die Haltbarkeit ist darum die des Aufgaben-Rückzugs, Feld für Feld — und
   * das ist Absicht (**A13**): eine Absage, die verlorengeht, lässt beim
   * Empfänger einen Termin stehen, der nicht mehr gilt. Dieselbe Klasse Fehler
   * wie die verlorene Einladung.
   *
   * The same target set as the invitation (`person-devices`, 1645k): whatever
   * the invitation reached, the cancel reaches too. Narrower, a sibling device
   * would keep an appointment that no longer holds. Who counts as removed is
   * decided per person for the same reason (`uninvitedPersons`).
   */
  "calendar-revoke": {
    targets: { how: "person-devices" },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack",
      // Kein Eintrag in der Sende-Historie — anders als bei der Einladung. Die
      // Absage ist queue-gedeckt: sie hat keinen Delta-Rebuilder, dem eine
      // Vorab-Marke etwas ersparen müsste. Ein etwaiger Historie-Eintrag der
      // Einladung rebuildet sich als 'gone', weil der Termin lokal weg ist.
      sendHistory: false,
      resend: "flush",
    },
    mirror: { via: "pot", pots: ["cal_event", "cal_invitation"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Aufgabe. Vorgemerkt vor dem Senden, mit Quittungs-Kennung, in der
   * Sende-Historie, mit Nachlieferer auf beiden Wegen (Warteschlange und
   * Delta-Rebuilder).
   *
   * THE TASK MEANS A PERSON, NOT A DEVICE (1967b): `person-devices`, the same
   * turn the appointment took in 1645k and for the same reason. The picker
   * offers one row per person (`person-picker.ts` in `TaskEditorModal`), so the
   * delivery has to reach that person's proven devices — a fold the delivery
   * does not keep would be a promise the app does not keep (**P16**). Before,
   * the row was `anchor-only`: the baked-in `invitedMembers[].deviceId` and
   * nothing else, so a task assigned to a human whose baked-in id is dead
   * reached NOBODY, silently and for good, with no second way. The fan-out goes
   * through the recipient door in proof mode; what is merely claimed does not
   * become a target (**S13**).
   *
   * THE REPLY WAY CARRIES THE TURN SINCE 1967a — and it had to come first. A
   * sibling device that can hold the task can answer, and all three receive
   * helpers were device-exact: the leave fell away in silence, the status and
   * the approval report pushed the same person in a second time under a second
   * id (`answererEntries`, `tasks.ts`). Turning this column without that one
   * would have traded a loss for a double entry.
   */
  task: {
    targets: { how: "person-devices" },
    wake: { via: "wakeup", kind: "task", onRevoke: "revoke", audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: "upfront", resend: "flush+delta" },
    mirror: { via: "pot", pots: ["task"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Listen-Eintrag. Mechanisch die Aufgabe, aber mit eigener Weck-Sorte
   * (`list` → „Neuer Listen-Eintrag") und eigenem Topf. Steht darum als eigene
   * Zeile: eine gemeinsame Zeile müsste sich für eine der beiden Weck-Sorten
   * entscheiden und die andere still verlieren.
   */
  "task-list": {
    // Wie die Aufgabe: `person-devices` (1967b). Der Listen-Picker
    // (`TaskListEditorModal`) faltet auf dieselbe Weise je Mensch.
    targets: { how: "person-devices" },
    wake: { via: "wakeup", kind: "list", onRevoke: "revoke", audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: "upfront", resend: "flush+delta" },
    mirror: { via: "pot", pots: ["task_list"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Rückzug einer geteilten Aufgabe (der Sender hat sie gelöscht).
   *
   * EIGENE ZEILE, NICHT `task` MIT `revoke: true` — und der Maßstab dahinter
   * gilt für jeden künftigen Rückzug (Entscheidung 1661m): ein Rückzug teilt
   * die Zeile seiner Einladung nur, wenn er sich in KEINER Spalte von ihr
   * unterscheidet. Die Termin-Absage tut das (der Unterschied steckt allein in
   * der Weck-Sorte, und dafür hat `wake` mit `onRevoke` schon einen Platz in
   * der Zeile); dieser hier nicht.
   *
   * Gemessen weicht er in ZWEI Spalten von `task` ab: er führt keine
   * Sende-Historie, und sein Nachlieferer ist die Warteschlange allein, ohne
   * Delta-Rebuilder. Eine gemeinsame Zeile müsste sich für je eine der beiden
   * Antworten entscheiden und die andere still verlieren — genau der Verlust,
   * den dieses Deckblatt einsammelt.
   */
  "task-revoke": {
    // Dieselbe Ziel-Menge wie die Einladung (`person-devices`, 1967b) — der
    // Grund ist der der Termin-Absage, Wort für Wort: was die Einladung
    // erreicht hat, muss der Rückzug erreichen. Enger stünde beim
    // Geschwister-Gerät eine Aufgabe, die nicht mehr gilt.
    targets: { how: "person-devices" },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack",
      // Kein Eintrag in der Sende-Historie — anders als bei der Einladung. Der
      // Rückzug ist queue-gedeckt: er hat keinen Delta-Rebuilder, dem eine
      // Vorab-Marke etwas ersparen müsste.
      sendHistory: false,
      resend: "flush",
    },
    mirror: { via: "pot", pots: ["task"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Rückzug einer geteilten Liste (der Ersteller hat sie gelöscht oder ein
   * Mitglied entfernt).
   *
   * Bis 1645d die deutlichste Aufteilung: er wich von `task-list` in VIER
   * Spalten ab und trug die volle TERMIN-Form — vorgemerkt erst nach einem
   * Fehlschlag, ohne Quittungs-Kennung, ohne Sende-Historie, ohne
   * Delta-Nachlieferer. Der Begründungs-Satz über den Rebuildern („die Rückzüge
   * sind queue-gedeckt") trug für die fehlende Quittung nicht: er stimmte für
   * `task_invite_revoke` (der wird VOR dem Senden mit Ack-ID eingereiht) und
   * nicht für diesen hier. Zwei Zeilen unter einer Begründung, und für eine
   * trug sie nicht.
   *
   * SEIT 1645d TRÄGT ER DIE HALTBARKEIT DES AUFGABEN-RÜCKZUGS, Feld für Feld.
   * Er bleibt trotzdem eine eigene Zeile: von SEINER Einladung weicht er
   * weiterhin ab (keine Sende-Historie, kein Delta-Nachlieferer), und vom
   * Aufgaben-Rückzug daneben trennt ihn der Topf, in dem er auf den eigenen
   * Geräten reist.
   *
   * Was der Nutzer davon hat: der Rückzug räumt zuerst den noch liegenden
   * Einladungs-Eintrag weg und geht dann raus. Nahm der Kanal die Bytes und
   * kamen sie nie an, war beim Mitglied die zurückgezogene Liste WEITER DA und
   * die Einladung, die sie noch hätte nachliefern können, weg.
   */
  "task-list-revoke": {
    // Wie der Aufgaben-Rückzug (`person-devices`, 1967b): was die Listen-
    // Einladung erreicht hat, erreicht auch ihr Rückzug. Welche Menschen
    // betroffen sind, entscheidet `dispatchListRevokeMessages` weiterhin (bei
    // `deleted` alle außer den eigenen Geräten, bei `removed` die
    // Rausgeworfenen) — diese Spalte löst nur deren Geschwister-Geräte auf.
    targets: { how: "person-devices" },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack",
      // Kein Eintrag in der Sende-Historie — wie beim Aufgaben-Rückzug: er hat
      // keinen Delta-Rebuilder, dem eine Vorab-Marke etwas ersparen müsste.
      sendHistory: false,
      resend: "flush",
    },
    mirror: { via: "pot", pots: ["task_list"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /* ──────────────────────────────────────────────────────────────────────────
   * 1874 — die zwölf, die im Topf lagen und keine Zeile hatten
   *
   * SIE GEHEN NICHT DURCH DIESE TÜR, und ihre Zeile sagt trotzdem die Wahrheit:
   * ihr Transport bleibt beim Feature (die Sende-Haken in
   * `use-calendar-sync-outbox.ts`), ihre Warteschlange ist seit 1817ag ohnehin
   * der Topf der Tür (`delivery_order`), und ihre Frist holt sich der Topf beim
   * Vormerken aus genau dieser Zeile. Das ist derselbe Fall wie Anruf und
   * Klingeln: Spalten aus der Zeile, Transport beim Feature.
   *
   * WAS DIE ZEILE ÄNDERT UND WAS NICHT. Sie stempelt die Frist — vorher stand
   * dort nichts, und „nichts" hieß: das Versuchen endete nie (gemessen 1874c:
   * tausend Läufe, tausend Versuche, kein Ende). Sie ändert NICHT, an wen
   * gesendet wird, nicht die Weck-Sorte und nicht den Weg.
   * ────────────────────────────────────────────────────────────────────────── */

  /**
   * Aufgaben-Status („erledigt", „wieder offen") an die übrigen Eingeladenen.
   * Eine der VIER unter den zwölf, die eine Quittungs-Kennung tragen — darum
   * trägt sie auch den Deckel, und nicht die Kreis-Zeile ohne ihn.
   */
  "task-status": {
    targets: { how: "anchor-only", why: TASK_REPLY_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "task", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: "upfront", resend: "flush+delta" },
    mirror: { via: "pot", pots: ["task"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /** Status eines Listen-Eintrags. Wie der Aufgaben-Status, eigene Weck-Sorte. */
  "task-list-item-status": {
    targets: { how: "anchor-only", why: TASK_REPLY_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "list", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: "upfront", resend: "flush+delta" },
    mirror: { via: "pot", pots: ["task_list"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Austritt aus einer geteilten Aufgabe. Quittiert wie die beiden darüber, aber
   * ohne Sende-Historie und ohne Delta-Nachlieferer — er ist queue-gedeckt, und
   * der Weckruf ist der STILLE (`revoke`): „Neue Aufgabe" zu melden, während
   * jemand gerade austritt, wäre falsch.
   */
  "task-decline": {
    targets: { how: "anchor-only", why: TASK_REPLY_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: false, resend: "flush" },
    mirror: { via: "pot", pots: ["task"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /** Erledigungs-Meldung einer Freigabe-Aufgabe (5.60) an Urheber + Mitglieder. */
  "task-approval-report": {
    targets: { how: "anchor-only", why: TASK_REPLY_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "task", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: PLAN_ACK_WHY,
    },
    mirror: { via: "pot", pots: ["task"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /** Entscheidung des Urhebers über eine gemeldete Freigabe-Aufgabe (5.60). */
  "task-approval-decision": {
    targets: { how: "anchor-only", why: TASK_REPLY_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "task", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: PLAN_ACK_WHY,
    },
    mirror: { via: "pot", pots: ["task"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Familien-Punkt (11.24) an das Kind und die Mit-Verwalter. Der Punkt selbst
   * ist ein append-only Ledger-Eintrag und reist über seinen eigenen Topf; diese
   * Zeile beschreibt allein den Weg, auf dem er beim Empfänger ankommt.
   */
  "family-reward": {
    targets: { how: "anchor-only", why: PAIR_ANCHOR_WHY },
    // 3313: the point is shown in the circle (Kreis), so it wakes as `moment`
    // („Neues im Kreis") — `family` is the child→guardian report alone.
    wake: { via: "wakeup", kind: "moment", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: PLAN_ACK_WHY,
    },
    mirror: { via: "pot", pots: ["family_reward"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Die Antwort auf eine Termin-Einladung (zugesagt/abgesagt/vielleicht).
   *
   * SEIT 1740 QUITTIERT, in der Form des Aufgaben-Austritts: queue-gedeckt, ohne
   * Sende-Historie und ohne Delta-Nachlieferer. Der Organisator quittiert erst,
   * wenn er die Antwort — an die Leitung gebunden — einem Eingeladenen
   * zugeordnet hat (`applyReceivedRsvp`). Vorher räumte der eigene Sende-Erfolg,
   * und eine Antwort, die drüben auf keinen Eintrag passte, war still weg: der
   * Antwortende sah „zugesagt", der Organisator „ausstehend" (**P16**).
   */
  "calendar-rsvp": {
    targets: { how: "anchor-only", why: PAIR_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "calendar", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: false, resend: "flush" },
    mirror: { via: "pot", pots: ["cal_invitation"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /** Der Termin-Wunsch eines Kindes an seinen Verwalter (1083). */
  "calendar-proposal": {
    targets: { how: "anchor-only", why: PAIR_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "calendar", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: PLAN_ACK_WHY,
    },
    mirror: { via: "none", why: UNSERVED_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: `${MANY_PEOPLE_SPREAD_WHY} ${NO_MIRROR_SPREAD_WHY}` },
  },

  /** Die Antwort des Verwalters auf den Termin-Wunsch (1083). */
  "calendar-proposal-response": {
    targets: { how: "anchor-only", why: PAIR_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "calendar", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: PLAN_ACK_WHY,
    },
    mirror: { via: "none", why: UNSERVED_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: `${MANY_PEOPLE_SPREAD_WHY} ${NO_MIRROR_SPREAD_WHY}` },
  },

  /**
   * Der Gegenvorschlag bei einem Termin-Konflikt (1080b) — auch die Absage,
   * beide reisen als dieselbe Sorte.
   */
  "calendar-counter": {
    targets: { how: "anchor-only", why: PAIR_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "calendar", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: PLAN_ACK_WHY,
    },
    mirror: {
      via: "none",
      why: "Der Absender legt von seinem Gegenvorschlag NICHTS lokal ab — der Konflikt wird weggeklickt, das Paket geht hinaus, und damit gibt es auf dem eigenen Gerät nichts, was ein Spiegel tragen könnte. Auf einem zweiten eigenen Gerät steht der Konflikt darum weiter offen.",
    },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: `${MANY_PEOPLE_SPREAD_WHY} ${NO_MIRROR_SPREAD_WHY}` },
  },

  /** 1:1-Anruf. Live oder gar nicht — und das ist die Entscheidung, nicht die Lücke. */
  call: {
    targets: { how: "anchor-fanout" },
    wake: {
      via: "call-push",
      audience: "all",
      why: "Der native Anruf-Push (`/push/call`) weckt das gesperrte Gerät mit Klingelton — ein gewöhnlicher Weckruf könnte das nicht. Er geht an JEDES Ziel, nicht nur an nicht erreichte: es soll überall klingeln, bis einer abnimmt. Er ist bewusst nicht gedrosselt.",
    },
    durability: {
      parkAt: "none",
      why: "Ein Anruf, der zehn Minuten später klingelt, ist schlimmer als keiner. Absicht, kein Mangel.",
    },
    mirror: {
      via: "none",
      why: "Das Anruf-Ereignis ist rein lokal (`calls.ts`, Anruf-Log auf diesem Gerät). Die Anruf-ZEILE im Chat reist als `chat_message` mit — der Anruf selbst nie.",
    },
    offline: {
      then: "drop",
      why: "20 s Vormerk-Fenster, dann „nicht erreichbar“ und die Klingel-Meldung wird per Anruf-Rücknahme weggeräumt. Nichts wird aufgehoben.",
    },
    ask: {
      asks: "never",
      why: "Ein Anruf wird nie nachgesendet (`parkAt: none`) — es gibt kein Nachsenden, vor dem gefragt werden könnte. Was nicht jetzt klingelt, klingelt gar nicht.",
    },
    expiry: {
      ends: "nothing-waits",
      why: "Ein Anruf wartet nicht (`parkAt: \"none\"`) — es gibt keinen Eintrag, dessen Versuchen enden könnte. Das Klingel-Fenster ist die Frist, und es steht in der Offline-Spalte: 20 s, dann „nicht erreichbar\". Eine Zahl hier wäre eine zweite Frist neben jener.",
    },
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * Gruppen-/Kreis-Klingeln. In Card 0.56 steht es mit dem 1:1-Anruf in EINER
   * Zeile; gemessen unterscheiden sich beide in zwei von fünf Spalten (Ziele
   * und Weckruf), darum hier zwei Zeilen. Genau dafür ist die Tabelle da.
   */
  "group-call": {
    targets: { how: "person-devices" },
    wake: {
      via: "call-push+wakeup",
      kind: "message",
      audience: "all",
      why: "BEIDES nebeneinander: der native Anruf-Push für das gesperrte Gerät, und zusätzlich der gewöhnliche Weckruf für die Web-Seite. Der zweite unterliegt der 20-s-Drossel, der erste nicht — dieselbe Sendung hat damit zwei Fehlerbilder.",
    },
    durability: {
      parkAt: "none",
      why: "Live-only, ausdrücklich ohne Warteschlange (`sendGroupCallRing`). Wiederholt wird nur innerhalb des Klingel-Fensters.",
    },
    mirror: { via: "none", why: "Wie beim 1:1-Anruf: kein Topf am Geräte-Abgleich." },
    offline: {
      then: "drop",
      why: "Der Empfänger verwirft jeden Ring, der älter als 45 s ist (Reconnect-Nachzügler); der Anrufer räumt nach 35 s die Klingel-Meldungen der Nie-Beigetretenen weg.",
    },
    ask: {
      asks: "never",
      why: "Wie beim 1:1-Anruf: nichts wartet, also wird nichts nachgesendet. Die Wiederholung innerhalb des Klingel-Fensters ist kein Nachsenden aus einer Warteschlange, sondern dasselbe Klingeln.",
    },
    expiry: {
      ends: "nothing-waits",
      why: "Das Gruppen-Klingeln wartet nicht (`parkAt: \"none\"`) — wie beim 1:1-Anruf ist das Klingel-Fenster die Frist, und es steht in der Offline-Spalte. Ein Klingeln, das zehn Minuten später nachgeholt wird, ist schlimmer als keines.",
    },
    spread: { stops: "never", why: `${NO_MIRROR_SPREAD_WHY} ${MANY_PEOPLE_SPREAD_WHY}` },
  },

  /**
   * Haus-Beitrag. STEHT HIER, WIRD ABER NICHT UMGEHÄNGT — Aras hat den
   * Haus-Transport grundsätzlich in Frage gestellt (1641v), das Thema liegt in
   * 1646. Die Zeile ist der gemessene Ist-Zustand, damit der Vergleich
   * vollständig ist; sie ist keine Zusage, dass die Tür ihn heute trüge.
   *
   * Was ihr dafür fehlt, in zwei Stücken, und `capPerSend` bildet beide nicht
   * ab — darum steht die Spalte hier auf `null` und nicht auf einer Zahl:
   *  • Der Weck-Deckel wird beim Haus NACH einer Vorlieben-Auswahl angewandt
   *    (wer will überhaupt geweckt werden), die diese Tür nicht kennt.
   *  • Und er IST keine feste Zahl je Sendung mehr (1296): gedeckelt wird an
   *    dem, was das laufende Minuten-Fenster noch trägt (`SPACE_WAKE_BUDGET`,
   *    frisch gelesen), weil ein Empfänger seit 1221b mehrere Geräte kostet.
   *    Beides sitzt in `space-wake.ts`, nicht hier.
   */
  space: {
    targets: {
      how: "server-relay",
      why: "Ein Haus-Beitrag geht EINMAL in den Relay-Raum, der Server fächert auf. Bei drei Eingeladenen wäre ein Geräte-Fan-out richtig, bei einer Million ist er am Telefon des Absenders unmöglich — zwei Transporte sind hier die Lösung, nicht der Mangel. Ob der Relay die Fan-out-Stelle bleiben darf, liegt bei Aras (1641v).",
    },
    wake: { via: "wakeup", kind: "space", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "none",
      why: "Der Server puffert nicht (**S2**). Verpasstes holt der Knoten von den MITGLIEDERN, nicht vom Server. Und beim Absender wird nichts vorgemerkt: steht seine Kanal-Leitung nicht, nimmt der Sende-Weg die Nachricht gar nicht erst an — sie steht weder im Verlauf noch weckt sie jemanden, der Text bleibt im Eingabefeld und der Grund darunter (1686).",
    },
    // 3505: until then `via: "none"` — no house module stood at the device sync,
    // and a change reached my other device only while both were online at once.
    // Now every stored house goes as one entry of the pot `own_house`
    // (`own-house-mirror.ts`) live to my devices and through the Nest to the one
    // that was off. Full: the same state a sibling gets over `/space-sync`.
    mirror: { via: "pot", pots: ["own_house"], timing: "live", payload: "full" },
    offline: {
      then: "relay-drops",
      why: "Wer im Moment der Sendung nicht im Raum ist, hört sie nicht. Nachgeholt wird über die Hochwasser-Marke bei den Mitgliedern — gedeckelt und lückenblind (1646). 4350a, why the Haus post needs no order in the travelling pot (Aras 4220cr: the send box for every kind but calls): it already reaches every device of a member by design. Every device of the member is its own entry in the Haus roster and joins the relay room itself; a device that was off asks the members for what it missed past its own high-water mark when it comes back (catch-up, `computeBackfill`), and with no member online the Haus's own node answers it (6.73). The Nest is no member of a Haus (it joins a personal account, never a house — `daemon/nest/index.js`) and gets no Haus post: the house's members and its node hold them. A queued copy at the author would add nothing a member's device cannot fetch itself.",
    },
    ask: {
      asks: "never",
      why: "Das Haus geht nicht durch diese Tür (`server-relay`, 1646) und hält beim Absender nichts vor (**S2**) — es gibt keine Warteschlange, die vor einem Nachsenden fragen könnte.",
    },
    expiry: {
      ends: "nothing-waits",
      why: "Das Haus wartet beim Absender nicht (`parkAt: \"none\"`): Der Beitrag geht einmal in den Relay-Raum, der Server puffert nicht (**S2**), und was verpasst wurde, holen die Mitglieder über ihre Hochwasser-Marke. Es gibt nichts, dessen Versuchen enden könnte — und darum auch nichts, was als „nicht zugestellt\" liegen bliebe. Der Haus-Transport ist als Ganzes offen (1646); eine Frist hier zu erfinden hieße, etwas zuzusagen, was diese Zeile nicht ausführt.",
    },
    spread: {
      stops: "never",
      why: `${NO_MIRROR_SPREAD_WHY} Und diese Sorte fächert beim Absender gar nicht auf (\`server-relay\`) — es gibt kein zweites Ziel, das ein Halt auslassen könnte.`,
    },
  },

  /**
   * 4350g: a Haus file's copy into a member's own cloud (10.7 „An ein
   * Mitglied senden", `cross-owner-delivery.ts`). It was the one house kind
   * without a row. The copy travels over `/space-sync` like every house packet
   * (offer, accept, the chunks, the member's `ack`), parked at the sender in the
   * core's outbox (`aregoland_cross_owner_outbox`, at most 50 copies, 30 days).
   * Since 4350g the parked entry travels to the sender's own devices without its
   * bytes (pot `cross_owner_outbox`); a sister device rebuilds the copy from the
   * house-cloud file it names (`sourceSpaceFileId`) and seals it for the member
   * itself, so any device of the sender may deliver it.
   */
  "space-file-copy": {
    targets: {
      how: "server-relay",
      why: "One device: the member the copy is for (`recipientDeviceId`), over `/space-sync` (one sealed envelope, `noFanout`). The door's pair rooms do not carry house traffic (1646), so `deliver(\"space-file-copy\")` throws; the sending stays in `cross-owner-delivery.ts`.",
    },
    // The server wakes a target that took no frame (`wakeupTargetDevices` at `/space-sync`).
    wake: { via: "wakeup", kind: "space", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: false, resend: "flush" },
    mirror: { via: "pot", pots: ["cross_owner_outbox"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: {
      asks: "never",
      why: "The member keeps the copies it took (`aregoland_cross_owner_received`): an offer of one it holds is answered `ack` at once, which is the receipt — there is nothing to ask before.",
    },
    expiry: {
      ends: "deadline",
      afterMs: 30 * 24 * 60 * 60 * 1000,
      quietAfter: null,
      absence: { holds: "never", why: ABSENCE_NOT_HELD_WHY },
      why: "The core's outbox keeps a copy at most 30 days (`cross_owner_outbox.rs`); a copy the member never took leaves then, and so does one whose member the house removed.",
    },
    spread: { stops: "never", why: "One member device per copy, over the server relay — the sender fans nothing out, so there is no second target a stop could leave out." },
  },

  /**
   * 4351a: the own profile to a contact (`profile_share`, name, picture,
   * status, a deletion notice). It goes through no queue, and that is the
   * answer of this row, not a gap (Aras 4220cr asks the send box for every kind
   * but calls): what it carries is a STATE, not an event. Every device of mine
   * sends the current state again on every connect to a contact device
   * (`flushProfileShare`, use-p2p-handlers.ts) and to every connected contact
   * when it changes (`useProfileBroadcast`). A contact device that was off gets
   * it from whichever of my devices meets it first; a waiting copy could only
   * deliver an older state than the one that is sent anyway.
   */
  "profile-share": {
    targets: {
      how: "anchor-only",
      why: "The contact device at the other end of the line that just connected (or every connected contact device when the profile changed) — one pair room each, built by the sender (`sendProfileShare`). No sibling is resolved here: each of the contact's devices meets one of mine on its own line and gets it there.",
    },
    wake: { via: "none", why: "Nothing waits, so nothing is to be fetched: the contact's device gets the state the next time it meets any of my devices. A wake call for a picture or a status would wake a phone for no message." },
    durability: { parkAt: "none", why: "A state, not an event: the current profile is built and sent again on every connect by every device of mine. A copy kept at the sender would be older than the one the next connect sends." },
    mirror: { via: "pot", pots: ["own_profile"], timing: "live", payload: "full" },
    offline: { then: "drop", why: "A contact device that is not on the line gets nothing now and the current state at its next connect with any of my devices — the line's own catch-up, no queue." },
    ask: { asks: "never", why: "No queue resends it, so there is nothing to ask before a resend: each connect simply sends the current state." },
    expiry: { ends: "nothing-waits", why: "Nothing waits at the sender (`parkAt: \"none\"`): there is no trying that could end, and nothing that would lie as „not delivered\"." },
    spread: { stops: "never", why: "One pair room per contact device; nothing fans out that a first proof could stop." },
  },

  /**
   * 4351a: the own device list to a contact (`device_roster`, signed, with the
   * Nest card). The same answer as the profile above: a state that every
   * device of mine sends again on every connect (`flushDeviceRoster`,
   * use-p2p-handlers.ts) and to every connected contact when it changes
   * (`useDeviceRosterBroadcast`) — no queue.
   */
  "device-roster": {
    targets: {
      how: "anchor-only",
      why: "The contact device at the other end of the line that just connected (or every connected contact device when my list changed) — one pair room each, built by the sender (`sendDeviceRoster`). Each of the contact's devices meets one of mine on its own line and gets it there.",
    },
    wake: { via: "none", why: "Nothing waits: the contact's device gets the current list the next time it meets any of my devices." },
    durability: { parkAt: "none", why: "A state, not an event: the current signed list is built and sent again on every connect by every device of mine (the signature is cached per version, no touch). A copy kept at the sender would be older than the one the next connect sends." },
    mirror: { via: "pot", pots: ["account_device"], timing: "live", payload: "full" },
    offline: { then: "drop", why: "A contact device that is not on the line gets nothing now and the current list at its next connect with any of my devices — no queue." },
    ask: { asks: "never", why: "No queue resends it, so there is nothing to ask before a resend: each connect simply sends the current list." },
    expiry: { ends: "nothing-waits", why: "Nothing waits at the sender (`parkAt: \"none\"`): there is no trying that could end, and nothing that would lie as „not delivered\"." },
    spread: { stops: "never", why: "One pair room per contact device; nothing fans out that a first proof could stop." },
  },

  /**
   * 4351k: a contact request (`sendContactRequest`, contact-pairing.ts; 4.36).
   * Until 4351k it stood outside the table (card 0.57 named four columns that
   * did not fit). Measured against the code after 4351d, three of them fit the
   * table's words and the fourth needed one more column value:
   *  - `parkAt`: it was mixed (before the attempt only while the target's key
   *    was unknown, else after an answer without information). Since 4351k the
   *    job is written before every attempt (`parkBeforeSend`) — the send box
   *    rule — and travels to my devices (pot `contact_outbox`, 4351d).
   *  - `clearedBy: "ack"`: the job ends when the target answers (`sym_pairing`,
   *    signed by the target, `onPairingAnswered`), when it turns up in our pair
   *    room (`onPairPeerPresent`), or when the server reports it handed the
   *    request to the target's open line (`delivered: true`). A bare 202 never
   *    ends it. A final refusal (4xx) ends the trying, as everywhere.
   *  - `resend: "flush"`: the drain on every own connect (`flushContactOutbox`)
   *    and the timed resend; each attempt signs anew with the sending device's
   *    key (the owner signature is valid five minutes) and hands the request to
   *    the server again — the queue is still „the local queue worked off".
   *  - the wake: one per order a day (`oncePerOrderMs`, new with this row).
   */
  "contact-request": {
    targets: {
      how: "server-relay",
      why: "Before the first contact there is no pair room: the request is posted to the server (`/contact-request/<target>`), which hands it live to the target's open line and keeps nothing (**S2**). One target, the device the person asked; the target's other devices learn the new contact over its own device sync once it answered.",
    },
    wake: { via: "wakeup", kind: "contact", onRevoke: null, audience: "unreached", capPerSend: 1, oncePerOrderMs: 24 * 60 * 60 * 1000 },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: false, resend: "flush" },
    mirror: { via: "pot", pots: ["contact_outbox"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: {
      asks: "never",
      why: "The target keeps no receipt memory to ask: a request that arrives again is passed over silently when it already waits or was declined (`showContactRequest`), so a repeat costs nothing but the post.",
    },
    expiry: {
      ends: "deadline",
      afterMs: SEVEN_DAYS_MS,
      quietAfter: null,
      absence: { holds: "never", why: ABSENCE_NOT_HELD_WHY },
      why: `${SEVEN_DAYS_WHY} Stamped once when the job is first queued (\`triesUntil\`); an explicit send again starts a new round. No cap of unacknowledged runs: a software-key account re-posts at every own connect, a touch account once a day, and the server's answer is the only count there is.`,
    },
    spread: { stops: "never", why: "One target device per request, over the server — nothing fans out that a first proof could stop." },
  },

  /**
   * 4351k: a recommendation (`sendContactShare`, 4.36 „Teilen"): the same
   * queue and the same columns as the contact request, but it wakes nobody —
   * a recommendation is no message the recipient waits for.
   */
  "contact-share": {
    targets: {
      how: "server-relay",
      why: "Posted to the server (`/contact-share/<target>`), which hands it live to the target's open line and keeps nothing (**S2**). One target, a contact of mine.",
    },
    wake: { via: "none", why: "A recommendation is no message anybody waits for; it arrives at the target's next own connect while the job is tried (`flushContactOutbox`)." },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: false, resend: "flush" },
    mirror: { via: "pot", pots: ["contact_outbox"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: {
      asks: "never",
      why: "The target keeps no receipt memory to ask; a repeated recommendation of the same person replaces the one it holds.",
    },
    expiry: {
      ends: "deadline",
      afterMs: SEVEN_DAYS_MS,
      quietAfter: null,
      absence: { holds: "never", why: ABSENCE_NOT_HELD_WHY },
      why: `${SEVEN_DAYS_WHY} The same outbox as the contact request (\`aregoland_contact_outbox\`, 50 jobs): stamped when first queued, a new round with every explicit send, no run cap.`,
    },
    spread: { stops: "never", why: "One target device per recommendation, over the server." },
  },

  /**
   * 3386: a member's leave request (`space-leave-sync.ts`). Its own row, not
   * the house's: it differs in durability — the house parks nothing, the
   * leave waits at the member until the founder or an admin answered.
   */
  "space-leave": {
    targets: {
      how: "server-relay",
      why: "The leave travels like every house packet over `/space-sync` (one sealed envelope per named device: the founder and the admins of the member's own roster, each with its devices). The door's pair rooms do not carry house traffic (1646), so `deliver(\"space-leave\")` throws; the sending stays in `space-leave-sync.ts`. It carries the report mark (`report: true`, 4015ah): a member the house soft-blocked may no longer post, but may still leave — unmarked, the server refused the leave with 403 and the member stayed in every roster.",
    },
    // The server wakes a target that took no frame (`wakeupTargetDevices` at `/space-sync`).
    wake: { via: "wakeup", kind: "space", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: { parkAt: "before-send", clearedBy: "ack", sendHistory: false, resend: "flush" },
    // 3505: the signed leave itself goes to the member's other devices (pot
    // `own_house`, the small entry waits in the outbox for a device that is off);
    // each clears the house without waiting for the founder's removal notice.
    // 4350f: and the parked request travels too (pot `space_leave_pending`): any
    // device of the leaving member posts it — as itself, the signature stays the
    // signing device's — and the applier takes it from any device its roster
    // names for that member (`leave.rs` verify). The first answer ends it on
    // every own device. A request signed as a further identity stays on its device.
    mirror: { via: "pot", pots: ["own_house", "space_leave_pending"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: {
      asks: "never",
      why: "The applier keeps no receipt memory to ask; it answers every repeated request with the same `space-leave-done`, which is the receipt.",
    },
    expiry: {
      ends: "deadline",
      afterMs: SEVEN_DAYS_MS,
      quietAfter: UNACKED_SEND_CAP,
      absence: { holds: "never", why: ABSENCE_NOT_HELD_WHY },
      why: `${SEVEN_DAYS_WHY} \`/space-sync\` answers ok whether a target is online or not, so one post is no sign of a run that was taken; a run is therefore one DAY with tries, and the cap counts days, not posts.`,
    },
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Kreis-Nachricht. Der Kreis war der Beweis der Card an einem Bildschirm:
   * dieselbe Gruppe, dieselbe Sekunde, drei verschiedene Antworten auf „was
   * bekommen die anderen Geräte" — vollständig (Lebenslauf), halb (Chat), gar
   * nicht (die Bereiche). Die HALBE ist seit 1649a ganz: der Spiegel hängt am
   * Speicher-Punkt statt am `ChatScreen`, eine Kreis-Nachricht geht damit live
   * hinaus und steht im Delta wie jede 1:1-Nachricht. Die Bereiche bleiben
   * offen (1655).
   */
  "group-message": {
    targets: {
      how: "anchor-only",
      why: "Ein Paar-Raum je MITGLIED (`buildGroupContentRecipients`). Ein Mitglieds-Eintrag ist die kanonische Kennung einer PERSON, nicht eines Geräts — der Fanout adressiert Menschen, die übrigen Geräte eines Menschen versorgt dieser Mensch sich selbst über seinen eigenen Verteiler. Saubere Arbeitsteilung; sie steht und fällt damit, dass jede Sorte am Verteiler wirklich angemeldet ist. Mein eigener Eintrag fällt darum heraus, wenn er ein anderes meiner Geräte ist (3495): sonst weckte mein PC mein Handy mit „Neue Nachricht“ für meine eigene Nachricht.",
    },
    wake: { via: "wakeup", kind: "message", onRevoke: null, audience: "unreached", capPerSend: null },
    // 1758: Feld für Feld die Haltbarkeit der 1:1-Nachricht. Bis dahin stand
    // hier `after-failed-send`/`own-send-ok` — dieselbe Form, die beim Termin
    // gefahren den Verlust erzeugt hat (1641h), und am Kreis eigens nachgefahren
    // (1758a: Warteschlange 0, Sende-Historie 0, keine Quittungs-Kennung im
    // Paket, kein Weckruf, weil der Sende-Aufruf ja gelang).
    //
    // WAS DIE QUITTUNG IST: dieselbe wie beim 1:1-Text — der Empfänger echot die
    // `msgId` über `msg_ack`, seit 1758 auch im `group_msg`-Zweig. Die Kennung
    // aus der Zeile (`_ob`) bleibt darum ungenutzt; der Aufrufer gibt die
    // `msgId` als `receiptId` mit, damit die Sonde an derselben Marke misst.
    //
    // EIN EINTRAG JE MITGLIED, und das beantwortet die Frage „wann gilt er als
    // erledigt, wenn fünf quittieren können": gar nicht gemeinsam. Der Fanout
    // adressiert je Mitglied einen eigenen Paar-Raum, die Warteschlange hängt am
    // Paar-Raum — fünf Mitglieder sind fünf Einträge, und jeder wird von der
    // Quittung SEINES Mitglieds geräumt. Es gibt keinen Zähler, weil es nichts
    // zu zählen gibt.
    //
    // 1758h: WHAT CLEARS IS DECIDED PER MEMBER. A member whose app predates
    // `groupAckCapable` never echoes; cleared by a receipt, its entry would sit
    // until the cap and the text would go out once per reconnect. Its entry is
    // cleared by the door after `send()` returned `true` instead — parked
    // upfront like everyone else's, so a killed fan-out loses it nothing.
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      why: "A member on an app version before 1758 does not acknowledge circle content (`groupAckCapable` absent from its handshake). For that member the door clears the entry once the channel took the bytes; for every member that acknowledges, only the receipt clears it.",
      // KEINE Sende-Historie, und das ist gemessen und nicht vergessen (1758a):
      // der Delta-Nachlieferer der Sorte `msg` baut aus ihr ein 1:1-Paket
      // (`manager.send`) — für eine Kreis-Nachricht der falsche Umschlag, sie
      // käme beim Empfänger als loser Chat-Text an statt im Kreis-Verlauf. Eine
      // Historie ohne passenden Nachlieferer trüge nur ein, was niemand abholen
      // kann. Gegen die Doppel-Übertragung zweier gleichzeitig anlaufender
      // Nachsende-Wege steht die Paket-Drossel (`wasRecentlySent`), gegen eine
      // nie quittierende Gegenseite der Deckel der Frist-Spalte
      // (`expiry.quietAfter`) — beides wie beim 1:1-Text.
      sendHistory: false,
      resend: "flush",
    },
    mirror: { via: "pot", pots: ["chat_message"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    // 1758: fragt, seit sie eine Quittung hat. Die Spalte hängt nicht frei
    // daneben, sondern an `clearedBy: "ack"` — die Antwort auf „was hast du
    // schon?" IST die Quittung, die das Nachsenden ausgelöst hätte, und sie
    // kommt aus dem Quittungs-Gedächtnis der Gegenseite, nicht aus ihrem
    // Verlauf. Ein Mitglied erfährt damit nichts über ein anderes (**P9**): die
    // Frage läuft je Paar-Raum und antwortet nur über das, was DIESE Gegenseite
    // MIR selbst quittiert hat.
    ask: { asks: "before-resend", by: "message-ack" },
    expiry: DEADLINE_WITH_CAP,
    // 1818: Der Halt hätte hier keine Bedeutung, und das ist gemessen (Bedingung 4
    // des Deckblatts): `buildGroupRecipients` bildet je MITGLIED genau einen
    // Paar-Raum aus der kanonischen Kennung der Person — in der Ziel-Liste steht
    // kein einziges Geschwister-Gerät. Es gibt nichts zu halten; ein Halt, der
    // trotzdem griffe, liesse Mitglieder aus.
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Kreis-Datei. WAR die einzige Sorte, die auf dem eigenen Zweitgerät
   * ÜBERHAUPT KEINEN Weg hatte: der Live-Spiegel war für Gruppen abgeriegelt,
   * und Bytes reisen bewusst nie über die Warteschlange — beides zu heißt
   * keiner. Seit 1649a ist der Live-Weg offen, die Zeile steht damit auf
   * derselben wie die 1:1-Datei: die Bytes reisen live oder gar nicht.
   */
  "group-file": {
    targets: { how: "anchor-only", why: "Wie die Kreis-Nachricht: ein Paar-Raum je Mitglied, ohne meine eigenen Geräte (3495)." },
    wake: { via: "wakeup", kind: "file", onRevoke: null, audience: "unreached", capPerSend: null },
    // 1758: wie die 1:1-Datei, und aus demselben Grund `ack-if-acknowledged`
    // statt `ack` — eine Gegenseite, die Dateien nie quittiert, hielte den
    // Eintrag sonst bis zum Deckel und übertrüge das Foto acht Mal komplett.
    //
    // 1758h: until here the column read `parkAt: "before-send-if-acked"`, and
    // a member without receipts was parked only after a failed send. A fan-out
    // killed mid-way lost every such member behind the kill — measured in
    // 1846d, 16 members, 1-MB photo, kill after 6 s: queue 0, lost 12 and 11.
    // Now every member is parked upfront, and only what clears differs.
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      // Wie bei der Kreis-Nachricht: der `file`-Nachlieferer schickt ein
      // 1:1-Paket, für den Kreis der falsche Umschlag.
      sendHistory: false,
      resend: "flush",
      why: "A circle photo goes to every member separately. A member without file receipts (`msg_ack` on the chunkId) would never clear a receipt-cleared entry — the whole photo would go out again on every reconnect until the cap. For that member the door clears the entry once the channel took the bytes; parked upfront it is either way, so a fan-out killed mid-way loses nobody (1846).",
    },
    mirror: { via: "pot", pots: ["chat_message"], timing: "live", payload: "live-bytes-only" },
    offline: { then: "queue-and-wake" },
    // 1758: wie die Kreis-Nachricht — und hier wiegt die Frage am schwersten,
    // weil ein unnötiges Nachsenden das ganze Foto noch einmal überträgt.
    ask: { asks: "before-resend", by: "message-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: `${MANY_PEOPLE_SPREAD_WHY} ${NO_BYTES_SPREAD_WHY}` },
  },

  /**
   * Kreis-Lebenslauf (Meta, Mitglieder, Karten-Eintrag). Der einzige der vier
   * Kreis-Wege, der auf den eigenen Geräten vollständig ankommt — der
   * aufgeschriebene Weg.
   */
  "group-timeline": {
    targets: { how: "anchor-only", why: "Wie die Kreis-Nachricht: ein Paar-Raum je Mitglied." },
    wake: {
      via: "wakeup",
      kind: "message",
      onRevoke: null,
      audience: "unreached",
      capPerSend: null,
    },
    // 1758/1846: vorgemerkt, BEVOR das erste Mitglied etwas bekommt.
    //
    // 1758m: GERÄUMT VON DER EMPFANGS-QUITTUNG, je Ziel — und seitdem führt die
    // Tür diese Zeile selbst aus (`dispatchGroupEvent`, `App.tsx`), statt dass
    // ein Live-Fanout sie beschreibt. The member echoes the door's id (`_ob` →
    // `pkt_ack`) once its handler filed the event. A member whose app does not
    // announce `groupTimelineAckCapable` is cleared by the door after sending.
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: "A member on an app version before 1758m does not acknowledge circle timeline events (`groupTimelineAckCapable` absent from its handshake). Towards that member the door clears the entry once the channel took the bytes; towards every member that acknowledges, only the receipt clears it — a `left` that never arrived stays queued instead of vanishing.",
    },
    mirror: { via: "pot", pots: ["group"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    // 1758m: fragt, seit die Zeile eine Quittung hat — unter der Kennung der Tür.
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * Kreis-Bereich: Stundenplan, Kosten, Pinnwand, Abstimmung, Bringliste,
   * Budget. SECHS Bereiche, und keiner davon hat einen Weg zum eigenen
   * Zweitgerät — nicht über den Fanout (meine Geschwister-Geräte sind nicht in
   * der Menge) und nicht über den Verteiler (keine Anmeldung). Hier NICHT
   * repariert, eigenes Deckblatt (1655).
   */
  "group-area": {
    targets: { how: "person-devices" },
    // 3313: `moment` („Neues im Kreis", tap → Kreis): the areas are shown in
    // the group window. As `family` they read „Neue Familien-Meldung" and the
    // tap opened „Familie & Kinder", where none of them stands.
    wake: {
      via: "wakeup",
      kind: "moment",
      onRevoke: null,
      audience: "unreached",
      capPerSend: null,
    },
    // 1758/1846: vorgemerkt, BEVOR das erste Mitglied etwas bekommt.
    //
    // 1758l: GERÄUMT VON DER EMPFANGS-QUITTUNG, je Ziel. The member echoes the
    // door's id (`_ob` → `pkt_ack`) once its handler filed the packet; the queue
    // carries the id, a counter and a deadline per entry (`circle-receipts.ts`).
    // A member on an app before 1758l does not announce `groupAreaAckCapable` —
    // towards it the door clears after sending, as before.
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: "A member on an app version before 1758l does not acknowledge circle areas and moments (`groupAreaAckCapable` absent from its handshake). Towards that member the door clears the entry once the channel took the bytes; towards every member that acknowledges, only the receipt clears it.",
    },
    mirror: {
      via: "none",
      why: "Der SCHALTER reist (Topf `group_areas` — welche Bereiche die Gruppe eingeschaltet hat), der INHALT nicht: die sechs Bereichs-Module melden sich nirgends am Verteiler an. Auf dem zweiten Gerät steht der Bereich also da und ist leer — die unangenehmste Gestalt der Lücke, denn ein leerer Bereich sieht aus wie „da war halt noch nichts“. Defekt, 1655.",
    },
    offline: { then: "queue-and-wake" },
    // 1758l: fragt, seit die Zeile eine Quittung hat — unter der Kennung der Tür.
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: `${MANY_PEOPLE_SPREAD_WHY} ${NO_MIRROR_SPREAD_WHY}` },
  },

  /**
   * Kreis-Moment. Steht getrennt von den übrigen Bereichen, weil er sich in
   * zwei Spalten von ihnen unterscheidet: eigene Weck-Sorte (`moment`, mit
   * stillem Rückzug) und als EINZIGER Bereich am Verteiler angemeldet. In Card
   * 0.56 stehen beide in einer Zeile, die dort für den Spiegel zwei Antworten
   * geben muss — hier kann sie das nicht, und das ist der Gewinn.
   */
  "group-moment": {
    targets: { how: "person-devices" },
    wake: {
      via: "wakeup",
      kind: "moment",
      onRevoke: "revoke",
      audience: "unreached",
      capPerSend: null,
    },
    // 1758/1846: vorgemerkt, BEVOR das erste Mitglied etwas bekommt.
    //
    // 1758l: GERÄUMT VON DER EMPFANGS-QUITTUNG, je Ziel. The member echoes the
    // door's id (`_ob` → `pkt_ack`) once its handler filed the packet; the queue
    // carries the id, a counter and a deadline per entry (`circle-receipts.ts`).
    // A member on an app before 1758l does not announce `groupAreaAckCapable` —
    // towards it the door clears after sending, as before.
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: "A member on an app version before 1758l does not acknowledge circle areas and moments (`groupAreaAckCapable` absent from its handshake). Towards that member the door clears the entry once the channel took the bytes; towards every member that acknowledges, only the receipt clears it.",
    },
    mirror: { via: "pot", pots: ["moment"], timing: "live", payload: "live-bytes-only" },
    offline: { then: "queue-and-wake" },
    // 1758l: fragt, seit die Zeile eine Quittung hat — unter der Kennung der Tür.
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: `${MANY_PEOPLE_SPREAD_WHY} ${NO_BYTES_SPREAD_WHY}` },
  },

  /**
   * 4348d: the area switch of a group (11.17, `group-areas.ts`) — which areas
   * the owner switched on, as one record per group (last writer wins over
   * `updatedAt`). Until 4348 it was sent without a row and without a receipt;
   * its queue now lies in the travelling pot like the areas' (`circle-pot.ts`).
   */
  "group-area-switch": {
    targets: { how: "person-devices" },
    // The areas are shown in the group window — the same wake as an area.
    wake: { via: "wakeup", kind: "moment", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: "An app version before 4348d does not acknowledge the area switch (`groupAreaSwitchAckCapable` absent from its handshake). Towards it the door clears the entry once the channel took the bytes; towards every member that acknowledges, only the receipt clears it — a switch that never arrived stays queued.",
    },
    mirror: { via: "pot", pots: ["group_areas"], timing: "live", payload: "full" },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: MANY_PEOPLE_SPREAD_WHY },
  },

  /**
   * 4349: the corrected text of a 1:1 message (`msg_edit`, `chat-signals.ts`).
   * Until 4349 it waited on the device that wrote it, in a queue of its own
   * without a receipt (`edit-pending.ts`), and went to the one device the chat
   * was open with. Now it is an order of the travelling pot (family `chat`):
   * it goes to every device the message went to (`anchor-fanout`, as the
   * message), every own device may deliver it, and the recipient's Nest takes
   * it while the recipient's devices are off.
   */
  "message-edit": {
    targets: { how: "anchor-fanout" },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: CHAT_SIGNAL_ACK_WHY,
    },
    mirror: { via: "none", why: CHAT_SIGNAL_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: CHAT_SIGNAL_SPREAD_WHY },
  },

  /**
   * 4349: „delete" of one 1:1 message for both (`msg_delete`). Until 4349 it
   * had no queue at all — sent while the other side was off, it was gone and
   * the other side kept the message (2150 item 2). Now it waits in the pot
   * like the correction.
   */
  "message-delete": {
    targets: { how: "anchor-fanout" },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: CHAT_SIGNAL_ACK_WHY,
    },
    mirror: { via: "none", why: CHAT_SIGNAL_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: CHAT_SIGNAL_SPREAD_WHY },
  },

  /**
   * 4349: „delete for both" of a whole 1:1 chat (`chat_clear`). Until 4349 a
   * mark per pair room in the core's chat list (`aregoland_pend_clear_<room>`),
   * sent once on the next connect and gone with the send success.
   */
  "chat-clear": {
    targets: { how: "anchor-fanout" },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: CHAT_SIGNAL_ACK_WHY,
    },
    mirror: { via: "none", why: CHAT_SIGNAL_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: CHAT_SIGNAL_SPREAD_WHY },
  },

  /**
   * 4349b: „Verlauf zurückholen" — the ask of a device whose 1:1 chat is empty
   * (`history_restore_request`, `history-restore.ts`). Until 4349b it waited on
   * the asking device in a key of its own and went once; now it is an order of
   * the travelling pot (family `chat`, queue `restore-ask`): any own device may
   * deliver it — it still names the ASKING device (`fromDeviceId`), and the
   * answer goes there — and without a line it goes to the contact's Nest.
   */
  "history-restore-ask": {
    targets: { how: "anchor-only", why: RESTORE_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: RESTORE_ACK_WHY,
    },
    mirror: { via: "none", why: RESTORE_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * 4349b: the contact's „Ja" to that ask — the shared history, in packets
   * (`history_restore_chunk`), to the ONE device that asked. The order carries
   * no messages: whichever own device delivers it builds the packets from ITS
   * OWN copy of the chat (`buildRestorePackets`) — up to 200 messages would
   * otherwise travel through the synced pot to every own device, and the chat
   * mirror already gives each of them the same conversation; only today's
   * state goes, what was deleted stays deleted.
   */
  "history-restore-grant": {
    targets: { how: "anchor-only", why: RESTORE_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: RESTORE_ACK_WHY,
    },
    mirror: { via: "none", why: RESTORE_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * 4349c: the shared appointments back to a device that asked for its history
   * (`calendar_resync_offer`, `calendar-resync.ts`) — answered without a
   * question of its own (only what was shared with the asker already). Until
   * 4349c an order of the core's on the giving device
   * (`aregoland_calendar_resync_grant_<room>`); now an order of the travelling
   * pot (family `chat`, queue `resync`) towards the ASKING device. It carries no
   * appointments: whichever own device delivers it builds the packets from its
   * own calendar (`buildCalendarResync` — the core takes every appointment
   * whose organizer belongs to my account, the synced pots give each own device
   * the same ones).
   */
  "calendar-resync": {
    targets: { how: "anchor-only", why: RESTORE_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: "An app version before 4349c does not acknowledge the shared appointments (`calendarResyncAckCapable` absent from its handshake). Towards it the door clears the entry once the channel took all packets, as before; towards a device that acknowledges, only its receipt does — it comes with the last packet, once the device took it in.",
    },
    mirror: { via: "none", why: RESTORE_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * 4350a: a Haus booking (6.12, `booking_relay`, `booking-sync.ts`) — a
   * member's action towards the moderator and the moderator's view towards a
   * member. Until 4350a it waited on the device that wrote it
   * (`aregoland_booking_pending_<room>`, no deadline, no receipt) and went
   * nowhere while that device was off; now it is an order of the travelling
   * pot (family `house`, queue `booking`): any own device may deliver it (the
   * message still names the member or moderator it speaks for, and the
   * receiver binds that one to the line's account), and without a line it goes
   * to the recipient's Nest. The wake stays the Haus's (`space`, 873h/G5).
   */
  booking: {
    targets: { how: "anchor-only", why: HOUSE_RELAY_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "space", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: HOUSE_RELAY_ACK_WHY,
    },
    mirror: { via: "none", why: HOUSE_RELAY_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * 4350e: a child's family round (11.15, `family_round`, `family-round.ts`) —
   * the list of its guardians. Until 4350e it waited on the device that wrote
   * it (`aregoland_family_round_pending_<room>`, the core's key — one round per
   * child, the newest kept, at most ten per line); now an order of the
   * travelling pot (family `house`, queue `family-round`, the same rules): any
   * own device may deliver it — in the name of the delivering device, which the
   * receiver binds to the child's account — and without a line it goes to the
   * recipient's Nest. The wake is the family's (`family`); a silent round (the
   * reconcile at app start) wakes nobody.
   */
  "family-round": {
    targets: { how: "anchor-only", why: FAMILY_ROUND_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "family", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: FAMILY_ROUND_ACK_WHY,
    },
    mirror: { via: "none", why: FAMILY_ROUND_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * 4350d: a child's pocket money (11.14, `pocket_money_config` / `_entry` /
   * `_request`, `pocket-money.ts`). Until 4350d it waited on the device that
   * wrote it (`aregoland_pocket_money_pending_<room>`, the core's key — one
   * item per slot, a setting per child, a booking or a wish per id — no
   * deadline, no receipt); now an order of the travelling pot (family `house`,
   * queue `pocket-money`, the same slot rules): any own device may deliver it —
   * it goes out in the name of the device that sends it, which the receiver
   * binds to the guardian's or child's account (`pocketMoneySenderRole`) — and
   * without a line it goes to the recipient's Nest. The wake is the circle's
   * (`moment`, 3313); a silent setting (the carried balance lifted) wakes nobody.
   */
  "pocket-money": {
    targets: { how: "anchor-only", why: POCKET_MONEY_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "moment", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: POCKET_MONEY_ACK_WHY,
    },
    mirror: { via: "none", why: POCKET_MONEY_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * 4350c: the household's shopping list (5.62, `shopping_list_post`,
   * `shopping-list.ts`) — the whole list to every device of the household.
   * Until 4350c the newest version waited on the device that wrote it
   * (`aregoland_shopping_pending_<room>`, the core's key, no deadline, no
   * receipt); now it is an order of the travelling pot (family `house`, queue
   * `shopping`, one per line): any own device may deliver it — it still names
   * its author (`senderDeviceId`), and the receiver binds the author to the
   * line's account — and without a line it goes to the recipient's Nest. The
   * wake is the list's (`list`); a silent send (the meal plan's reconcile at
   * midnight or start) wakes nobody, as before.
   */
  "shopping-list": {
    targets: { how: "anchor-only", why: SHOPPING_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "list", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: SHOPPING_ACK_WHY,
    },
    mirror: { via: "none", why: SHOPPING_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * 4350b: a Haus room task (`room_task_upsert`, `room_task_comment`,
   * `room-task-pending.ts`) to the room's members. Until 4350b it waited on the
   * device that wrote it (`aregoland_room_tasks_pending_<room>`, the core's
   * queue, no deadline, no receipt); now it is an order of the travelling pot
   * (family `house`, queue `room-task`): any own device may deliver it, and
   * without a line it goes to the recipient's Nest. The receiver's rules judge
   * the line's device as a member device of the house (`room_pending.rs`), so a
   * sister device of the author stands where the author stood.
   */
  "room-task": {
    targets: { how: "anchor-only", why: ROOM_TASK_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "task", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: ROOM_TASK_ACK_WHY,
    },
    mirror: { via: "none", why: ROOM_TASK_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * 4350b: the removal of a Haus room task (`room_task_remove`). The same way
   * as `room-task`, in the same queue (a parked removal takes the task's queued
   * changes and comments along); it wakes silently — the recipient only
   * catches up on the removal, „Neue Aufgabe" would be the wrong notice.
   */
  "room-task-revoke": {
    targets: { how: "anchor-only", why: ROOM_TASK_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "revoke", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: ROOM_TASK_ACK_WHY,
    },
    mirror: { via: "none", why: ROOM_TASK_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * 4350a: a Haus absence (6.11, `absence_relay`, `absence-sync.ts`) — a
   * member's report or withdrawal towards the founder's devices and the
   * founder's list towards a member. The same way as the booking: until 4350a
   * `aregoland_absence_pending_<room>` on the writing device, now family
   * `house`, queue `absence`.
   */
  absence: {
    targets: { how: "anchor-only", why: HOUSE_RELAY_ANCHOR_WHY },
    wake: { via: "wakeup", kind: "space", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: HOUSE_RELAY_ACK_WHY,
    },
    mirror: { via: "none", why: HOUSE_RELAY_MIRROR_WHY },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: NO_MIRROR_SPREAD_WHY },
  },

  /**
   * „Mahlzeiten teilen" (0.1.106, `meal-suggestions.ts`): my meals with their
   * times, to the devices of the contacts and group members I picked, as a
   * suggestion for their Alltag. Sent like a circle area — a pair room per
   * device, parked before sending, cleared by the receipt (`pkt_ack` on `_ob`)
   * where the peer announces `mealSuggestionCapable`.
   */
  "meal-suggestion": {
    targets: { how: "person-devices" },
    // Tap → Alltag, where the card stands.
    wake: { via: "wakeup", kind: "calendar", onRevoke: null, audience: "unreached", capPerSend: null },
    durability: {
      parkAt: "before-send",
      clearedBy: "ack-if-acknowledged",
      sendHistory: false,
      resend: "flush",
      why: "An app version before 0.1.106's „Mahlzeiten teilen\" does not know the package and does not announce `mealSuggestionCapable`. Towards it the door clears the entry once the channel took the bytes — it would never acknowledge; it shows nothing either way.",
    },
    mirror: { via: "none", why: "The sender keeps nothing of a suggestion but the outbox entry — there is no own state for my other devices to follow. The receiver's suggestions and decisions travel among the receiver's devices (pot `meal_suggestion`)." },
    offline: { then: "queue-and-wake" },
    ask: { asks: "before-resend", by: "door-ack" },
    expiry: DEADLINE_WITH_CAP,
    spread: { stops: "never", why: `${MANY_PEOPLE_SPREAD_WHY} ${NO_MIRROR_SPREAD_WHY}` },
  },
};

/* ────────────────────────────────────────────────────────────────────────────
 * Die Frist lesen — die einzige Stelle, an der jemand fragt „wie lange noch?"
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * AUS EINER GESPEICHERTEN ZEILE EINE BENUTZBARE MACHEN — der einzige Weg dorthin
 * (1817ao).
 *
 * **Der Anlass.** Ein Auftrag im reisenden Topf traegt seine Zeile als abgelegten
 * Text. Er kann von einem eigenen Geraet mit NEUERER Fassung kommen, und dann
 * steht dort eine Zeile, die es in DIESER Tabelle nicht gibt. Gemessen (1817an)
 * war das nicht nur wirkungslos, sondern giftig: `DELIVERY_RULES[unbekannt]`
 * wirft, und weil die Fristen-Schleife ueber ALLE Auftraege eines Ziels laeuft,
 * hielt ein einziger solcher Eintrag die Zustellungen an dieses Ziel in ALLEN
 * Warteschlangen an. Beim Ausrollen sind Handy und Rechner immer verschieden alt.
 *
 * **Die Regel, entschieden in 1817ao:** was wir nicht lesen koennen, bewahren wir
 * und handeln nicht danach. Nicht abweisen (**S15** — morgen hat dieses Geraet
 * die neue Fassung), nicht danach handeln (**P16**), und vor allem: es darf
 * nichts anderes anhalten. Ein Eintrag, den wir nicht verstehen, muss STUMM
 * sein, nicht giftig.
 *
 * **Warum das hier steht und nicht als zweite Null-Pruefung an den Fundstellen.**
 * Es waren zwei, und die dritte kaeme beim naechsten Umzug. Hier ist es eine
 * Stelle, und sie ist der einzige Weg: eine abgelegte Zeile ist ein `string`,
 * und aus einem `string` wird kein {@link DeliveryKind} — der Uebersetzer laesst
 * es nicht zu (**S12**). Wer die Regel nicht bekommt, bekommt `null` und
 * behandelt es wie „keine Zeile“.
 *
 * Und der Satz, der zum dritten Mal in diesem Deckblatt derselbe ist: **eine
 * Zeile von einem anderen Geraet ist eine Behauptung, bis sie in unserer eigenen
 * Tabelle steht** (**S17**) — erst die Vorstell-Kennung, dann die Quittung,
 * jetzt die Zeile.
 */
export function knownKind(kind: string | null | undefined): DeliveryKind | null {
  return typeof kind === "string" && Object.prototype.hasOwnProperty.call(DELIVERY_RULES, kind)
    ? (kind as DeliveryKind)
    : null;
}

/**
 * DIE ZEILE EINER GESPEICHERTEN SORTE, WENN SIE REISEN DARF — sonst `null`
 * (1817aw, Regel 1).
 *
 * **Der Anlass: die Regel stand in der Card und nirgends im Code.** Gemessen
 * (1817au) sagte das Tor `true` fuer `group-area`, `group-moment` und
 * `group-timeline`. Was sie bis dahin zurueckhielt, war der ausgebliebene Umzug
 * ihrer Warteschlangen — nicht die Regel. Wer spaeter eine davon in den Topf
 * zieht, haette das Reisen geschenkt bekommen, samt dem Schaden: der Eintrag
 * verschwaende, sobald die Leitung die Bytes nahm, und ueber die Loesch-Notiz
 * kontoweit — das Konto vergisst die Sache auf allen Geraeten, obwohl niemand
 * sie bekommen hat. Ein Satz in einer Card ist kein Riegel.
 *
 * **Gelesen wird die HALTBARKEITS-SPALTE, nicht eine Liste von Sorten.** Eine
 * Liste waere ab der naechsten neuen Zeile falsch; die Spalte ist es nie, denn
 * sie ist die Quelle. Wer auf den eigenen Sende-Erfolg raeumt, reist nicht —
 * und wer gar nicht wartet (`parkAt: "none"`), hat nichts, was reisen koennte.
 *
 * **Was der Uebersetzer hier NICHT kann**, und das steht dabei, statt es zu
 * verschweigen: {@link DELIVERY_RULES} ist als `Record<DeliveryKind, DeliveryRule>`
 * typisiert, die Literale sind also weg — aus der Tabelle laesst sich keine
 * Teilmenge „die reisen duerfen“ ableiten. Und eine gebrandete Sorte braeuchte
 * einen Verbraucher, der sie weiterreicht; hier endet die Frage in einem `true`
 * oder `false` an genau einer Stelle. Also eine Pruefung — aber EINE, an der
 * Quelle, und die einzige.
 *
 * **Per target, not per kind, since 1758h.** A kind on `ack-if-acknowledged`
 * waits for a receipt from one target and clears on its own send success for
 * another. Which of the two an entry is, is the TARGET's answer, so the gate
 * asks for it: `acknowledges` says whether the order's target acknowledges this
 * kind, as the device about to deliver knows it from its own line. Without an
 * answer the entry counts as not acknowledged and does not travel — the
 * cautious side (**S10**): a wrong no leaves the entry with its creator, which
 * is today; a wrong yes lets a sister device make a half-success final on every
 * device of the account.
 */
export function travellingKind(
  kind: string | null | undefined,
  acknowledges: boolean = false,
): DeliveryKind | null {
  const k = knownKind(kind);
  if (k === null) return null;
  // `null` (the kind does not wait) and `own-send-ok` both stay: the first has
  // nothing that could travel, the second must not.
  return clearedByFor(k, acknowledges) === "ack" ? k : null;
}

/**
 * Bis wann wird eine JETZT vorgemerkte Sendung dieser Sorte versucht?
 *
 * `null`: die Sorte wartet gar nicht — dann gibt es auch keinen Eintrag, der
 * eine Frist tragen könnte.
 *
 * Jede Warteschlange schreibt diesen Wert beim Vormerken in ihren Eintrag
 * (`triesUntil`) und rechnet ihn nie neu aus. Eine Frist, die bei jedem Lesen
 * neu vom Jetzt aus gerechnet würde, liefe nie ab.
 */
export function triesUntilFor(kind: DeliveryKind, from: number = Date.now()): number | null {
  const expiry = DELIVERY_RULES[kind].expiry;
  return expiry.ends === "deadline" ? from + expiry.afterMs : null;
}

/**
 * The deadline this entry really has — its stamped clock, held by the
 * recipient's absence where its row says so (column `expiry.absence`, 1827).
 *
 * `target` is the device the entry waits for; the absence is looked up for the
 * person behind it. `attempts` are the entry's runs without a receipt: at the
 * cap nothing is held — the other side is there and silent. A stamp of „now"
 * written by a No cannot be held either: the No takes the absence away first.
 */
export function heldTriesUntil(
  kind: DeliveryKind | null,
  target: string | null | undefined,
  triesUntil: number | null | undefined,
  attempts: number = 0,
): number | null | undefined {
  if (kind === null || !target || typeof triesUntil !== "number" || !Number.isFinite(triesUntil)) return triesUntil;
  const expiry = DELIVERY_RULES[kind].expiry;
  if (expiry.ends !== "deadline" || expiry.absence.holds !== "while-absent") return triesUntil;
  if (expiry.quietAfter !== null && attempts >= expiry.quietAfter) return triesUntil;
  return absenceHoldUntil(absencesOfPerson(target), triesUntil) ?? triesUntil;
}

/** {@link tryingEnded} on the held deadline — the question every 1:1 queue asks before it sends. */
export function tryingEndedFor(
  kind: DeliveryKind | null,
  target: string | null | undefined,
  triesUntil: number | null | undefined,
  attempts: number = 0,
  now: number = Date.now(),
): boolean {
  return tryingEnded(heldTriesUntil(kind, target, triesUntil, attempts), now);
}

/**
 * Nach wie vielen erfolgreichen, unquittierten Durchläufen ist bei dieser Sorte
 * Schluss? `null`: kein Deckel (die Zeile sagt in ihrem `why`, warum).
 */
export function quietAfterFor(kind: DeliveryKind): number | null {
  const expiry = DELIVERY_RULES[kind].expiry;
  return expiry.ends === "deadline" ? expiry.quietAfter : null;
}

/**
 * Ist das Versuchen für diesen Eintrag vorbei?
 *
 * Die Frage stellt sich VOR jedem Sende-Versuch und für die Anzeige beim
 * Absender — und beide bekommen dieselbe Antwort aus demselben Feld. Ein
 * Eintrag, dessen Versuchen vorbei ist, bleibt liegen: er steht beim Absender
 * als „nicht zugestellt" und kann erneut gesendet werden (**P16**).
 *
 * `undefined`/`null` heißt „noch keine Frist gesetzt" und damit NICHT vorbei —
 * das ist der Bestands-Eintrag aus der Zeit vor der Spalte. Er bekommt seine
 * Frist beim nächsten Durchgang seiner Warteschlange (**S15**).
 */
export function tryingEnded(triesUntil: number | null | undefined, now: number = Date.now()): boolean {
  return typeof triesUntil === "number" && Number.isFinite(triesUntil) && now >= triesUntil;
}

/**
 * Die LÄNGSTE Frist der ganzen Tabelle.
 *
 * Für die Stellen, die nicht je Sorte rechnen können, weil sie die Sorte gar
 * nicht führen — die Sende-Historie der 1:1-Leitung ist die eine
 * (`contact-delivery.ts`): sie kennt Paket-Arten (`msg`, `task_invite`), nicht
 * Zeilen. Sie hält damit im Zweifel etwas zu lange statt zu kurz, und das ist
 * die richtige Richtung: zu kurz hieße, etwas nicht mehr nachzuliefern, das
 * seine Frist noch hat.
 *
 * Gerechnet statt hingeschrieben — wer eine Zeile ändert, ändert diese Zahl mit.
 *
 * 4351a: only over the rows that travel over a pair line. A `server-relay`
 * row never stands in a pair room's send history, so its deadline is not
 * this history's — the Haus file to a member (`space-file-copy`, 30 days, its
 * core outbox's own end) had raised the 1:1 catch-up window from seven days
 * to thirty since 4350g.
 */
export function longestDeadlineMs(): number {
  let max = 0;
  for (const rule of Object.values(DELIVERY_RULES)) {
    if (rule.targets.how === "server-relay") continue;
    if (rule.expiry.ends === "deadline" && rule.expiry.afterMs > max) max = rule.expiry.afterMs;
  }
  return max;
}

/**
 * Die Frist eines Eintrags, der noch keine trägt — der Bestands-Fall.
 *
 * Gibt `null` zurück, wenn schon eine dasteht (dann ist nichts zu tun) oder
 * wenn die Sorte gar nicht wartet. Die Warteschlange schreibt das Ergebnis in
 * ihren Eintrag; gerechnet wird ab JETZT, weil es für einen Bestands-Eintrag
 * keinen ehrlicheren Anfang gibt.
 */
export function missingTriesUntil(
  kind: DeliveryKind,
  triesUntil: number | null | undefined,
  now: number = Date.now(),
): number | null {
  if (typeof triesUntil === "number" && Number.isFinite(triesUntil)) return null;
  return triesUntilFor(kind, now);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Die Tür
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Ein einzelnes Ziel-Gerät samt dem Paar-Raum dorthin — die ANTWORT auf „wer
 * bekommt das", ohne Erlaubnis zu senden. Wer senden will, braucht ein
 * {@link DeliveryTarget}, und das gibt es nur aus {@link deliver} oder
 * {@link openDirectFanout}.
 */
export interface DeliveryTargetInfo {
  /** Kennung des Ziel-Geräts. */
  deviceId: string;
  /**
   * Der Paar-Raum `sort([meinGerät, Ziel-Gerät])` — eine Aushandlung je Raum.
   *
   * Nur zum Lesen — Verbinden, Vormerken, Anzeigen. Gesendet wird mit
   * {@link DeliveryTarget.room}; ein Raum-String öffnet keinen Sende-Weg.
   */
  roomId: string;
  /** Hauptgerät-Marker der Gegenseite. Reine Beschriftung, entscheidet kein Ziel. */
  isMain: boolean;
  /**
   * Der ANKER — die Kennung, an die der Nutzer sich gerichtet hat. Sie ist keine
   * Behauptung und fällt nie weg (**P16**).
   */
  isAnchor: boolean;
}

/**
 * Ein Ziel MIT AUSWEIS ({@link SendRoom}) — damit sendet man.
 *
 * ES GIBT IHN NUR AUS ZWEI QUELLEN, und beide melden der Sonde: {@link deliver}
 * (und zieht ihn am Ende der Zustellung wieder ein) und {@link openDirectFanout}
 * für die Live-Sorte, die die Tür nicht selbst fährt (das Klingeln). Die reine Frage
 * {@link deliveryTargetsFor} gibt keinen heraus: Ein frisch aufgelöstes Ziel war
 * bis 1825y der kürzeste Weg, an der Nachsende-Tür vorbei und ohne jede
 * Behauptung zu senden — ohne Meldung und ohne dass ein Prüflauf es sah (Befund
 * des Prüfers, 1825y). Wer einen Ausweis bekommt, steht seitdem in der Karte.
 */
export interface DeliveryTarget extends DeliveryTargetInfo {
  room: SendRoom;
}

/** Was der Aufrufer über SEINE Sendung sagt — nie, wie sie zugestellt wird. */
export interface DeliveryRequest {
  /** Das eigene Gerät. Es wird nie zum Ziel — man schickt sich nichts selbst. */
  fromDeviceId: string;
  /**
   * An WEN sich der Nutzer gerichtet hat. Je nach Sorte: die eine Kennung des
   * Kontakts, die eingebackenen Kennungen des Termins, die Mitglieder des
   * Kreises. Was daraus wird, sagt die Sorte — nicht der Aufrufer.
   */
  anchors: string[];
  /**
   * Ein Rückzug/eine Absage statt einer neuen Sache. Wählt die stille
   * Weck-Sorte, wenn die Zeile eine hat.
   */
  revoke?: boolean;
  /**
   * Die Kennung, auf die die Gegenseite quittiert — NUR wenn sie nicht die der
   * Tür ist. Text und Datei quittieren auf ihre msgId (`msg_ack`), nicht auf die
   * Quittungs-Kennung, die die Tür an `park`/`send` reicht; alle anderen Sorten
   * mit Quittung benutzen die der Tür, und dann bleibt das hier leer.
   *
   * Gelesen wird es allein von der Zustell-Sonde (`delivery-diag.ts`), um die
   * Zeit bis zur Quittung zu messen — an der Zustellung selbst ändert es nichts.
   * Fehlt es, wo es nötig wäre, meldet die Sonde „noch keine Quittung" statt
   * einer falschen Zeit: ein fehlendes Ja, nie ein falsches.
   */
  receiptId?: string;
}

/** In welcher Phase die Buchhaltung angestoßen wird. */
export type DeliveryPhase =
  /** Vorgemerkt, noch nicht raus — der Eintrag in der Sende-Historie. */
  | "queued"
  /** Der Kanal hat die Bytes genommen — die Bremse gegen doppeltes Senden. */
  | "sent";

/** Wie ein einzelnes Ziel geweckt werden soll. Die Tür rechnet es aus der Zeile aus. */
export type WakeInstruction =
  | { via: "wakeup"; kind: WakeupKind }
  | { via: "call-push" }
  | { via: "call-push+wakeup"; kind: WakeupKind };

/**
 * Die feature-eigenen Griffe: BYTES und Speicher, sonst nichts.
 *
 * Was hier NICHT steht, ist die Politik — wann vorgemerkt wird, wer geweckt
 * wird, ob gespiegelt wird. Das entscheidet die Zeile in {@link DELIVERY_RULES}.
 * Ein Aufrufer, der die Reihenfolge selbst in die Hand nimmt, hat die Tür
 * umgangen, auch wenn er sie ruft.
 */
export interface DeliveryWire {
  /**
   * Die Bytes an EIN Ziel geben.
   *
   * `true` heißt NUR: der Datenkanal hat sie angenommen. Es heißt nicht, dass
   * die Gegenseite sie hat — genau diese Verwechslung war der Termin-Defekt
   * (1645a).
   *
   * `ack` ist die Kennung, die ins Paket gehört (`_ob`) — sie kommt aus der
   * ZEILE und nicht vom Aufrufer: `string`, wenn die Zeile ihren Eintrag über
   * die Empfangs-Quittung räumt, sonst `null`. `park` bekommt für dasselbe Ziel
   * dieselbe; das ist der Punkt, denn nur so kann der Eintrag in der
   * Warteschlange zu der Quittung passen, die zurückkommt.
   */
  send(target: DeliveryTarget, ack: AckId): Promise<boolean>;
  /**
   * Was vor dem Senden je Ziel sichergestellt sein muss — idempotent, ohne
   * Rückgabe.
   *
   * Zwei gemessene Anlässe: die Leitung anstoßen (lazy mesh), und einen
   * ÜBERHOLTEN Warteschlangen-Eintrag räumen, den diese Sendung ersetzt (die
   * Rückzüge tun das, damit die Einladung sie nicht überholt). Beides läuft vor
   * dem Vormerken desselben Ziels — und damit seit 1758 im ersten Durchgang,
   * also für ALLE Ziele, bevor das erste etwas bekommt.
   */
  ensure?(target: DeliveryTarget): void;
  /**
   * Die Sendung für dieses Ziel dauerhaft vormerken (Outbox).
   *
   * `ack` ist dieselbe Kennung, die auch `send` für dieses Ziel bekommt (oder
   * `null`, wenn die Zeile keine Quittung erwartet) — sie gehört in den
   * Warteschlangen-Eintrag, sonst findet die zurückkommende Quittung ihn nicht.
   *
   * `false` heißt ausdrücklich „hier wurde NICHTS vorgemerkt" und steht dann so
   * im Ergebnis. Ein Aufrufer, der aus eigenem Grund nicht vormerken kann (die
   * Bytes liegen nirgends, die Gegenseite quittiert nicht), sagt es damit,
   * statt ein stilles Ja zu hinterlassen (**P16**). Alles andere — auch
   * `undefined` — gilt als vorgemerkt.
   */
  park?(target: DeliveryTarget, ack: AckId): void | boolean | Promise<void | boolean>;
  /**
   * Den vorgemerkten Eintrag dieses Ziels wieder wegnehmen — die Gegenseite von
   * {@link park}.
   *
   * ZWEI ANLÄSSE, und sie schliessen sich nicht aus:
   *
   *  - `clearedBy: "own-send-ok"` — für ein Ziel, das vorgemerkt war und dessen
   *    `send()` dann `true` gab. Eine Sorte, deren Eintrag die Empfangs-Quittung
   *    räumt, bekommt ihn aus DIESEM Anlass nie: dort wäre „gesendet" genau der
   *    Halb-Erfolg, den die Warteschlange abfangen soll (**P16**).
   *  - `spread: "at-first-filed"` (1818) — für ein zurückgehaltenes
   *    Geschwister-Gerät, nachdem der Anker BELEGT hat. Hier ist es kein
   *    Halb-Erfolg, sondern das Gegenteil: der Eintrag fällt weg, WEIL ein
   *    anderes Gerät desselben Menschen die Sache hat und sie weitergibt.
   *
   * PFLICHT für jede `own-send-ok`-Sorte mit `park`, auch wenn der Übersetzer
   * das nicht erzwingen kann: wer ihn weglässt, tauscht den stillen Verlust
   * gegen eine Warteschlange, die nie leer wird. Beide Richtungen maß ein
   * Smoke, den der Schnitt 2870a69d gelöscht hat. Since 1758h the same holds for every
   * `ack-if-acknowledged` kind: its entry for a target without receipts is an
   * `own-send-ok` entry.
   */
  unpark?(target: DeliveryTarget, ack: AckId): void | Promise<void>;
  /**
   * Quittiert dieses Ziel diese Sorte überhaupt? Nur für
   * `clearedBy: "ack-if-acknowledged"` — the answer decides what clears the
   * target's entry: its receipt, or the door after `send()` returned `true`.
   * Parked upfront is either way (1758h). Fehlt sie, gilt „quittiert nicht":
   * der vorsichtige Fall ist der, der nichts mehrfach überträgt.
   */
  acknowledges?(target: DeliveryTarget): boolean;
  /**
   * Auf den BELEG dieses Ziels warten — nur für `spread: "at-first-filed"`
   * (1818).
   *
   * `true` heisst: die Gegenseite hat die Sache ABGELEGT (1844) und gibt sie von
   * dort an ihre eigenen weiteren Geräte weiter. Nur dann darf die Tür die
   * übrigen Geräte DESSELBEN Menschen fallen lassen.
   *
   * `false` ist der Sammel-Ausgang und braucht keine Unterscheidung: keine
   * Quittung binnen der Frist, eine ältere Gegenseite, eine Quittung ohne die
   * Aussage, ein gedrückter Spiegel-Topf drüben. Die Tür fächert dann
   * nachträglich auf — genau so, wie sie es ohne diese Spalte getan hätte
   * (**S10**).
   *
   * Fehlt der Griff, hält die Tür gar nichts zurück: die Zeile sagt, was
   * passieren SOLL, der Aufrufer liefert das Werkzeug dafür. Dass nichts
   * gehalten wurde, steht dann im Ergebnis ({@link DeliveryOutcome.heldDeviceIds}
   * bleibt leer) statt in einem stillen Erfolg — dieselbe Bewegung wie bei
   * `mirrored` (**P16**).
   */
  awaitSpread?(target: DeliveryTarget, ack: AckId): Promise<boolean>;
  /** In die Sende-Historie eintragen bzw. als gesendet markieren. */
  note?(target: DeliveryTarget, phase: DeliveryPhase): void;
  /** Ein Ziel wecken, das live nicht erreicht wurde. */
  wake?(target: DeliveryTarget, how: WakeInstruction): void | Promise<void>;
  /**
   * Auf die EIGENEN weiteren Geräte spiegeln. Genau EINMAL je Sendung, nicht je
   * Ziel — und vor dem Senden: was ich geschrieben habe, gehört auf meine
   * eigenen Geräte, ob die Gegenseite erreichbar ist oder nicht.
   */
  mirror?(): void | Promise<void>;
}

/** Was aus einer Zustellung geworden ist. */
export interface DeliveryOutcome {
  /** Mindestens ein Ziel hat die Sendung live angenommen. */
  delivered: boolean;
  /** An wen es überhaupt ging — die aufgelösten Ziele. */
  targets: DeliveryTarget[];
  /** Ziele, die live nicht erreicht wurden. */
  pendingDeviceIds: string[];
  /** Ziele, für die wirklich etwas vorgemerkt wurde. */
  parkedDeviceIds: string[];
  /** Ziele, die wirklich geweckt wurden. */
  wokenDeviceIds: string[];
  /**
   * Ziele, die diese Zustellung ZURÜCKGEHALTEN hat (1818) — nicht angestossen,
   * nicht gesendet, nicht geweckt, aber vorgemerkt.
   *
   * Sie sind weder zugestellt noch „pending": ihre Sendung ist nicht
   * fehlgeschlagen, sie wurde bewusst nicht versucht, weil ein anderes Gerät
   * desselben Menschen sie bekommt und weitergibt. Was aus ihnen wird,
   * entscheidet sich NACH diesem Ergebnis — der Absender wartet darauf nicht
   * (CEO, 1818d).
   */
  heldDeviceIds: string[];
  /**
   * Wann die Halte dieser Zustellung zu Ende sind — `null`, wenn keines lief.
   *
   * DER ABSENDER WARTET NICHT DARAUF, und keine Anzeige hängt daran (1834): was
   * er von seiner Sendung sieht, entscheidet der Anker-Zweig. Es steht hier,
   * damit das offene Ende nicht unsichtbar ist — eine Zustellung, die nach ihrem
   * Ergebnis noch etwas tut, sagt das, statt es zu verschweigen (**P16**). Wer
   * es ignoriert, verliert nichts; ein Prüflauf misst daran, statt auf Zeit zu
   * hoffen.
   */
  heldSettled: Promise<void> | null;
  /**
   * Ob der eigene Spiegel in DIESEM Aufruf gelaufen ist.
   *
   * `false` bei einer Sorte, deren Zeile einen Topf deklariert, heißt: der
   * Spiegel läuft woanders (oder gar nicht). Es steht hier, damit ein fehlender
   * Spiegel eine ablesbare Antwort ist und kein Schweigen — dieselbe Bewegung
   * wie `parkedDeviceIds` (**P16**).
   */
  mirrored: boolean;
}

/**
 * Die Ziel-Menge einer Sorte — Spalte 1, ohne zu senden.
 *
 * Steht getrennt, weil die Frage „wer bekommt das" auch außerhalb einer
 * Zustellung vorkommt (Anzeige der Empfänger, Vorab-Prüfung) und weil sie sich
 * so einzeln gegenmessen lässt.
 */
export function deliveryTargetsFor(kind: DeliveryKind, req: DeliveryRequest): DeliveryTargetInfo[] {
  const rule = DELIVERY_RULES[kind].targets;
  const seen = new Set<string>();
  const out: DeliveryTargetInfo[] = [];
  const add = (deviceId: string, isMain: boolean, isAnchor: boolean) => {
    if (!deviceId || deviceId === req.fromDeviceId || seen.has(deviceId)) return;
    seen.add(deviceId);
    // NUR DIE AUSKUNFT, KEIN AUSWEIS: Diese Funktion beantwortet „wer bekommt
    // das" — auch für Anzeigen und Vorab-Prüfungen. Ausgestellt wird erst in
    // `deliver` oder `openDirectFanout`, und beide melden es (1825y).
    out.push({ deviceId, roomId: deriveRoomId(req.fromDeviceId, deviceId), isMain, isAnchor });
  };

  switch (rule.how) {
    case "anchor-fanout":
      // Die Empfänger-Tür macht die Auffächerung samt Anker-Vorrang selbst.
      for (const anchor of req.anchors) {
        for (const t of resolveCallTargets(req.fromDeviceId, anchor)) {
          add(t.deviceId, t.isMain, t.isKnown);
        }
      }
      return out;
    case "anchor-only":
      for (const anchor of req.anchors) add(anchor, false, true);
      return out;
    case "person-devices": {
      // Ebenfalls die Empfänger-Tür — nur mit mehreren Menschen als Anker.
      const index = buildDeliveryIndex();
      for (const anchor of req.anchors) {
        for (const id of index.devicesOf(anchor)) add(id, index.isMain(id), id === anchor);
      }
      return out;
    }
    case "server-relay":
      // Kein Geräte-Fan-out beim Absender: die Sendung geht einmal hinaus.
      return out;
  }
}

/**
 * Wie ein Ziel dieser Sorte geweckt wird — oder gar nicht. Spalte 2, ohne zu
 * senden.
 *
 * Steht offen, weil nicht jede Sorte durch {@link deliver} geht: Anruf und
 * Klingeln orchestrieren ihren Transport selbst (Grund im Modulkopf), sollen
 * die WAHL des Weckrufs aber trotzdem aus der Zeile nehmen und nicht aus dem
 * Gedächtnis dessen, der die Stelle zuletzt angefasst hat.
 */
export function deliveryWakeFor(
  kind: DeliveryKind,
  opts?: { revoke?: boolean },
): WakeInstruction | null {
  return wakeInstructionFor(kind, opts?.revoke === true);
}

/**
 * Dieselbe Antwort, aufgeteilt in die zwei Kanäle, die es wirklich gibt: der
 * native Anruf-Push und der inhaltsfreie Weckruf.
 *
 * Für eine Aufrufstelle, die beides selbst schickt (Anruf, Gruppen-Klingeln),
 * ist das die brauchbare Form — sie fragt nicht „welche der vier Varianten ist
 * es", sondern „schicke ich den Anruf-Push? und welchen Weckruf?". Ändert eine
 * Zeile ihren Weckruf, ändert sich damit die Stelle mit, statt sie zu
 * überleben.
 */
export function deliveryWakeChannels(
  kind: DeliveryKind,
  opts?: { revoke?: boolean },
): { callPush: boolean; wakeup: WakeupKind | null } {
  const how = deliveryWakeFor(kind, opts);
  if (!how) return { callPush: false, wakeup: null };
  switch (how.via) {
    case "wakeup":
      return { callPush: false, wakeup: how.kind };
    case "call-push":
      return { callPush: true, wakeup: null };
    case "call-push+wakeup":
      return { callPush: true, wakeup: how.kind };
  }
}

/** Wie ein nicht erreichtes Ziel dieser Sorte geweckt wird — oder gar nicht. */
function wakeInstructionFor(kind: DeliveryKind, revoke: boolean): WakeInstruction | null {
  const wake = DELIVERY_RULES[kind].wake;
  switch (wake.via) {
    case "wakeup": {
      const which = revoke ? wake.onRevoke : wake.kind;
      return which ? { via: "wakeup", kind: which } : null;
    }
    case "call-push":
      return { via: "call-push" };
    case "call-push+wakeup":
      return { via: "call-push+wakeup", kind: wake.kind };
    case "none":
      return null;
  }
}

/**
 * Ausweise für eine Ziel-Menge — der EINE Ausdruck, in dem aus einer Auskunft
 * eine Sende-Erlaubnis wird.
 */
function ausweiseFuer(kind: DeliveryKind, infos: readonly DeliveryTargetInfo[]): DeliveryTarget[] {
  return infos.map((i) => ({ ...i, room: doorIssuer.issue(i.roomId, kind) }));
}

/** Die Sorten, die ohne die Tür fanout-en dürfen — und nur diese. */
export type DirectFanoutKind = "group-call";
const DIRECT_FANOUT_KINDS: ReadonlySet<string> = new Set<DirectFanoutKind>(["group-call"]);

/** Ein Live-Fanout mit Ausweisen, die gelten, bis jemand sie einzieht. */
export interface DirectFanout {
  targets: DeliveryTarget[];
  /** Zieht alle Ausweise dieses Fanouts ein. Danach sendet keiner von ihnen mehr. */
  close(): void;
}

/**
 * AUSWEISE FÜR EINEN FANOUT, DEN DIE TÜR NICHT SELBST FÄHRT — und eine Zeile in
 * der Karte dafür.
 *
 * EINE STELLE gibt es: das Klingeln eines Gruppen-Anrufs (es wiederholt sich
 * bis zu zehnmal und bricht am Ende bei den Nie-Beigetretenen ab, beides mit den
 * Zielen aus der Klingel-Zeit). Es sendet live, ohne Warteschlange. Das
 * Gruppen-Ereignis stand hier bis 1758m als zweite Stelle; es geht seitdem
 * durch die Tür.
 *
 * WARUM ER DIE SORTE PRÜFT: Vor 1825y stellte schon die reine Frage
 * {@link deliveryTargetsFor} Ausweise aus — ein Nachsende-Weg konnte sich
 * damit im Moment des Nachsendens einen holen und ohne Meldung senden (Befund
 * des Prüfers, 1825y). Dieser Ausgang nimmt darum nur die Live-Sorte an
 * und wirft für jede andere; und was er ausstellt, steht in der Karte. Ein
 * Nachsenden von Nachricht, Datei, Termin oder Aufgabe kommt hier gar nicht
 * durch (**S12**).
 *
 * EINZIEHEN ist Sache des Aufrufers: `close()`, wenn das Klingel-Fenster oder
 * der Fanout vorbei ist. Wer es vergisst, hält die Ausweise bis zum Neustart am
 * Leben — das steht in Card 0.57 als benannter Rest.
 */
export function openDirectFanout(kind: DirectFanoutKind, req: DeliveryRequest): DirectFanout {
  if (!DIRECT_FANOUT_KINDS.has(kind)) {
    throw new Error(`delivery-pipeline: '${kind}' hat keinen Live-Fanout — diese Sorte geht durch die Tür`);
  }
  const targets = ausweiseFuer(kind, deliveryTargetsFor(kind, req));
  noteDirectFanout(kind, targets);
  return {
    targets,
    close() {
      for (const t of targets) doorIssuer.revoke(t.room);
    },
  };
}

/**
 * DIE TÜR. Eine Sendung hinaus — die Sorte ist Pflicht, alles Weitere folgt aus
 * ihr.
 *
 * Die Reihenfolge steht hier und nicht beim Feature, weil genau sie
 * auseinandergelaufen ist (Termin gegen Aufgabe, drei von fünf Spalten):
 *
 *  1. **Spiegeln** — vor dem Senden und unabhängig davon. Was ich geschrieben
 *     habe, gehört auf meine eigenen Geräte, ob die Gegenseite erreichbar ist
 *     oder nicht.
 *  2. **Erster Durchgang, je Ziel:** Leitung anstoßen → vormerken und in die
 *     Sende-Historie eintragen. Vollständig, bevor das erste Ziel etwas
 *     bekommt — sonst gilt „vor dem Senden" nur für das erste (1758/1846).
 *  3. **Zweiter Durchgang, je Ziel:** senden → bei Erfolg als gesendet
 *     markieren und den Eintrag wieder wegnehmen, wenn für DIESES Ziel der
 *     eigene Sende-Erfolg räumt (`own-send-ok`, or `ack-if-acknowledged`
 *     towards a target without receipts — {@link clearedByFor}).
 *  4. **Wecken** — die Zeile sagt, wen (nur die nicht erreichten oder alle) und
 *     womit (Weckruf, Anruf-Push, beides, gar nicht), und wie viele höchstens.
 *
 * UND DIE QUITTUNGS-KENNUNG GEHÖRT ZU DIESER REIHENFOLGE (1645a). Ob es eine
 * gibt, sagt die Zeile (`clearedBy: "ack"`), nicht der Aufrufer; er bekommt sie
 * als zweites Argument von `park` und `send` gereicht und schreibt sie ins
 * Paket. Vorher war das Minten Sache jeder einzelnen Sende-Stelle — die Aufgabe
 * tat es, der Termin daneben nicht, und sichtbar wurde der Unterschied nur, wenn
 * man beide Blöcke nebeneinanderlegte.
 *
 * Ein `park`, das der Aufrufer nicht anbietet, wird nicht ersatzweise erfunden:
 * die Zeile sagt, was passieren SOLL, der Aufrufer liefert das Werkzeug dafür.
 * Fehlt es, steht das im Ergebnis (`parkedDeviceIds` bleibt leer) statt in einem
 * stillen Erfolg. Dasselbe gilt für den Spiegel ({@link DeliveryOutcome.mirrored}).
 */
export async function deliver(
  kind: DeliveryKind,
  req: DeliveryRequest,
  wire: DeliveryWire,
): Promise<DeliveryOutcome> {
  const rule = DELIVERY_RULES[kind];

  // EINE SORTE, DIE DIESE TUER NICHT TRAEGT, WIRFT — sie tut nicht so, als sei
  // sie zugestellt worden. `server-relay` faechert beim Absender gar nicht auf;
  // ohne diese Zeile liefe `deliver` durch, faende null Ziele und meldete
  // `delivered: false` — also genau das stille Nichts, das dieses Deckblatt
  // eingesammelt hat (**P16**: ein Ja der App muss wahr sein, und ein „nichts
  // passiert" darf nicht wie ein Sende-Versuch aussehen). Der Haus-Transport
  // liegt in 1646 und braucht mehr als eine Zeile hier.
  if (rule.targets.how === "server-relay") {
    throw new Error(
      `delivery-pipeline: '${kind}' geht nicht ueber diese Tuer (server-relay). ` +
        `Grund: ${rule.targets.why}`,
    );
  }

  const targets = ausweiseFuer(kind, deliveryTargetsFor(kind, req));
  // DER AUSWEIS GILT FÜR DIESE ZUSTELLUNG, NICHT DARÜBER HINAUS. Was liegen
  // bleibt, ist als Raum-String vorgemerkt und geht über die Nachsende-Tür
  // wieder hinaus — dort bekommt es seinen eigenen Ausweis und wird gemeldet.
  // Ein Ziel, das jemand aus dem Ergebnis aufhebt, sendet danach nichts mehr.
  //
  // EINE AUSNAHME, UND SIE ZIEHT SELBST EIN (1818): ein ZURÜCKGEHALTENES Ziel
  // ist noch nicht fertig — kommt der Beleg des Ankers nicht, geht die Sendung
  // nachträglich doch an es hinaus, und dafür braucht sie seinen Ausweis. Er
  // gilt also bis zum Ende des Halts und wird dort eingezogen, nicht hier. Die
  // Frist des Halts ist die des Quittungs-Fensters; ein Ausweis, den niemand
  // mehr einzöge, kann daraus nicht entstehen.
  const gehalten = new Set<string>();
  try {
    return await deliverToTargets(kind, req, wire, targets, gehalten);
  } finally {
    for (const t of targets) if (!gehalten.has(t.deviceId)) doorIssuer.revoke(t.room);
  }
}

/**
 * Die BELEGTEN Personengruppen einer Ziel-Liste — je Anker die weiteren Geräte
 * DESSELBEN Menschen (1818).
 *
 * Gefragt wird die Empfänger-Tür im Beweis-Modus ({@link buildDeliveryIndex}),
 * nicht die Reihenfolge der Liste. Die Reihenfolge stimmt heute (der Anker steht
 * vorn, `call-targets.ts` → `collect`) — aber ein Halt, der sich darauf
 * verliesse, kippte still, sobald jemand die Auflösung umbaut. Ein Ziel, das zu
 * KEINEM Anker belegbar gehört (ein server-aufgelöstes Verwalter-Gerät etwa),
 * steht in keiner Gruppe und wird darum nie zurückgehalten.
 *
 * Gehört ein Gerät zu zwei Ankern, bekommt es der erste: zweimal zurückgehalten
 * werden kann es nicht, und wer es freigibt, muss eindeutig sein.
 */
function personenGruppen(targets: readonly DeliveryTarget[]): Map<string, DeliveryTarget[]> {
  const index = buildDeliveryIndex();
  const vergeben = new Set<string>();
  const out = new Map<string, DeliveryTarget[]>();
  for (const anker of targets) {
    if (!anker.isAnchor) continue;
    const gruppe = targets.filter(
      (t) => !t.isAnchor && !vergeben.has(t.deviceId) && index.sameAccount(anker.deviceId, t.deviceId),
    );
    for (const t of gruppe) vergeben.add(t.deviceId);
    out.set(anker.deviceId, gruppe);
  }
  return out;
}

/**
 * 2912x: the door-id circle kinds — their entries are parked with a receipt id
 * whatever the line said at park time (see `parkKennung` in
 * {@link deliverToTargets}); their queue (`circle-receipts.ts`) reads the
 * capability again at every resend. „Mahlzeiten teilen" (0.1.106) runs the
 * same queue.
 */
const PARK_ALWAYS_WITH_ID: ReadonlySet<DeliveryKind> = new Set<DeliveryKind>([
  "group-area", "group-moment", "group-timeline", "meal-suggestion", "group-area-switch",
  // 4349: the chat signals run the same queue (`chat-signals.ts`).
  "message-edit", "message-delete", "chat-clear",
  // 4349b: the history restore runs it too.
  "history-restore-ask", "history-restore-grant",
  // 4349c: and the shared appointments back.
  "calendar-resync",
  // 4350a: and the Haus booking and absence.
  "booking", "absence",
  // 4350b: and the room tasks.
  "room-task", "room-task-revoke",
  // 4350c: and the shopping list.
  "shopping-list",
  // 4350d: and pocket money.
  "pocket-money",
  // 4350e: and the family round.
  "family-round",
]);

/** Der Rumpf von {@link deliver}, nachdem die Ziele feststehen. */
async function deliverToTargets(
  kind: DeliveryKind,
  req: DeliveryRequest,
  wire: DeliveryWire,
  targets: DeliveryTarget[],
  /** 1818: Wessen Ausweis diese Zustellung NICHT einzieht — der Halt tut es. */
  gehalten: Set<string>,
): Promise<DeliveryOutcome> {
  const rule = DELIVERY_RULES[kind];
  // DIE SONDE (Card 0.68). `null`, solange sie aus ist — dann steht jede
  // `probe?.`-Zeile unten still, und die Tür tut genau, was sie ohne tut. Ist
  // sie an, wartet die Tür trotzdem auf nichts von ihr: gemessen wird daneben.
  const probe = openDeliveryProbe(kind, rule, targets);
  const pendingDeviceIds: string[] = [];
  const parkedDeviceIds: string[] = [];
  const wokenDeviceIds: string[] = [];
  let delivered = false;

  let mirrored = false;
  if (rule.mirror.via === "pot" && wire.mirror) {
    // 2912x: a throwing mirror must not stop the delivery before anything is
    // parked — the mirror is a side job, the targets are the delivery.
    try {
      await wire.mirror();
      mirrored = true;
    } catch (err) {
      console.warn(`[delivery] ${kind}: mirror failed`, err);
    }
  }

  const parkAt = rule.durability.parkAt;
  const history = parkAt === "none" ? false : rule.durability.sendHistory;
  // DIE QUITTUNGS-KENNUNG KOMMT AUS DER ZEILE, NICHT VOM AUFRUFER (1645a).
  // Ein Ziel, dessen Eintrag der eigene Sende-Erfolg räumt (`own-send-ok`),
  // bekommt `null` — es hätte für eine Quittung gar keinen Empfänger. Ein Ziel,
  // dessen Eintrag die Quittung räumt, bekommt GENAU EINE, und `park` und
  // `send` bekommen dieselbe: das Paket, das hinausgeht, und der Eintrag, der
  // liegen bleibt, tragen damit bauartbedingt denselben Wert. Vorher mintete
  // jede Sende-Stelle selbst, und ob sie es tat, war eine Eigenschaft der
  // Stelle statt der Sorte.
  //
  // 1758h: WHAT CLEARS AN ENTRY IS DECIDED PER TARGET ({@link clearedByFor}),
  // and it is decided ONCE per target per delivery. `acknowledges` reads a
  // live line property that a teardown resets; read twice, a target could be
  // parked as receipt-clearing and then unparked as own-send-ok — or the
  // reverse, and its entry would never clear.
  const raeumtJeZiel = new Map<string, ClearRule | null>();
  const raeumt = (target: DeliveryTarget): ClearRule | null => {
    if (!raeumtJeZiel.has(target.deviceId)) {
      raeumtJeZiel.set(target.deviceId, clearedByFor(kind, wire.acknowledges?.(target) === true));
    }
    return raeumtJeZiel.get(target.deviceId) ?? null;
  };
  const ackJeZiel = new Map<string, string>();
  const kennungFuer = (target: DeliveryTarget): string => {
    let id = ackJeZiel.get(target.deviceId);
    if (id === undefined) {
      id = makeAckId();
      ackJeZiel.set(target.deviceId, id);
    }
    return id;
  };
  const ackFuer = (target: DeliveryTarget): AckId => (raeumt(target) === "ack" ? kennungFuer(target) : null);
  // 2912x: THE ID AN ENTRY IS PARKED WITH. For the door-id circle kinds it is
  // minted always: their capability (`acknowledges`) is only learned at the
  // handshake, so a member not connected at park time read `false` here, its
  // entry was parked without an id and cleared as own-send-ok as soon as a
  // line took the bytes — the half success the queue exists to catch, exactly
  // for the offline members. Their queue decides receipt or own send at the
  // RESEND, against the live line ({@link receiptIdToward}, `flushReceiptQueue`)
  // — the way the plan kinds always mint one. The send itself still goes with
  // {@link ackFuer}.
  const parkKennung = (target: DeliveryTarget): AckId =>
    PARK_ALWAYS_WITH_ID.has(kind) && waitsForReceipt(kind) ? kennungFuer(target) : ackFuer(target);
  // `upfront` bucht BEIDE Marken schon beim Vormerken — der „gesendet"-Marker ist
  // dort eine Resend-Drossel und keine Aussage ueber den Erfolg (siehe
  // {@link SendHistoryRule}). `on-send` bucht ihn erst, wenn der Kanal die Bytes
  // genommen hat.
  const bucheBeimVormerken = (target: DeliveryTarget) => {
    if (!history) return;
    wire.note?.(target, "queued");
    if (history === "upfront") wire.note?.(target, "sent");
  };

  // Kommt für dieses Ziel eine Quittung zurück? Nur für die Sonde gefragt — die
  // Antwort ist dieselbe, nach der die Tür vormerkt, räumt und die Kennung
  // mintet.
  const erwarteteQuittung = (target: DeliveryTarget): ReceiptExpectation =>
    !waitsForReceipt(kind) ? "sort-no" : raeumt(target) === "ack" ? "yes" : "peer-no";

  const park = async (target: DeliveryTarget, senke: string[] = parkedDeviceIds): Promise<void> => {
    if (!wire.park) return;
    // `false` heisst „hier wurde nichts vorgemerkt" und bleibt darum aus dem
    // Ergebnis; alles andere (auch `undefined`) gilt als vorgemerkt.
    if ((await wire.park(target, parkKennung(target))) === false) return;
    senke.push(target.deviceId);
  };

  // DER HALT (1818, Spalte 8). Nur, wenn die Zeile ihn trägt UND der Aufrufer
  // die zwei Griffe dafür mitgibt — die Zeile sagt, was passieren SOLL, das
  // Werkzeug kommt vom Feature. Fehlt eines, bleibt `heldDeviceIds` leer, und
  // die Tür tut genau, was sie ohne die Spalte täte (**P16**: kein stilles Ja).
  const haelt = rule.spread.stops === "at-first-filed" && !!wire.awaitSpread && !!wire.unpark;
  const gruppen = haelt ? personenGruppen(targets) : null;
  const haltekandidat = new Set<string>();
  if (gruppen) for (const g of gruppen.values()) for (const t of g) haltekandidat.add(t.deviceId);
  const heldDeviceIds: string[] = [];
  const halte: Promise<void>[] = [];

  /**
   * EIN Ziel versorgen — senden, buchen, und bei `own-send-ok` den Eintrag nach
   * gelungenem Senden wieder austragen.
   *
   * Steht als eigener Ausdruck, weil es ihn ZWEIMAL braucht: im zweiten
   * Durchgang und noch einmal, wenn ein Halt ohne Beleg endet. Zwei Kopien
   * liefen auseinander, sobald jemand eine anfasst (**A20**) — und die zweite
   * wäre genau die, die niemand fährt, solange die Belege kommen.
   *
   * Die Senken sind Argumente statt fester Listen: das Ergebnis der Zustellung
   * ist längst beim Aufrufer, wenn der Halt endet. Ihm dort noch in seine Listen
   * zu schreiben hiesse, eine Antwort nachträglich zu ändern, die er schon
   * gelesen hat.
   *
   * 1758h: there is no „park after a failed send" branch any more. Every waiting
   * kind parks in the first pass; the last form that parked later
   * (`before-send-if-acked` towards a peer without receipts) is gone.
   */
  const versorge = async (
    target: DeliveryTarget,
    senkePending: string[],
    senkeParked: string[],
  ): Promise<boolean> => {
    probe?.sending(target, req.receiptId ?? ackFuer(target), erwarteteQuittung(target));
    const startedAt = Date.now();
    const rejectionsBefore = sendRoomRejections();
    const ok = await wire.send(target, ackFuer(target));
    if (ok) {
      // 2148b: the first resend is spaced from THIS send, not from the next
      // wave — the resend door reads the same record (`resend-spacing.ts`).
      // Under the id the queue resends it by: the msgId for text and file
      // (`receiptId`), the door's own id otherwise — as the probe measures it.
      if (ackFuer(target)) noteDoorSend(kind, target.roomId, req.receiptId ?? ackFuer(target), startedAt);
      if (history === "on-send") wire.note?.(target, "sent");
      // „Gesendet = raus" räumt die TÜR, nicht der nächste Nachsende-Lauf —
      // sonst ginge nach einer vollständig gelungenen Sendung alles noch
      // einmal hinaus (siehe {@link ClearRule}). Nur für ein Ziel, dessen
      // Eintrag auf keine Quittung wartet: dort wäre `true` genau der
      // Halb-Erfolg, den die Warteschlange abfangen soll.
      const i = senkeParked.indexOf(target.deviceId);
      if (i >= 0 && raeumt(target) === "own-send-ok") {
        // 2912x: a throwing unpark ends THIS target's step, not the delivery —
        // the later targets are still sent and woken. The entry stays parked
        // and the next resend clears it.
        try {
          await wire.unpark?.(target, parkKennung(target));
          senkeParked.splice(i, 1);
        } catch (err) {
          console.warn(`[delivery] ${kind}: unpark failed`, err);
        }
      }
    } else {
      senkePending.push(target.deviceId);
    }
    // Nicht angenommen, den Ausweis nie vorgelegt UND dabei abgewiesen heisst:
    // der Weg hat mit etwas anderem gesendet und wurde abgewiesen — in der
    // Karte stand das bisher wie ein gewoehnlicher Fehlversuch da (1825z).
    // Ohne Abweisung ist es nur ein Fehlversuch (4540c).
    probe?.sent(target, ok, senkeParked.includes(target.deviceId), !ok && sendRoomRefused(target.room, rejectionsBefore));
    return ok;
  };

  // ERSTER DURCHGANG: vormerken, BEVOR das erste Ziel etwas bekommt.
  //
  // Das ist die Zusage von `before-send` in ihrer einzig haltbaren Lesart
  // (1758/1846). Stand das Vormerken je Ziel unmittelbar vor DESSEN Senden,
  // dann galt sie nur für das erste — ein Fanout über sechzehn Mitglieder, den
  // Android nach neun Sekunden beendet, kam für die Mitglieder zehn bis
  // sechzehn nie bis zur `park`-Zeile, und ihre Warteschlange blieb leer.
  // Gemessen mit einem 1-MB-Foto: 14/11/9 Mitglieder ohne Eintrag.
  //
  // `ensure` läuft weiter unmittelbar VOR dem Vormerken desselben Ziels: es
  // stößt die Leitung an und räumt einen ÜBERHOLTEN Eintrag, den diese Sendung
  // ersetzt (die Rückzüge tun das) — nach dem Vormerken nähme es den eigenen
  // frischen Eintrag mit.
  const parkedBefore = new Set<string>();
  for (const target of targets) {
    // 1818: DIE LEITUNG EINES HALTEKANDIDATEN BLEIBT ZU. Sie anzustossen wäre
    // das halbe Gegenteil des Halts: `ensureFreshConnection` baut genau den
    // Paar-Raum auf, den er sparen soll — und sobald der steht, schickt der
    // Nachsende-Flush die vorgemerkte Sendung doch dorthin. Gemessen ist das der
    // Unterschied zwischen „spart nichts" und „spart die N−1 Sitzungen".
    // Gebraucht wird sie erst, wenn der Halt OHNE Beleg endet; dann stösst
    // `loeseHaltAuf` sie an, unmittelbar vor dem Senden.
    if (!haltekandidat.has(target.deviceId)) wire.ensure?.(target);
    if (parkAt === "none") continue;
    parkedBefore.add(target.deviceId);
    await park(target);
    bucheBeimVormerken(target);
  }

  // Weck-Anweisung und Deckel stehen VOR dem zweiten Durchgang: ein Halt, der
  // ohne Beleg endet, weckt mit derselben Anweisung und demselben Deckel nach.
  const how = wakeInstructionFor(kind, req.revoke === true);
  const cap = rule.wake.via === "wakeup" ? rule.wake.capPerSend : null;

  // ZWEITER DURCHGANG: senden.
  //
  // 1818: Bei einer Sorte MIT Halt gehen die Anker zuerst — ihr Beleg entscheidet
  // ja über ihre Gruppe. Heute ändert das an der Reihenfolge nichts (der Anker
  // steht ohnehin vorn); aufgeschrieben steht sie trotzdem, damit der Halt nicht
  // an einer Eigenschaft hängt, die eine andere Datei jederzeit umstellen kann.
  const reihenfolge = gruppen
    ? [...targets.filter((t) => gruppen.has(t.deviceId)), ...targets.filter((t) => !gruppen.has(t.deviceId))]
    : targets;
  for (const target of reihenfolge) {
    if (gehalten.has(target.deviceId)) continue; // zurückgehalten — siehe unten
    const ok = await versorge(target, pendingDeviceIds, parkedDeviceIds);
    if (ok) delivered = true;
    // DER HALT: dieses Ziel ist ein Anker, die Leitung hat seine Bytes genommen —
    // also bekommen die übrigen Geräte DESSELBEN Menschen von hier erst einmal
    // nichts. Sie bleiben vorgemerkt (der Halt kann ohne Beleg enden), ihre
    // Leitung bleibt zu, und geweckt werden sie nicht: sie stehen in keiner
    // `pendingDeviceIds`, weil ihre Sendung nicht fehlgeschlagen ist — sie wurde
    // bewusst nicht versucht.
    const gruppe = ok ? gruppen?.get(target.deviceId) : undefined;
    if (gruppe?.length) {
      // Reihenfolge mit Absicht: erst vermerken, dass der Ausweis dieser Ziele
      // NICHT von `deliver` eingezogen wird, dann den Halt anstossen (er zieht
      // ihn ein), erst danach die Sonde. Andersherum koennte eine Zeile in der
      // Sonde dazwischenfahren, und ein Ausweis bliebe stehen, den niemand mehr
      // einzoege (1825y).
      for (const t of gruppe) {
        gehalten.add(t.deviceId);
        heldDeviceIds.push(t.deviceId);
      }
      // 2912x: the handler is attached when the hold starts — if the rest of
      // this delivery throws, a rejecting hold is no unhandled rejection.
      const halt = loeseHaltAuf(target, gruppe);
      halt.catch(() => { /* collected in `heldSettled` */ });
      halte.push(halt);
      for (const t of gruppe) probe?.held(t, target);
    }
  }

  /**
   * Das Ende eines Halts — daneben, nie im Weg des Absenders (CEO, 1818d).
   *
   * Mit Beleg fällt der vorgemerkte Eintrag der zurückgehaltenen Geräte weg; ihr
   * Mensch hat die Sache und gibt sie über seinen eigenen Abgleich weiter. Ohne
   * Beleg laufen genau diese Ziele durch denselben Sende-Gang wie ohne die
   * Spalte — Leitung anstossen, senden, bei Fehlschlag wecken. Der Rückfall ist
   * der heutige Zustand.
   */
  async function loeseHaltAuf(anker: DeliveryTarget, gruppe: DeliveryTarget[]): Promise<void> {
    let beleg = false;
    try {
      beleg = (await wire.awaitSpread?.(anker, ackFuer(anker))) === true;
    } catch {
      // Was hier wirft, ist kein Beleg. Der Sammel-Ausgang ist der sichere.
      beleg = false;
    }
    try {
      if (beleg) {
        for (const t of gruppe) {
          await wire.unpark?.(t, parkKennung(t));
          probe?.released(t, true, null);
        }
        return;
      }
      // Ohne Beleg: nachträglich auffächern. Eigene Senken — das Ergebnis dieser
      // Zustellung liegt längst beim Aufrufer.
      const nachPending: string[] = [];
      const nachParked = gruppe.filter((t) => parkedBefore.has(t.deviceId)).map((t) => t.deviceId);
      for (const t of gruppe) {
        wire.ensure?.(t);
        const ok = await versorge(t, nachPending, nachParked);
        probe?.released(t, false, ok);
      }
      if (how && wire.wake && rule.wake.via !== "none") {
        const audience =
          rule.wake.audience === "all" ? gruppe : gruppe.filter((t) => nachPending.includes(t.deviceId));
        for (const t of cap === null ? audience : audience.slice(0, cap)) {
          const mark = probe?.wakeMark() ?? 0;
          const woken = wire.wake(t, how);
          probe?.woke(t, how, mark);
          try { await woken; } catch (err) { console.warn(`[delivery] ${kind}: wake failed`, err); }
        }
      }
    } finally {
      // Der Ausweis eines zurückgehaltenen Ziels gilt bis hierher — und keinen
      // Zug länger (1825y).
      for (const t of gruppe) doorIssuer.revoke(t.room);
    }
  }

  let wakeAudience = 0;
  if (how && wire.wake) {
    const audience =
      rule.wake.via === "none"
        ? []
        : rule.wake.audience === "all"
          ? targets
          : targets.filter((t) => pendingDeviceIds.includes(t.deviceId));
    wakeAudience = audience.length;
    const chosen = cap === null ? audience : audience.slice(0, cap);
    for (const target of chosen) {
      // Die Marke und das Abholen umrahmen den Aufruf im SELBEN synchronen Zug:
      // so gehört die Antwort des Servers bauartbedingt zu genau diesem Ziel.
      const mark = probe?.wakeMark() ?? 0;
      // 2912x: one throwing wake does not leave the remaining targets unwoken.
      try {
        const woken = wire.wake(target, how);
        probe?.woke(target, how, mark);
        await woken;
        wokenDeviceIds.push(target.deviceId);
      } catch (err) {
        console.warn(`[delivery] ${kind}: wake failed`, err);
      }
    }
  }

  probe?.close({ parkedDeviceIds, wokenDeviceIds, how, canWake: !!wire.wake, wakeAudience, wakeCap: cap });

  return {
    delivered,
    targets,
    pendingDeviceIds,
    parkedDeviceIds,
    wokenDeviceIds,
    heldDeviceIds,
    // KEIN Fehler nach aussen, und das ist kein Verschlucken: ein Halt, der
    // wirft, hat seine Ausweise im `finally` schon eingezogen und die Sendung
    // liegen lassen — die Warteschlange traegt sie weiter (**P16**). Den
    // Aufrufer trifft das nicht: er wartet auf dieses Feld nicht, und eine
    // Zusage, die niemand abholt, duerfte nicht als unbehandelte Ablehnung
    // stehen bleiben.
    heldSettled: halte.length ? Promise.all(halte).then(() => undefined, () => undefined) : null,
    mirrored,
  };
}
