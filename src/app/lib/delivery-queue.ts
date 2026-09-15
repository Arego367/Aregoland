/**
 * The travelling delivery queue — a pending delivery is no longer stuck on the
 * device that created it (Deckblatt 1817).
 *
 * THE POINT. Until now every one of the ~34 outboxes was `stays: "transport"`:
 * whatever waits, waits on THIS phone. A phone in the cupboard therefore held
 * up every delivery it had accepted, for as long as it stayed there. Here the
 * pending order travels over the device sync like any other data of this
 * person, and any of my own devices can deliver it.
 *
 * WHAT TRAVELS IS THE ORDER, NOT THE ENVELOPE. A finished, signed envelope is
 * bound to the device that built it and cannot travel (**S3** — no private key
 * ever leaves a device). What travels is what a sister device needs to sign and
 * encrypt the thing again with ITS OWN keys: the kind, the target, the receipt
 * identifier and the payload.
 *
 * THE ADDRESS IS THE TARGET DEVICE, NOT THE ROOM. Every existing outbox is
 * keyed by the pair room `sort([myDevice, targetDevice])` — a key that contains
 * the SENDER. On a sister device the same path to the same person is a
 * different string, so a travelling entry cannot carry it. It carries the
 * target device instead; each of my devices derives its own room from it.
 *
 * THREE RULES GOVERN WHO SENDS, AND ALL THREE ARE CHECKED LOCALLY — no device
 * ever waits for an answer from a sister device, because they see each other
 * only sporadically:
 *
 *  1. **The identifier travels and is never re-minted** ({@link DeliveryOrder.receipt}).
 *     The recipient de-duplicates on it when storing, measured over two devices
 *     of one account (1801s §1, 1817i). A device that minted a fresh identifier
 *     when resending would turn an invisible duplicate into a visible one and
 *     break the very condition this design stands on.
 *  2. **The brake** ({@link mayTryNow}) — not a lock. Whoever delivers writes
 *     the attempt into the entry; a sister device starts only after it has seen
 *     no attempt for {@link BRAKE_MS}. If the sync has not caught up, two
 *     devices deliver, and that costs bytes, not correctness. A brake that
 *     grips too late costs one delivery; a lock that opens too late costs THE
 *     delivery.
 *  3. **Recognition before delivery** ({@link mayIDeliverTo}) — a sister device
 *     delivers only to a recipient who can attribute it to the right account.
 *     A recipient who cannot sees a STRANGER, not a duplicate, and that is
 *     worse than waiting (**R1**). Cannot be established: the entry stays and
 *     the known device delivers when it comes back — exactly today's behaviour,
 *     so no regression.
 *
 * THE COUNTER IS PER ACCOUNT, AND IT CANNOT LOSE AN INCREMENT. The cap of
 * {@link ExpiryRule.quietAfter} was always meant as a total, not as a
 * number per phone — with ten devices it would otherwise be eighty attempts
 * against someone who may well have blocked us. Plain last-write-wins would
 * drop a concurrent increment and quietly turn eight into more, so the counter
 * is a map PER DEVICE, merged with `max` ({@link mergeCounters}): every device
 * only ever writes its own slot, and the total is the sum. In doubt one attempt
 * too few, never one too many.
 *
 * WHAT STAYS OUT. The device-sync outbox (`device-sync-outbox.ts`) — it IS the
 * sync between my own devices; letting it travel would build a loop. And the
 * diagnostics: what a device measures about its own resending stays on it
 * (**R10**, **S14**); only the attempt COUNTER travels, because without it the
 * diagnostics card would restart at attempt 2 on every device and lie.
 */

import { definePot, registerSyncPot, syncUpsert, syncRemove, type SyncPotSpec } from "@/app/lib/sync-engine";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { clampFutureMs } from "@/app/lib/device-sync-clock";
import { readLocalList, writeLocal, localKey } from "@/app/lib/local-store";
import { loadIdentity } from "@/app/auth/identity";
import { triesUntilFor, missingTriesUntil, type DeliveryKind } from "@/app/lib/delivery-pipeline";

const ORDERS_KEY = localKey("aregoland_delivery_queue", {
  travels: "pot",
  pot: "delivery_order",
});
const INTRO_KEY = localKey("aregoland_delivery_intro", {
  travels: "pot",
  pot: "delivery_intro",
});

