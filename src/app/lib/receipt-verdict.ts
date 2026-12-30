/**
 * Was der Empfangs-Handler mit dem Paket getan hat — und ob es dafür eine
 * Empfangs-Quittung gibt (Deckblatt 1844, Card 4.77).
 *
 * DAS PROBLEM. Eine Quittung ging bisher für JEDES Paket hinaus, das den
 * Empfangs-Zweig erreicht hat: sie stand im Quelltext unmittelbar hinter dem
 * Aufruf des Handlers, nicht hinter seinem Ergebnis. Der Absender räumt auf sie
 * hin Warteschlange UND Sende-Historie (`takeReceipts` → `onDeliveryAck` /
 * `onPacketAck`) — das Paket kommt danach nie wieder. Verwarf der Handler es
 * (ein Absender, den dieses Gerät noch keinem Konto zuordnen kann), war die
 * Quittung ein falsches Ja: der Absender sieht „angekommen", und beim Empfänger
 * liegt nichts (**P16**).
 *
 * DIE ANTWORT IST EIN RÜCKGABEWERT, KEIN SCHALTER (**S12**). Jeder Handler, an
 * dessen Zweig eine Quittung hängt, gibt eine {@link ReceiptVerdict} zurück; der
 * Rückgabetyp ist PFLICHT, nicht `void | ReceiptVerdict`. Wer einen neuen
 * Empfangs-Zweig baut, bekommt vom Übersetzer die Frage gestellt, statt sie
 * vergessen zu können — dieselbe Bauform wie die Pflicht-Spalten der Zustell-Tür
 * (`delivery-pipeline.ts`) und der Schlüssel-Tür (`local-store.ts`).
 *
 * DREI ANTWORTEN, UND NUR ZWEI NACH AUSSEN SICHTBARE. Quittiert wird bei
 * `yes` und bei `never`, geschwiegen bei `not-yet`:
 *
 *  - **`yes` — es liegt hier.** Im Verlauf, in der Zustimmungs-Warteschlange, im
 *    Kalender, in den Aufgaben. Auch ein Doppel gehört hierher: die Kennung
 *    liegt ja schon da.
 *  - **`never` — es wird hier nie liegen, und ein Nachsenden änderte daran
 *    nichts.** Eine Entscheidung dieses Menschen (schon einmal abgelehnt,
 *    gelöscht, Kreis entfernt) oder ein Weg, den dieses Gerät für dieses Paket
 *    immer wieder gleich gehen würde (Kind-Schirm: der Fremde geht an die
 *    Verwalter, nie auf die Kind-Seite). Quittiert wird trotzdem — sonst wäre
 *    das Schweigen die Auskunft „hier sitzt ein geschirmtes Konto" oder „der hat
 *    dich abgelehnt", und genau das darf der Absender nicht erfahren (**P9**,
 *    **P16** letzter Satz).
 *  - **`not-yet` — dieses Gerät konnte nicht ablegen, und ein späterer Anlauf
 *    kann anders ausgehen.** Der Absender bekommt nichts; für ihn sieht das aus
 *    wie eine Gegenseite, die offline ist — dasselbe Bild wie beim Blockierten
 *    (Card 0.69 „Der Blockierte"), also auch hier keine Auskunft. Seine Sendung
 *    bleibt liegen und geht beim nächsten Treffen erneut hinaus; dass daraus
 *    kein Endlos-Nachsenden wird, hält die Frist-Spalte fest (`expiry`: sieben
 *    Tage oder acht unquittierte Durchläufe, 1831).
 *
 * IM ZWEIFEL `not-yet` (**P16**). Wer nicht sagen kann, ob ein Nachsenden etwas
 * änderte, lässt die Sendung beim Absender liegen: der sichere Zustand ist die
 * wartende Sendung, nicht die geräumte. `never` verlangt darum einen Satz, der
 * sagt, WARUM ein zweiter Anlauf dasselbe Ergebnis hätte (**P14**) — der Satz
 * bleibt auf dem Gerät und geht nie hinaus (**P9**: der Absender sieht, ob es
 * ankam, nie warum nicht).
 */

/** Was mit dem Paket geschehen ist — die Frage, die über die Quittung entscheidet. */

import { deliveryAct, deliveryAsk } from "@/app/lib/core/delivery-core";
import { largeEntryKept, largeWritesSettled } from "@/app/lib/vault/local-vault";

export type ReceiptVerdict =
  /** Abgelegt. */
  | { filed: "yes" }
  /** Nicht abgelegt und wird es hier nie — quittiert wird trotzdem. */
  | { filed: "never"; why: string; turnedAway?: true }
  /** Nicht abgelegt; ein späterer Anlauf kann anders ausgehen — keine Quittung. */
  | { filed: "not-yet"; why: string };

/**
 * Die beiden Antworten, die KEINE Ablage behaupten. Eigene Typen, damit ein
 * Zweig, dessen `yes` ein Speicher belegen muss (`chats.ts` →
 * `HistoryVerdict`), sie weiter frei geben kann — nur das `yes` nicht.
 */
export type NotFiledVerdict = Exclude<ReceiptVerdict, { filed: "yes" }>;

/** Es liegt hier. */
export const FILED: ReceiptVerdict = { filed: "yes" };

/** Es wird hier nie liegen; `why` sagt, warum ein Nachsenden nichts änderte. */
export function neverFiled(why: string): NotFiledVerdict {
  return { filed: "never", why };
}

/**
 * 7097: never filed AND turned away for good — the person's own rule refused the
 * SENDER (strangers off, the child's screen), not this packet's form. The receipt
 * is remembered with that mark, so a second copy of the packet (the sealed one from
 * the relay mailbox or a Nest, taken at the next start) is dropped as well, even
 * when the rule has changed by then.
 */
