/**
 * Aregoland — child→guardian bridge: the local queue (task 812)
 *
 * Counterpart to `guardian-delivery-outbox.ts` (guardian→child, 483h) for the
 * other direction. Since the bridge runs sealed (`guardian-relay-crypto.ts`),
 * the child needs the key of every guardian device to send at all — and that key
 * is not always there right away (freshly linked, or a second device of the
 * guardian the child has never met). Before this queue the message decayed
 * silently in that case.
 *
 * **EVERY child→guardian message waits here, and since 1885 the stranger request
 * does too.** Until then it was the one exception (way B, 812h): it went
 * straight-or-decayed, and the second half of that decision — „no loss: a
 * persistent stranger triggers it again on his next attempt" — was an assumption
 * about behaviour, not a mechanism. The stranger gets his receipt, so his
 * technology has no occasion for a second attempt, and a one-off request never
 * had one. **P16** asks for the opposite: it stays lying until it arrives or the
 * trying ends. The FIRST half of 812h stands unchanged, and that is what the
 * sealed shape below is for.
 *
 * **WHAT A STRANGER REQUEST LEAVES LYING IN THE CLEAR IS ONLY ITS STUB.** 302
 * holds at full height: no readable stranger plaintext rests on the child
 * device. The entry therefore carries two parts (see {@link GuardianRelayItem}):
 *
 *  - in the clear, what the queue needs to manage itself — the kind
 *    (`stranger_request`), the sender's IDENTIFIER and the moment. An identifier
 *    is neither a name nor a text (cover sheet 1885).
 *  - sealed, the rest — the stranger's display name, the preview, his key. It is
 *    sealed ONCE, at arrival, for the guardian devices known at that moment
 *    ({@link enqueueSealedGuardianRelay}), and the envelopes go out verbatim.
 *
 * That freezes the recipient set of such an entry, and that is deliberate: it is
 * EXACTLY the set the old straight-send would have served in the same moment.
 * Nothing is lost against today — a guardian device that only becomes known
 * later simply does not get this one, and the entry is done when its frozen set
 * has acknowledged ({@link recipientsOf}). Every own message of the child keeps
 * the open set and is sealed at send time.
 *
 * Is there NO guardian key at all at that moment, sealing is impossible and
 * nothing of the stranger may rest here. Then only the stub waits, it is sealed
 * at send time like any own message, and name and preview are gone for good.
 * That case is measured, not assumed (1885d): the server delivers no guardian
 * key at all (374) — the child learns it live from the presence signal, so only
 * while the guardian is online. A child device that has never been online at the
 * same time as a guardian device therefore holds no key, and nothing on the path
 * of an incoming stranger request depends on one.
 *
 * THE MESSAGE WAITS LOCALLY on the child device and goes out as soon as key and
 * connection are there. No server buffer.
 *
 * HERE STOOD „no matter whether 48 hours or 48 years". That was the wording of
 * **S2**, and it has not held since 1831: waiting has a deadline, and a no comes
 * at once. The deadlines stand as the column `expiry` in `DELIVERY_RULES`
 * (`delivery-pipeline.ts`), per kind and with a reason.
 *
 * **THIS QUEUE CARRIES NO CLOCK, and since 1874 that is decided**
 * ({@link GUARDIAN_RELAY_EXPIRY}) — before that it was merely unmeasured. It
 * still waits without limit, but no longer without a reason, and the reason
 * stands in the same type as every deadline of the table.
 *
 * **What it got instead is an end at the OBJECT** ({@link relayObjectGone}): if
 * what a waiting message asks for falls away, the message goes with it. That is
 * the end that fits this queue — its entries do not age after days, but when
 * their matter is settled or withdrawn.
 *
 * **Event-driven, no drilling.** There is deliberately NO retry timer that
 * SENDS by itself (unlike the backoff driver in `App.tsx` that drives the
 * guardian→child outbox): a regular follow-up would be a readable pattern for
 * the server — „something is waiting at that child". Three one-shot timers do
 * exist, each hanging on an event and none of them sending an envelope of its
 * own accord (2912x, named instead of denied): the receipt deadline of
 * {@link awaitAck} (wakes a silent device), the one catch-up of a throttled
 * wake call ({@link wakeGuardianDevices}), and the trailing run of a burst of
 * sign-ons ({@link noteGuardianReturned}). Otherwise the send hangs on events
 * that happen anyway:
 *  - **`auth_ok` on every (re)connect** — the reliable trigger. The child is a
 *    permanently „hidden" client (`hideOnline`), so the server does NOT enter it
 *    into its watcher list and sends it no running `presence_update` pushes
 *    (`server.js`, `if (!hideOnline)`). It learns the presence state of its
 *    guardians at connection time (the `keys`/`statuses` in `auth_ok`), not in
 *    between. In practice that is enough: if the child comes online while a
 *    guardian is reachable, the message goes at once; if the guardian is still
 *    offline, it waits until the next reconnect at which he is not. „Arrives as
 *    soon as both are online together once" — the rule promises no more.
 *  - **Receiving a device list** — makes previously unknown guardian second
 *    devices reachable; re-evaluate afterwards.
 *  - **A guardian device signs on** (`guardian_pull_child_state`, which every
 *    guardian device sends to its children on connecting) — the only occasion
 *    that tells the hidden child a guardian is BACK without it having to
 *    reconnect itself ({@link noteGuardianReturned}).
 * The `presence_update` path is wired up as well (belt and braces), but for the
 * hidden client it mostly runs into nothing.
 *
 * **DELIVERED MEANS: THE DEVICE HAS ACKNOWLEDGED (1824).** The server buffers
 * nothing (372) — a packet sent to an offline guardian device is simply gone.
 * Until 1824 an entry counted as done for a device if it was dispatched while
 * that device was online at the LAST snapshot. But the child is signed on hidden
 * and gets nothing between two snapshots — if the device went offline in
 * between, the message ran into nothing, stood there as delivered and fell out
 * of the list (measured 1824b, with a one-device guardian gone entirely).
 * Whether a device has a message is really known only to the device itself. So
 * every message carries a random `relay_id` in its envelope, and the guardian
 * device sends back a signed receipt after filing it
 * ({@link sendGuardianRelayAck} / {@link handleGuardianRelayAck}). Only that
 * enters the device into `deliveredTo`.
 *
 * The snapshot remains as the OCCASION: a device it shows as online is sent to —
 * a presence key delivered with it means „this device is online NOW" (below 469
 * the visible status is always `null`). A proof of delivery it is no longer.
 *
 * **No drumming, and that is measured (1824i).** A device that was just sent to
 * gets the same message from the SAME kind of occasion only again once its
 * receipt has been missing for {@link ACK_WAIT_MS} — then it is woken (up to FSK
 * 6), and the next occasion sends again. A retry timer that sends by itself does
 * not arise from this.
 *
 * Two occasions expressly do NOT count as „the same": a SIGN-ON of a guardian
 * device ({@link noteGuardianReturned}) and a NEW LINE of the child
 * ({@link noteGuardianPresence} with `reconnected`). Both mean the previous send
 * cannot have reached the device; both serve it again, even while its receipt is
 * still outstanding. What stands against drumming there is not a deadline but
 * the identifier per sign-on ({@link seenPullIds}) — otherwise each of the up to
 * four repetitions of a sign-on frame would count as its own occasion (measured
 * 1824h: the same message three times in 14 s).
 *
 * The receipt goes out exactly once. Since 2758 (0.1.74) it is also what the
 * child sees about its own Bitte — folded to „one guardian device has it" and
 * nothing more ({@link currentGuardianRelay}, `guardian-bitten.ts`): not which
 * device, not how many, not when (**P9**). The fill level of `deliveredTo`
 * stays in here.
 *
 * **No upper bound — the amount is structurally limited.** As with 483h there is
 * neither a count nor an age cap; the growth brake is the dedupe key
 * ({@link relayKey}): one hint per decided person and decision (2138 — a
 * decision is an event, so a second one must not replace the first), one
 * house wish per house,
 * one cloud hint per provider — and, since 1885, one stranger request per
 * stranger. A cap would be a step backwards: a truncated own message never
 * reaches the guardian, and a truncated stranger request is a child-protection
 * report that nobody ever sees (**R1**).
 *
 * **Since 1885 a stranger can add entries here, and that is named rather than
 * hidden.** One per sender identifier (the dedupe key), and each of them costs a
 * connection the stranger has to build to the child first. What limits the whole
 * is the storage: a full store refuses the NEW entry and says so
 * (`refused_not_stored`) — what already waits stays, so no flood can push the
 * child's own messages out. That is the safe direction of failure, and it is the
 * only bound there is.
 */