const POT_DELIVERY_ORDER = definePot<DeliveryOrder>("delivery_order");
const POT_DELIVERY_INTRO = definePot<DeliveryIntro>("delivery_intro");

/** Fires after every change — local or arrived over the sync. */
export const DELIVERY_QUEUE_CHANGED = "aregoland-delivery-queue-changed";

/**
 * How long a sister device keeps its hands off after someone else's attempt.
 *
 * Derived, not chosen: an attempt note reaches a sister device over the mesh
 * live, and at worst with the self-heal tick (`PERIODIC_HEAL_MS`, 30 s). On top
 * of that the delivering device is still waiting for its receipt — up to 30 s
 * for a file (`FILE_DELIVERY_ACK_TIMEOUT_MS`). 30 + 30, plus one more heal tick
 * as headroom, is 90 s.
 *
 * It sits BESIDE the local throttle in `contact-delivery.ts`
 * (`RESEND_THROTTLE_MS`, 15 s), it does not replace it: that one is in memory
 * and keyed by the pair room, so it carries the sender's own device id and
 * cannot travel. The local one grips first and guards against two resend paths
 * on the SAME device; this one guards against two DEVICES.
 */
export const BRAKE_MS = 90_000;

/** A delivery that is waiting — the order, not the envelope. */
export interface DeliveryOrder {
  /** `<target>|<receipt>` — the same string on every device of this account. */
  id: string;
  /** The row of the delivery door this went out under. */
  kind: DeliveryKind;
  /** The TARGET DEVICE. Never a room (see the head of this file). */
  target: string;
  /** What the recipient acknowledges — minted once, never re-minted. */
  receipt: string;
  /** What a sister device needs to sign and send this again. */
  order: Record<string, unknown>;
  /** ISO — when this was first queued. A re-queue leaves it standing. */
  queuedAt: string;
  /**
   * The device that created the order — and therefore the one device the target
   * demonstrably knows: the order arose while this device was delivering to it
   * through an established pair room. It is the fallback of
   * {@link mayIDeliver}, and it is what keeps this rebuild free of a regression.
   */
  createdBy: string;
  /** ISO — last real change, the field the sync orders by. */
  updatedAt: string;
  /**
   * Until when this order is tried — the deadline column of the delivery door
   * (1831, `expiry`). Written once when the order is queued and never
   * recomputed; a deadline recomputed on every read would never run out.
   *
   * Three things lower it to „now", and all three write THIS field: the
   * deadline itself, the cap of unacknowledged runs, and a recipient who has
   * blocked the sender. Afterwards nothing in the entry says WHICH it was —
   * the state carries no reason, not even a machine-readable one (**P9**).
   *
   * Missing on entries from before 1831; they get theirs on the next pass of
   * their queue ({@link ensureOrderDeadlines}).
   */
  triesUntil?: number;
  /** Successful send runs without a receipt, per device. Merged with `max`. */
  attemptsBy: Record<string, number>;
  /** ISO of the last attempt, per device. Merged with `max`. Drives the brake. */
  triedBy: Record<string, string>;
}

/**
 * „This target holds our attested device list" — the fact rule 3 stands on.
 *
 * A sister device cannot introduce ITSELF: the recipient accepts a device list
 * only from a device it already knows (`isRosterPeer`). So the only device that
 * can establish the fact is one the recipient already knows — and then it says
 * so here, and the note travels like the order next to it.
 *
 * **IT HANGS ON THE RECEIPT, NOT ON THE SENDING** (1817m/1817o). „The line took
 * the bytes" is not „the recipient stored it": measured, `sendDeviceRoster`
 * returns `true` to someone who does not know us at all, nothing arrives, and
 * the note would still be written. A wrong yes here does not cost a duplicate,
 * it opens the gate — the sister device delivers to someone who cannot place
 * it, and a STRANGER appears in the conversation, possibly a child's (**R1**).
 * The slope is one-sided: a wrong NO only means the entry waits for the known
 * device, which is today's behaviour.
 *
 * This is my own devices speaking for each other, which is exactly the trust
 * model of the device sync (all linked devices are the same person). It is NOT
 * a claim from outside: nothing a stranger sends can write this pot — and what
 * the far side says, it says through a receipt on its own line, not through a
 * field it filled in.
 */