export function turnedAway(why: string): NotFiledVerdict {
  return { filed: "never", why, turnedAway: true };
}

/** Jetzt nicht — `why` sagt, woran es lag, und der Satz bleibt auf dem Gerät. */
export function notYetFiled(why: string): NotFiledVerdict {
  return { filed: "not-yet", why };
}

/** Geht für dieses Paket eine Empfangs-Quittung hinaus? */
export function receiptIsDue(verdict: ReceiptVerdict): boolean {
  // 4454bg: the rule is the core's (card 0 part `delivery`, `transport::delivery::receipt_verdict`).
  return deliveryAsk<boolean>({ q: "rvDue", filed: verdict.filed });
}

/**
 * Das Urteil des Handlers abwarten — und zwar auch dann, wenn er keines liefert.
 *
 * Zwei Fälle, die ohne diese Stelle stumm zu einem „ja" würden:
 *  - **Der Handler wirft.** Dann ist nichts abgelegt, und ein späterer Anlauf
 *    kann anders ausgehen (ein voller Speicher wird wieder frei). Also
 *    `not-yet`, nicht „egal".
 *  - **Es ist gar kein Handler angemeldet** (`this.xyzCb?.(…)` liefert
 *    `undefined`). Dann hat dieses Gerät das Paket nirgends hingelegt — eine
 *    Quittung dafür wäre die reinste Behauptung.
 */
export async function settleReceipt(
  result: ReceiptVerdict | Promise<ReceiptVerdict> | undefined,
): Promise<ReceiptVerdict> {
  if (result === undefined) return notYetFiled(NO_HANDLER_WHY);
  try {
    const verdict = await result;
    // 7123: a chat text is on its way to the large home when the branch says
    // yes, not on disk. No receipt leaves before that write has ended.
    if (verdict.filed === "yes") await largeWritesSettled();
    return verdict;
  } catch {
    return notYetFiled(HANDLER_THREW_WHY);
  }
}

/* ────────────────────────────────────────────────────────────────────────────
 * 2013: Das `yes`, das nur ein Speicher ausstellt
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Für Zweige, deren Paket im Chat-Verlauf landet, darf nur der Verlauf selbst
 * `yes` sagen (`chats.ts` → `receiptFromWrite`). Der Übersetzer ist die
 * Frühwarnung (`HistoryVerdict` nimmt kein `FILED`), aber ein Typ lässt sich
 * immer behaupten — `FILED as HistoryVerdict` käme an ihm vorbei (dieselbe
 * Lehre wie beim Sende-Raum, 1825r). Der Riegel steckt darum im WERT: ein
 * ausgestelltes `yes` ist ein eingefrorenes Objekt in einem Register dieses
 * Moduls, und {@link settleStoredReceipt} lässt ein anderes `yes` nicht als
 * Quittung durch. Ein Doppel von `FILED`, ein Literal, eine Kopie — alles
 * `not-yet`: im Zweifel bleibt die Sendung beim Absender liegen (**P16**).
 *
 * 2013o: DAS JA IST AN SEINE NACHRICHT GEBUNDEN. Bis dahin war ein
 * registriertes `yes` ein wiederverwendbarer Ausweis: das Ja für eine ältere
 * Kennung, ein zwischengespeichertes Ja für jedes Paket oder das Ja eines
 * früheren Schreibens brachten eine Quittung hinaus, obwohl nichts gespeichert
 * war (Befund des Prüfers, 2013m). Jetzt trägt jedes Ja im Register, für
 * welchen Verlauf und welche Kennung es ausgestellt wurde, und gilt genau
 * EINMAL: {@link settleStoredReceipt} prüft beides gegen das Paket und
 * verbraucht es, und die Quittungs-Tür quittiert nur die Kennung, für die es
 * bürgt ({@link vouchedIdOf}). Jedes andere Ja wird `not-yet`.
 *
 * Den Aussteller gibt es genau einmal ({@link claimStoredYesIssuer}); der
 * Verlauf holt ihn beim Laden.
 */
/*
 * 4454bg: what each yes was issued for, whether it was used and whether it
 * binds is the core's (`rvIssue` / `rvRedeem` / `rvId`). The yes itself is an
 * object only the issuer made — its identity cannot cross into the core, so
 * here each one carries its token; once the object is gone, the core forgets it.
 */
const storedYesRegister = new WeakMap<object, number>();
const storedYesGone = typeof FinalizationRegistry === "function"
  ? new FinalizationRegistry<number>((token) => { try { deliveryAct({ op: "rvForget", token }); } catch { /* the core is gone with the page */ } })
  : null;
let storedYesClaimed = false;

export interface StoredYesIssuer {
  /** Ein frisches, registriertes `yes` für GENAU diese Nachricht in genau diesem Verlauf. */
  yes(room: string, id: string): ReceiptVerdict;
  /** Gibt den Aussteller zurück (nur das Neuladen im Entwicklungs-Server). */
  release(): void;
}

export function claimStoredYesIssuer(): StoredYesIssuer {
  if (storedYesClaimed) {
    throw new Error("[receipt-verdict] der Aussteller des Speicher-Ja ist schon vergeben — er gehört dem Chat-Verlauf (chats.ts)");
  }
  storedYesClaimed = true;
  let held = true;
  return {
    yes(room, id) {
      if (!held) throw new Error("[receipt-verdict] Aussteller des Speicher-Ja ist zurückgegeben");
      const v = Object.freeze({ filed: "yes" as const });
      const token = deliveryAct<number>({ op: "rvIssue", room, id });
      storedYesRegister.set(v, token);
      storedYesGone?.register(v, token);
      return v;
    },
    release() {
      if (!held) return;
      held = false;
      storedYesClaimed = false;
    },
  };
}

