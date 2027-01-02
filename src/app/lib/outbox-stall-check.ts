/**
 * Träge Konto-Prüfung bei Zustell-Stau (999a).
 *
 * Es wird NICHT auf Vorrat geprüft, ob ein Kontakt-Konto noch existiert. Ein
 * vergessener Kontakt darf einfach liegen bleiben — niemand räumt ihn weg und
 * niemand meldet ihn (Aras, 903c). Gefragt wird nur, wenn es drauf ankommt:
 * wenn etwas an diesen Kontakt seit TAGEN nicht rausgeht.
 *
 * Auslöser: eine Sendung, die seit mehr als `stallAfterMs` (the core's, `deliveryNumbers()`) in der
 * lokalen Outbox liegt, ohne dass eine Verbindung zustande kam. Dann einmal
 * `GET /whoami/<id>` ({@link account-existence}); NUR bei einem eindeutigen
 * HTTP 410 wird der Kontakt als „Gelöschtes Konto" markiert
 * ({@link markContactAccountDeleted}), damit der Nutzer nicht weiter ins Leere
 * schreibt. 404 und Netzfehler ändern nichts.
 *
 * SEIT 1831 BEENDET EIN EINDEUTIGES NEIN AUCH DAS VERSUCHEN. Gibt es das Konto
 * nicht mehr, weiß das Gerät sicher, dass nichts ankommt — und dann hört es auf,
 * statt bis zur Frist weiterzuprobieren (**S2** „Warten hat eine Frist — ein
 * Nein kommt sofort"). Es gilt für ALLE Sendungen an diesen Kontakt, nicht nur
 * für die, die die Frage ausgelöst hat.
 *
 * **Die Prüfung bleibt trotzdem kein Aufräumer.** Nichts wird entfernt: jede
 * Sendung bleibt liegen, die Datei samt Bytes, und steht beim Absender als
 * „nicht zugestellt" (**P16**). Geschrieben wird allein die Frist
 * (`triesUntil`) — dasselbe Feld, das Uhr, Deckel und Sperre schreiben, also
 * kein Grund, den eine Oberfläche später doch zeigen könnte (**P9**).
 *
 * **Und nur ein EINDEUTIGES Nein zählt** (HTTP 410). Netzfehler, Zeitablauf,
 * 404, jede Antwort, die nicht genau „gibt es nicht" heißt: der Eintrag wartet
 * weiter bis zu seiner Frist. Ein voreiliges „nicht zugestellt" nähme dem
 * Absender eine Sendung, die noch angekommen wäre — im Zweifel wartet sie.
 *
 * Ein Server-Puffer kommt ohnehin nicht in Frage (S2): was wartet, wartet hier.
 * Gefragt wird nichts Neues und gespeichert wird nichts Neues — die Auskunft
 * wurde schon geholt und schon ausgewertet.
 *
 * Der Stau-Zähler hängt am Kontakt (Geräte-ID), nicht an der einzelnen Nachricht:
 *  - taucht ein Kontakt neu in der Warte-Liste auf, startet seine Uhr,
 *  - geht irgendetwas an ihn raus (Outbox leer), fällt sein Eintrag weg,
 *  - nach einer eindeutigen Server-Antwort ruht er `recheckAfterMs` (the core's) lang.
 * Die Uhr zählt also die Zeit, in der die App es wirklich versucht hat — eine
 * Woche mit geschlossener App ist kein Stau.
 *
 * Rein lokal pro Gerät; `localStorage.clear()` beim Konto-Reset räumt mit.
 *
 * 4454aj: which peers wait, their clocks, whom to ask and what an answer
 * notes are the core's (card 0 part `delivery`, `transport::delivery::stall`,
 * card 0 0.134.8). Here the ledger is read and stored through its key, the
 * facts the core weighs are read (last seen, marked deleted, asked in this
 * session), the server is asked, and a gone account is marked and its rooms'
 * trying ended — as before.
 *
 * 6359 (Aras 6307e/Q1698) — AFTER 30 DAYS THE DEVICE IS GIVEN UP. A device
 * that has waited 30 days and was not seen in that time is no longer waited
 * for: every waiting order of that device is noted „nicht zugestellt“ in the
 * sending ledger (as the ended sweep does, `ended-orders.ts`) and removed from
 * the queue — its deletion note travels, the sister devices drop it too. The
 * sender sees „Nicht zugestellt“ and can send again (**P16**). The circle
 * queues have no deadline of their own (rule 146), so before 6359 such a
 * device came back in EVERY delivery wave for good (6d614e8e15c8, silent since
 * 21.11, 5379c/6307d). What is parked for it later is given up at the next
 * pass, until the device is seen again. The give-up runs BEFORE the first
 * wait of {@link checkStalledOutboxAccounts}, so the wave the same pass opens
 * no longer sees it. Which peers are given up is the core's (`giveUp`).
 *
 * 7387 — A CLOSED HOUSE'S NOTICE ENDS THE SAME WAY. Its outbox lies in the
 * death book (card 6.87), not in a room, so its devices join the waiting peers
 * here ({@link deathWaiting}); gone, marked deleted or given up, they leave it
 * ({@link endDeathDeliveries}) and the founder's row goes. An acknowledgement
 * proves the device is there: its clock and its given-up mark go
 * ({@link noteDeviceAnswered}).
 */