export interface DeliveryIntro {
  /** The target device that acknowledged our account list. */
  id: string;
  /**
   * `true` only when the recipient acknowledged that it stored the list
   * **attested**. A list without proof is stored as a claim and carries no
   * permission — the gate must not read the two as the same thing (**S17**).
   */
  attested: boolean;
  updatedAt: string;
}

function emitChanged(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(DELIVERY_QUEUE_CHANGED)); } catch { /* no window */ }
}

function nowIso(): string {
  return new Date().toISOString();
}

function myDeviceId(): string {
  return loadIdentity()?.deviceId ?? "";
}

export function orderId(target: string, receipt: string): string {
  return `${target}|${receipt}`;
}

function readOrders(): DeliveryOrder[] {
  return readLocalList<DeliveryOrder>(ORDERS_KEY).filter(
    (o): o is DeliveryOrder => !!o && typeof o.id === "string" && typeof o.target === "string",
  );
}

function writeOrders(list: DeliveryOrder[]): boolean {
  const written = writeLocal(ORDERS_KEY, JSON.stringify(list));
  emitChanged();
  return written;
}

/**
 * Per-device counters merged with `max` — the reason the account-wide cap holds.
 *
 * Every device writes only its own slot, so two devices delivering at the same
 * moment cannot overwrite each other; taking the larger of the two is then
 * simply „whatever really happened". A plain last-write-wins on one number
 * would drop one of the increments, and the cap would let through more than
 * eight attempts without anyone noticing.
 */
function mergeCounters<T extends string | number>(
  mine: Record<string, T> | undefined,
  theirs: Record<string, T> | undefined,
): Record<string, T> {
  const out: Record<string, T> = { ...(mine ?? {}) };
  for (const [dev, v] of Object.entries(theirs ?? {})) {
    const have = out[dev];
    if (have === undefined || v > have) out[dev] = v;
  }
  return out;
}

/**
 * Die Versuchs-Zeiten eines fremden Geräts auf „jetzt" klemmen, wenn sie in der
 * Zukunft liegen (1817p, Fund 3).
 *
 * {@link mayTryNow} rechnet `jetzt − t < BRAKE_MS` gegen einen Zeitstempel, den
 * ein ANDERES Gerät geschrieben hat. Geht dessen Uhr zehn Minuten vor, bremst
 * der Eintrag nicht 90 Sekunden, sondern zehneinhalb Minuten — und die
 * abgeleitete Zahl in der Card wäre keine mehr. Der Verteiler klemmt Zukunft an
 * anderer Stelle schon so ({@link clampFutureMs}, dieselbe 5-Minuten-Toleranz
 * wie überall); hier geschieht es beim ZUSAMMENFÜHREN, damit der geklemmte Wert
 * abgelegt wird und nicht jede Lesestelle es noch einmal tun muss.
 *
 * Das ist Robustheit, keine Sicherheit: es geht um eine falsch gestellte Uhr auf
 * einem eigenen Gerät, nicht um einen Angreifer.
 */
function clampTimes(times: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [dev, at] of Object.entries(times ?? {})) {
    const t = Date.parse(at);
    out[dev] = Number.isFinite(t) ? new Date(clampFutureMs(t)).toISOString() : at;
  }
  return out;
}

/** The total number of attempts across all my devices — what the cap reads. */
export function attemptsOf(order: DeliveryOrder): number {
  return Object.values(order.attemptsBy ?? {}).reduce((a, b) => a + (b || 0), 0);
}

/** The waiting orders for one target device, oldest first. */
export function loadOrders(target: string): DeliveryOrder[] {
  if (!target) return [];
  return readOrders()
    .filter((o) => o.target === target)
    .sort((a, b) => (a.queuedAt < b.queuedAt ? -1 : a.queuedAt > b.queuedAt ? 1 : 0));
}

/** Every target device that has something waiting. */
export function targetsWithOrders(): string[] {
  return Array.from(new Set(readOrders().map((o) => o.target))).filter(Boolean);
}

/**
 * Queue an order — idempotent per {@link orderId}.
 *
 * An entry that is already there stays untouched, counters included: the door
 * parks before sending and a retry may call this again, and a reset counter
 * would lift the cap every time.
 *
 * `false` means exactly „nothing was parked here" and the delivery door carries
 * it into its result — a caller that cannot park says so rather than leaving a
 * silent yes behind (**P16**).
 */