/** Wofür ein Paket ein Speicher-Ja braucht: seine Kennung und welcher Verlauf der seine ist. */
export interface StoredYesExpectation {
  readonly id: string | undefined;
  readonly roomMatches: (room: string) => boolean;
}

/**
 * {@link settleReceipt} für einen Zweig, dessen `yes` der Speicher ausstellen
 * muss. `not-yet` wird ein `yes`, das nicht aus dem Register kommt, eines, das
 * schon einmal verbraucht wurde, und eines, das für eine andere Kennung oder
 * einen anderen Verlauf ausgestellt ist als das Paket, um das es geht.
 */
export async function settleStoredReceipt(
  result: ReceiptVerdict | Promise<ReceiptVerdict> | undefined,
  expect: StoredYesExpectation,
): Promise<ReceiptVerdict> {
  const verdict = await settleReceipt(result);
  if (verdict.filed !== "yes") return verdict;
  const r = deliveryAct<{ is: "unvouched" | "reused" | "misbound" | "room"; room?: string }>({
    op: "rvRedeem", token: storedYesRegister.get(verdict) ?? null, expect: expect.id ?? null,
  });
  if (r.is === "unvouched") return notYetFiled(UNVOUCHED_YES_WHY);
  if (r.is === "reused") return notYetFiled(REUSED_YES_WHY);
  // The id fits; whether the room does is the caller's question.
  if (r.is === "misbound" || !expect.roomMatches(r.room ?? "")) return notYetFiled(MISBOUND_YES_WHY);
  // 7123: the write settled ({@link settleReceipt}), but found room in neither home.
  if (!largeEntryKept(`aregoland_msg_${r.room ?? ""}`)) return notYetFiled(NOT_ON_DISK_WHY);
  return verdict;
}

/**
 * Für welche Kennung ein Speicher-Ja bürgt — `null` für jedes andere Urteil.
 * Die Quittungs-Tür (`ackWhenFiled`) quittiert damit nur diese Kennung.
 */
export function vouchedIdOf(verdict: ReceiptVerdict): string | null {
  if (verdict.filed !== "yes") return null;
  const token = storedYesRegister.get(verdict);
  return token === undefined ? null : deliveryAsk<string | null>({ q: "rvId", token });
}

/** Ein Speicher-Ja, das die Quittungs-Tür für keine der Paket-Kennungen quittieren darf. */
export const VOUCHED_ELSEWHERE_WHY =
  "Das Ja des Chat-Verlaufs bürgt für eine andere Kennung als die, die quittiert werden soll. Quittiert wird nur, was gespeichert ist (**P16**).";

const NOT_ON_DISK_WHY =
  "Der Verlauf steht nur im Arbeitsspeicher: weder der große noch der kleine Speicher nahm ihn an. Er wird weiter versucht; bis dahin keine Quittung, die Nachricht soll wiederkommen (**P16**).";

const REUSED_YES_WHY =
  "Dieses Ja des Chat-Verlaufs ist schon einmal eingelöst worden. Ein Ja gilt für genau ein Paket — die Nachricht bleibt beim Absender liegen (**P16**).";

const MISBOUND_YES_WHY =
  "Das Ja des Chat-Verlaufs ist für eine andere Nachricht oder einen anderen Verlauf ausgestellt als dieses Paket. Was nicht gespeichert ist, wird nicht quittiert (**P16**).";

const UNVOUCHED_YES_WHY =
  "Der Zweig sagt „abgelegt\", aber das Ja stammt nicht vom Chat-Verlauf (`receiptFromWrite`/`receiptFromHistory`). Ein Ja, das kein Speicher belegt, gilt als nicht geschehen (**P16**) — die Nachricht bleibt beim Absender liegen.";

const NO_HANDLER_WHY =
  "Für diesen Empfangs-Zweig ist gar kein Handler angemeldet — dieses Gerät hat das Paket nirgends hingelegt. Beim nächsten Start ist er da.";

const HANDLER_THREW_WHY =
  "Der Empfangs-Handler ist geworfen (voller Speicher, kaputter Datensatz). Was nicht abgelegt wurde, gilt als nicht geschehen (**P16**); ein späterer Anlauf kann gelingen.";

/* ────────────────────────────────────────────────────────────────────────────
 * Sätze, die mehrere Zweige teilen — einmal, damit sie nicht auseinanderlaufen
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Der Fall, den Card 0.69 als „benannter Rest" führte: eine Aufgabe, deren
 * Absender dieses Gerät noch keinem Konto zuordnen kann.
 */
export const SENDER_UNPROVEN_WHY =
  "Der behauptete Absender ist an dieser Leitung (noch) keinem Konto zuzuordnen (`isSenderAccountProven`). Das kann sich ohne sein Zutun ändern — die beglaubigte Geräte-Liste des Kontakts kommt an, oder sein Zweitgerät legt beim nächsten Mal einen Gruppen-Beleg bei. Darum keine Quittung: das Paket soll wiederkommen.";

/** Ohne eigene Identität kann kein Empfangs-Zweig binden oder ablegen. */
export const NO_IDENTITY_WHY =
  "Ohne eigene Identität auf diesem Gerät (noch nicht geladen, gerade abgemeldet) kann dieser Zweig den Absender weder binden noch ablegen. Beim nächsten Treffen steht sie.";

/**
 * Ein Rückzug einer Aufgabe oder Liste, der hier nicht abgelegt ist: sie (oder
 * ihre wartende Freigabe) liegt hier, aber der Absender ist an dieser Leitung
 * noch nicht als ihr Eigentümer belegt — die Geräte-Liste kann noch kommen.
 *
 * 4477adi: Liegt hier gar nichts, ist der Rückzug seither ABGELEGT
 * (`withdrawHeldShare`): die Notiz an der Leitung hält eine verspätete
 * Einladung ab. Vorher blieb er beim Absender liegen, bis die Frist um war.
 */
