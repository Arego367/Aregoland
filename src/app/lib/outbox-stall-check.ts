/**
 * Träge Konto-Prüfung bei Zustell-Stau (999a).
 *
 * Es wird NICHT auf Vorrat geprüft, ob ein Kontakt-Konto noch existiert. Ein
 * vergessener Kontakt darf einfach liegen bleiben — niemand räumt ihn weg und
 * niemand meldet ihn (Aras, 903c). Gefragt wird nur, wenn es drauf ankommt:
 * wenn etwas an diesen Kontakt seit TAGEN nicht rausgeht.
 *
 * Auslöser: eine Sendung, die seit mehr als {@link STALL_AFTER_MS} in der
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
 *  - nach einer eindeutigen Server-Antwort ruht er {@link RECHECK_AFTER_MS} lang.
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
 */
import { fetchAccountStatus } from "@/app/lib/account-existence";
import { writeLocalBackground, localKey } from "@/app/lib/local-store";
import { getDeviceLastSeen } from "@/app/lib/device-last-seen";
import { isDeletedAccountContact, markContactAccountDeleted } from "@/app/lib/shared-contact-profiles";
import { endTryingForRoom } from "@/app/lib/delivery-refusal";
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import { loadOrders, removeOrders, targetDevice, targetsWithOrders } from "@/app/lib/delivery-queue";
import { noteSendingEnded } from "@/app/lib/sending-ledger";
import { noteDeviceGivenUp } from "@/app/lib/delivery-diag";
import { NO_RECEIPT, receiptOf } from "@/app/lib/circle-receipts";

const LEDGER_KEY = localKey("aregoland_outbox_stall", {
  stays: "transport",
  why: "Die Takt-Uhr dieses Geräts, seit wann eine Warteschlange an eine Gegenseite steht.",
});

/** „Einige Tage" (Aras): so lange muss etwas festhängen, bevor überhaupt gefragt wird — the core's number, named here for callers. */
export const STALL_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
/**
 * Frühestens so viel später wird derselbe Kontakt erneut gefragt. Der Stau
 * dauert an, die Frage soll trotzdem nicht bei jedem Wieder-Online rausgehen —
 * „wird damit keiner zugespammt" (Aras). The core's number, named here.
 */
export const RECHECK_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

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
export const GIVE_UP_SESSION_GRACE_MS = 10 * 60 * 1000;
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
): Promise<boolean> {
  if (!selfDeviceId) return false;
  const now = Date.now();
  const waiting = deliveryAsk<Array<{ peer: string; rooms: string[] }>>({ q: "stallWaiting", me: selfDeviceId, rooms: [...rooms] });
  const peers = waiting.map(({ peer }) => {
    const at = getDeviceLastSeen(peer);
    return { peer, seen: at ? Date.parse(at) : null, deleted: isDeletedAccountContact(peer), asked: askedThisSession.has(peer) };
  });
  const plan = deliveryAsk<{ ledger: string; save: Save; ask: string[]; giveUp: string[] }>({ q: "stallPlan", ledger: loadLedger(), now, peers });
  saveLedger(plan.save, plan.ledger);
  // 6359: a peer that waits no more starts its session grace afresh next time.
  for (const peer of [...waitingThisSession.keys()]) if (!waiting.some((w) => w.peer === peer)) waitingThisSession.delete(peer);
  for (const { peer } of waiting) if (!waitingThisSession.has(peer)) waitingThisSession.set(peer, now);
  for (const peerId of plan.giveUp ?? []) {
    if (now - (waitingThisSession.get(peerId) ?? now) < GIVE_UP_SESSION_GRACE_MS) continue;
    // What is parked for it after this give-up gets the session grace again.
    waitingThisSession.delete(peerId);
    try { noteDeviceGivenUp(peerId, giveUpDevice(peerId)); }
    catch (err) { console.error(`[6359] Giving up "${peerId}" failed — its orders wait on:`, err); }
  }
  let ledger = plan.ledger;
  let marked = false;
  for (const peerId of plan.ask) {
    askedThisSession.add(peerId);
    const status = await fetchAccountStatus(peerId);
    const checked = deliveryAsk<{ ledger: string; save: Save; gone: boolean }>({ q: "stallChecked", ledger, peer: peerId, at: Date.now(), status });
    ledger = checked.ledger;
    saveLedger(checked.save, ledger);
    if (!checked.gone) continue;
    markContactAccountDeleted(peerId);
    marked = true;
    for (const roomId of waiting.find((w) => w.peer === peerId)?.rooms ?? []) {
      try { await endTryingForRoom(roomId); }
      catch (err) {
        console.error(`[1831] Das Nein für "${roomId}" konnte nicht geschrieben werden — die Sendung wartet bis zu ihrer Frist weiter:`, err);
      }
    }
  }
  if (marked) {
    try { window.dispatchEvent(new CustomEvent("aregoland-contacts-changed")); } catch { /* kein window */ }
  }
  return marked;
}

/**
 * 6359: every waiting order of this device (its own target and those of a
 * further identity, `<device>@…`) noted „nicht zugestellt“ and removed —
 * the mark first, as in the ended sweep: an order gone without it would turn
 * „nicht zugestellt“ into no state. A circle entry's sending is parked in the
 * ledger under its item's `ackId` (or „no-receipt“, `noteCircleParked`), not
 * under the order's slot id, so that one is marked too; an order's own
 * `ackId` likewise. Returns how many orders left.
 */
export function giveUpDevice(peerDeviceId: string): number {
  if (!peerDeviceId) return 0;
  let left = 0;
  for (const target of targetsWithOrders()) {
    if (targetDevice(target) !== peerDeviceId) continue;
    const orders = loadOrders(target).filter((o) => !!o.receipt);
    if (orders.length === 0) continue;
    for (const o of orders) {
      const marks = new Set<string>([o.receipt]);
      const order = (o.order ?? {}) as { queue?: unknown; item?: unknown; ackId?: unknown };
      if (typeof order.ackId === "string" && order.ackId) marks.add(order.ackId);
      if (typeof order.queue === "string" && order.item && typeof order.item === "object") {
        try { marks.add(receiptOf(order.item).ackId ?? NO_RECEIPT); } catch { /* no marks — the slot id stands */ }
      }
      for (const m of marks) noteSendingEnded(target, m);
    }
    left += removeOrders(target, orders.map((o) => o.receipt)).length;
  }
  return left;
}

/** Nur für Tests: den Sitzungs-Riegel zurücksetzen. */
export function resetOutboxStallSession(): void {
  askedThisSession.clear();
  waitingThisSession.clear();
}