export function enqueueOrder(
  kind: DeliveryKind,
  target: string,
  receipt: string,
  order: Record<string, unknown>,
  /**
   * Schon gezählte Versuche dieses Geräts — nur für den Umzug der alten,
   * geräte-lokalen Warteschlangen. Ohne ihn bekäme jeder wartende Eintrag beim
   * Umstieg acht frische Versuche, und der Deckel ist das Einzige, was ein
   * endloses Senden gegen eine blockierende Gegenseite beendet (1817p, Fund 2).
   */
  schonVersucht = 0,
): boolean {
  if (!target || !receipt) return false;
  const id = orderId(target, receipt);
  const all = readOrders();
  if (all.some((o) => o.id === id)) return true; // liegt schon — vorgemerkt ist vorgemerkt
  const entry: DeliveryOrder = {
    id, kind, target, receipt, order,
    queuedAt: nowIso(), updatedAt: nowIso(), createdBy: myDeviceId(),
    // The deadline is stamped HERE, at the one moment the order comes into
    // being — not at the first send attempt. Whoever cannot reach the other
    // side at all would otherwise never start a clock (1831).
    triesUntil: triesUntilFor(kind) ?? undefined,
    attemptsBy: schonVersucht > 0 && myDeviceId() ? { [myDeviceId()]: schonVersucht } : {},
    triedBy: {},
  };
  all.push(entry);
  if (!writeOrders(all)) return false; // nothing stored ⇒ nothing announced (1409f)
  syncUpsert(POT_DELIVERY_ORDER, entry);
  return true;
}

/** Change the payload of a waiting order (an edit before the delivery). */
export function updateOrder(
  target: string,
  receipt: string,
  patch: (order: Record<string, unknown>) => Record<string, unknown>,
): void {
  const id = orderId(target, receipt);
  const all = readOrders();
  const idx = all.findIndex((o) => o.id === id);
  if (idx < 0) return;
  const next: DeliveryOrder = { ...all[idx], order: patch(all[idx].order), updatedAt: nowIso() };
  all[idx] = next;
  if (!writeOrders(all)) return;
  syncUpsert(POT_DELIVERY_ORDER, next);
}

/**
 * Note one send run of THIS device and return the new account-wide total.
 *
 * Writes only this device's own slot — that is what makes the counter safe
 * against two devices delivering at the same time.
 */
export function noteAttempt(target: string, receipt: string): number {
  const me = myDeviceId();
  if (!me) return 0;
  const id = orderId(target, receipt);
  const all = readOrders();
  const idx = all.findIndex((o) => o.id === id);
  if (idx < 0) return 0;
  const before = all[idx];
  const next: DeliveryOrder = {
    ...before,
    attemptsBy: { ...before.attemptsBy, [me]: (before.attemptsBy?.[me] ?? 0) + 1 },
    triedBy: { ...before.triedBy, [me]: nowIso() },
    updatedAt: nowIso(),
  };
  all[idx] = next;
  if (!writeOrders(all)) return attemptsOf(before);
  syncUpsert(POT_DELIVERY_ORDER, next);
  return attemptsOf(next);
}

/**
 * Set the deadline of the waiting orders for one target — the ONE way the
 * trying ever ends (1831, column `expiry`).
 *
 * Two calls, one field:
 *  - **without `until`** — only orders that carry no deadline yet get one, from
 *    their own row. That is the stock from before 1831; they start their seven
 *    days at the first pass of the queue that sees them (**S15**).
 *  - **with `until`** — every order of this target is pulled down to that
 *    moment, never pushed out (`Math.min`). This is what a refusal writes: the
 *    recipient has blocked the sender, the device knows nothing will arrive,
 *    and the trying ends at once (**S2**). It writes the same field as the
 *    clock, so afterwards no data says which of the two it was.
 *
 * The change travels like any other change of the order: a sister device that
 * gets it stops too, and it stops for the same reason it cannot read off.
 * Writes nothing when nothing changes.
 */