export const REVOKE_NO_TARGET_WHY =
  "Der Absender dieses Rückzugs ist an dieser Leitung (noch) nicht als Eigentümer der Aufgabe oder Liste belegt. Ein späterer Anlauf kann also anders ausgehen.";

/**
 * 5314: a member's leave (`task_invite_decline`) for a task that is not here
 * and has no deletion note. Not `never`: the invite may still be on its way or
 * wait in the consent queue — once it lands, the leave must find it. A task
 * deleted here (note stands), an entry already gone or a fresher entry are end
 * states and get the receipt; only this case and an unproven sender wait.
 */
export const DECLINE_NO_TASK_WHY =
  "Zu diesem Austritt liegt hier keine Aufgabe, und keine Lösch-Notiz sagt, dass sie hier gelöscht wurde — die Einladung kann noch unterwegs sein oder in der Zustimmungs-Warteschlange stehen. Ein späterer Anlauf kann sie treffen.";

/**
 * 4222f: the circle packet's kind in front of the shared sentence — ten
 * branches share it, and a report said only „not placed" without which packet
 * it was (#159-#162).
 */
export function circleNotPlacedWhy(kind: string): string {
  // 4393u: one sentence per cause where the kind narrows it — a report then names
  // the cause instead of three at once (the family's reports #159–#202).
  if (kind === "moment-revoke") return `[${kind}] ${MOMENT_REVOKE_UNBOUND_WHY}`;
  return `[${kind}] ${CIRCLE_AREA_NOT_PLACED_WHY}`;
}

/* 4222f: why a moment's door did not take it — one sentence per exit
 * (`MomentDoorExit`, moments.ts), so a report says which. */

/** `unbound` — the author is not (yet) bound to the line it came over. */
export const MOMENT_UNBOUND_WHY =
  "[moment] Der Verfasser des Moments ist dem Gerät, von dem er kam, (noch) nicht zugeordnet (`isSenderAccountProven`). Seine beglaubigte Geräte-Liste kann noch ankommen — darum keine Quittung: der Moment soll wiederkommen.";
/** `unknownSender` — a stranger outside a group this device has vetted. */
export const MOMENT_UNKNOWN_SENDER_WHY =
  "[moment] Der Verfasser des Moments ist hier kein Kontakt, und seine Gruppe ist auf diesem Gerät nicht geprüft. Kontakt oder Gruppe können noch ankommen — darum keine Quittung: der Moment soll wiederkommen.";
/** `tombstoned` — removed on this device; its removal trace holds every copy back. */
export const MOMENT_TOMBSTONED_WHY =
  "[moment] Dieser Moment wurde auf diesem Gerät entfernt; seine Lösch-Spur hält jede spätere Kopie zurück. Ein erneutes Senden träfe dieselbe Spur — darum geht die Quittung, und der Absender hört auf.";
/** `notMine` — the moment does not name this device among its recipients. */
export const MOMENT_NOT_MINE_WHY =
  "[moment] Der Moment nennt dieses Gerät nicht unter seinen Empfängern. Dasselbe Paket nennt beim nächsten Mal dieselbe Liste — darum geht die Quittung, und der Absender hört auf; ein geänderter Moment ist ein neues Paket.";
/** `malformed` — the packet's form did not pass the door. */
export const MOMENT_MALFORMED_WHY =
  "[moment] Die Form des Pakets kam nicht durch die Tür (Felder, Größen, Stempel oder Medien). Im Zweifel keine Quittung (**P16**) — ein Absender mit neuerer App schickt es vielleicht in einer Form, die dieses Gerät nimmt.";
/** `older` / `notStored` — not newer than what lies here, or the store refused. */
export const MOMENT_NOT_STORED_WHY =
  "[moment] Der Moment kam durch die Tür, wurde aber nicht gespeichert — inzwischen kam ein neuerer Stand, oder der Speicher hat das Schreiben abgelehnt. Ein späterer Anlauf kann ihn speichern, darum keine Quittung.";

/** 4393u: a withdrawal for a moment that lies here — refused only when its sender is not provably the author's account. */
export const MOMENT_REVOKE_UNBOUND_WHY =
  "Der Rückzug wurde nicht angewendet: der Moment liegt hier, aber das Gerät, von dem der Rückzug kam, ist dem Verfasser (noch) nicht belegt zugeordnet. Seine beglaubigte Geräte-Liste kann noch ankommen — darum keine Quittung: der Rückzug soll wiederkommen.";
/** 4393u: an area packet (Pinnwand, Mitbringliste, Essen, Umfrage, Stundenplan, Kosten, Budget) — it points at no moment, so two causes remain. */
export const CIRCLE_AREA_NOT_PLACED_WHY =
  "Das Kreis-Paket wurde hier nicht abgelegt: der Absender ist dem Verfasser nicht belegt zugeordnet, oder das Speichern schlug fehl. Beides kann sich ohne Zutun des Absenders ändern — darum keine Quittung: das Paket soll wiederkommen.";
/** 4219: a heart or comment whose moment does not (yet) lie here — its own sentence, so a report tells it from the rest. */
export const MOMENT_REACTION_WAITS_WHY =
  "Das Herz oder der Kommentar zeigt auf einen Moment, den dieses Gerät nicht in einer Form hält, die es annimmt (noch nicht angekommen, oder sein Absender noch nicht zugeordnet). Innerhalb der Frist des Absenders kann der Moment noch kommen — darum keine Quittung: das Paket soll wiederkommen.";
/** 4219: the moment of a heart or comment is gone here for good, or never came within the deadline. */
export const MOMENT_REACTION_NO_MOMENT_WHY =
  "Das Herz oder der Kommentar zeigt auf einen Moment, der auf diesem Gerät entfernt ist (Lösch-Spur oder Lösch-Zeile) oder der innerhalb der Frist des Absenders nicht ankam. Ein erneutes Senden träfe denselben Moment — darum geht die Quittung, und der Absender hört auf.";