import { fetchAccountStatus } from "@/app/lib/account-existence";
import { writeLocalBackground, localKey } from "@/app/lib/local-store";
import { getDeviceLastSeen } from "@/app/lib/device-last-seen";
import { isDeletedAccountContact, markContactAccountDeleted } from "@/app/lib/shared-contact-profiles";
import { endRequestsOfGone } from "@/app/lib/chat-removals";
import { endTryingForRoom } from "@/app/lib/delivery-refusal";
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import { loadOrders, removeOrders, targetDevice, targetsWithOrders } from "@/app/lib/delivery-queue";
import { noteSendingEnded } from "@/app/lib/sending-ledger";
import { noteDeviceGivenUp } from "@/app/lib/delivery-diag";
import { NO_RECEIPT, receiptOf } from "@/app/lib/circle-receipts";
import { giveUpMarks, stallGrace } from "@/app/lib/delivery-rest-rules";
import { deathWaiting, endDeathDeliveries } from "@/app/lib/space-death";

export const LEDGER_KEY = localKey("aregoland_outbox_stall", {
  stays: "transport",
  why: "Die Takt-Uhr dieses Geräts, seit wann eine Warteschlange an eine Gegenseite steht.",
});


/** Was das Gerät mit dem gespeicherten Merker tut: lassen, löschen (nichts wartet), schreiben. */
type Save = "keep" | "remove" | "write";

/**
 * Innerhalb einer Sitzung wird ein Kontakt höchstens einmal gefragt. Fängt den
 * Netzfehler-Fall ab: der schreibt `checkedAt` bewusst NICHT fort, sonst würde
 * ein Aussetzer das 7-Tage-Fenster verbrennen — ohne diesen Riegel liefe die
 * Frage dann bei jedem Flush erneut.
 */
const askedThisSession = new Set<string>();

/**
 * 6359: a device is given up only after it has waited this long in the
 * RUNNING session too. The core's clock runs on while this app is closed — a
 * person who opens the app after five weeks would otherwise give up a contact
 * at the first pass, before its line had a chance to stand (a standing line
 * marks the device seen, and a seen device is not given up).
 */
// 6359: the session grace itself is the core's (`deliveryNumbers().giveUpSessionGraceMs`, `stallGrace`).
/** 6359: since when each peer waits in this session (first pass that named it). */
const waitingThisSession = new Map<string, number>();

function loadLedger(): string | null {
  try { return localStorage.getItem(LEDGER_KEY); } catch { return null; }
}

/**
 * Die Uhr ablegen — still, aber GEFANGEN.
 *
 * **Bewusst NICHT ueber `writeLocal`** (1409h), aus demselben Grund wie die
 * Aufraeum-Marker in `chat-media.ts` und die Wetter-Zwischenspeicher: Der
 * ehrliche Weg zaehlt jede Ablehnung mit, und an diesem Zaehler haengt der
 * Riegel des Daten-Verteilers („ist bei DIESEM Vorgang etwas nicht in den
 * Speicher gekommen?", `0 App Module.md` 0.48). Diese Uhr laeuft im Hintergrund
 * auf einen Takt, nicht dort, wo ein Mensch gerade etwas ablegen wollte — sie
 * duerfte einen nebenher laufenden Abgleich nicht umstossen.
 *
 * Und der Verlust ist wirklich folgenlos: geht die Uhr verloren, faengt sie beim
 * naechsten Lauf neu an. Die Frage wird dann spaeter gestellt, nie falsch.
 */
function saveLedger(save: Save, ledger: string): void {
  if (save === "keep") return;
  try {
    if (save === "remove") localStorage.removeItem(LEDGER_KEY);
    else writeLocalBackground(LEDGER_KEY, ledger);
  } catch { /* Quota — dann startet die Uhr eben neu */ }
}

/**
 * Führt den Stau-Merker nach und fragt für die fälligen Kontakte EINMAL beim
 * Server nach, ob ihr Konto noch existiert.
 *
 * `rooms` sind die Rooms mit Wartendem — dieselbe Liste, die der zentrale
 * Wieder-Online-Flush ohnehin schon gebildet hat (kein zweiter Durchlauf über
 * den Speicher). Gibt zurück, ob ein Kontakt neu als „Gelöschtes Konto"
 * markiert wurde (dann ist die Personen-Liste schon angestoßen).
 */