export function setOrderDeadlines(target: string, until?: number, receipt?: string): void {
  if (!target) return;
  const now = Date.now();
  const all = readOrders();
  const touched: DeliveryOrder[] = [];
  const next = all.map((o) => {
    if (o.target !== target) return o;
    // `receipt` narrows it to ONE order — that is the cap, which counts per
    // order and says nothing about the order next to it.
    if (receipt !== undefined && o.receipt !== receipt) return o;
    const wanted = until === undefined
      ? missingTriesUntil(o.kind, o.triesUntil, now)
      : Math.min(o.triesUntil ?? Number.POSITIVE_INFINITY, until);
    if (wanted === null || wanted === o.triesUntil) return o;
    const changed: DeliveryOrder = { ...o, triesUntil: wanted, updatedAt: nowIso() };
    touched.push(changed);
    return changed;
  });
  if (touched.length === 0) return;
  if (!writeOrders(next)) return; // nothing stored ⇒ nothing announced (1409f)
  for (const o of touched) syncUpsert(POT_DELIVERY_ORDER, o);
}

/**
 * Remove delivered orders and return what was REALLY removed.
 *
 * This is the receipt clearing the entry everywhere: the local removal goes out
 * as a deletion note over the sync, and that clears it on every device
 * (`device-sync-tombstones.ts`) — no new mechanism.
 */
export function removeOrders(target: string, receipts: string[]): DeliveryOrder[] {
  const ids = new Set(receipts.map((r) => orderId(target, r)));
  const all = readOrders();
  const removed = all.filter((o) => ids.has(o.id));
  if (removed.length === 0) return [];
  if (!writeOrders(all.filter((o) => !ids.has(o.id)))) return [];
  for (const o of removed) syncRemove(POT_DELIVERY_ORDER, o.id);
  return removed;
}

// ── Rule 2: the brake ────────────────────────────────────────────────────────

/**
 * May THIS device start on this order right now?
 *
 * `false` only while ANOTHER device's attempt is fresher than {@link BRAKE_MS}.
 * My own attempt never brakes me — the local throttle in `contact-delivery.ts`
 * does that, with its own, shorter clock.
 */
export function mayTryNow(order: DeliveryOrder, now: number = Date.now()): boolean {
  const me = myDeviceId();
  for (const [dev, at] of Object.entries(order.triedBy ?? {})) {
    if (dev === me) continue;
    const t = Date.parse(at);
    if (Number.isFinite(t) && now - t < BRAKE_MS) return false;
  }
  return true;
}

// ── Rule 3: recognition before delivery ──────────────────────────────────────

function readIntros(): DeliveryIntro[] {
  return readLocalList<DeliveryIntro>(INTRO_KEY).filter(
    (i): i is DeliveryIntro => !!i && typeof i.id === "string",
  );
}

/**
 * Note that this target has been given our ATTESTED account device list — so it
 * can attribute every device of this account, mine included.
 *
 * Called by the device that really sent the list, and only after the send
 * succeeded: a note for something that did not go out would be the silent yes
 * that **P16** forbids.
 */
export function noteIntroduced(target: string, attested: boolean): void {
  if (!target) return;
  const all = readIntros();
  const idx = all.findIndex((i) => i.id === target);
  // Nur nach OBEN: eine beglaubigte Ablage bleibt beglaubigt, bis der Kontakt
  // weg ist. Eine spätere Behauptungs-Quittung (etwa weil der Konto-Schlüssel
  // gerade nicht zur Hand war) darf den Beweis nicht abwerten — sie sagt nichts
  // über den Beweis, den die Gegenseite schon liegen hat.
  if (idx >= 0 && (all[idx].attested || !attested)) return;
  const entry: DeliveryIntro = { id: target, attested, updatedAt: nowIso() };
  if (idx >= 0) all[idx] = entry; else all.push(entry);
  if (!writeLocal(INTRO_KEY, JSON.stringify(all))) return;
  syncUpsert(POT_DELIVERY_INTRO, entry);
}