/** 4003c: a new plan meets a store whose visible entries fill the cap — none of mine is pushed out for it. */
export const CIRCLE_STORE_FULL_WHY =
  "Das Kreis-Paket bringt einen neuen Eintrag, aber der Speicher dieses Geräts für diesen Bereich ist voll, und eigene Einträge werden für einen neuen nie verdrängt. Ein hier entfernter Eintrag macht Platz — darum keine Quittung: das Paket soll wiederkommen.";
/** 2950x: a member's packet about a poll, list or plan whose creator's copy is not here yet. */
export const CIRCLE_WAITS_FOR_CREATOR_WHY =
  "Das Kreis-Paket zeigt auf eine Umfrage, Liste oder einen Plan, den dieses Gerät noch nicht hält, und sein Absender ist nicht der Ersteller — eine Stimme oder Übernahme hat ihn überholt, oder er wartet hier noch auf „Annehmen“. Sobald die Fassung des Erstellers gespeichert ist, legt sich dasselbe Paket ab — darum keine Quittung: es soll wiederkommen.";
/** 2950q: the attachment bytes did not go into this device's attachment store. */
export const ATTACHMENT_NOT_STORED_WHY =
  "Der Anhang ließ sich nicht in den Anhang-Speicher dieses Geräts schreiben (Speicher voll, oder der Speicher war nicht erreichbar). Platz kann frei werden — darum keine Quittung: der Absender behält den Anhang und schickt ihn erneut.";
/** 1758l: the sender is not (yet) a member of the circle in this device's mirror. */
export const CIRCLE_NOT_MEMBER_WHY =
  "Der Absender ist in der Mitglieder-Liste dieses Geräts kein Mitglied dieses Kreises. Die Liste kann noch ankommen (die Einladung reist auf ihrem eigenen Weg) — darum keine Quittung: das Paket soll wiederkommen.";
/** 0.1.106: „Mahlzeiten teilen" from someone who is neither a contact nor in a group with me (yet). */
export const MEAL_SUGGESTION_STRANGER_WHY =
  "Die geteilten Mahlzeiten kommen von jemandem, den dieses Gerät weder als Kontakt noch als Mitglied einer gemeinsamen Gruppe kennt. Kontakt oder Gruppe können noch ankommen — darum keine Quittung: das Paket soll wiederkommen.";
/** 0.1.106: shared meals without a meal that has a name and a time span, or that storing refused. */
export const MEAL_SUGGESTION_NOT_PLACED_WHY =
  "Die geteilten Mahlzeiten wurden hier nicht abgelegt: keine Mahlzeit mit Namen und Zeitspanne, der Absender ist nicht ihr Verfasser, oder das Speichern schlug fehl. Speichern kann später gelingen — darum keine Quittung: das Paket soll wiederkommen.";
/** 1758l: a packet without the fields its branch needs never becomes placeable. */
export const CIRCLE_MALFORMED_WHY =
  "Dem Kreis-Paket fehlen die Felder, die sein Zweig braucht (Kennung, Kreis, Art). Dasselbe Paket noch einmal zu schicken ändert daran nichts.";
/** 2950b: a circle packet that breaks a fixed rule of its area — out of bounds, or a change only another member may make. */
export const CIRCLE_REFUSED_WHY =
  "Das Kreis-Paket bricht eine feste Regel seines Bereichs: ein Betrag, Datum oder eine Liste außerhalb der Grenzen, oder eine Änderung, die nur der Verfasser oder die genannte Seite machen darf (eine Ausgabe durch ihren Ersteller, ein Ausgleich vom Schuldner gemeldet und vom Gläubiger bestätigt). Dasselbe Paket noch einmal zu schicken ändert daran nichts.";
/** 4349b: an ask for the history this side does not put to its human (unknown, cool-down, nothing here). */
export const RESTORE_ASK_NOT_NOTED_WHY =
  "Die Frage nach dem Verlauf wird hier nicht gestellt (unbekannter Absender, Ruhezeit nach einem Nein, oder hier liegt kein Verlauf). Quittiert wird trotzdem — der Fragende erfährt nichts, wie bei einem Nein.";
/** 4349b: a restore packet while the history is not complete yet. */
export const RESTORE_INCOMPLETE_WHY =
  "Ein Teil des Verlaufs liegt im Zwischenlager; quittiert wird erst, wenn alle Teile da sind.";
/** 4349c: a packet of the shared appointments that is not the last one. */
export const RESYNC_PART_WHY =
  "Ein Teil der gemeinsamen Termine ist abgelegt; quittiert wird mit dem letzten Teil.";
/** 4349b: a restore packet without an own open ask (also the resend of a history already restored). */
export const RESTORE_NOT_ASKED_WHY =
  "Hier ist keine eigene, offene Frage nach diesem Verlauf (nie gefragt, abgelaufen, oder schon zurückgeholt). Dasselbe Paket noch einmal zu schicken ändert daran nichts.";
/** 4349: a chat signal (correction, deletion) that names no message or no text. */
export const CHAT_SIGNAL_MALFORMED_WHY =
  "Das Chat-Signal nennt keine Nachricht oder keinen Text. Dasselbe Paket noch einmal zu schicken ändert daran nichts.";
/** 4349: a correction or deletion that names a message this side wrote itself. */
export const CHAT_SIGNAL_NOT_THEIRS_WHY =
  "Die genannte Nachricht hat dieses Gerät selbst geschrieben, nicht der Absender. Die Gegenseite ändert oder löscht nur ihre eigenen Nachrichten; dasselbe Paket noch einmal zu schicken ändert daran nichts.";