import { loadIdentity, getVerwalter, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { sendWakeup, MESSAGE_WAKEUP_THROTTLE_MS } from "@/app/lib/signal/push-wakeup";
import { guardianNotifyTier } from "@/app/lib/guardian-notify-tier";
import { getContactDevices } from "@/app/lib/contact-device-rosters";
import { ownAccountDeviceCount } from "@/app/lib/account-devices";
import { readLocal, writeLocal, readLocalList, placeLocalList, localKey, LOCAL_SHELF_MAX_CHARS, type LocalPlacement } from "@/app/lib/local-store";
import { guardianRecipients, guardianRelayPayloadFits, sealForRecipients } from "@/app/lib/guardian-relay-crypto";
import { signChildNotice } from "@/app/lib/child-notice-signing";
import { logGuardianOut, relayKind } from "@/app/lib/guardian-bridge-diag";
import type { ExpiryRule } from "@/app/lib/delivery-pipeline";
import { loadSpaceJoinWishes } from "@/app/lib/space-join-guardian";
import { noteGuardianBitteReached, withdrawnGuardianBitte } from "@/app/lib/guardian-bitten";
import { loadFskLevel, SELF_DETERMINATION_FSK } from "@/app/lib/child-lock";
import { groupAdmission, heldGroupCreation, isGroupAdmittedByGuardian } from "@/app/lib/group-guardian-admission";

/**
 * 1874 G — DIESE WARTESCHLANGE TRÄGT KEINE UHR. Entschieden, mit Grund, in
 * demselben Typ, in dem jede Sorte der Zustell-Tabelle ihre Frist trägt.
 *
 * Sie steht hier und nicht in `DELIVERY_RULES`, weil eine volle Zeile dort DREI
 * Spalten verlangt, die auf sie nicht ehrlich passen: die Ziel-Menge (alle
 * bekannten Verwalter-Geräte, aufgelöst aus Kontakten und Geräte-Listen, nicht
 * über die Empfänger-Tür), der Weckruf (nur bis FSK 6, und die Spalte kennt
 * keine Stufe) und was den Eintrag räumt (nicht EINE Quittung und nicht der
 * eigene Sende-Erfolg, sondern: JEDES bekannte Verwalter-Gerät hat ihn quittiert,
 * und die Geräte-Listen aller Verwalter sind vollständig). Geraten wird keine davon
 * (**A17**).
 */
export const GUARDIAN_RELAY_EXPIRY: ExpiryRule = {
  ends: "event",
  by: "Jedes bekannte Verwalter-Gerät hat die Meldung quittiert (`deliveredTo`), und die Geräte-Listen aller Verwalter sind vollständig — ersatzweise fällt weg, worum die Meldung bittet ({@link relayObjectGone}), oder die Verwalterschaft endet.",
  why: "Eine Uhr wäre hier lautloser Verlust: Diese Meldungen entstehen genau einmal, niemand sieht die Warteschlange, und ein „erneut senden“ gibt es nicht — verfiele eine, erführe der Verwalter nie davon. Die sieben Tage der Tabelle stehen auf „keiner bleibt so lange offline“, und ein Kind-Gerät ist genau das. Was diese Einträge wirklich veralten lässt, ist kein Datum, sondern ihr Gegenstand: eine zurückgezogene Bitte, eine erfüllte Stufe.",
};

const STORE_KEY = localKey("aregoland_pending_guardian_relays", {
  stays: "transport",
  why: "Warteschlange Kind an Verwalter, bis Schlüssel und Verbindung da sind.",
});

/**
 * 2158 — exported for ONE reader: the storage card on the child's side of the
 * family tab (`storage-watch-keys.ts`). A refused write of this queue is what a
 * child's report to its guardians runs into, and that card is where the child
 * sees it while it lasts (**P14**).
 */
export const GUARDIAN_RELAY_STORE_KEY = STORE_KEY;

/**
 * 2158 — WHERE an own report of the child lies after queueing: the state, not
 * the verdict (1885k, 1889x). `refused` = it was never admitted — an envelope it
 * does not fit into, or an entry from outside that yields to the child's own.
 */
export type GuardianRelayQueued = LocalPlacement | "refused";

/**
 * A waiting bridge message. It comes in TWO shapes, and which one it is, is read
 * off {@link GuardianRelayItem.sealed} — not off its kind.
 *
 *  - **Open (every own message of the child).** `payload` is the plaintext
 *    content. It rests on the child's OWN device, which is no server knowledge;
 *    it is sealed at SEND time, per recipient device, with the key valid then.
 *    So a guardian device that only becomes known later still gets it.
 *  - **Sealed (the stranger request, 1885).** The envelopes are already built
 *    and stand in `sealed`; `payload` then carries only the stub the queue needs
 *    to manage itself, and nothing readable of the stranger (302). The recipient
 *    set is frozen in `sealedFor`.
 */
export interface GuardianRelayItem {
  /** Dedupe-Schlüssel — ein neuer Stand derselben Sache ersetzt den älteren. */
  key: string;
  payload: Record<string, unknown>;
  /** Unix-ms, wann zuletzt eingereiht. */
  createdAt: number;
  /**
   * Zufällige Kennung DIESES Stands der Meldung — reist im Umschlag mit und kommt
   * in der Quittung zurück. Ein neuer Stand derselben Sache bekommt eine neue, damit
   * eine späte Quittung für den alten ihn nicht als zugestellt ausgibt.
   */
  relayId: string;
  /** Geräte-IDs, die DIESEN Stand quittiert haben (1824 — nicht: „war online"). */
  deliveredTo: string[];
  /**
   * 1885 — THE FINISHED ENVELOPES, for an entry that must not rest in the clear.
   * They already carry `child_id` and `relay_id` and go out VERBATIM; nothing is
   * sealed again at send time, because the plaintext to seal is not here any
   * more. Absent on every open entry.
   */
  sealed?: string[];
  /**
   * 1885 — THE FROZEN RECIPIENT SET of a sealed entry: the guardian devices the
   * envelopes above were built for, in the same order. It is what `deliveredTo`
   * is measured against ({@link recipientsOf}) — the live set would never
   * complete, because for a device that appeared later no envelope exists.
   */
  sealedFor?: string[];
  /**
   * 3313 — the guardian devices already woken for THIS state of the report.
   * One report wakes a device once; before, every reconnect of the child (each
   * flush) woke every device that had not acknowledged yet, and a device that
   * never came back got „Neue Familien-Meldung" again and again for one old
   * report. Only a wake the server took counts (see {@link wakeGuardianDevices}).
   */
  wokenFor?: string[];
  /**
   * 3642af — the guardian devices the last sealing could NOT build an envelope
   * for (unusable key). While one is named here nothing of this entry goes out
   * (half a set never does, 2025), so the child's place shows it instead of a
   * clock that never ends (`guardianRelayWaiting` → `unsealed`). Cleared by the
   * next sealing that reaches every device.
   */
  unsealedFor?: string[];
}

/**
 * Geräte-IDs, die gerade nachweislich online sind. Rein flüchtig — Online-Sein ist
 * ein Jetzt-Zustand, nichts zum Aufheben.
 *
 * SCHNAPPSCHUSS, nicht Sammlung: Jede Anwesenheits-Antwort des Servers nennt den
 * vollen Stand aller beobachteten Ziele, darum ERSETZT sie diese Menge. Würde sie
 * nur ergänzen, hielte ein Verwalter, der morgens einmal online war, den ganzen Tag
 * als erreichbar — die Meldung ginge abends ins Leere und wäre als „zugestellt"
 * gelöscht. Genau der stille Verfall, den diese Warteschlange beseitigen soll.
 */
let onlineNow = new Set<string>();

/**
 * 1824: Wie lange nach einem Versand auf die Quittung eines Geräts gewartet wird,
 * bevor es geweckt wird und der nächste Anlass wieder an es senden darf. Die
 * Quittung geht beim Empfänger sofort raus (`relayToInbox` sendet beim Öffnen und
 * wiederholt bis 9 s) — was in dieser Zeit nicht zurück ist, gilt als nicht da.
 */
export const ACK_WAIT_MS = 12_000;
let ackWaitMs = ACK_WAIT_MS;

/**
 * 1824: Geräte, an die ein Stand gerade geschickt wurde und deren Quittung noch
 * aussteht — je `relayId`, mit dem Sende-Zeitpunkt. Flüchtig wie `onlineNow`:
 * nach einem Neustart der App ist nichts mehr unterwegs, und der nächste Anlass
 * sendet neu.
 */
const awaitingAck = new Map<string, Map<string, number>>();

/**
 * 1824i — WELCHE ANMELDUNGEN SCHON BEDIENT SIND. Der Anmelde-Rahmen eines
 * Verwalter-Geräts reist über `relayToInbox` und kommt darum bis zu VIERMAL an
 * (0, 1,5, 4 und 9 s). Bis 1824i löste jede Wiederholung einen eigenen Lauf aus,
 * und ein Gerät, das nicht quittierte, bekam dieselbe Meldung dreimal in 14 s
 * (gemessen 1824h, Fall 13) — genau das Trommeln, das der Kopf dieser Datei
 * ausschließt.
 *
 * Unterschieden wird an der Kennung, die das Verwalter-Gerät je ANMELDUNG einmal
 * würfelt (`pull_id`, {@link noteGuardianReturned}): dieselbe Kennung ist eine
 * Wiederholung und wird übergangen, eine neue ist eine neue Anmeldung und wird
 * bedient. Eine Zeit-Schwelle könnte das nicht leisten — sie würde entweder die
 * Wiederholungen durchlassen oder ein ZWEITES Gerät verschlucken, das kurz nach
 * dem ersten zurückkommt.
 *
 * Der Vorrat ist klein und rollt: ein Rahmen, der älter ist als diese Liste, wird
 * noch einmal bedient. Das kostet ein Doppel beim Verwalter, nie eine verlorene
 * Meldung.
 */
const seenPullIds: string[] = [];
const PULL_ID_MEMORY = 20;

/**
 * 2912x — A FLOOD OF SIGN-ON FRAMES IS ONE RUN PER GAP, NOT ONE RUN PER FRAME.
 * The frame is unauthenticated (`inbox-sender-proof.ts`, kind `none`), and
 * {@link seenPullIds} only catches repetitions of a KNOWN sign-on — a frame
 * with a fresh or no `pull_id` was always served, and every run re-seals and
 * re-sends every waiting entry to every missing device. Within this gap a
 * further sign-on is not dropped (that would swallow a second device coming
 * back, see above) but folded into ONE trailing run at the end of the gap.
 */
const GUARDIAN_BACK_MIN_GAP_MS = 2_000;
let guardianBackGapMs = GUARDIAN_BACK_MIN_GAP_MS;
let lastGuardianBackRun = 0;
let guardianBackTimer: ReturnType<typeof setTimeout> | null = null;

function runGuardianBack(): void {
  const wait = lastGuardianBackRun + guardianBackGapMs - Date.now();
  if (wait <= 0) {
    lastGuardianBackRun = Date.now();
    void flushGuardianRelayOutbox({ anyGuardianBack: true });
    return;
  }
  if (guardianBackTimer) return; // one trailing run serves every sign-on of this gap
  guardianBackTimer = setTimeout(() => {
    guardianBackTimer = null;
    lastGuardianBackRun = Date.now();
    void flushGuardianRelayOutbox({ anyGuardianBack: true });
  }, wait);
}

function newRelayId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Liest die Warteschlange. Ein Eintrag von VOR 1824 hat keine `relayId`, und sein
 * `deliveredTo` stammt aus der alten Rechnung „war bei der letzten Momentaufnahme
 * online" — genau die, die Meldungen verlor. Er bekommt eine Kennung und eine
 * leere Zustell-Liste: dann geht er an jedes Gerät noch einmal, und nur eine
 * Quittung räumt ihn. Ein Doppel beim Verwalter ist der billige Fehler, ein
 * falsches „hat es" der teure (**P16**, **S15**).
 */
function loadItems(): GuardianRelayItem[] {
  const items = readLocalList<GuardianRelayItem>(STORE_KEY);
  let migrated = false;
  for (const item of items) {
    if (typeof item.relayId !== "string" || !item.relayId) {
      item.relayId = newRelayId();
      item.deliveredTo = [];
      migrated = true;
    }
  }
  if (migrated) saveItems(items);
  return items;
}

/**
 * WO die Warteschlange nach dem Schreibvorgang LIEGT — der Zustand, nicht das
 * Urteil (1885k).
 *
 * Bis dahin stand hier `writeLocalList`, und das wirft zwei verschiedene Fälle
 * in ein `false`: der Schlüssel-Speicher hat abgelehnt und das Nachhol-Brett
 * hat AUFGEFANGEN, oder es liegt wirklich nirgends. Der Unterschied ist für
 * diese Warteschlange groß: sie liest über `readLocalList` → `readLocal`, und
 * das liest das Brett ZUERST — ein aufgefangener Stand IST also die
 * Warteschlange, `runFlush` versiegelt und sendet ihn.
 *
 * GEMESSEN (1885k): bei vollem Speicher meldeten 11 von 20 eingereihten
 * Fremd-Anfragen `refused_not_stored`, während alle 20 in der Warteschlange
 * standen und zustellbar waren. Die Sonde sagte also das Gegenteil dessen, was
 * galt — und eine Sonde, die das tut, ist schlimmer als keine (**P14**).
 *
 * **WARUM TROTZDEM NICHT EIN EINZIGES `true` DARAUS WIRD.** Ob „auf dem Brett"
 * als abgelegt gilt, hängt daran, wofür die Antwort gebraucht wird — das ist
 * die Regel von 1889x, und sie steht dort, nicht hier: die Wurzel sagt den
 * Zustand, das Urteil fällt der Aufrufer. Die beiden Aufrufer, die unsere
 * Antwort wirklich lesen, schreiben daraus eine DAUERHAFTE Marke
 * (`guardianAsked` an der gehaltenen Einladung, 2025) und entscheiden am
 * nächsten Start, ob noch einmal gefragt wird. Für die zählt nur `stored`: das
 * Brett ist über den Neustart mit IndexedDB abgesichert (1445t), aber ohne
 * IndexedDB — privates Fenster, abgewiesene Schreibvorgänge — eben nicht, und
 * eine Einladung, die sich fälschlich für gefragt hält, fragt nie wieder
 * (Support #128, genau der Befund, den 2025 geschlossen hat).
 *
 * Darum: die SONDE bekommt den vollen Zustand, die ANTWORT an den Aufrufer
 * bleibt die strenge. Beides ist wahr, und keines behauptet das andere.
 */
function saveItems(items: GuardianRelayItem[]): LocalPlacement {
  return placeLocalList(STORE_KEY, items);
}

/**
 * Das Wort für die Sonde, aus dem Zustand abgeleitet — an EINER Stelle, damit
 * `queued` und `on_shelf` nicht an zwei Orten auseinanderlaufen (**A22**).
 */
function placementWord(wo: LocalPlacement, sealed: boolean): string {
  if (wo === "nowhere") return "refused_not_stored";
  if (wo === "shelved") return sealed ? "queued_on_shelf" : "queued_stub_on_shelf";
  return sealed ? "queued" : "queued_stub";
}

/** Der Dedupe-Schlüssel einer Meldung — hält die Warteschlange strukturell klein. */
export function relayKey(payload: Record<string, unknown>): string {
  const t = String(payload.t ?? "");
  switch (t) {
    // 1885: ONE WAITING REQUEST PER STRANGER. The key is the stranger, so a
    // second attempt by the same person replaces the first instead of stacking,
    // while two different strangers both reach the guardian. This is also the
    // only growth brake against an entry somebody from OUTSIDE causes (see the
    // head of this file) — and it holds although the request waits sealed: the
    // identifier stays in the clear on purpose, a name or a text does not.
    case "stranger_request":
      return `${t}:${String(payload.from_device_id ?? "")}`;
    // 1129a: `space_join_request` ist die Bitte um Zustimmung zu EINEM Haus —
    // Schlüssel ist darum das Haus, damit ein zweiter Anlauf zum selben Haus den
    // ersten ersetzt statt sich zu stapeln.
    case "space_join_request":
      return `${t}:${String(payload.space_id ?? "")}`;
    // 2138: only ever „added" — a second account at the same provider tells the
    // guardian nothing the first did not: the child uses this provider.
    case "child_cloud_service_added":
      return `${t}:${String(payload.provider ?? "")}`;
    // 1349e: Die Bitte um EINEN gescannten Kontakt — Schlüssel ist darum der
    // Kontakt. Ohne diesen Fall griffe `default` und ein zweiter Scan
    // überschriebe die Bitte um den ersten: das Kind scannt zwei Freunde
    // hintereinander, und der Verwalter sieht nur den zweiten.
    case "contact_scan_request":
      return `${t}:${String(payload.from_device_id ?? "")}`;
    // 1730: The invitation into EXACTLY ONE group — key is the group, so a
    // second invitation to the same group replaces the first, while two
    // different groups both reach the guardian.
    case "group_join_request":
      return `${t}:${String(payload.group_id ?? "")}`;
    // 1730o: one wish to create = one entry; two wishes are two groups.
    case "group_create_request":
      return `${t}:${String(payload.request_id ?? "")}`;
    // 3382ao: the withdrawal of exactly one such wish.
    case "group_create_withdrawn":
      return `${t}:${String(payload.request_id ?? "")}`;
    default:
      return t;
  }
}

/**
 * 1874 G — IST WEGGEFALLEN, WORUM DIESE MELDUNG BITTET?
 *
 * Das Ende, das zu dieser Warteschlange passt. Ihre Einträge veralten nicht
 * nach Tagen ({@link GUARDIAN_RELAY_EXPIRY}), sondern wenn ihre Sache erledigt
 * oder zurückgezogen ist — dann ist die Bitte gegenstandslos, und sie geht mit.
 *
 * **Die Voreinstellung ist BEHALTEN, und zwar aus einer Richtung.** Ein Eintrag
 * zu viel kostet einen Umschlag; ein Eintrag zu wenig heißt, dass der Verwalter
 * nie erfährt, worum sein Kind gebeten hat — und niemand merkt es, weil niemand
 * diese Warteschlange sieht (**P16**). Darum gilt „weg" nur, wo der Gegenstand
 * auf DIESEM Gerät liegt und sein Wegfallen dort ABLESBAR ist. Wo er es nicht
 * ist, steht hier der Satz, warum — nicht das Schweigen (**P14**).
 *
 * Dieselbe Form wie {@link relayKey}, und aus demselben Grund (**A13**): eine
 * Sorte, die niemand einordnet, fällt in den `default` und wird behalten. Dass
 * jede Sorte hier VORKOMMT, hält `tests/guardian-relay-gegenstand.smoke.mjs` —
 * er leitet die Sorten aus `parent-inbox.ts` ab, statt sie abzuschreiben.
 */
export function relayObjectGone(payload: Record<string, unknown>): boolean {
  const t = String(payload.t ?? "");
  switch (t) {
    // Die Bitte um EIN Haus. Der Gegenstand ist der Wunsch, den das Kind auf
    // diesem Gerät führt (`addSpaceJoinWish` direkt neben dem Absenden).
    //
    // Weg ist er NUR, wenn der Wunsch dasteht und ZURÜCKGEZOGEN ist. Fehlt er
    // ganz, wird behalten: das ist auch der Fall „der Speicher hat den Wunsch
    // nicht angenommen" (voller Speicher, `addSpaceJoinWish` gibt `false`) und
    // der Fall eines Alt-Eintrags von vor dem Wunsch-Speicher. Dort die Bitte
    // wegzuwerfen hieße, sie genau dann zu verlieren, wenn ohnehin schon etwas
    // schiefgegangen ist.
    case "space_join_request": {
      const spaceId = String(payload.space_id ?? "");
      if (!spaceId) return false;
      const wunsch = loadSpaceJoinWishes().find((w) => w.spaceId === spaceId);
      return wunsch?.withdrawn === true;
    }
    // 2990: Die Stufen-Bitte gibt es nicht mehr — 0 und 6 setzt der Verwalter,
    // 12+ schaltet das Kind selbst frei. Eine noch wartende Bitte aus der Zeit
    // davor bittet um nichts mehr und geht mit.
    case "fsk_request":
      return true;
    // 3023: Die beiden Meldungen über ein Kind ab 12 — seine Entscheidung über
    // eine Kontakt-Anfrage und sein Kalender-Abo — gibt es nicht mehr: ab 12
    // geht nichts an einen Verwalter (Aras 3022 Q27). Eine, die von davor noch
    // wartet, geht mit dem nächsten Lauf, statt doch noch hinauszugehen.
    case "child_request_decision":
    case "child_calendar_subscription":
      return true;
    // 3791: Kalender-Abos in der App gibt es nicht mehr — der Haus-Kalender
    // liegt als `calendar.ics` am Knoten des Hauses, und kein Kind bittet mehr
    // darum. Eine Bitte, die von davor noch wartet, bittet um nichts mehr.
    case "calendar_subscription_request":
      return true;
    // 1730: The invitation into a group. It asks for nothing any more once this
    // device may take the group in without asking — the guardian already said
    // yes here (`isGroupAdmittedByGuardian`), or the child decides itself now
    // (`groupAdmission() === "self"`, it reached 12). Both are readable on this
    // device.
    //
    // A missing held invitation does NOT count as gone: that is also the case
    // „storage did not take it", and then the guardian's yes is exactly what
    // lets the next invitation or group message through.
    case "group_join_request": {
      const groupId = String(payload.group_id ?? "");
      if (!groupId) return false;
      return isGroupAdmittedByGuardian(groupId) || groupAdmission() === "self";
    }
    // 1730o: The wish to create a group. It is held BEFORE it is sent
    // (`requestGroupCreation` sends nothing that is not stored), so a missing
    // held wish is not a storage failure: the child took it back, or the yes
    // already turned it into a group. Either way it asks for nothing.
    case "group_create_request": {
      const requestId = String(payload.request_id ?? "");
      if (!requestId) return false;
      return heldGroupCreation(requestId) === null;
    }
    // 2758 (0.1.74): the contact scan has a record of its own
    // (`guardian-bitten.ts`), and the child can take it back at its place.
    // Gone is exactly that: the record stands and is WITHDRAWN. A missing
    // record is kept, for the reason the Haus join gives above — it is also
    // „the store did not take it".
    case "contact_scan_request": {
      const deviceId = String(payload.from_device_id ?? "");
      return !!deviceId && withdrawnGuardianBitte(`contact:${deviceId}`);
    }
    // 3382ao: The withdrawal of a wish to create a group is itself what the
    // child wants delivered — it takes the row out of the guardian's inbox.
    // Its object (the wish) is gone BY DESIGN, so the object cannot end it;
    // it ends with the guardian devices' receipts like a report.
    case "group_create_withdrawn":
      return false;
    // Die übrigen behalten — jede mit ihrem Grund:
    //
    //  - `child_cloud_service_added`: eine MELDUNG über etwas Geschehenes (unter
    //    12, seit 3023), keine Bitte. Was geschehen ist, hört nicht auf,
    //    geschehen zu sein; der Verwalter soll es erfahren, auch wenn das Kind
    //    es inzwischen wieder rückgängig gemacht hat (**R2** — Sichtbarkeit ist die Sache des
    //    Kindes UND des Verwalters, nicht unsere).
    //  - `stranger_request` (1885): a REQUEST, and its object does fall away —
    //    when the guardian has decided about this stranger. Only that decision
    //    is not readable here: it is made on the GUARDIAN device, and what comes
    //    back to the child is at most an approval, never a refusal (**S10**).
    //    Reading the approval alone would answer only half the question and drop
    //    a child-protection report on the other half (**R1**). So it is kept —
    //    the direction this function defaults to, and here for a named reason
    //    rather than by silence (**P14**).
    default:
      return false;
  }
}

/**
 * 1989 — HOW BIG A GUARDIAN'S ACCOUNT IS, ON HIS OWN SIGNED WORD.
 *
 * One number per guardian DEVICE: how many devices that device carries in its
 * account roster ({@link buildGuardianRelayAck}). It comes again with every
 * receipt and replaces the previous one — hence `cache`: if it is lost, the next
 * receipt brings it back, and until then the rule from before holds.
 *
 * IT IS AN OCCASION, NOT A PERMISSION. No recipient, no key and no envelope
 * comes out of it — it answers one question only, „is somebody still missing
 * here". Who COUNTS as a guardian device stays at the attested anchor (**S17**,
 * 4.78/4.79); a number cannot move that.
 */
const ACCOUNT_SIZE_KEY = localKey("aregoland_guardian_account_sizes", {
  stays: "cache",
  why: "Wie viele Geräte ein Verwalter-Gerät laut seiner unterschriebenen Quittung führt — die nächste Quittung bringt die Zahl erneut.",
});

/** This session's state — it carries even when the key store is full. */
const announcedSizes = new Map<string, number>();

function loadStoredSizes(): Record<string, number> {
  try {
    const parsed = JSON.parse(readLocal(ACCOUNT_SIZE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** What this guardian device last said about the size of its account. */
function announcedSize(deviceId: string): number {
  const live = announcedSizes.get(deviceId);
  if (live !== undefined) return live;
  const stored = loadStoredSizes()[deviceId];
  return typeof stored === "number" && stored > 0 ? stored : 0;
}

/**
 * Book a signed number. REPLACES the previous one, never a maximum over time: if
 * the guardian loses a device, his next receipt says a smaller number and the
 * entries waiting for the vanished device can be done. A maximum would leave
 * them lying for ever.
 *
 * WHEN THAT RELEASE ACTUALLY HAPPENS — measured, not assumed (1989d). Not „at
 * the next occasion": once a device has acknowledged an entry, that entry has
 * nothing left to send to it, so no occasion brings a fresh number FOR IT.
 * The smaller number arrives with the receipt of some LATER report, and the
 * flush after that one clears the older entries too — `rostersComplete` reads
 * the number per DEVICE, not per entry. Is there never a later report, the
 * entry lies there quietly (measured at 1989e: zero envelopes and zero wake-ups
 * over three sign-ons, three presence rounds, three flushes and a full
 * reconnect).
 *
 * Tidied at write time: what belongs to a guardian device of TODAY is kept.
 * Otherwise the list would keep growing across every change of guardian, and
 * nobody would see it.
 */
function noteAccountSize(deviceId: string, size: number): void {
  if (!deviceId || !Number.isInteger(size) || size <= 0) return;
  announcedSizes.set(deviceId, size);
  const stored = loadStoredSizes();
  if (stored[deviceId] === size) return;
  const today = new Set<string>();
  for (const g of getVerwalter()) {
    if (!g) continue;
    today.add(g);
    for (const d of getContactDevices(g)) if (d?.deviceId) today.add(d.deviceId);
  }
  today.add(deviceId);
  const next: Record<string, number> = { [deviceId]: size };
  for (const [id, n] of Object.entries(stored)) if (today.has(id) && id !== deviceId) next[id] = n;
  writeLocal(ACCOUNT_SIZE_KEY, JSON.stringify(next));
}

/**
 * Do we know the full device list of EVERY guardian? Only then may a fully
 * delivered entry go — otherwise a second device could still turn up that has
 * never seen the message. Every guardian device shares the list at the first
 * direct P2P contact (`device-roster-share.ts`), and every account announces
 * itself in it (`announceSelfDevice`) — so even a guardian with one device
 * delivers a list eventually. Until then the entry waits.
 *
 * 1989 — „NOT EMPTY" WAS NOT „COMPLETE", and the difference cost messages.
 * Measured against the real server (case 11 in
 * `tests/guardian-relay-zustellung.smoke.mjs`): the guardian links a second
 * device. Through the server the child learns nothing of it — the device list
 * travels over the P2P line alone, and the hidden child often has none. The
 * server fans the envelope out to the new device all the same; it cannot open it
 * (it is not sealed for it), does not acknowledge and files nothing. The FIRST
 * device acknowledges, the list counted as complete because it was not empty —
 * and the entry was gone. If the child learns the second device later, there is
 * nothing left. The window hangs on nothing that passes by itself: it lasts
 * until the next direct P2P contact.
 *
 * THE SECOND QUESTION IS ANSWERED BY THE GUARDIAN HIMSELF. Complete now means:
 * every device we know of this guardian, AND at least as many as one of his
 * devices has claimed under its signature ({@link announcedSize}). The number
 * arrives on the same way as the receipt — that is, in exactly the moment in
 * which the entry would otherwise disappear.
 *
 * WHERE THAT NUMBER COMES FROM is answered in ONE place and not here
 * ({@link ownAccountDeviceCount} in `account-devices.ts`, **A22**). Two
 * sentences that used to stand here described the build before 1989f and were
 * left standing when it changed — they are named rather than quietly deleted,
 * because a reader who relied on them would draw exactly the wrong conclusion
 * (the tester did, 1989k). „No server is asked for it": one IS asked, about the
 * acknowledging device's OWN cluster — which is why it is allowed, and the
 * reasoning for that stands at the function named above. „A device with an
 * older app sends no number, then the rule from before holds": that fallback is
 * gone since 1989f (the line `if (!claimed) return false` fourteen lines below,
 * with its own reason) — no number, no clearing.
 *
 * WHAT THE NUMBER CANNOT DO: name a device. It says „somebody is still missing
 * here", not „that is him" — which devices exist is still said by the attested
 * device list alone (**S17**).
 */
function rostersComplete(): boolean {
  const guardians = getVerwalter();
  if (!guardians.length) return false;
  return guardians.every((g) => {
    const known = getContactDevices(g);
    if (!known.length) return false;
    const ids = new Set([g, ...known.map((d) => d.deviceId)].filter(Boolean));
    let claimed = 0;
    for (const id of ids) claimed = Math.max(claimed, announcedSize(id));
    // 1989f: KEINE ZAHL HEISST NICHT „RÄUMEN". Hier stand der Rückfall „keine
    // Zahl = ältere App, also wie vor 1989" — und genau der war die Tür des
    // vermittelnden Servers: die Quittung reist als offenes JSON über die
    // Signaling-Leitung, zwei Felder weglassen kostet keinen Schlüssel und keine
    // Unterschrift, und die Meldung war wieder still weg. Kein Server-Einbruch
    // nötig, also auch nicht **S9**. Was das Warten kostet, ist gemessen (1989e):
    // null Umschläge, null Weck-Rufe, rund 272 Zeichen je Eintrag; und das Gerät,
    // das quittiert hat, HAT die Meldung. Dagegen steht eine endgültig gelöschte
    // Kinderschutz-Meldung (**G1**, **P16**).
    if (!claimed) return false;
    return ids.size >= claimed;
  });
}

/**
 * 1885k — WHICH KINDS COME FROM OUTSIDE, and therefore yield to the child's own
 * ones when the store gets tight ({@link strangerFitsBesideOwn}).
 *
 * Same shape as {@link relayKey} and {@link relayObjectGone}, and for the same
 * reason (**A13**): a kind nobody classifies falls into the default — and the
 * default here is „this is the child's own", which is the side that is never
 * refused. A new kind therefore starts out protected rather than throttled.
 */
function fromOutside(payload: Record<string, unknown>): boolean {
  return String(payload.t ?? "") === "stranger_request";
}

/**
 * 1885k — THE RESERVE THAT KEEPS THE CHILD'S OWN WAY OPEN.
 *
 * THE MEASUREMENT BEHIND IT. This queue is ONE key holding ONE array, so a
 * stranger entry and the child's own report share a bound in the strictest
 * sense: they are written together, in the same value. Driven at 1885k against
 * the real modules — with the key store full, a stranger flood pushed the
 * child's own level request out of the key store; the shelf caught it, so
 * nothing was lost. But the shelf has a ceiling PER KEY
 * ({@link LOCAL_SHELF_MAX_CHARS}), and above it `placeLocal` answers `nowhere`
 * — measured, with the counter-check that a small value at the same full store
 * still answers `shelved`. One sealed stranger entry measured ~3,162 characters
 * at ONE guardian device, so a few hundred distinct senders reach that ceiling
 * (fewer with a second guardian device, since every device gets its own
 * envelope). Past it the child's next own report is really gone, and nobody
 * saw it: until 2158 seven of the nine senders in `parent-inbox.ts` discarded
 * the answer. Since 2158 each passes its own verdict ({@link queueGuardianRelay}).
 *
 * WHAT IS BUILT AND WHAT IS NOT. Not a cap: nothing that already waits is ever
 * thrown away, no entry is truncated, and nothing is dropped to make room. The
 * refusal falls on the NEWEST entry from outside, and only on that one — the
 * child's own report is never refused by this rule, at any size. The reserve is
 * the room the rule keeps free below the shelf's ceiling.
 *
 * WHY THE RESERVE IS THIS BIG. An own report travels as one envelope per
 * guardian device, and the envelope has a fixed size (2048 bytes plaintext,
 * base64 plus the entry's own fields ≈ 3 kB per device). {@link RESERVE_CHARS}
 * is room for several such reports at several devices — generous on purpose:
 * one stranger entry too few costs a report the guardian gets later anyway
 * (the stranger's technology retries nothing, but the child's own way is what
 * a child is waiting on), one too many costs a child-protection report nobody
 * ever sees (**R1**).
 *
 * WHAT IT DOES NOT DO, named rather than implied: it bounds this ONE key. The
 * key store as a whole is shared with the rest of the app, so a store that is
 * full for other reasons is not helped by this — there the shelf carries it,
 * exactly as it did in the measurement.
 */
const RESERVE_CHARS = 32 * 1024;
const OUTSIDE_ADMIT_LIMIT = LOCAL_SHELF_MAX_CHARS - RESERVE_CHARS;

/**
 * Does this list still leave the child's own way open? Asked ONLY before
 * admitting an entry from outside; an own report never passes through here.
 */
function strangerFitsBesideOwn(items: readonly GuardianRelayItem[]): boolean {
  try {
    return STORE_KEY.length + JSON.stringify(items).length <= OUTSIDE_ADMIT_LIMIT;
  } catch {
    // Not serialisable at all — then it will not be stored either, and saying
    // no here keeps the refusal at the door where somebody is still listening.
    return false;
  }
}

/**
 * 1885 — WHICH DEVICES THIS ENTRY IS MEASURED AGAINST. The one place that
 * answers it (**A22**); everything that asks „who is still missing" and „is it
 * done" asks here instead of choosing a set for itself.
 *
 * For a SEALED entry that is its frozen set: for a device that only became
 * known afterwards no envelope exists, so asking the live set would keep the
 * entry waiting for a receipt that can never come. For an OPEN entry it is the
 * live set, exactly as before — it is sealed at send time and can serve a
 * device that turns up later.
 *
 * `complete` says whether the set may be considered FINAL. For the frozen set
 * it always may; for the live one only once we know the device list of every
 * guardian ({@link rostersComplete}), otherwise a second device could still
 * appear that has never seen the message.
 */
function recipientsOf(
  item: GuardianRelayItem,
  live: readonly { deviceId: string }[],
): { deviceIds: string[]; complete: boolean } {
  if (item.sealed) {
    // 2912x: only the frozen devices that are STILL guardian devices. A device
    // removed as guardian device since can never acknowledge (its receipt is
    // refused, {@link handleGuardianRelayAck}); before, the entry waited on it
    // for ever and was re-sent and woke at every occasion.
    const current = currentGuardianDeviceIds();
    return { deviceIds: (item.sealedFor ?? []).filter((id) => current.has(id)), complete: true };
  }
  return { deviceIds: live.map((r) => r.deviceId), complete: rostersComplete() };
}

/**
 * 3329l — THE CHILD'S PULL GOES TO EVERY DEVICE OF ITS GUARDIANS, not only the
 * anchored one. When the child comes online it asks its guardians to send
 * again what they hold for it (`child_pull_contact_revokes`,
 * `child_pull_guardian_settings`, 454cx/483h). Until 3329l it asked
 * `getVerwalter()` alone — the device that linked the child. A guardian who
 * answered on his SECOND device (Aras' PC) held his yes there, never heard the
 * pull, and only his own backoff (up to 17 minutes) sent it again: measured in
 * 3329ai, the child was online 11:13–11:15, the PC resent at 11:16 and 11:17,
 * and the yes never met the child. A pull only says „send me what you hold for
 * me" — the guardian sends to that child only, and the child checks every
 * package itself — so it may go to every device the child knows of its
 * guardians, proven or not. Returns the devices asked.
 */
export function pullFromGuardians(
  childId: string,
  relay: (targetId: string, message: Record<string, unknown>) => void = relayToInbox,
): string[] {
  if (!childId) return [];
  const ids = [...currentGuardianDeviceIds()];
  for (const id of ids) {
    relay(id, { type: "child_pull_contact_revokes", child_id: childId });
    relay(id, { type: "child_pull_guardian_settings", child_id: childId });
  }
  return ids;
}

/**
 * 3356c — PULL AGAIN FROM A GUARDIAN DEVICE THE MOMENT IT IS PROVEN. The proof
 * of a guardian's device list is this session's and is re-checked after every
 * start; the pull at connect ({@link pullFromGuardians}) usually brings his
 * second device's held yes BEFORE that, and it is refused as „not my guardian"
 * (#20, 17.10.: refused at 10:50, taken only at the 12:26 start). The proof
 * arriving is exactly when the same yes would pass — so the devices that just
 * became proven are asked once more. Only for a roster of one of MY guardians,
 * only from a child account. Returns the devices asked.
 */
export function pullFromProvenGuardianDevices(
  childId: string,
  detail: { contactDeviceId?: unknown; added?: unknown } | null | undefined,
  relay: (targetId: string, message: Record<string, unknown>) => void = relayToInbox,
): string[] {
  if (!childId || !isChildAccount()) return [];
  const owner = typeof detail?.contactDeviceId === "string" ? detail.contactDeviceId : "";
  if (!owner || !getVerwalter().includes(owner)) return [];
  const ids = Array.isArray(detail?.added) ? detail.added.filter((x): x is string => typeof x === "string" && !!x && x !== childId) : [];
  for (const id of ids) {
    relay(id, { type: "child_pull_contact_revokes", child_id: childId });
    relay(id, { type: "child_pull_guardian_settings", child_id: childId });
  }
  return ids;
}

/**
 * 2912x — every device that belongs to a guardian of this account NOW: the
 * guardian ids and their device rosters, key or not. A sealed entry needs no
 * key to go out, so its set is not measured against the keyed recipients.
 */
function currentGuardianDeviceIds(): Set<string> {
  const out = new Set<string>();
  for (const g of getVerwalter()) {
    if (!g) continue;
    out.add(g);
    for (const d of getContactDevices(g)) if (d?.deviceId) out.add(d.deviceId);
  }
  return out;
}

/**
 * 2912x — A SEALED ENTRY NONE OF WHOSE FROZEN DEVICES IS A GUARDIAN DEVICE ANY
 * MORE: no envelope exists for anybody who could still take it, so it ends
 * here instead of waiting for ever. Not while the account shows no guardian at
 * all — that is also the documented transient `is_child=false` of a reconnect
 * (`use-inbox-listener.ts`, 834), and a child-protection report must not go on
 * a flap (**G1**). The real end of the guardianship clears the queue through
 * {@link dropGuardianRelaysGuardianshipEnded}.
 */
function pruneEndedGuardianship(): void {
  const items = loadItems();
  if (!items.length) return;
  if (getVerwalter().filter(Boolean).length === 0) return;
  const current = currentGuardianDeviceIds();
  const bleiben = items.filter((i) => !i.sealed || !(i.sealedFor?.length) || i.sealedFor.some((id) => current.has(id)));
  if (bleiben.length === items.length) return;
  for (const weg of items.filter((i) => !bleiben.includes(i))) {
    logGuardianOut(relayKind(weg.payload), "dropped_recipients_gone");
    awaitingAck.delete(weg.relayId);
  }
  saveItems(bleiben);
}

/**
 * 2912x — THE END THAT {@link GUARDIAN_RELAY_EXPIRY} PROMISED („oder die
 * Verwalterschaft endet") and nothing did. Called where the end is explicit —
 * the detach of this account (`handleChildDetached`): nobody is left to deliver
 * a waiting report to, and open entries keep third-party names in the clear.
 */
export function dropGuardianRelaysGuardianshipEnded(): void {
  const items = loadItems();
  if (!items.length) return;
  for (const weg of items) logGuardianOut(relayKind(weg.payload), "dropped_guardianship_ended");
  awaitingAck.clear();
  saveItems([]);
}

/**
 * 1885 — QUEUE A MESSAGE THAT MUST NOT REST IN THE CLEAR (the stranger request).
 *
 * `stub` is what stays readable on the child device and what the queue manages
 * itself with (kind, sender identifier, moment). `full` is what really travels —
 * it is sealed HERE, once, for the guardian devices known now, and only the
 * envelopes are stored.
 *
 * Is there no guardian key, or does the sealing not produce one envelope per
 * device, then only the `stub` is queued: it then behaves like any own message
 * of the child and is sealed at send time. Name and preview are gone in that
 * case — deliberately, because 302 does not allow them to wait here in the
 * clear. Half-sealed is treated like not-sealed on purpose: `runFlush` sends
 * nothing at all when the envelope count does not match the devices, so stored
 * envelopes of that kind would be an entry that waits for ever.
 *
 * Returns what {@link enqueueGuardianRelay} returns: `true` only if the entry
 * really lies in the queue.
 */
export async function enqueueSealedGuardianRelay(
  stub: Record<string, unknown>,
  full: Record<string, unknown>,
): Promise<boolean> {
  const key = relayKey(stub);
  if (!key) return false;
  // The door of {@link enqueueGuardianRelay}, measured against what TRAVELS —
  // the full payload, not the stub. Sealing throws above the limit, and past
  // the door there is nobody left to tell (**S12**).
  if (!guardianRelayPayloadFits(full)) {
    logGuardianOut(relayKind(stub), "refused_too_big");
    return false;
  }
  const identity = loadIdentity();
  if (!identity?.deviceId) return false;
  const relayId = newRelayId();
  const recipients = guardianRecipients();
  let sealed: string[] = [];
  let unsealedFor: string[] = [];
  if (recipients.length) {
    try {
      const out = await sealForRecipients(recipients, {
        ...full,
        child_id: identity.deviceId,
        relay_id: relayId,
      });
      sealed = out.sealed;
      unsealedFor = out.failed;
    } catch {
      sealed = [];
    }
    if (sealed.length !== recipients.length) {
      logGuardianOut(relayKind(stub), "seal_failed", `${sealed.length}/${recipients.length}`);
      sealed = [];
    }
  }
  const item: GuardianRelayItem = {
    key,
    payload: stub,
    createdAt: Date.now(),
    relayId,
    deliveredTo: [],
    ...(sealed.length ? { sealed, sealedFor: recipients.map((r) => r.deviceId) } : {}),
    ...(unsealedFor.length ? { unsealedFor } : {}),
  };
  const items = loadItems().filter((i) => i.key !== key);
  items.push(item);
  // 1885k: the child's own way stays open — see {@link strangerFitsBesideOwn}.
  if (fromOutside(stub) && !strangerFitsBesideOwn(items)) {
    logGuardianOut(relayKind(stub), "refused_reserve");
    return false;
  }
  const wo = saveItems(items);
  logGuardianOut(relayKind(stub), placementWord(wo, sealed.length > 0));
  return wo === "stored";
}

/**
 * Meldung einreihen. Ein bestehender Eintrag mit demselben Schlüssel wird ersetzt
 * (neuer Stand derselben Sache) — inklusive seiner Zustell-Historie, denn der
 * Inhalt ist ein anderer und muss erneut raus.
 */
export function enqueueGuardianRelay(payload: Record<string, unknown>): boolean { // test seam (2943l)
  return queueGuardianRelay(payload) === "stored";
}

/**
 * 2158 — the same door as {@link enqueueGuardianRelay}, answering WHERE the
 * entry lies instead of the strict yes. Until 2158 the strict yes was all any
 * caller could get, and seven of the nine senders in `parent-inbox.ts` threw it
 * away — so a report that lay nowhere looked exactly like one that waited, and
 * the child was told „your guardians were asked" either way (**P16**). Which
 * state counts as asked is the caller's verdict, and it differs: a durable mark
 * needs `stored`, a screen that only must not let the child wait in vain can
 * live with `shelved` (the rule stands at {@link saveItems}).
 */
export function queueGuardianRelay(payload: Record<string, unknown>): GuardianRelayQueued {
  const key = relayKey(payload);
  if (!key) return "refused";
  // 2025 — WHAT CANNOT BE SEALED NEVER GETS IN. The envelope has a fixed size
  // and refuses by throwing; an entry that does not fit would sit here and
  // throw at every occasion, and — until the per-item guard below — took the
  // whole queue with it. The door is here rather than at the send, because
  // here somebody is still listening: the caller gets `false` and can say so
  // (**P14**). Past the door there is nobody left to tell (**S12**).
  if (!guardianRelayPayloadFits(payload)) {
    logGuardianOut(relayKind(payload), "refused_too_big");
    return "refused";
  }
  const items = loadItems().filter((i) => i.key !== key);
  items.push({ key, payload, createdAt: Date.now(), relayId: newRelayId(), deliveredTo: [] });
  // 1885k: an entry from outside yields to the child's own ones. It cannot
  // reach this function today (the stranger request goes through
  // {@link enqueueSealedGuardianRelay}), and the rule stands here all the same:
  // it hangs on the KIND, not on which door the caller took.
  if (fromOutside(payload) && !strangerFitsBesideOwn(items)) {
    logGuardianOut(relayKind(payload), "refused_reserve");
    return "refused";
  }
  const wo = saveItems(items);
  logGuardianOut(relayKind(payload), placementWord(wo, true));
  return wo;
}

/**
 * Übernimmt den vollen Anwesenheits-Stand und stößt den Versand an. Gerufen aus dem
 * Anwesenheits-Pfad (`auth_ok` / `presence_update`) mit ALLEN gerade online
 * belegten Zielen — wer nicht dabei ist, gilt ab jetzt als offline.
 */
export function noteGuardianPresence(
  onlineDeviceIds: string[],
  opts: { reconnected?: boolean } = {},
): void {
  onlineNow = new Set(onlineDeviceIds.filter(Boolean));
  // 1824i — EINE FRISCHE LEITUNG RÄUMT, WAS ANGEBLICH UNTERWEGS WAR. Auf eine
  // Quittung zu warten heißt: sie kann noch kommen. Über die ALTE Leitung kann
  // sie das nicht — war das Kind weg, hat der Server sie ins Leere gereicht
  // (**S2**, er puffert nichts). Stehen zu lassen, was vor dem Abriss unterwegs
  // war, hielt das Gerät weiter für bedient: gemessen (1824h, 15a) kam die
  // Meldung nach einem Server-Neustart und beidseitigem Neuverbinden in 15 s
  // nicht an, obwohl beide Seiten wieder da waren. `auth_ok` ist der einzige
  // Anlass, der eine neue Leitung bedeutet; die Antwort auf ein eigenes
  // `update_presence` läuft über dieselbe Leitung und räumt darum nichts.
  if (opts.reconnected) awaitingAck.clear();
  void flushGuardianRelayOutbox();
}

/**
 * 1824: Ein Verwalter-Gerät hat sich gerade angemeldet und fragt nach dem Stand
 * dieses Kindes (`guardian_pull_child_state`). WELCHES Gerät, sagt der Rahmen nicht
 * beglaubigt — darum gilt er nur als Anlass: jedes Gerät, das noch nicht quittiert
 * hat und nicht gerade auf eine Quittung wartet, bekommt die Meldung. Der Server
 * reicht sie nur an die tatsächlich verbundenen durch; wer nicht da ist, quittiert
 * nicht und wartet weiter.
 *
 * Ein gefälschter Rahmen bewirkt höchstens einen Lauf: je wartendem Eintrag
 * ein Umschlag an die eigenen, verankerten Verwalter-Geräte. 2912x: eine Flut
 * solcher Rahmen bewirkt höchstens einen Lauf je {@link GUARDIAN_BACK_MIN_GAP_MS}
 * ({@link runGuardianBack}) — vorher einen je Rahmen.
 */
export function noteGuardianReturned(msg: { child_id?: unknown; pull_id?: unknown }): void {
  const identity = loadIdentity();
  if (!identity?.deviceId || msg?.child_id !== identity.deviceId) return;
  // Wiederholungen derselben Anmeldung übergehen ({@link seenPullIds}). Ein
  // Rahmen OHNE Kennung kommt von einer älteren App-Fassung; er wird bedient,
  // sonst erreichte ein solches Gerät seine wartende Meldung nie (**P18**) —
  // dann bleibt es beim alten Bild: bis zu vier Läufe, aber keine verlorene
  // Meldung.
  const pullId = typeof msg?.pull_id === "string" ? msg.pull_id : "";
  if (pullId) {
    if (seenPullIds.includes(pullId)) return;
    seenPullIds.push(pullId);
    while (seenPullIds.length > PULL_ID_MEMORY) seenPullIds.shift();
  }
  runGuardianBack();
}

/**
 * Läufe streng nacheinander. Mehrere Anlässe können dicht beieinander liegen (ein
 * Verwalter-Gerät geht online, während eine Geräte-Liste ankommt); liefen die Läufe
 * parallel, läsen beide dieselbe Zustell-Historie, bevor einer sie schreibt — und
 * dieselbe Meldung ginge doppelt raus. Der Empfänger fasst Doppel zwar zusammen,
 * aber doppelter Verkehr ist genau das Muster, das hier keiner sehen soll.
 */
let flushChain: Promise<void> = Promise.resolve();

export function flushGuardianRelayOutbox(opts: { anyGuardianBack?: boolean } = {}): Promise<void> {
  flushChain = flushChain.then(() => runFlush(opts.anyGuardianBack === true)).catch(() => { /* nächster Anlass */ });
  return flushChain;
}

/**
 * Verschickt, was verschickbar ist: für jeden wartenden Eintrag die Verwalter-
 * Geräte, die (a) einen Schlüssel haben, (b) ihn noch nicht quittiert haben,
 * (c) gerade nicht auf eine Quittung warten und (d) als erreichbar gelten — laut
 * Momentaufnahme, oder weil sich gerade ein Verwalter-Gerät angemeldet hat
 * (`anyGuardianBack`). Ein Eintrag verschwindet erst, wenn ihn jedes bekannte
 * Verwalter-Gerät quittiert hat UND wir die Geräte-Listen aller Verwalter kennen.
 *
 * Best-effort und still: Ist die WS zu oder kein Schlüssel da, passiert nichts —
 * der Eintrag bleibt liegen und kommt beim nächsten Anlass erneut dran.
 */
async function runFlush(anyGuardianBack: boolean): Promise<void> {
  if (!loadItems().length) return;
  // 1874 G: Erst das Ende am Gegenstand — und zwar VOR jedem Ausstieg unten.
  // Eine zurückgezogene Bitte soll auch dann verschwinden, wenn gerade kein
  // Verwalter erreichbar ist; sonst hinge ihr Wegfallen daran, dass jemand
  // online ist.
  pruneGoneRelays();
  const identity = loadIdentity();
  if (!identity?.deviceId) return;
  // 2912x: sealed entries whose devices all stopped being guardian devices.
  pruneEndedGuardianship();

  const recipients = guardianRecipients();
  // 2912x: who is woken, collected over ALL entries — once per device and run.
  // Before, N waiting entries meant N wake calls to the same offline devices
  // (N-1 of them came back throttled and each armed its own catch-up).
  const toWake = new Set<string>();
  // 1885: NOT AN EARLY EXIT FOR THE WHOLE RUN ANY MORE. Without a guardian key
  // an OPEN entry cannot be sealed, so for it this is still the end of the
  // line — but a SEALED entry carries its envelopes with it and needs no key at
  // all to go out. Stopping here would have left exactly the message lying that
  // was built for this very case.
  if (!recipients.length && !loadItems().some((i) => i.sealed)) return;

  for (const item of loadItems()) {
    // Which devices count for THIS entry — the frozen set of a sealed one, the
    // live set of an open one (1885, {@link recipientsOf}).
    const { deviceIds, complete } = recipientsOf(item, recipients);
    // Wer hat den Stand noch nicht quittiert — und von denen: an wen lohnt ein
    // Versand jetzt? Nicht an ein Gerät, dessen Quittung gerade unterwegs sein kann.
    const inFlight = awaitingAck.get(item.relayId) ?? new Map<string, number>();
    const missing = deviceIds.filter((id) => !item.deliveredTo.includes(id));
    // Bei einer ANMELDUNG zählt die ausstehende Quittung nicht: Wer sich gerade
    // angemeldet hat, war beim letzten Versand nicht verbunden und hat ihn
    // sicher nicht bekommen — und WELCHES Gerät sich meldet, sagt der Rahmen
    // nicht. Bedient wird darum jedes Gerät, das noch nicht quittiert hat; die
    // Wiederholungen derselben Anmeldung fängt {@link noteGuardianReturned} ab,
    // nicht eine Frist hier (1824i, vorher `RETURN_RESEND_AFTER_MS`).
    const reachable = missing.filter((id) =>
      anyGuardianBack
        ? true
        : !inFlight.has(id) && onlineNow.has(id),
    );

    if (reachable.length) {
      // Verschlossen wird für ALLE bekannten Verwalter-Geräte, nicht nur für die
      // gerade fehlenden: Die Zahl der Umschläge ist damit dieselbe wie bei einer
      // frischen Meldung. Nur für die Fehlenden zu verschließen wäre für den Server
      // ein ablesbarer Zähler — „weniger Umschläge als Geräte ⇒ hier wurde etwas
      // nachgereicht, da lag also was". Die Zusatz-Umschläge kosten nichts: der
      // Empfänger fasst Doppel ohnehin zusammen.
      //
      // 2025: JE EINTRAG GEKAPSELT. Das Verschließen kann werfen (zu großer
      // Umschlag, unbrauchbarer Schlüssel), und vorher riss ein einziger solcher
      // Eintrag den ganzen Lauf ab — alle weiteren Meldungen desselben Kindes
      // blieben liegen, still und für immer (gemessen: null Rahmen statt zwei).
      // Der Eintrag bleibt liegen und kommt beim nächsten Anlass erneut dran;
      // die anderen laufen weiter.
      //
      // 1885: A SEALED ENTRY IS NOT SEALED AGAIN. Its envelopes were built at
      // arrival and go out verbatim — the plaintext to build them from is
      // deliberately not here any more (302). It therefore also needs no
      // guardian key at this moment.
      let sealed: string[];
      if (item.sealed) {
        sealed = item.sealed;
      } else {
        try {
          // 2944c #18: a pure notice carries this device's signature over the
          // whole sealed payload (child-notice-signing.ts); other kinds unchanged.
          const out = await sealForRecipients(recipients, await signChildNotice(identity, {
            ...item.payload,
            child_id: identity.deviceId,
            relay_id: item.relayId,
          }));
          sealed = out.sealed;
          // 3642af: name whom it could not reach (or clear the name once all are).
          noteUnsealed(item.relayId, out.failed);
        } catch {
          sealed = [];
        }
      }
      // WS erst NACH dem Verschließen holen — der Krypto-Schritt ist asynchron.
      const ws: WebSocket | null =
        (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs ?? null;
      // Measured against the entry's OWN set: for a sealed entry that is the
      // number of envelopes it was built with, for an open one the live devices.
      const erwartet = item.sealed ? sealed.length : recipients.length;
      if (sealed.length !== erwartet) {
        // Entweder das Verschließen warf, oder ein Schlüssel war unbrauchbar.
        // Beides hieß bis 2025 dasselbe: nichts geht raus, und niemand erfährt es.
        logGuardianOut(relayKind(item.payload), "seal_failed", `${sealed.length}/${erwartet}`);
      }
      if (sealed.length === erwartet && sealed.length > 0 && ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "guardian_relay", sealed }));
          logGuardianOut(relayKind(item.payload), "sent", `${reachable.length} von ${deviceIds.length} Geräten`);
          // 1824: Verschickt ist NICHT zugestellt. Die Geräte warten jetzt auf ihre
          // Quittung; `deliveredTo` schreibt erst {@link handleGuardianRelayAck}.
          awaitAck(item.relayId, reachable);
        } catch {
          /* Versand fehlgeschlagen — Eintrag bleibt liegen */
        }
      }
      // sealed.length < recipients.length: ein Schlüssel war unbrauchbar. Dann geht
      // NICHTS raus und niemand wartet auf eine Quittung — sonst gälte ein Gerät als
      // bedient, das nie einen Umschlag bekam (und die Umschlag-Zahl wäre wieder
      // ein Zähler).
    }

    // 873s (FSK-Treppe, Aras-Entscheidung): Verwalter, die NICHT erreichbar sind,
    // inhaltsfrei wecken — aber nur bei einem Kind bis FSK 6. Dort darf das Kind
    // solche Dinge nicht allein entscheiden, es hängt an der Verwalter-Freigabe;
    // der Verwalter muss also sofort davon erfahren, auch wenn er offline ist.
    // Ab FSK 12 wird ohnehin nichts gesendet (3023) — außer der eigenen Bitte des
    // Kindes um ein Haus über seiner Stufe, und die weckt nicht.
    //
    // Der Eintrag bleibt in der Warteschlange liegen und geht raus, sobald der
    // Verwalter online kommt — der Weck-Ruf beschleunigt genau das. Er trägt KEINEN
    // Inhalt (nur `kind`), der Server puffert nichts (eiserne Regel).
    //
    // Bewusst NACH dem Sende-Versuch: wer gerade einen Umschlag bekam, wird hier
    // nicht geweckt — bleibt seine Quittung aus, weckt ihn {@link awaitAck}.
    const nowWaiting = awaitingAck.get(item.relayId) ?? new Map<string, number>();
    for (const id of missing) if (!nowWaiting.has(id) && !onlineNow.has(id)) toWake.add(id);

    if (complete) removeIfComplete(item.relayId, deviceIds);
    else logHeldEntry(item, deviceIds);
  }
  wakeGuardianDevices(identity, [...toWake]);
}

/**
 * Inhaltsfreier Weck-Ruf an Verwalter-Geräte — nur bis FSK 6 (873s), best-effort.
 *
 * 1824i — EIN GESCHLUCKTER WECK-RUF WIRD NACHGEHOLT. `sendWakeup` drosselt je
 * ZIEL auf einen Ruf in {@link MESSAGE_WAKEUP_THROTTLE_MS} und antwortet sonst
 * mit `'gedrosselt'`. Für diese Warteschlange war das ein stiller Ausfall:
 * gemessen (1824i) fiel der Ruf nach Ablauf der Quittungs-Frist ganz aus, wenn
 * dasselbe Gerät kurz zuvor schon einmal gerufen worden war — und ein zweiter
 * Versuch kam von allein nie. Der Ruf hier gilt einem Gerät, von dem wir WISSEN,
 * dass es die Meldung nicht hat; er wird darum genau einmal nachgeholt, sobald
 * die Drossel ihn sicher wieder durchlässt. Ein zweiter Nachschlag entsteht
 * nicht: `nachholen` schaltet ihn ab.
 */
function wakeGuardianDevices(
  identity: NonNullable<ReturnType<typeof loadIdentity>>,
  deviceIds: string[],
  nachholen = true,
): void {
  if (!deviceIds.length || guardianNotifyTier() !== "wake") return;
  try {
    const key = getSigningKey(identity);
    for (const id of deviceIds) {
      // 3313: only for entries this device has not been woken for yet.
      const relayIds = unwokenRelayIds(id);
      if (!relayIds.length) continue;
      void sendWakeup(identity.deviceId, key, id, identity.publicKeyJwk, "family").then((ergebnis) => {
        // Taken by the server, or held by the pause that sends its own
        // catch-up: this device is woken for these entries.
        if (/^2\d\d$/.test(ergebnis) || ergebnis === "pausiert") {
          markWoken(relayIds, id);
          return;
        }
        if (ergebnis !== "gedrosselt" || !nachholen) return;
        // Nur, wenn das Gerät die Meldung immer noch nicht quittiert hat —
        // `unwokenRelayIds` asks that again when the catch-up runs.
        setTimeout(() => wakeGuardianDevices(identity, [id], false), MESSAGE_WAKEUP_THROTTLE_MS);
      }).catch(() => { /* Wecken ist best-effort */ });
    }
  } catch {
    /* Wecken ist best-effort — nie den Flush der Warteschlange gefährden. */
  }
}

/**
 * 3313: the entries a wake to `deviceId` would be for — not acknowledged by it,
 * meant for it (2912x: a sealed entry carries no envelope for a device outside
 * its frozen set) and not woken for yet.
 */
function unwokenRelayIds(deviceId: string): string[] {
  return loadItems()
    .filter((i) =>
      !i.deliveredTo.includes(deviceId)
      && (!i.sealed || (i.sealedFor ?? []).includes(deviceId))
      && !(i.wokenFor ?? []).includes(deviceId))
    .map((i) => i.relayId);
}

function markWoken(relayIds: string[], deviceId: string): void {
  const items = loadItems();
  let changed = false;
  for (const item of items) {
    if (!relayIds.includes(item.relayId)) continue;
    const woken = item.wokenFor ?? [];
    if (woken.includes(deviceId)) continue;
    item.wokenFor = [...woken, deviceId];
    changed = true;
  }
  if (changed) saveItems(items);
}

/**
 * 1824: Diese Geräte haben den Stand gerade bekommen — sofern sie wirklich da
 * sind. Bleibt die Quittung {@link ACK_WAIT_MS} lang aus, gelten sie als nicht
 * erreicht: sie werden geweckt (bis FSK 6) und dürfen beim nächsten Anlass wieder
 * bedient werden. Dieser Zeitgeber sendet selbst nichts.
 */
function awaitAck(relayId: string, deviceIds: string[]): void {
  let waiting = awaitingAck.get(relayId);
  if (!waiting) { waiting = new Map(); awaitingAck.set(relayId, waiting); }
  const sentAt = Date.now();
  for (const id of deviceIds) waiting.set(id, sentAt);
  setTimeout(() => {
    const map = awaitingAck.get(relayId);
    if (!map) return;
    // Nur, wer seit DIESEM Versand nicht erneut bedient wurde — ein neuerer
    // Versand bringt seine eigene Frist mit.
    const expired = deviceIds.filter((id) => map.get(id) === sentAt);
    for (const id of expired) map.delete(id);
    if (!map.size) awaitingAck.delete(relayId);
    const item = loadItems().find((i) => i.relayId === relayId);
    const identity = loadIdentity();
    if (!item || !identity?.deviceId) return;
    wakeGuardianDevices(identity, expired.filter((id) => !item.deliveredTo.includes(id)));
  }, ackWaitMs);
}

// ── Quittung (1824) ──────────────────────────────────────────────────────────

export const GUARDIAN_RELAY_ACK_TYPE = "guardian_relay_ack";

/**
 * Was die Quittung unterschreibt — eine Stelle für beide Seiten. Das Gerät, das
 * quittiert, das Kind, an das sie geht, und der Stand, den es abgelegt hat.
 *
 * 1989 — DIESE FORM BLEIBT BYTE FÜR BYTE, WIE SIE WAR, und das ist keine
 * Bequemlichkeit. Die Konto-Größe hätte man hier anhängen können; dann prüfte
 * ein Kind-Gerät mit älterer App einen anderen String, seine Prüfung ginge nicht
 * auf, und es räumte KEINEN Eintrag mehr — dieselbe Meldung ginge bei jedem
 * Anlass erneut raus, bis dieses Gerät aktualisiert wird. Ein Stichtag, an dem
 * alle Geräte gleichzeitig umsteigen müssten, ist genau das, was **S15** und
 * **P18** hier nicht wollen. Die Zahl bekommt darum einen EIGENEN Abschnitt mit
 * eigener Unterschrift ({@link guardianRelayAccountSizeSignedData}) — dieselbe
 * Bauform, mit der die Geräte-Liste ihre Steckbriefe trägt (941) und ihren
 * Herkunfts-Beweis (1500).
 */
function guardianRelayAckSignedData(guardianDeviceId: string, childId: string, relayId: string): string {
  return guardianDeviceId + GUARDIAN_RELAY_ACK_TYPE + childId + relayId;
}

/**
 * 1989 — der EIGENE Abschnitt der Quittung: wie groß das Konto des
 * quittierenden Geräts ist. Eigener Trenner, damit er mit keiner anderen
 * Unterschrift zu verwechseln ist, und die Zahl steht darin.
 *
 * WARUM SIE ÜBERHAUPT UNTERSCHRIEBEN SEIN MUSS: Sie entscheidet, ob eine
 * wartende Kinderschutz-Meldung liegen bleibt. Stünde sie unbeglaubigt daneben,
 * setzte sie der vermittelnde Server — eine 1 ließe die Meldung verschwinden,
 * eine erfundene große Zahl ließe sie ewig liegen.
 *
 * WEGLASSEN IST KEIN AUSWEG MEHR (1989f). Die Quittung reist als offenes JSON
 * über die Signaling-Leitung (`inbox-relay.ts`) — der vermittelnde Server sieht
 * den ganzen Rahmen, und zwei Felder zu streichen kostet ihn weder einen
 * Schlüssel noch eine Unterschrift. Hier stand einmal, das sei durch **S9**
 * gedeckt; das war falsch: S9 handelt von einem ÜBERNOMMENEN Server, und hierfür
 * braucht es keine Übernahme. Eine Quittung ohne Zahl räumt darum nichts mehr,
 * und von einem Gerät, das schon einmal eine genannt hat, zählt sie gar nicht
 * ({@link handleGuardianRelayAck}). Wird an einem der beiden Felder GEDREHT,
 * zählt die ganze Quittung ebenso wenig, und der Eintrag bleibt liegen.
 */
function guardianRelayAccountSizeSignedData(
  guardianDeviceId: string,
  childId: string,
  relayId: string,
  accountSize: number,
): string {
  return `${guardianDeviceId}${GUARDIAN_RELAY_ACK_TYPE}:devices${childId}${relayId}:${accountSize}`;
}

/**
 * Verwalter-Seite: den Empfang einer Kind-Meldung quittieren — erst, NACHDEM sie
 * abgelegt ist (`handleGuardianRelay` in `use-child-actions.ts`). Über den
 * Inbox-Relay des Kindes, wie die Quittung in der Gegenrichtung
 * (`sendGuardianDeliveryAck`). Kommt sie nicht an, schickt das Kind beim nächsten
 * Anlass erneut, und dieses Gerät quittiert erneut.
 */
export async function sendGuardianRelayAck(
  identity: UserIdentity,
  childId: string,
  relayId: string,
): Promise<void> {
  const message = await buildGuardianRelayAck(identity, childId, relayId);
  // 1824i: EINMAL. `relayToInbox` wiederholt sonst bis 9 s (vier Rahmen je
  // Quittung, gemessen 1824h) — nötig ist das nur, wo es keinen zweiten Anlauf
  // gibt. Hier gibt es ihn: Geht die Quittung verloren, bleibt die Meldung beim
  // Kind liegen und kommt beim nächsten Anlass erneut, und dieses Gerät
  // quittiert erneut. Der Wiederholer wäre also ein zweiter Wiederversuch neben
  // dem gebauten.
  if (message) relayToInbox(childId, message, undefined, { once: true });
}

/** Der Rahmen der Quittung — getrennt vom Versand, damit er ohne Browser messbar ist. */
export async function buildGuardianRelayAck(
  identity: UserIdentity,
  childId: string,
  relayId: string,
): Promise<Record<string, unknown> | null> {
  if (!identity?.deviceId || !childId || !relayId) return null;
  try {
    // 1989f: how many devices this account carries — and `null` where this device
    // has no REASON to know ({@link ownAccountDeviceCount}). The count out of the
    // own list alone was not enough: right after a second device is linked, this
    // one truthfully says „1" and the child drops a report the second device
    // never had (measured 1989d). Without a reason no number goes out, and the
    // child then keeps the entry — the safe side, rather than a guessed one
    // (**A17**).
    const accountSize = (await ownAccountDeviceCount()) ?? 0;
    const signature = await signData(
      getSigningKey(identity),
      guardianRelayAckSignedData(identity.deviceId, childId, relayId),
    );
    // Eigener Abschnitt, eigene Unterschrift — die Form oben bleibt unangetastet.
    const devicesSignature = accountSize > 0
      ? await signData(
        getSigningKey(identity),
        guardianRelayAccountSizeSignedData(identity.deviceId, childId, relayId, accountSize),
      )
      : "";
    return {
      type: GUARDIAN_RELAY_ACK_TYPE,
      child_id: childId,
      device_id: identity.deviceId,
      relay_id: relayId,
      ...(devicesSignature ? { devices: accountSize, devices_signature: devicesSignature } : {}),
      signature,
    };
  } catch {
    return null;
  }
}

/**
 * Child side: accepting a receipt. It is believed only if
 *  - it goes to THIS child,
 *  - the acknowledging device is one of the own, locally anchored guardian
 *    devices ({@link guardianRecipients}) — checked with THE key the message was
 *    sealed for, not with one out of the frame (**S17**),
 *  - the signature over device, child, `relay_id` — and, since 1989, over the
 *    account size that travels with it ({@link guardianRelayAckSignedData}) —
 *    goes through,
 *  - and exactly this state is still waiting.
 * Otherwise discard silently (**S10**). A forged receipt would report a message
 * as delivered — hence the full chain.
 */
export async function handleGuardianRelayAck(msg: {
  child_id?: unknown;
  device_id?: unknown;
  relay_id?: unknown;
  devices?: unknown;
  devices_signature?: unknown;
  signature?: unknown;
}): Promise<boolean> {
  const identity = loadIdentity();
  const childId = typeof msg?.child_id === "string" ? msg.child_id : "";
  const deviceId = typeof msg?.device_id === "string" ? msg.device_id : "";
  const relayId = typeof msg?.relay_id === "string" ? msg.relay_id : "";
  const signature = typeof msg?.signature === "string" ? msg.signature : "";
  // 1989: Die Konto-Größe und ihre eigene Unterschrift, beide noch ungeprüft.
  // Fehlen beide, kann das ein Verwalter-Gerät sein, das gerade keinen Grund
  // hat, seine Konto-Größe zu kennen — oder ein Server, der die zwei Felder
  // herausgeschnitten hat. Auseinanderhalten lässt sich das nur an einem Punkt,
  // und den prüft die Zeile weiter unten: hat DIESES Gerät die Sprache schon
  // einmal gesprochen? Steht nur EINES der beiden Felder da, hat jemand daran
  // gedreht — auch das entscheidet die Prüfung unten, nicht diese Zeile.
  const claimed = typeof msg?.devices === "number" && Number.isInteger(msg.devices) && msg.devices > 0
    ? msg.devices
    : 0;
  const claimSignature = typeof msg?.devices_signature === "string" ? msg.devices_signature : "";
  const claimPresent = msg?.devices !== undefined || claimSignature !== "";
  if (!identity?.deviceId || childId !== identity.deviceId || !deviceId || !relayId || !signature) return false;
  const recipients = guardianRecipients();
  const recipient = recipients.find((r) => r.deviceId === deviceId);
  if (!recipient) return false;
  if (!loadItems().some((i) => i.relayId === relayId)) return false;
  let valid = false;
  try {
    valid = await verifyAnyIdentitySignature(
      recipient.jwk,
      signature,
      guardianRelayAckSignedData(deviceId, childId, relayId),
    );
  } catch {
    valid = false;
  }
  if (!valid) return false;
  // 1989: Der eigene Abschnitt. Halb dastehen kann er nicht — eine Zahl ohne
  // ihre Unterschrift oder eine Unterschrift ohne ihre Zahl ist ein Eingriff,
  // kein alter Stand, und dann zählt die ganze Quittung nicht: der Eintrag
  // bleibt liegen, die sichere Richtung.
  if (claimPresent) {
    if (!claimed || !claimSignature) return false;
    let claimValid = false;
    try {
      claimValid = await verifyAnyIdentitySignature(
        recipient.jwk,
        claimSignature,
        guardianRelayAccountSizeSignedData(deviceId, childId, relayId, claimed),
      );
    } catch {
      claimValid = false;
    }
    if (!claimValid) return false;
  } else if (announcedSize(deviceId) > 0) {
    // 1989f — WER DIE SPRACHE SCHON GESPROCHEN HAT, VERSTUMMT NICHT VON SELBST.
    // Eine Quittung ganz ohne Abschnitt kann von einem Gerät kommen, das seine
    // Konto-Größe gerade nicht kennt. Von einem Gerät, das sie uns schon einmal
    // unterschrieben genannt hat, kann sie das nicht: dort ist das Fehlen ein
    // Eingriff auf dem Weg, und das ist genau die billige Tür (zwei Felder aus
    // einem offenen JSON streichen). Der gebuchte Stand IST der Beleg, dass
    // dieses Gerät die Sprache spricht — ein zweiter Speicher wäre dafür nicht
    // nötig. Die Quittung zählt dann nicht, der Eintrag bleibt liegen.
    //
    // WAS DAS KOSTET, benannt statt verschwiegen: das Gerät bleibt für diesen
    // Eintrag „nicht zugestellt", bekommt ihn beim nächsten Anlass erneut und
    // quittiert erneut — geht seine Zahl dauerhaft nicht, wiederholt sich das.
    // Laut, nicht still, und ohne Verlust; die andere Richtung wäre eine
    // endgültig gelöschte Kinderschutz-Meldung (**G1**).
    logGuardianOut(relayKind(loadItems().find((i) => i.relayId === relayId)?.payload ?? {}), "ack_without_size");
    return false;
  }
  // 1989: BOOK IT FIRST, decide about the entry afterwards. This very receipt is
  // the moment in which the entry would otherwise disappear — arriving even one
  // line later, the number would be too late.
  if (claimed) noteAccountSize(deviceId, claimed);
  if (!markDelivered(relayId, deviceId)) return false;
  awaitingAck.get(relayId)?.delete(deviceId);
  // 1885: against the entry's OWN set, not against a set chosen here — a sealed
  // entry completes on its frozen devices, an open one on the live ones once the
  // device lists are known ({@link recipientsOf}).
  const item = loadItems().find((i) => i.relayId === relayId);
  if (item) {
    const { deviceIds, complete } = recipientsOf(item, recipients);
    if (complete) removeIfComplete(relayId, deviceIds);
    else logHeldEntry(item, deviceIds);
  }
  return true;
}

/**
 * 1874 G: Die Einträge streichen, deren Gegenstand weg ist ({@link relayObjectGone}).
 * Frisch laden, ändern, speichern — wie jede andere Änderung an dieser Liste.
 */
function pruneGoneRelays(): void {
  const items = loadItems();
  const bleiben = items.filter((i) => !relayObjectGone(i.payload));
  if (bleiben.length === items.length) return;
  for (const weg of items.filter((i) => !bleiben.includes(i))) {
    logGuardianOut(relayKind(weg.payload), "dropped_object_gone");
  }
  saveItems(bleiben);
}

/**
 * Quittung eintragen — frisch laden, ändern, speichern (kein Lost Update). Am
 * STAND (`relayId`), nicht am Schlüssel: ein inzwischen ersetzter Stand derselben
 * Sache hat eine andere Kennung und bleibt unberührt.
 */
function markDelivered(relayId: string, deviceId: string): boolean {
  const items = loadItems();
  const item = items.find((i) => i.relayId === relayId);
  if (!item) return false;
  if (!item.deliveredTo.includes(deviceId)) {
    item.deliveredTo = [...item.deliveredTo, deviceId];
    logGuardianOut(relayKind(item.payload), "acked", `${item.deliveredTo.length} Geräte`);
  }
  // 1885k: HIER zählt „auf dem Brett" als geschrieben, anders als beim Einreihen
  // — und das ist dieselbe Regel, nur andersherum gelesen (1889x: das Urteil
  // fällt der Aufrufer). Die Quittung ist keine dauerhafte Zusage an einen
  // Menschen, sondern Buchhaltung DIESER Liste, und die Liste liest über das
  // Brett mit. Liegt der Stand nirgends, bleibt der Eintrag als nicht
  // zugestellt stehen: das Gerät wird beim nächsten Anlass erneut bedient und
  // quittiert erneut — der sichere Zustand.
  if (saveItems(items) === "nowhere") return false;
  // 2758 (0.1.74): the child's own record learns the fold — one guardian device
  // has it. Kept there because this entry goes once EVERY device has it, and
  // the Haken must not go with it.
  noteGuardianBitteReached(relayId);
  return true;
}

/**
 * 1989f — DIE SONDE FÜR DEN EINEN ZUSTAND, DEN SONST NIEMAND SIEHT.
 *
 * Ein Eintrag, den JEDES bekannte Verwalter-Gerät quittiert hat und der
 * trotzdem liegen bleibt, sieht von außen aus wie nichts: er schickt keinen
 * Umschlag, weckt niemanden und steht in keiner Oberfläche (**P9** — die
 * Warteschlange ist nichts, was einem Menschen über einen anderen Auskunft
 * geben soll). Ohne eine Zeile hier wäre er Stille neben einer Liste, die
 * wächst (**P14**). Die Sonde ist die Stelle, an der ein Mensch nachsehen kann:
 * geräte-lokal, standardmäßig aus, und sie trägt nur Sorte und Grund.
 *
 * Zwei Gründe, und sie sind verschieden zu beheben:
 *  - `held_no_account_size` — kein Verwalter-Gerät hat uns unterschrieben
 *    gesagt, wie groß sein Konto ist. Auflösen kann das nur der Verwalter, auf
 *    seinem Gerät (App aktualisieren bzw. es einmal verbinden).
 *  - `held_devices_missing` — wir kennen weniger Geräte, als der Verwalter
 *    genannt hat. Das löst sich von selbst, sobald seine Geräte-Liste hier
 *    ankommt (direkter Kontakt mit einem seiner Geräte).
 */
function logHeldEntry(item: GuardianRelayItem, deviceIds: readonly string[]): void {
  if (!deviceIds.length) return;
  if (!deviceIds.every((id) => item.deliveredTo.includes(id))) return;   // wartet noch auf ein Gerät — der Normalfall
  let claimed = 0;
  for (const g of getVerwalter()) {
    if (!g) continue;
    claimed = Math.max(claimed, announcedSize(g));
    for (const d of getContactDevices(g)) claimed = Math.max(claimed, announcedSize(d.deviceId));
  }
  logGuardianOut(
    relayKind(item.payload),
    claimed ? "held_devices_missing" : "held_no_account_size",
    `${deviceIds.length} bekannt`,
  );
}

/** Eintrag streichen, sobald ihn jedes bekannte Verwalter-Gerät quittiert hat. */
function removeIfComplete(relayId: string, deviceIds: string[]): void {
  const items = loadItems();
  const item = items.find((i) => i.relayId === relayId);
  if (!item) return;
  // 2912x: `every` on an empty list is true — an entry measured against NO
  // device was deleted as „done 0 Geräte" without ever going out. With no
  // device there is nothing to be done with; it waits (or ends through
  // {@link pruneEndedGuardianship} / {@link dropGuardianRelaysGuardianshipEnded}).
  if (!deviceIds.length) return;
  if (!deviceIds.every((id) => item.deliveredTo.includes(id))) return;
  // Fertig heißt hier: JEDES bekannte Verwalter-Gerät hat quittiert, und die
  // Geräte-Listen sind vollständig. Das ist die einzige Zeile, die „durch" sagt.
  logGuardianOut(relayKind(item.payload), "done", `${deviceIds.length} Geräte`);
  saveItems(items.filter((i) => i.relayId !== relayId));
  awaitingAck.delete(relayId);
}

/**
 * 2758 (0.1.74) — the entry that stands under this dedupe key now: its state
 * identifier, and whether a guardian device has acknowledged it. Nothing about
 * which device or how many leaves this function (**P9**) — the fold is „one is
 * enough".
 */
export function currentGuardianRelay(payload: Record<string, unknown>): { relayId: string; reached: boolean } | null {
  const key = relayKey(payload);
  const item = key ? loadItems().find((i) => i.key === key) : undefined;
  return item ? { relayId: item.relayId, reached: item.deliveredTo.length > 0 } : null;
}

/**
 * 2758: is this exact state of an entry still waiting in the queue? 3642af:
 * `unsealed` = how many guardian devices no envelope could be built for — while
 * it is above 0 nothing of the entry goes out.
 */
export function guardianRelayWaiting(relayId: string): { reached: boolean; unsealed: number } | null {
  const item = loadItems().find((i) => i.relayId === relayId);
  return item ? { reached: item.deliveredTo.length > 0, unsealed: item.unsealedFor?.length ?? 0 } : null;
}

/** 3642af: records whom the last sealing of this entry could not reach ([] clears). */
function noteUnsealed(relayId: string, failed: string[]): void {
  const items = loadItems();
  const item = items.find((i) => i.relayId === relayId);
  if (!item) return;
  const before = item.unsealedFor ?? [];
  if (before.length === failed.length && before.every((id, n) => id === failed[n])) return;
  if (failed.length) item.unsealedFor = failed;
  else delete item.unsealedFor;
  saveItems(items);
}

/** Nur für Tests/Diagnose: was wartet gerade? */
export function loadGuardianRelays(): GuardianRelayItem[] { // test seam (2943l)
  return loadItems();
}

/** Nur für Tests: den flüchtigen Online- und Warte-Zustand zurücksetzen. */
export function resetGuardianRelayOnlineState(): void {
  onlineNow = new Set();
  awaitingAck.clear();
  lastGuardianBackRun = 0;
  if (guardianBackTimer) { clearTimeout(guardianBackTimer); guardianBackTimer = null; }
}

/** Nur für Tests: den Mindestabstand der Anmelde-Läufe setzen ({@link GUARDIAN_BACK_MIN_GAP_MS}). */
export function setGuardianBackGapForTests(ms: number): void {
  guardianBackGapMs = ms;
}

/** Nur für Tests: die Wartezeit auf eine Quittung verkürzen ({@link ACK_WAIT_MS}). */
export function setGuardianRelayAckWaitForTests(ms: number): void {
  ackWaitMs = ms;
}

/**
 * 2941: THE CHILD'S OWN PROFILE EDIT — sealed, live, never queued.
 *
 * Until 2941 this went as a plaintext server frame (`child_profile_self_edit`),
 * and the server read the nickname. It now travels like every other message of
 * the child: one envelope per guardian device inside `guardian_relay`; the
 * server sees nothing but the envelope.
 *
 * Two rules from the CEO (step T, item 3):
 *  - From FSK 12 on the child decides about its profile alone — nothing at all
 *    goes to the guardians (self-determination, same line as `isChildSelfDetermined`).
 *  - It is a courtesy notice, not a request: an offline guardian misses it and
 *    that is accepted. So it is NOT put in the outbox (no `relay_id`, no ack, no
 *    waiting copy of a name on the child device) — one send, or nothing.
 *
 * Returns true only if an envelope for every known guardian device went out.
 */
export async function sendChildProfileEditLive(nickname: string): Promise<boolean> {
  if (loadFskLevel() >= SELF_DETERMINATION_FSK) return false;
  const identity = loadIdentity();
  if (!identity?.deviceId) return false;
  const ws: WebSocket | null =
    (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs ?? null;
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  const recipients = guardianRecipients();
  if (!recipients.length) return false;
  const payload = {
    t: "child_profile_self_edit",
    child_id: identity.deviceId,
    nickname: nickname.slice(0, 64),
  };
  if (!guardianRelayPayloadFits(payload)) return false;
  let sealed: string[];
  try {
    const out = await sealForRecipients(recipients, payload);
    if (out.failed.length) return false;
    sealed = out.sealed;
  } catch {
    return false;
  }
  if (sealed.length !== recipients.length) return false;
  try {
    ws.send(JSON.stringify({ type: "guardian_relay", sealed }));
    return true;
  } catch {
    return false;
  }
}