/**
 * 1817: Die zwei Quittungs-Kennungen der Geräte-Liste — und wie man sie
 * zurückliest.
 *
 * **EINE QUITTUNG GILT NUR DA, WO WIR HINGESENDET HABEN** (1817u/1817w). Die
 * Kennung trägt ihr Ziel in sich, und das reichte NICHT: gemessen konnte
 * Mallory — ein ganz gewöhnlicher Kontakt — `roster-intro|a|<Ben>` auf IHRER
 * Leitung zurückwerfen, und das Tor für Ben ging auf. Anna stellte danach von
 * ihrem Tablet an Ben zu, der Anna nicht zuordnen kann: derselbe Fremde im
 * Verlauf wie in 1817k, nur über einen zweiten Eingang.
 *
 * Darum zwei Riegel, und beide rechnen statt zu glauben (**S13**, **S17**):
 *  1. Das Ziel in der Kennung MUSS die Gegenseite dieser Leitung sein. Was aus
 *     Mallorys Raum kommt, kann nur über Mallory etwas sagen.
 *  2. Wir müssen dort auch wirklich etwas hingeschickt haben — eine offene
 *     Vorstellung. Sonst öffnete eine Gegenseite das Tor allein dadurch, dass
 *     sie eine Kennung erfindet, die wir nie ausgegeben haben.
 *
 * Die offenen Vorstellungen leben nur in dieser Sitzung: die Quittung kommt
 * unmittelbar auf derselben Leitung zurück. Geht sie verloren, bleibt das Tor
 * zu und die nächste Listen-Zustellung setzt sie neu — die harmlose Richtung.
 */
const ROSTER_ACK = "roster-intro|";
export { ROSTER_ACK };

/** Ziel → die Kennungen, die dieses Gerät gerade offen hat. */
const offeneVorstellungen = new Map<string, Set<string>>();

/**
 * Eine Vorstellung an dieses Ziel eröffnen — gibt die zwei Kennungen zurück,
 * die ins Paket gehören. Nur eine davon kommt zurück.
 */
export function openRosterIntro(target: string): { claim: string; attested: string } {
  const claim = `${ROSTER_ACK}c|${target}`;
  const attested = `${ROSTER_ACK}a|${target}`;
  const offen = offeneVorstellungen.get(target) ?? new Set<string>();
  offen.add(claim);
  offen.add(attested);
  offeneVorstellungen.set(target, offen);
  return { claim, attested };
}

/**
 * Eine zurückgekommene Kennung lesen — `null`, wenn sie keine Vorstellung ist,
 * nicht von DIESER Gegenseite handelt, oder wir hier gar nichts offen haben.
 *
 * `peer` ist die Gegenseite der Leitung, auf der die Quittung ankam. Der
 * Aufrufer leitet sie aus dem Raum ab; dieses Modul kennt keine Räume.
 */
export function readRosterAckId(peer: string, id: string): { target: string; attested: boolean } | null {
  if (!peer || !id.startsWith(ROSTER_ACK)) return null;
  const rest = id.slice(ROSTER_ACK.length);
  const stufe = rest.slice(0, 1);
  const target = rest.slice(2);
  if ((stufe !== "a" && stufe !== "c") || !target) return null;
  // Riegel 1: nur über sich selbst.
  if (target !== peer) return null;
  // Riegel 2: nur, was wir wirklich ausgegeben haben.
  if (!offeneVorstellungen.get(peer)?.has(id)) return null;
  offeneVorstellungen.delete(peer);
  return { target, attested: stufe === "a" };
}

/**
 * Die Vorstell-Notiz eines Ziels wegnehmen — und mit ihr die wartenden Aufträge.
 *
 * Gerufen, wenn ein Mensch entfernt wird. Zwei Gründe, und der zweite wiegt
 * mehr: die Tatsache VERALTET (die Gegenseite vergisst unsere Liste, unsere
 * Notiz behauptete weiter, sie könne uns zuordnen — das Tor stünde auf einer
 * Tatsache offen, die es nicht mehr gibt), und ohne das Wegnehmen entstünde
 * eine Liste jeder Kennung, der wir uns je vorgestellt haben, ohne Frist, auf
 * allen eigenen Geräten (**R6**).
 *
 * Wer einen Menschen entfernt, schickt ihm nichts mehr — darum fallen die
 * Aufträge im selben Zug.
 */
export function forgetTarget(target: string): void {
  if (!target) return;
  const all = readIntros();
  const rest = all.filter((i) => i.id !== target);
  if (rest.length !== all.length && writeLocal(INTRO_KEY, JSON.stringify(rest))) {
    syncRemove(POT_DELIVERY_INTRO, target);
  }
  removeOrders(target, loadOrders(target).map((o) => o.receipt));
}