/** 7140: a change to a group message whose author is somebody else. */
export const GROUP_SIGNAL_NOT_AUTHOR_WHY =
  "Die genannte Nachricht hat in dieser Gruppe jemand anderes geschrieben. Jeder ändert oder löscht nur seine eigenen Nachrichten; dasselbe Paket noch einmal zu schicken ändert daran nichts.";
/** 7140: a correction of a group message from before this device had the group, or in a group removed here. */
export const GROUP_EDIT_NEVER_HERE_WHY =
  "Die Nachricht stammt aus der Zeit, bevor dieses Gerät die Gruppe hatte, oder die Gruppe ist hier entfernt. Sie kommt nicht mehr an, also gibt es auch später nichts zu ändern.";
/** 4349: the changed history could not be written (the store is full). */
export const CHAT_SIGNAL_NOT_STORED_WHY =
  "Der geänderte Verlauf ließ sich hier nicht speichern (Speicher voll). Darum keine Quittung: das Signal soll wiederkommen, wenn wieder Platz ist.";
/** 4349: a correction for a message that is not (yet) in this chat. */
export const EDIT_NO_MESSAGE_WHY =
  "Die Nachricht, deren Text sich ändert, liegt hier (noch) nicht im Verlauf — sie kann noch ankommen, etwa von einem anderen Gerät des Absenders. Darum keine Quittung: die Korrektur soll wiederkommen.";
/** 4348d: an area switch from someone this device does not (yet) hold as the circle's owner. */
export const AREA_SWITCH_NOT_ALLOWED_WHY =
  "Der Absender ist im Spiegel dieses Geräts (noch) nicht Eigentümer dieses Kreises. Der Spiegel kann sich noch ändern — die Mitglieder-Liste oder eine Übergabe kommt an —, darum keine Quittung: der Bereichs-Stand soll wiederkommen.";
/** 4348d: an area switch older than the one this device holds, or not one at all. */
export const AREA_SWITCH_NOT_PLACED_WHY =
  "Der Bereichs-Stand wurde hier nicht abgelegt und ist auch nicht schon so oder neuer da (kein gültiger Stand). Dasselbe Paket noch einmal zu schicken ändert daran nichts.";
/** 1758m: timeline verdicts — each says why a second identical packet would or would not change anything. */
export const TIMELINE_SENDER_NOT_LINE_WHY =
  "Das Ereignis nennt einen anderen Absender als das Gerät an dieser Leitung. Dasselbe Paket auf derselben Leitung wird jedes Mal genauso abgelehnt.";
export const TIMELINE_GROUP_REMOVED_WHY =
  "Diese Person hat den Kreis auf diesem Gerät entfernt; nur eine Einladung bringt ihn zurück. Dasselbe Ereignis würde wieder abgelehnt.";
export const TIMELINE_NOT_ALLOWED_WHY =
  "Der Absender darf diesen Kreis im Spiegel dieses Geräts (noch) nicht ändern, oder der Gründer-Nachweis hielt nicht. Der Spiegel kann sich noch ändern — eine Einladung oder die Liste des Gründers kommt an — darum keine Quittung: das Ereignis soll wiederkommen.";
/** 3911: an invitation into a circle this device already holds, with me in it, that it does not take. */
export const TIMELINE_ANNOUNCE_ALREADY_IN_WHY =
  "Eine Einladung in einen Kreis, den dieses Gerät schon hält, mit mir in seiner Liste. Die Einladung hat ihren Zweck erfüllt — ich bin drin; was sie sonst trägt, nimmt dieser Spiegel von diesem Absender nicht, und dasselbe Paket würde genauso abgelehnt. Ohne Quittung wartete der Eintrag des Absenders für immer und endete als „Nicht zugestellt“ mit „Erneut senden“ (3911).";
export const TIMELINE_LEFT_FOR_OTHER_WHY =
  "Ein `left` nennt jemand anderen als seinen Absender; niemand darf für einen anderen austreten. Das ändert sich beim zweiten Versuch nicht.";
/** 5192: a new member's catch-up ask from someone this device does not (yet) hold as a member. */
export const TIMELINE_CATCH_UP_NOT_MEMBER_WHY =
  "Wer nach dem Bestand des Kreises fragt, steht im Spiegel dieses Geräts (noch) nicht als Mitglied — die Aufnahme (`member_added`) kann noch unterwegs sein. Darum keine Quittung: die Frage soll wiederkommen.";
/** 5192: a catch-up ask for a circle this device does not hold. */
export const TIMELINE_CATCH_UP_UNKNOWN_WHY =
  "Dieses Gerät hält den Kreis nicht, nach dessen Bestand gefragt wird — es hat nichts nachzureichen. Dieselbe Frage ginge genauso aus.";
export const TIMELINE_OWNER_PROTECTED_WHY =
  "Den Gründer kann niemand entfernen. Das ändert sich beim zweiten Versuch nicht.";
/* 1975: the eight rows of the appointment, approval and family replies. */

/** Ein Familien-Punkt, dessen Felder die Empfangs-Härtung nicht passieren. */
export const REWARD_MALFORMED_WHY =
  "Der Familien-Punkt kommt durch die Empfangs-Härtung nicht durch (`sanitizeFamilyAward`: Kennung, Kind, Präger, Tag oder Punktzahl fehlen bzw. sind unbrauchbar). Dasselbe Paket noch einmal zu schicken ändert daran nichts.";

/** Der Absender ist auf diesem Gerät (noch) kein Verwalter des genannten Kindes. */
export const REWARD_NOT_GUARDIAN_WHY =
  "Der Absender ist auf diesem Gerät (noch) kein Verwalter des genannten Kindes (`pocketMoneySenderRole`). Wer das ist, liest dieses Gerät aus seinen eigenen Daten — die Verknüpfung des Kindes und die belegte Geräte-Liste können ohne sein Zutun ankommen. Darum keine Quittung: der Punkt soll wiederkommen.";