export async function checkStalledOutboxAccounts(
  rooms: Iterable<string>,
  selfDeviceId: string | null | undefined,
  /** 7387: another moment only in the test mode (`house.closing-ends`). */
  now = Date.now(),
): Promise<boolean> {
  if (!selfDeviceId) return false;
  const waiting = deliveryAsk<Array<{ peer: string; rooms: string[]; waited?: number }>>({ q: "stallWaiting", me: selfDeviceId, rooms: [...rooms], closings: deathWaiting() });
  const peers = waiting.map(({ peer, waited }) => {
    const at = getDeviceLastSeen(peer);
    return { peer, seen: at ? Date.parse(at) : null, deleted: isDeletedAccountContact(peer), asked: askedThisSession.has(peer), waited };
  });
  // 7387: an account already known to be gone is not asked for again — a closing for it ends here.
  endDeathDeliveries(peers.filter((p) => p.deleted).map((p) => p.peer));
  const plan = deliveryAsk<{ ledger: string; save: Save; ask: string[]; giveUp: string[] }>({ q: "stallPlan", ledger: loadLedger(), now, peers });
  saveLedger(plan.save, plan.ledger);
  // 6359: a peer that waits no more starts its session grace afresh next time.
  // 5987i: which peers wait since when, and which have waited long enough, is the core's (`stallGrace`).
  const grace = stallGrace(waiting.map((w) => w.peer), [...waitingThisSession], plan.giveUp ?? [], now);
  waitingThisSession.clear();
  for (const [peer, since] of grace.held) waitingThisSession.set(peer, since);
  for (const peerId of grace.giveUp) {
    try { noteDeviceGivenUp(peerId, giveUpDevice(peerId)); }
    catch (err) { console.error(`[6359] Giving up "${peerId}" failed — its orders wait on:`, err); }
  }
  endDeathDeliveries(grace.giveUp);
  let ledger = plan.ledger;
  let marked = false;
  for (const peerId of plan.ask) {
    askedThisSession.add(peerId);
    const status = await fetchAccountStatus(peerId);
    // 7387: read anew — another pass or an answer may have written it while the server was asked.
    ledger = loadLedger() ?? "{}";
    const checked = deliveryAsk<{ ledger: string; save: Save; gone: boolean }>({ q: "stallChecked", ledger, peer: peerId, at: Date.now(), status });
    ledger = checked.ledger;
    saveLedger(checked.save, ledger);
    if (!checked.gone) continue;
    markContactAccountDeleted(peerId);
    endRequestsOfGone(peerId);
    marked = true;
    for (const roomId of waiting.find((w) => w.peer === peerId)?.rooms ?? []) {
      try { await endTryingForRoom(roomId); }
      catch (err) {
        console.error(`[1831] Das Nein für "${roomId}" konnte nicht geschrieben werden — die Sendung wartet bis zu ihrer Frist weiter:`, err);
      }
    }
    endDeathDeliveries([peerId]);
  }
  if (marked) {
    try { window.dispatchEvent(new CustomEvent("aregoland-contacts-changed")); } catch { /* kein window */ }
  }
  return marked;
}

/** 7387: this device answered, so it is there: its clock and a given-up mark go. */
export function noteDeviceAnswered(peerDeviceId: string): void {
  const out = deliveryAsk<{ ledger: string; save: Save }>({ q: "stallAnswered", ledger: loadLedger(), peer: peerDeviceId });
  saveLedger(out.save, out.ledger);
}

/**
 * 6359: every waiting order of this device (its own target and those of a
 * further identity, `<device>@…`) noted „nicht zugestellt“ and removed —
 * the mark first, as in the ended sweep: an order gone without it would turn
 * „nicht zugestellt“ into no state. A circle entry's sending is parked in the
 * ledger under its item's `ackId` (or „no-receipt“, `noteCircleParked`), not
 * under the order's slot id, so that one is marked too; an order's own
 * `ackId` likewise. A house copy for a member stays (6575). Returns how many orders left.
 */
export function giveUpDevice(peerDeviceId: string): number {
  if (!peerDeviceId) return 0;
  let left = 0;
  for (const target of targetsWithOrders()) {
    if (targetDevice(target) !== peerDeviceId) continue;
    // 6575: a house copy for a member waits without a period — and its order gone would read as delivered (`settleCarriedCopies`).
    const orders = loadOrders(target).filter((o) => !!o.receipt && (o.order as { source?: unknown } | null)?.source !== "space-file-copy");
    if (orders.length === 0) continue;
    for (const o of orders) {
      // 5987i: which marks the order ends is the core's (`giveUpMarks`); the circle entry's mark is read only when asked.
      const marks = giveUpMarks(o.receipt, o.order, () => {
        try { return receiptOf((o.order as { item?: unknown }).item).ackId ?? NO_RECEIPT; } catch { return null; /* no marks — the slot id stands */ }
      });
      for (const m of marks) noteSendingEnded(target, m);
    }
    left += removeOrders(target, orders.map((o) => o.receipt)).length;
  }
  return left;
}