/**
 * Jede Notiz wegräumen, deren Ziel kein Mensch mehr ist, mit dem wir verbunden
 * sind — die Frist dieser Angabe ist die Verbindung selbst, kein Datum.
 *
 * Läuft beim Start. Der Aufrufer bringt die Frage mit (`isRosterPeer`), weil
 * die Antwort aus den Kontakten kommt und dieses Modul sie nicht kennen soll.
 *
 * **Nur die NOTIZ, nicht die Aufträge** — anders als {@link forgetTarget}. Der
 * Unterschied ist der Zeitpunkt: das Entfernen eines Menschen ist eine
 * Entscheidung, dieser Lauf hier ist eine Aufräumung beim Start, und stünde die
 * Kontakt-Liste in dem Moment einmal leer da (Wiederherstellung, halb geladenes
 * Konto), löschte er wartende Zustellungen, die niemand aufgegeben hat. Eine zu
 * viel weggenommene Notiz schließt nur das Tor und wird beim nächsten
 * Listen-Austausch neu gesetzt — das ist die harmlose Richtung.
 */
export function pruneIntros(stillConnected: (target: string) => boolean): number {
  const all = readIntros();
  const bleibt = all.filter((i) => stillConnected(i.id));
  if (bleibt.length === all.length) return 0;
  const weg = all.filter((i) => !stillConnected(i.id));
  if (!writeLocal(INTRO_KEY, JSON.stringify(bleibt))) return 0;
  for (const i of weg) syncRemove(POT_DELIVERY_INTRO, i.id);
  return weg.length;
}

/**
 * May THIS device deliver this order — can the recipient place it?
 *
 * Yes in exactly two cases, and both are knowable here without asking anyone:
 *  - **I created it.** Then the target knows me: the order arose while I was
 *    delivering to it through an established pair room. This is the fallback
 *    that keeps the rebuild free of a regression — today the entry waits for
 *    this very device anyway, so „only the creator" is exactly today.
 *  - **One of my devices introduced us** ({@link noteIntroduced}): the target
 *    has our attested account list and can attribute every device in it. A
 *    sister device could never establish this itself — the recipient accepts a
 *    device list only from a device it already knows.
 *
 * Otherwise no, and „no" means the entry STAYS. That matters more than it
 * sounds: a recipient who cannot attribute the sender does not see a duplicate,
 * it sees a STRANGER — measured, two entries in two conversations (1817i,
 * Zeile 28). In an app that teaches a child that an unknown sender is an
 * unknown sender, a delivery path that regularly manufactures strangers out of
 * known contacts teaches the opposite (**R1**).
 */
export function mayIDeliver(order: DeliveryOrder): boolean {
  if (!order?.target) return false;
  if (order.createdBy && order.createdBy === myDeviceId()) return true;
  if (KINDS_NOT_TRAVELLING_YET.has(order.kind)) return false;
  // Nur die BEGLAUBIGTE Ablage öffnet das Tor. Eine Behauptung trägt beim
  // Empfänger keine Berechtigung, und die Kreis-Sorten rechnen ohnehin über den
  // Beleg — ein Tor, das beides gleich behandelt, wäre beim nächsten Umzug in
  // der teuren Richtung falsch (**S17**).
  return readIntros().some((i) => i.id === order.target && i.attested === true);
}

/**
 * Sorts that lie in the pot but that only their CREATOR delivers — for now.
 *
 * `group-message` is here for one reason, and it is not a property of the sort:
 * the circle text shares its storage with the 1:1 text, so moving one moved the
 * other. Its durability is being rebuilt in a different Deckblatt (1758, still
 * open — who acknowledges, per target), and two rebuilds on the same wire pull
 * against each other. The entry therefore travels and is visible on every
 * device; only taking over is held back, which leaves the circle text behaving
 * exactly as it does today.
 *
 * This is not a switch someone may flip past (**S12**): it is read inside
 * {@link mayIDeliver}, so a caller cannot deliver around it.
 */
const KINDS_NOT_TRAVELLING_YET: ReadonlySet<DeliveryKind> = new Set<DeliveryKind>(["group-message"]);

// ── Registration at the sync engine ──────────────────────────────────────────