/** Meldung oder Entscheidung einer Freigabe-Aufgabe, die hier nicht übernommen wurde. */
export const APPROVAL_NOT_APPLIED_WHY =
  "Die Freigabe-Sendung ist hier nicht übernommen: die Aufgabe liegt nicht (mehr) da, sie ist gar keine Freigabe-Aufgabe, der Eintrag des Mitglieds ist jünger, oder der Absender ist an dieser Leitung (noch) keinem Konto zuzuordnen. Mehreres davon kann sich ohne sein Zutun ändern — die Einladung zur Aufgabe kommt noch, die Geräte-Liste des Kontakts kommt noch. Im Zweifel bleibt die Sendung beim Absender liegen (**P16**).";

/** 7128: too much waits here for „Annehmen" already — no refusal, it is to come again. */
export const SHARE_FULL_WHY =
  "Hier wartet schon zu viel Geteiltes auf „Annehmen“ (Deckel je Absender und insgesamt, `gateIncomingShare` `full`). Das ist keine Ablehnung: sobald etwas davon beantwortet ist, passt es hinein. Darum keine Quittung: es soll wiederkommen.";

/** 7128: an answer to a task that still waits for „Annehmen" here. */
export const SHARE_WAITS_WHY =
  "Die Aufgabe dazu wartet hier noch auf „Annehmen“. Die Antwort ist nur für diesen Lauf gemerkt und wird gleich nach dem Annehmen übernommen. Darum keine Quittung: endet die App vorher, soll sie wiederkommen.";

/** 1758l: the consent gate's answer as a receipt verdict — the same mapping as the task branch. */
export function shareGateVerdict(gate: 'held' | 'dropped' | 'full'): ReceiptVerdict {
  if (gate === 'full') return notYetFiled(SHARE_FULL_WHY);
  return gate === 'held'
    ? FILED
    : neverFiled('Geteiltes aus diesem Kreis ist hier schon einmal abgelehnt worden oder das Konto nimmt Geteiltes nur vom Verwalter an (`gateIncomingShare`). Ein Nachsenden fiele genauso aus.');
}

/**
 * 4350b: a room task the room-task rules did not take (`room_pending.rs`):
 * not a member here, a sender not or no longer a member of the house, a change
 * this member may not make, an older state or a task deleted here. Today's
 * rules answer the same packet the same way; a roster change that would turn
 * it round brings the house's own sync, not this packet again.
 */
export const ROOM_TASK_REFUSED_WHY =
  "Die Raum-Aufgaben-Regeln haben das Paket nicht übernommen (kein Mitglied, Absender kein Mitglied mehr, keine Berechtigung, älterer Stand oder hier gelöscht). Dasselbe Paket noch einmal fiele genauso aus.";

/** 6791g: a record of a house's points no later try can take. */
export const HOUSE_POINTS_REFUSED_WHY =
  "Das Punkte-Paket bricht eine feste Regel: es ist kein gültiger Eintrag, der Speicher ist voll, oder die Einlösung ist schon entschieden. Dasselbe Paket noch einmal fiele genauso aus.";
/** 6791g: what it hangs on has not come yet. */
export const HOUSE_POINTS_NOT_YET_WHY =
  "Zu diesem Punkte-Paket fehlt hier noch etwas: die Mitgliederliste, die Einrichtung der Punkte, ein Wechsel des Verwalters oder die Aufgabe. Es kommt noch einmal.";

/** 4350c: a shopping list without its list. */
export const SHOPPING_MALFORMED_WHY =
  "Das Einkaufslisten-Paket trägt keine Liste. Dasselbe Paket noch einmal bliebe leer.";
/** 4350c: the author is no member of my household (`isShoppingSenderMember`). */
export const SHOPPING_NOT_MEMBER_WHY =
  "Der Absender ist kein Mitglied dieses Haushalts. Wer in den Haushalt kommt, schickt danach seine neue Fassung; dieses Paket noch einmal fiele genauso aus.";
/** 4350c: the share gate turned the list away (refused before, or guardian-only). */
export const SHOPPING_DROPPED_WHY =
  "Diese Einkaufsliste ist hier schon einmal abgelehnt worden oder das Konto nimmt Geteiltes nur vom Verwalter an (`gateIncomingShare`). Ein Nachsenden fiele genauso aus.";

/** 6838: a packet from a mere co-member that the rule for strangers does not let through. */
export const CO_MEMBER_FRAME_WHY =
  "„Nachrichten von Unbekannten“ ist aus, und der Absender ist hier kein Kontakt, sondern nur Mitglied derselben Gruppe oder desselben Hauses (`senderFrameFate`). Diese Sorte Paket kommt von so jemandem nicht durch. Darum keine Quittung: wird er Kontakt, soll das Paket wiederkommen.";

/** 4350d: a pocket money packet without its setting, booking or wish. */
export const POCKET_MONEY_MALFORMED_WHY =
  "Das Taschengeld-Paket trägt weder Einstellung noch Buchung noch Wunsch. Dasselbe Paket noch einmal bliebe leer.";
/** 4350d: a setting from someone who is not the child's guardian — only a guardian sets it. */
export const POCKET_MONEY_NOT_GUARDIAN_WHY =
  "Die Taschengeld-Einstellung setzt nur ein Verwalter des Kindes; dieser Absender ist hier keiner (das Kind selbst, oder er gehört zu keinem Kind dieses Geräts). Dasselbe Paket noch einmal fiele genauso aus.";
