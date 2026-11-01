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
export type ReceiptVerdict =
  /** Abgelegt. */
  | { filed: "yes" }
  /** Nicht abgelegt und wird es hier nie — quittiert wird trotzdem. */
  | { filed: "never"; why: string }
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

/** Jetzt nicht — `why` sagt, woran es lag, und der Satz bleibt auf dem Gerät. */
export function notYetFiled(why: string): NotFiledVerdict {
  return { filed: "not-yet", why };
}

/** Geht für dieses Paket eine Empfangs-Quittung hinaus? */
export function receiptIsDue(verdict: ReceiptVerdict): boolean {
  return verdict.filed !== "not-yet";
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
    return await result;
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
type StoredYesBinding = { readonly room: string; readonly id: string; used: boolean };
const storedYesRegister = new WeakMap<object, StoredYesBinding>();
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
      storedYesRegister.set(v, { room, id, used: false });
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
  const binding = storedYesRegister.get(verdict);
  if (!binding) return notYetFiled(UNVOUCHED_YES_WHY);
  if (binding.used) return notYetFiled(REUSED_YES_WHY);
  binding.used = true;
  if (!expect.id || binding.id !== expect.id || !expect.roomMatches(binding.room)) return notYetFiled(MISBOUND_YES_WHY);
  return verdict;
}

/**
 * Für welche Kennung ein Speicher-Ja bürgt — `null` für jedes andere Urteil.
 * Die Quittungs-Tür (`ackWhenFiled`) quittiert damit nur diese Kennung.
 */
export function vouchedIdOf(verdict: ReceiptVerdict): string | null {
  return verdict.filed === "yes" ? storedYesRegister.get(verdict)?.id ?? null : null;
}