/**
 * Register both pots. Idempotent; called once at app start.
 *
 * The orders pot does NOT use {@link registerJsonArrayPot}: that one replaces
 * an entry wholesale by last-write-wins, and the per-device counters have to
 * MERGE instead (see {@link mergeCounters}). Everything else about the entry is
 * plain last-write-wins over `updatedAt`, exactly as elsewhere.
 */
export function initDeliveryQueueSync(): void {
  registerSyncPot<DeliveryOrder>(deliveryOrderPot);
  registerSyncPot<DeliveryIntro>(deliveryIntroPot);
}

/**
 * The orders pot as it registers itself. Named instead of inline so a run can
 * drive the RECEIVING side (`applyUpsert`) directly — the engine does not hand
 * a registered pot back out, and the counter merge is exactly the thing that
 * has to be measured from both directions.
 */
export const deliveryOrderPot: SyncPotSpec<DeliveryOrder> = {
  pot: POT_DELIVERY_ORDER,
  idOf: (o) => o.id,
  updatedAtOf: (o) => o.updatedAt ?? "",
  readState: () => readOrders(),
  applyUpsert(incoming) {
    if (!incoming?.id || !incoming.target || !incoming.receipt) return false;
    // EINE LÖSCH-NOTIZ AUF EINEM AUFTRAG IST ENDGÜLTIG (1817p, Fund 4).
    //
    // Die allgemeine Regel des Verteilers ist „jünger als die Notiz heißt keine
    // Wiederbelebung" — richtig für Daten, falsch für eine Zustellung. Ein
    // Auftrag fällt aus genau drei Gründen weg, und alle drei sind endgültig:
    // die Quittung ist da, der Deckel ist erreicht, oder die Frist ist um. Ein
    // Schwestergerät, das davon noch nichts wusste und gerade seinen Versuch
    // vermerkt hat, hat damit den JÜNGEREN Stand — und holte den Auftrag
    // zurück. Gemessen kam er mit nur SEINEM Zähler wieder, aus 3 + 1 wurde 1:
    // der Deckel, der einen Blockierten davon abhält, endlos gegen sein Opfer
    // zu senden, finge von vorn an. Die Kennung eines Auftrags ist Ziel +
    // Quittung und kommt nie ein zweites Mal vor, also verliert diese Härte
    // nichts.
    if (tombstonedAt(POT_DELIVERY_ORDER, incoming.id) > 0) return false;
    const all = readOrders();
    const idx = all.findIndex((o) => o.id === incoming.id);
    if (idx < 0) {
      all.push({
        ...incoming,
        attemptsBy: incoming.attemptsBy ?? {},
        triedBy: clampTimes(incoming.triedBy),
      });
      return writeOrders(all);
    }
    const mine = all[idx];
    // Counters merge, the rest is last-write-wins. The merge runs in BOTH
    // directions and in both orders of arrival — that is the whole point: an
    // attempt that a sister device counted must not fall away just because my
    // copy of the entry happens to be the newer one.
    const neuer = Date.parse(incoming.updatedAt ?? "") > Date.parse(mine.updatedAt ?? "");
    all[idx] = {
      ...(neuer ? incoming : mine),
      attemptsBy: mergeCounters(mine.attemptsBy, incoming.attemptsBy),
      triedBy: mergeCounters(mine.triedBy, clampTimes(incoming.triedBy)),
    };
    return writeOrders(all);
  },
  applyRemove(id) {
    const all = readOrders();
    const next = all.filter((o) => o.id !== id);
    if (next.length === all.length) return false;
    return writeOrders(next);
  },
};

/** Dasselbe für die Vorstell-Notiz. */
export const deliveryIntroPot: SyncPotSpec<DeliveryIntro> = {
  pot: POT_DELIVERY_INTRO,
  idOf: (i) => i.id,
  updatedAtOf: (i) => i.updatedAt ?? "",
  readState: () => readIntros(),
  applyUpsert(incoming) {
    if (!incoming?.id) return false;
    const all = readIntros();
    if (all.some((i) => i.id === incoming.id)) return false;
    all.push(incoming);
    return writeLocal(INTRO_KEY, JSON.stringify(all));
  },
  applyRemove(id) {
    const all = readIntros();
    const next = all.filter((i) => i.id !== id);
    if (next.length === all.length) return false;
    return writeLocal(INTRO_KEY, JSON.stringify(next));
  },
};