/*
 * 4350d / 5599: the sender is not (yet) placeable as the child or one of its
 * guardians (`pocketMoneySenderRole`). Until 5599 one sentence stood for all
 * of its checks, and a receipt withheld for weeks (Support #334: a guardian's
 * own second device, „Quittung fehlt" run after run) could not say which
 * check held it. Each is `not-yet`: its answer can change without the same
 * bytes changing. Fixed texts, no identifier (**P9**).
 */
/** No own identity for this line. */
export const POCKET_MONEY_NO_IDENTITY_WHY =
  "Taschengeld: dieses Gerät hat für diese Leitung (noch) keine eigene Kennung (`ownIdentityForRoom`). Darum keine Quittung: das Paket soll wiederkommen.";
/** The claimed sender is not bound to the line's account. */
export const POCKET_MONEY_LINE_UNBOUND_WHY =
  "Taschengeld: der behauptete Absender ist an dieser Leitung (noch) keinem Konto zuzuordnen (`isSenderAccountProven`) — die belegte Geräte-Liste kann ohne sein Zutun ankommen. Darum keine Quittung: das Paket soll wiederkommen.";
/** The named child is neither this device nor a child linked to it. */
export const POCKET_MONEY_CHILD_NOT_MINE_WHY =
  "Taschengeld: das genannte Kind ist auf diesem Gerät (noch) weder dieses Gerät selbst noch ein hier verknüpftes Kind (`familySenderRole`) — die Verknüpfung kann ohne sein Zutun ankommen. Darum keine Quittung: das Paket soll wiederkommen.";
/** No guardian list for the child here: no family round (or, on the child, no guardians). */
export const POCKET_MONEY_NO_GUARDIANS_WHY =
  "Taschengeld: für das genannte Kind liegt hier (noch) keine Verwalter-Liste — keine Familien-Runde des Kindes, oder sie nennt keinen Verwalter. Die Runde kommt vom Kind ohne Zutun des Absenders. Darum keine Quittung: das Paket soll wiederkommen.";
/** The sender is in no guardian entry of the child's list, not even as another device of one. */
export const POCKET_MONEY_NOT_IN_ROUND_WHY =
  "Taschengeld: der Absender steht (noch) nicht in der Verwalter-Liste des Kindes und ist an keinen ihrer Einträge konto-gebunden (`isSenderAccountProven`) — eine neuere Runde des Kindes oder die belegte Geräte-Liste kann ohne sein Zutun ankommen. Darum keine Quittung: das Paket soll wiederkommen.";

/** 5737c: a Nest invitation that is not of the Nest's shape, or past its time. */
export const NEST_INVITE_MALFORMED_WHY =
  "Die Nest-Einladung hat nicht die Form, die das Nest ihr gibt, oder ihre Zeit ist um (`isNestInvite`). Dasselbe Paket noch einmal bliebe dasselbe.";
/** 5737c: the invitation comes from no contact of mine (yet). */
export const NEST_INVITE_NOT_CONTACT_WHY =
  "Die Nest-Einladung kommt (noch) nicht nachweislich von einem Kontakt — der Kontakt oder seine belegte Geräte-Liste kann ohne Zutun des Absenders ankommen. Darum keine Quittung.";
/** 5737c: the owner the invitation names is not (yet) the sender's account. */
export const NEST_INVITE_NOT_OWNER_WHY =
  "Die Nest-Einladung nennt einen Besitzer, der (noch) nicht nachweislich zum Konto des Absenders gehört (`isSenderAccountProven`). Die belegte Geräte-Liste kann ankommen; darum keine Quittung.";
/** 5737c: the invitation could not be stored here. */
export const NEST_INVITE_NOT_STORED_WHY =
  "Die Nest-Einladung konnte hier nicht abgelegt werden (Speicher). Darum keine Quittung: sie soll wiederkommen.";
/** 5737c: a decline that is not of its shape. */
export const NEST_ANSWER_MALFORMED_WHY =
  "Die Antwort auf eine Nest-Einladung hat nicht ihre Form (nur „abgelehnt\" ist eine Antwort). Dasselbe Paket noch einmal bliebe dasselbe.";
/** 5737c: no note of this offer on this device (yet). */
export const NEST_ANSWER_UNKNOWN_WHY =
  "Zu dieser Antwort liegt hier (noch) keine Notiz einer Nest-Einladung — ein anderes eigenes Gerät kann sie gemacht haben und die Notiz noch schicken (Topf `nest_invite_sent`). Darum keine Quittung.";
/** 5737c: the decline comes from another person than the one invited. */
export const NEST_ANSWER_STRANGER_WHY =
  "Die Antwort kommt nicht von der Person, der der Platz angeboten wurde. Der Platz bleibt; dasselbe Paket noch einmal änderte nichts.";
/** 5737c: the own Nest did not answer, the place could not be withdrawn yet. */
export const NEST_ANSWER_UNREACHABLE_WHY =
  "Das eigene Nest war für das Zurückziehen des Platzes nicht erreichbar. Darum keine Quittung: die Antwort soll wiederkommen.";

/** 4350e: a family round packet without its round. */
export const FAMILY_ROUND_MALFORMED_WHY =
  "Das Familien-Runden-Paket trägt keine Runde. Dasselbe Paket noch einmal bliebe leer.";
/** 4350e: the round does not come from the child it names (or not yet placeable as such). */
export const FAMILY_ROUND_NOT_CHILD_WHY =
  "Die Runde kommt nicht nachweislich vom Kind, das sie nennt — nur das Kind sendet seine Verwalter-Liste. Die belegte Geräte-Liste des Kindes kann ohne sein Zutun ankommen; darum keine Quittung.";
/** 4350e: the child is not (yet) linked to this device as mine. */
export const FAMILY_ROUND_NOT_MY_CHILD_WHY =
  "Das genannte Kind ist auf diesem Gerät (noch) nicht als eigenes Kind verknüpft. Die Verknüpfung kann ohne Zutun des Absenders ankommen; darum keine Quittung.";