/** Ein Speicher-Ja, das die Quittungs-Tür für keine der Paket-Kennungen quittieren darf. */
export const VOUCHED_ELSEWHERE_WHY =
  "Das Ja des Chat-Verlaufs bürgt für eine andere Kennung als die, die quittiert werden soll. Quittiert wird nur, was gespeichert ist (**P16**).";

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
 * Ein Rückzug, der hier nichts findet, auf das er zeigt.
 *
 * ABSICHTLICH `not-yet` UND NICHT `never`, obwohl es verlockend wäre („was
 * nicht da ist, muss auch nicht zurückgezogen werden"): die Einladung kann in
 * der Zustimmungs-Warteschlange liegen (`gateIncomingShare` → `held`) und erst
 * nach dem „Annehmen" zur Aufgabe werden. Quittiert der Empfänger den Rückzug
 * jetzt, räumt der Absender ihn weg — und beim Annehmen entstünde hier eine
 * Aufgabe, die drüben längst gelöscht ist. Ohne Quittung kommt der Rückzug bis
 * zur Frist wieder und trifft sie dann.
 */
export const REVOKE_NO_TARGET_WHY =
  "Hier liegt nichts, worauf dieser Rückzug zeigt — die Einladung kann noch in der Zustimmungs-Warteschlange stehen und erst beim Annehmen entstehen, oder der Absender ist noch nicht als Eigentümer belegt. Ein späterer Anlauf kann also anders ausgehen.";

/**
 * 4222f: the circle packet's kind in front of the shared sentence — ten
 * branches share it, and a report said only „not placed" without which packet
 * it was (#159-#162).
 */
export function circleNotPlacedWhy(kind: string): string {
  return `[${kind}] ${CIRCLE_NOT_PLACED_WHY}`;
}

/* 4222f: why a moment's door did not take it — one sentence per exit
 * (`MomentDoorExit`, moments.ts), so a report says which. */

/** `unbound` — the author is not (yet) bound to the line it came over. */
export const MOMENT_UNBOUND_WHY =
  "[moment] The moment's author is not (yet) bound to the device it came from (`isSenderAccountProven`). The author's attested device list can still arrive, so no receipt — the moment should come again.";
/** `unknownSender` — a stranger outside a group this device has vetted. */
export const MOMENT_UNKNOWN_SENDER_WHY =
  "[moment] The moment's author is no contact here and its group is not vetted on this device. The contact or the group can still arrive, so no receipt — the moment should come again.";
/** `tombstoned` — removed on this device; its removal trace holds every copy back. */
export const MOMENT_TOMBSTONED_WHY =
  "[moment] This moment was removed on this device; its removal trace holds every later copy back. A resend would meet the same trace, so the receipt goes and the sender stops trying.";
/** `notMine` — the moment does not name this device among its recipients. */
export const MOMENT_NOT_MINE_WHY =
  "[moment] The moment does not name this device among its recipients. A resend of the same packet names the same list, so the receipt goes and the sender stops trying; a changed moment is a new packet.";
/** `malformed` — the packet's form did not pass the door. */
export const MOMENT_MALFORMED_WHY =
  "[moment] The packet's form did not pass the door (fields, sizes, stamps or media). In doubt no receipt (**P16**) — a sender on a newer app may send it in a form this device takes.";
/** `older` / `notStored` — not newer than what lies here, or the store refused. */
export const MOMENT_NOT_STORED_WHY =
  "[moment] The moment passed the door but was not stored — a newer state came in meanwhile, or the store refused the write. A later run can store it, so no receipt.";

/** 1758l: a circle packet the handler could not place — a later run may. */
export const CIRCLE_NOT_PLACED_WHY =
  "The circle packet was not placed here: the sender is not bound to the author, the moment it refers to is not here yet, or storing failed. Any of these can change without the sender doing anything, so no receipt — the packet should come again.";
/** 4219: a heart or comment whose moment does not (yet) lie here — its own sentence, so a report tells it from the rest. */
export const MOMENT_REACTION_WAITS_WHY =
  "The heart or comment refers to a moment this device does not hold in a form that takes it (not yet arrived, or its sender not bound yet). Within the sender's deadline the moment may still come, so no receipt — the packet should come again.";
/** 4219: the moment of a heart or comment is gone here for good, or never came within the deadline. */
export const MOMENT_REACTION_NO_MOMENT_WHY =
  "The heart or comment refers to a moment that is removed on this device (removal trace or removal line), or that did not arrive here within the sender's deadline. A resend would meet the same moment, so the receipt goes and the sender stops trying.";
/** 4003c: a new plan meets a store whose visible entries fill the cap — none of mine is pushed out for it. */
export const CIRCLE_STORE_FULL_WHY =
  "The circle packet brings a new entry, but this device's store for that area is full and its own entries are never pushed out for a new one. Removing an entry here frees space, so no receipt — the packet should come again.";
/** 2950x: a member's packet about a poll, list or plan whose creator's copy is not here yet. */
export const CIRCLE_WAITS_FOR_CREATOR_WHY =
  "The circle packet refers to a poll, list or plan this device does not hold yet, and its sender is not the creator — a vote or claim overtook it, or it still waits for „Annehmen“ here. Once the creator's copy is stored the same packet places, so no receipt — it should come again.";
/** 2950q: the attachment bytes did not go into this device's attachment store. */
export const ATTACHMENT_NOT_STORED_WHY =
  "The attachment could not be written to this device's attachment store (storage full, or the store was not reachable). Space can come free, so no receipt — the sender keeps the attachment and sends it again.";
/** 1758l: the sender is not (yet) a member of the circle in this device's mirror. */
export const CIRCLE_NOT_MEMBER_WHY =
  "The sender is not a member of this circle in this device's member list. The list can still arrive (the invitation travels on its own line), so no receipt — the packet should come again.";
/** 0.1.106: „Mahlzeiten teilen" from someone who is neither a contact nor in a group with me (yet). */
export const MEAL_SUGGESTION_STRANGER_WHY =
  "The shared meals come from someone this device knows neither as a contact nor as a member of a shared group. The contact or the group can still arrive, so no receipt — the packet should come again.";
/** 0.1.106: shared meals without a meal that has a name and a time span, or that storing refused. */
export const MEAL_SUGGESTION_NOT_PLACED_WHY =
  "The shared meals were not placed here: no meal with a name and a time span, the sender is not their author, or storing failed. Storing can work later, so no receipt — the packet should come again.";
/** 1758l: a packet without the fields its branch needs never becomes placeable. */
export const CIRCLE_MALFORMED_WHY =
  "The circle packet lacks the fields its branch needs (id, circle, kind). Sending the same packet again cannot change that.";
/** 2950b: a circle packet that breaks a fixed rule of its area — out of bounds, or a change only another member may make. */
export const CIRCLE_REFUSED_WHY =
  "The circle packet breaks a fixed rule of its area: an amount, date or list out of bounds, or a change only the author or the named party may make (an expense by its creator, a settlement claimed by the debtor and confirmed by the creditor). Sending the same packet again cannot change that.";
/** 1758m: timeline verdicts — each says why a second identical packet would or would not change anything. */
export const TIMELINE_SENDER_NOT_LINE_WHY =
  "The event names a sender other than the device on this line. The same packet on the same line is refused the same way every time.";
export const TIMELINE_GROUP_REMOVED_WHY =
  "This person removed the circle on this device; only an invitation brings it back. The same event would be refused again.";
export const TIMELINE_NOT_ALLOWED_WHY =
  "The sender is not (yet) allowed to change this circle in this device's mirror, or the founder proof did not hold. The mirror can still change — an invitation or the founder's list arrives — so no receipt: the event should come again.";
/** 3911: an invitation into a circle this device already holds, with me in it, that it does not take. */
export const TIMELINE_ANNOUNCE_ALREADY_IN_WHY =
  "An invitation into a circle this device already holds, with me in its list. The invitation has done its job — I am in; what it carries besides, this mirror does not take from this sender, and the same packet would be refused the same way. Without a receipt the sender's entry waited for good and ended as „Nicht zugestellt“ with „Erneut senden“ (3911).";
export const TIMELINE_LEFT_FOR_OTHER_WHY =
  "A `left` names someone other than its sender; nobody may leave for another. That does not change on a second try.";
export const TIMELINE_OWNER_PROTECTED_WHY =
  "The founder cannot be removed by anyone. That does not change on a second try.";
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

/** 1758l: the consent gate's answer as a receipt verdict — the same mapping as the task branch. */
export function shareGateVerdict(gate: 'held' | 'dropped'): ReceiptVerdict {
  return gate === 'held'
    ? FILED
    : neverFiled('Geteiltes aus diesem Kreis ist hier schon einmal abgelehnt worden oder das Konto nimmt Geteiltes nur vom Verwalter an (`gateIncomingShare`). Ein Nachsenden fiele genauso aus.');
}
