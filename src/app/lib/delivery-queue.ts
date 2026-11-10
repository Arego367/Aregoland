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
 *  2. **The brake** ({@link takeBrakeTurn}) — not a lock. Whoever delivers counts
 *     the attempt in the entry; a sister device that sees that count rise holds
 *     off for {@link BRAKE_MS}, measured by ITS OWN clock — no decision between
 *     my devices hangs on a foreign clock. If the sync has not caught up, two
 *     devices deliver, and that costs bytes, not correctness. A brake that
 *     grips too late costs one delivery; a lock that opens too late costs THE
 *     delivery.
 *  3. **Recognition before delivery** ({@link mayIDeliver}) — a sister device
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

import { definePot, registerSyncPot, syncUpsert, syncRemove, syncRemoveMany, type SyncPotSpec } from "@/app/lib/sync-engine";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { readLocal, writeLocal, placeLocal, localKey, type LocalPlacement } from "@/app/lib/local-store";
import { loadIdentity } from "@/app/auth/identity";
import type { OrderCarry } from "@/app/lib/nest/nest-carry-send";
import { ownIdentityForDevice, ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { knownKind, travellingKind, triesUntilFor, missingTriesUntil, type DeliveryKind } from "@/app/lib/delivery-pipeline";

const ORDERS_KEY = localKey("aregoland_delivery_queue", {
  travels: "pot",
  pot: "delivery_order",
});
/**
 * 4348: the key the orders lie under — for the notice of a full store
 * (`storage-watch-keys.ts`): since the circle queues lie here, a refused
 * write of a circle entry is a refused write of THIS key.
 */
export const DELIVERY_QUEUE_STORAGE_KEY: string = ORDERS_KEY;
const INTRO_KEY = localKey("aregoland_delivery_intro", {
  travels: "pot",
  pot: "delivery_intro",
});

const POT_DELIVERY_ORDER = definePot<DeliveryOrder>("delivery_order");
const POT_DELIVERY_INTRO = definePot<DeliveryIntro>("delivery_intro");

/** Fires after every change — local or arrived over the sync. */
export const DELIVERY_QUEUE_CHANGED = "aregoland-delivery-queue-changed";

/**
 * How long a sister device keeps its hands off after it has SEEN someone else's
 * attempt — measured on its own clock, from the moment it looked.
 *
 * Derived, not chosen: what I see may be up to one self-heal tick old
 * (`PERIODIC_HEAL_MS`, 30 s), the other device may still be waiting for its
 * receipt — up to 30 s for a file (`FILE_DELIVERY_ACK_TIMEOUT_MS`) — and one
 * more tick as headroom. 30 + 30 + 30 is 90 s.
 *
 * Since 1817y this really is 90 s and not a span: the number used to be compared
 * against a timestamp a foreign device wrote, and a clock running fast or slow
 * turned it into anything between 0 and several minutes. Now only one clock
 * occurs.
 *
 * It sits BESIDE the local throttle in `contact-delivery.ts`
 * (`RESEND_THROTTLE_MS`, 15 s), it does not replace it: that one is in memory
 * and keyed by the pair room, so it carries the sender's own device id and
 * cannot travel. The local one grips first and guards against two resend paths
 * on the SAME device; this one guards against two DEVICES.
 */
export const BRAKE_MS = 90_000;

/**
 * Welche Warteschlange einen Auftrag fuehrt. 4348: `circle` — the circle queues
 * that wait for a receipt (`circle-pot.ts`); each of its orders names its queue
 * in `order.queue`. 4349: `chat` — the chat signals (correction, deletion of a
 * message, deletion of a chat for both, `chat-signals.ts`), laid the same way.
 * 4350a: `house` — a Haus's booking and absence sync (`booking-pending.ts`,
 * `absence-pending.ts`), laid the same way.
 */
export type DeliveryFamily = "text" | "task" | "calendar" | "circle" | "chat" | "house";

/** A delivery that is waiting — the order, not the envelope. */
export interface DeliveryOrder {
  /** `<target>|<receipt>` — the same string on every device of this account. */
  id: string;
  /**
   * Welche der Warteschlangen diesen Auftrag fuehrt — `text`, `task`, `calendar`, …
   *
   * Der Topf ist EINER fuer alle sechsundzwanzig, und die Sorte
   * ({@link DeliveryOrder.kind}) reicht zum Auseinanderhalten nicht: sie ist
   * `null`, sobald eine Sendung keine Zeile in der Zustell-Tabelle hat, und das
   * trifft in mehreren Warteschlangen zu. Ohne diese Spalte laese die
   * Aufgaben-Warteschlange die zeilenlosen Eintraege der Termin-Warteschlange
   * mit — und umgekehrt.
   */
  family: DeliveryFamily;
  /**
   * The row of the delivery door this went out under — or `null` for a sort that
   * has none.
   *
   * 1817ag: Die Aufgaben- und die Termin-Warteschlange sind je EIN Speicher mit
   * vielen Sorten, und nur ein Teil davon hat eine Zeile (gemessen: 4 von 10
   * bzw. 2 von 8). Die uebrigen trotzdem hier liegen zu lassen ist kein
   * Zugestaendnis, sondern der Punkt: ein Speicher gehoert an EINEN Ort. Was
   * keine Zeile hat, hat keine Haltbarkeits-Regel, keine Frist und keinen
   * Deckel — es liegt im Topf und {@link mayIDeliver} laesst es nie von einem
   * Schwestergeraet zustellen.
   *
   * **Ein `string`, keine {@link DeliveryKind}** (1817ao), und das ist der
   * Riegel: der Auftrag kann von einem eigenen Geraet mit NEUERER Fassung
   * kommen und eine Zeile tragen, die es hier nicht gibt. Aus dem abgelegten
   * Text wird eine benutzbare Regel allein ueber {@link knownKind}, und wer sie
   * nicht bekommt, behandelt den Eintrag wie „ohne Zeile“: bewahren, nicht
   * danach handeln, und nichts anderes damit anhalten.
   */
  kind: string | null;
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
  /**
   * Successful send runs without a receipt, per device. Merged with `max`.
   *
   * Seit 1817y ist das ZUGLEICH die Spur, an der die Bremse hängt: ein
   * gestiegener fremder Zähler heißt „ein anderes Gerät war gerade dran". Hier
   * stand einmal ein zweites Feld daneben (`triedBy`, ein Zeitstempel je Gerät)
   * — zwei Zustände über dieselbe Sache, und der zweite brachte eine FREMDE Uhr
   * in eine Entscheidung. Eine Zahl reicht, und sie kann nicht abweichen.
   */
  attemptsBy: Record<string, number>;
  /**
   * How often a human sent this again (1834, Card 0.89). Missing means 0.
   *
   * It is what lets „send again" survive the sync. Two copies of a deadline
   * merge with `Math.min` — otherwise a sister device noting an attempt on an
   * older copy lifts a refusal back to the clock. But `Math.min` alone would
   * swallow send again as well: the sister's copy carries the old, ended
   * deadline. So a higher round takes deadline and counter over whole, an equal
   * round merges them. No clock is compared — a round is a count.
   */
  round?: number;
  /**
   * 4332d: the packet this order stands for, sealed to the target device and
   * signed by the device that wrote it — what the own Nest hands on while all
   * my devices are off (`nest/nest-carry-send.ts`, `daemon/nest/nest-carrier.js`).
   * Missing: nobody carries it, and my devices deliver it as before. Never
   * read here; it only travels with the order.
   */
  carry?: OrderCarry;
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

/**
 * Das Ziel-GERAET eines Paar-Raums — die Adresse, unter der der Topf fuehrt.
 *
 * Jede der Warteschlangen denkt in Paar-RAEUMEN, und ein Raum traegt die eigene
 * Geraete-Kennung; er kann darum nicht reisen. Diese Uebersetzung brauchen alle
 * 26, also steht sie einmal hier statt sechsundzwanzigmal daneben.
 *
 * `null`, wenn der Raum keiner ist (Gruppen-Kennung, fehlende Identitaet): dann
 * gibt es nichts zu holen und nichts abzulegen — und der Aufrufer sagt das
 * weiter, statt ein stilles Ja zu hinterlassen (**P16**).
 */
export function targetOfRoom(roomId: string): string | null {
  const page = myDeviceId();
  if (!page || !roomId.includes(":")) return null;
  const parts = roomId.split(":");
  if (parts.length !== 2) return null;
  // 3301 (H4c): a pair room of a FURTHER own identity (a profile's 1:1) — its
  // orders stand under `<peer>@<own id>`, never under the bare peer: the same
  // peer may also be the page's contact, and its waiting messages must never
  // leave through the profile's line (or the other way round).
  const me = ownIdentityForRoom(roomId)?.deviceId ?? page;
  if (!parts.includes(me)) return null;
  const peer = parts.find((p) => p !== me) ?? null;
  return peer && me !== page ? `${peer}${IDENTITY_TARGET_MARK}${me}` : peer;
}

/** 3301 (H4c): marks a target sent from a further own identity (`<peer>@<own id>`). */
const IDENTITY_TARGET_MARK = "@";

/** 3301 (H4c): the device a target names (the peer, also for an identity's order). */
export function targetDevice(target: string): string {
  const at = target.indexOf(IDENTITY_TARGET_MARK);
  return at < 0 ? target : target.slice(0, at);
}

/** 3301 (H4c): the own further identity's device an order is sent from, or null (the page). */
export function targetSender(target: string): string | null {
  const at = target.indexOf(IDENTITY_TARGET_MARK);
  return at < 0 ? null : target.slice(at + 1) || null;
}

/**
 * 3301 (H4c): does this order travel to the person's other devices? Not one of
 * a further own identity: only the device it was made on can send it (that
 * identity's key for it lies only here), and a hidden identity's content never
 * travels by itself (2.7.4).
 */
function orderTravels(order: DeliveryOrder): boolean {
  return !targetSender(order.target);
}

function travelOrder(order: DeliveryOrder): void {
  if (orderTravels(order)) syncUpsert(POT_DELIVERY_ORDER, order);
}

/**
 * 3301 (H5): the waiting orders of a profile's put-away stand become the orders
 * of that identity — each target addressed `<peer>@<identity device>`, so they
 * leave only through the profile's line. Kept on this device (never a pot).
 * `true` when every order is in.
 */
export function adoptIdentityOrders(orders: ReadonlyArray<Record<string, unknown>>, identityDeviceId: string): boolean {
  if (!identityDeviceId) return false;
  const all = readOrders();
  for (const o of orders) {
    if (!o || typeof o.target !== "string" || typeof o.receipt !== "string") continue;
    const target = targetSender(o.target) ? o.target : `${o.target}${IDENTITY_TARGET_MARK}${identityDeviceId}`;
    const id = orderId(target, o.receipt);
    if (all.some((x) => x.id === id)) continue;
    all.push({ ...(o as unknown as DeliveryOrder), id, target });
  }
  return writeOrders(all);
}

/** Der Paar-Raum zu einem Ziel-Geraet — die Gegenrichtung, auf DIESEM Geraet. */
export function roomOfTarget(target: string): string | null {
  const sender = target ? targetSender(target) : null;
  // 3301 (H4c): an identity's order goes back to that identity's room.
  const me = sender ?? myDeviceId();
  const peer = target ? targetDevice(target) : "";
  return me && peer ? [me, peer].sort().join(":") : null;
}

export function orderId(target: string, receipt: string): string { // test seam (2943l)
  return `${target}|${receipt}`;
}

/**
 * 3644: the queue as last parsed, per key, with the stored text it came from.
 * The page-load measuring of the test devices named this key: read ~290 times
 * a minute, 1.6 million characters each on the freund device — 465 million
 * characters parsed per minute, blocks of 9 s, and the iPhone's page ended by
 * iOS. Every reader parsed the whole key anew. Now a read parses only when the
 * stored text changed (a string compare) and hands out a new array of the same
 * entries: callers change the array (push, filter, replace an index), never an
 * entry in place — that holds for every reader in this file and its callers.
 */
const parsedLists = new Map<string, { raw: string; list: readonly unknown[] }>();

function readParsedList<T>(key: string, valid: (x: unknown) => x is T): T[] {
  const raw = readLocal(key) ?? "";
  const known = parsedLists.get(key);
  if (known && known.raw === raw) return known.list.slice() as T[];
  let list: T[] = [];
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) list = parsed.filter(valid);
  } catch { /* unreadable: empty, as before */ }
  parsedLists.set(key, { raw, list });
  return list.slice();
}

function readOrders(): DeliveryOrder[] {
  // 3644: the waiting list is the queue only while the store under it is the
  // one it came from — a store changed from outside (an account wiped, a
  // restore, another tab) wins, and the waiting attempts of that old stand go.
  if (waitingOrders && readLocal(ORDERS_KEY) !== waitingBase) dropWaitingAttempts();
  if (waitingOrders) return waitingOrders.slice();
  return readParsedList(ORDERS_KEY,
    (o): o is DeliveryOrder => !!o && typeof (o as DeliveryOrder).id === "string" && typeof (o as DeliveryOrder).target === "string");
}

function writeOrders(list: DeliveryOrder[]): boolean {
  return placeOrders(list) === "stored";
}

/**
 * The write itself, with the store's whole answer: `shelved` — refused, but
 * the shelf of refused writes holds it and `readLocal` gives it back this
 * session (`local-store.ts`, 1445); `nowhere` — gone.
 */
function placeOrders(list: DeliveryOrder[]): LocalPlacement {
  // Every list handed in here was derived from `readOrders`, so it already
  // carries the counted attempts that wait — this write takes them along.
  const travel = attemptsToTravel;
  dropWaitingAttempts();
  const raw = JSON.stringify(list);
  const placement = placeLocal(ORDERS_KEY, raw);
  const written = placement === "stored";
  // 3672: what was just written need not be parsed again by the next read.
  if (written) parsedLists.set(ORDERS_KEY, { raw, list: list.slice() });
  emitChanged();
  if (written) {
    for (const o of list) if (travel.has(o.id)) travelOrder(o);
  }
  return placement;
}

/**
 * 3672: the attempt counter is written a moment later, once for every attempt
 * that came meanwhile — not once per attempt. The page-load measuring named
 * it on the elternteil iPhone: after a start the send runs counted hundreds of
 * attempts a minute, each wrote the whole queue anew (2.4 million characters,
 * 740 times a minute, blocks of up to 52 s) and sent the order to the own
 * devices, and iOS ended the page — which started the next send run.
 *
 * While the attempts wait, the list in memory is the queue: every reader here
 * gets it, and every other write takes the waiting attempts along (and sends
 * those orders to the own devices). A page that ends inside the wait loses the
 * attempts of those seconds — the same case as a page ending between a send
 * and its count. The page going away writes at once.
 *
 * 4301: the same wait now takes the other writes that come in bursts — an
 * order arriving from an own device (`applyUpsert`/`applyRemove`), a receipt
 * clearing orders (`removeOrders`), a deadline pass (`setOrderDeadlines`). The
 * page-load measuring named it on kind2 (Linux): in the first minute after
 * every start the queue (~200 000 characters) was written ~245 times, blocks
 * of 3.5–4.8 s. A page ending inside the wait loses those seconds: an order
 * comes back and is sent once more (the receipt id de-duplicates it, the
 * next receipt clears it again), an arrival from an own device comes again
 * with its next change. A NEW order (`enqueueOrder`) is still written at once
 * — „parked" must mean stored (**P16**). Switched on by the app's start
 * ({@link holdDeliveryWrites}); a smoke or a vector without it writes these at
 * once, as before (the tombstones' rule, 4182).
 */
export const ATTEMPT_SAVE_DELAY_MS = 2000;
let waitingOrders: DeliveryOrder[] | null = null;
/** The stored text the waiting list was derived from (3644); `null`: no queue stored yet (4301). */
let waitingBase: string | null = null;
/** 4301: whose queue waits — an identity gone or changed inside the wait drops it. */
let waitingMe = "";
/** 4301: the burst writes wait too (the app's start switches it on). */
let holdingWrites = false;
let attemptsToTravel = new Set<string>();
let attemptSaveTimer: ReturnType<typeof setTimeout> | null = null;

function dropWaitingAttempts(): void {
  if (attemptSaveTimer) { clearTimeout(attemptSaveTimer); attemptSaveTimer = null; }
  waitingOrders = null;
  attemptsToTravel = new Set();
}

/**
 * 4301: hand a changed list to the wait instead of the store. Every read sees
 * it at once; the orders named in `travel` go to the own devices when it is
 * written. Always `true` — it is accepted (the store answers at the flush).
 */
function writeOrdersLater(list: DeliveryOrder[], travel: Iterable<string> = []): boolean {
  if (!waitingOrders) { waitingBase = readLocal(ORDERS_KEY); waitingMe = myDeviceId(); }
  waitingOrders = list;
  for (const id of travel) attemptsToTravel.add(id);
  emitChanged();
  if (!attemptSaveTimer) {
    attemptSaveTimer = setTimeout(flushDeliveryAttempts, ATTEMPT_SAVE_DELAY_MS);
    (attemptSaveTimer as { unref?: () => void }).unref?.();
  }
  return true;
}

/**
 * 4301: a write of a burst — with the wait once the app's start switched it on
 * ({@link holdDeliveryWrites}), else at once. `travel`: the orders that go to
 * the own devices once stored. `false`: nothing stored (1409f).
 */
function writeOrdersBurst(list: DeliveryOrder[], travel: readonly DeliveryOrder[] = []): boolean {
  if (holdingWrites) return writeOrdersLater(list, travel.map((o) => o.id));
  if (!writeOrders(list)) return false;
  for (const o of travel) travelOrder(o);
  return true;
}

/** 4301: the app's start — from here on the burst writes wait with the attempts. */
export function holdDeliveryWrites(): void {
  holdingWrites = true;
}

/** Write the waiting attempt counters now (page going away; tests). */
export function flushDeliveryAttempts(): void {
  const list = waitingOrders;
  if (!list) return;
  // The key is gone under this page (account wiped): writing the old orders
  // back would hand them to the next account. 3642at: and a store changed
  // from outside inside the wait (a pot arrival, a restore, another tab) wins,
  // as `readOrders` decides (3644) — writing the waiting list would put the
  // old queue back over the newer one.
  // 4301: a queue first stored by the wait has the base `null` — then the
  // identity it waited for must still be the one here (an account wiped).
  const stored = readLocal(ORDERS_KEY);
  if (stored !== waitingBase || (stored === null && myDeviceId() !== waitingMe)) { dropWaitingAttempts(); return; }
  writeOrders(list);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", flushDeliveryAttempts);
  window.addEventListener("visibilitychange", () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flushDeliveryAttempts();
  });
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
 * Felder abstreifen, die es nicht mehr gibt — hier `triedBy`, der Zeitstempel je
 * Gerät, an dem die Bremse bis 1817y hing.
 *
 * Ein Gerät mit älterem Stand schickt ihn weiter mit. Ihn einfach durchzureichen
 * wäre bequem und falsch: dann läge im Topf ein Feld, das nichts mehr bedeutet,
 * und der Nächste findet zwei Zustände über dieselbe Sache vor — genau das, was
 * der Umbau beseitigt hat. Ein Umbau bringt den Weg für die alten Daten mit
 * (**S15**), und der Weg ist hier: weglassen.
 */
function ohneAltfelder(o: DeliveryOrder): DeliveryOrder {
  const mit = o as DeliveryOrder & { triedBy?: unknown };
  if (mit.triedBy === undefined) return o;
  const { triedBy: _abgelegt, ...rest } = mit;
  return rest;
}

/**
 * Deadline and counter of two copies of one order (1834ac, Card 0.89).
 *
 * The deadline used to ride along with last-write-wins: a sister device that
 * noted an attempt on a copy from BEFORE a refusal wrote the newer entry, and
 * the lowered deadline went back up — the X flipped back to the clock and the
 * trying resumed. Within one round the earlier deadline wins now (`Math.min`,
 * the rule `setOrderDeadlines` already follows). A higher round is a human's
 * „send again" and takes both over whole.
 */
function mergeRound(
  mine: DeliveryOrder,
  theirs: DeliveryOrder,
): Pick<DeliveryOrder, "triesUntil" | "attemptsBy" | "round"> {
  const a = mine.round ?? 0;
  const b = theirs.round ?? 0;
  if (a !== b) {
    const winner = a > b ? mine : theirs;
    return { triesUntil: winner.triesUntil, attemptsBy: winner.attemptsBy ?? {}, ...(winner.round ? { round: winner.round } : {}) };
  }
  const deadlines = [mine.triesUntil, theirs.triesUntil].filter(
    (t): t is number => typeof t === "number" && Number.isFinite(t),
  );
  return {
    triesUntil: deadlines.length > 0 ? Math.min(...deadlines) : undefined,
    attemptsBy: mergeCounters(mine.attemptsBy, theirs.attemptsBy),
    ...(a ? { round: a } : {}),
  };
}

/** The total number of attempts across all my devices — what the cap reads. */
export function attemptsOf(order: DeliveryOrder): number { // test seam (2943l)
  return Object.values(order.attemptsBy ?? {}).reduce((a, b) => a + (b || 0), 0);
}

/** The waiting orders for one target device, oldest first. */
export function loadOrdersOf(target: string, family: DeliveryFamily): DeliveryOrder[] {
  return loadOrders(target).filter((o) => o.family === family);
}

/** Jeder Raum, in dem diese Warteschlange etwas liegen hat. */
export function roomsWithOrdersOf(family: DeliveryFamily): string[] {
  const rooms: string[] = [];
  for (const target of targetsWithOrders()) {
    if (loadOrdersOf(target, family).length === 0) continue;
    const room = roomOfTarget(target);
    if (room) rooms.push(room);
  }
  return rooms;
}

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
  family: DeliveryFamily,
  kind: DeliveryKind | null,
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
    id, family, kind, target, receipt, order,
    queuedAt: nowIso(), updatedAt: nowIso(), createdBy: myDeviceId(),
    // The deadline is stamped HERE, at the one moment the order comes into
    // being — not at the first send attempt. Whoever cannot reach the other
    // side at all would otherwise never start a clock (1831).
    triesUntil: (kind ? triesUntilFor(kind) : null) ?? undefined,
    attemptsBy: schonVersucht > 0 && myDeviceId() ? { [myDeviceId()]: schonVersucht } : {},
  };
  const carry = takeWaitingCarry(target, receipt, order);
  if (carry) entry.carry = carry;
  all.push(entry);
  if (!writeOrders(all)) return false; // nothing stored ⇒ nothing announced (1409f)
  travelOrder(entry);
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
  // 4332d: the carried packet is the OLD content — it goes with the edit, and
  // the next send that finds no line seals the new one.
  const { carry: _old, ...rest } = all[idx];
  const next: DeliveryOrder = { ...rest, order: patch(all[idx].order), updatedAt: nowIso() };
  all[idx] = next;
  if (!writeOrders(all)) return;
  travelOrder(next);
}

/**
 * 4332d: hang the sealed packet on the waiting order it stands for — the order
 * of `target` whose receipt (or door id `ackId`, which some queues keep beside
 * it) is one of `ids`. An order that already carries one keeps it: a sister
 * device's later attempt must not replace the author's packet. When the order
 * is not parked yet, the packet waits {@link CARRY_WAIT_MS} for it
 * ({@link enqueueOrder}). `true` when it hangs on an order now.
 */
export function attachCarry(target: string, ids: readonly string[], carry: OrderCarry): boolean {
  if (!target || !ids.length) return false;
  const all = readOrders();
  const idx = all.findIndex((o) => o.target === target && orderAnswersTo(o, ids));
  if (idx < 0) {
    const t = Date.now();
    for (const [k, v] of waitingCarries) if (t - v.at > CARRY_WAIT_MS) waitingCarries.delete(k);
    for (const id of ids) waitingCarries.set(`${target}|${id}`, { carry, at: t });
    return false;
  }
  if (all[idx].carry) return true;
  const next: DeliveryOrder = { ...all[idx], carry, updatedAt: nowIso() };
  all[idx] = next;
  if (!writeOrders(all)) return false;
  travelOrder(next);
  return true;
}

function orderAnswersTo(o: DeliveryOrder, ids: readonly string[]): boolean {
  const ack = (o.order as { ackId?: unknown } | undefined)?.ackId;
  return ids.includes(o.receipt) || (typeof ack === "string" && ids.includes(ack));
}

/** 4332d: how long a packet sealed before its order was parked waits for it. */
const CARRY_WAIT_MS = 60_000;
const waitingCarries = new Map<string, { carry: OrderCarry; at: number }>();

function takeWaitingCarry(target: string, receipt: string, order: Record<string, unknown>): OrderCarry | undefined {
  const ack = typeof order?.ackId === "string" ? order.ackId : null;
  for (const id of ack ? [receipt, ack] : [receipt]) {
    const w = waitingCarries.get(`${target}|${id}`);
    if (!w) continue;
    waitingCarries.delete(`${target}|${id}`);
    if (Date.now() - w.at <= CARRY_WAIT_MS) return w.carry;
  }
  return undefined;
}

/**
 * Note one send run of THIS device and return the new account-wide total.
 *
 * Writes only this device's own slot — that is what makes the counter safe
 * against two devices delivering at the same time. The store gets it a moment
 * later ({@link ATTEMPT_SAVE_DELAY_MS}, 3672); every read here sees it at once.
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
    updatedAt: nowIso(),
  };
  all[idx] = next;
  writeOrdersLater(all, [id]);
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
    // Ohne Zeile gibt es keine Frist, die nachgetragen werden koennte — eine
    // geratene waere schlimmer als keine (1831, **A17**).
    const wanted = until === undefined
      ? ((zeile) => (zeile === null ? null : missingTriesUntil(zeile, o.triesUntil, now)))(knownKind(o.kind))
      : Math.min(o.triesUntil ?? Number.POSITIVE_INFINITY, until);
    if (wanted === null || wanted === o.triesUntil) return o;
    const changed: DeliveryOrder = { ...o, triesUntil: wanted, updatedAt: nowIso() };
    touched.push(changed);
    return changed;
  });
  if (touched.length === 0) return;
  // 4301: with the wait once held; the touched orders travel when it is written.
  writeOrdersBurst(next, touched);
}

/**
 * Send again — a new deadline for ONE order, and nothing else (1834, **S2**).
 *
 * A human decided it, so the deadline starts over from its row and the attempt
 * counter goes to zero, exactly like a re-queue would. The order is kept rather
 * than replaced: its identifier is target plus receipt, the receipt is what the
 * recipient de-duplicates on, and a deletion note on an order is final — a
 * replacement under the same identifier would not travel. The new {@link
 * DeliveryOrder.round} is what makes the new deadline win over an older copy on
 * a sister device.
 *
 * Only for an order whose trying has ENDED; an order still trying needs no
 * second push, and restarting its clock would be the deadline that quietly
 * extends itself. `false`: nothing to send again.
 */
export function resendOrder(target: string, receipt: string, now: number = Date.now()): boolean {
  const id = orderId(target, receipt);
  const all = readOrders();
  const idx = all.findIndex((o) => o.id === id);
  if (idx < 0) return false;
  const before = all[idx];
  const zeile = knownKind(before.kind);
  if (!zeile || typeof before.triesUntil !== "number" || now < before.triesUntil) return false;
  const until = triesUntilFor(zeile, now);
  if (until === null) return false;
  const next: DeliveryOrder = {
    ...before,
    triesUntil: until,
    attemptsBy: {},
    round: (before.round ?? 0) + 1,
    updatedAt: nowIso(),
  };
  all[idx] = next;
  if (!writeOrders(all)) return false;
  travelOrder(next);
  return true;
}

// ── 4348: queues that keep their own entry shape ─────────────────────────────

/**
 * One entry of a queue handed to {@link placeQueueOrders} — the whole list of
 * one queue towards one target, as its own code holds it.
 */
export interface QueueSlot {
  /** The order's receipt: the entry's identity in the pot, minted once by the queue. */
  receipt: string;
  /** `true`: a new entry, minted just now. `false`: one read from the pot — gone meanwhile means gone. */
  fresh: boolean;
  kind: DeliveryKind | null;
  /** What a sister device needs; the queue's entry without the counter and the deadline. */
  order: Record<string, unknown>;
  /** The deadline the entry carries now — later than the stored one is a reopen („Erneut senden"). */
  triesUntil?: number;
  /** The account-wide runs without a receipt, as the queue counted them on what it read. */
  attempts: number;
}

/** The orders of one queue (`order.queue`) of a family towards one target, oldest first. */
export function loadQueueOrders(target: string, family: DeliveryFamily, queue: string): DeliveryOrder[] {
  return loadOrdersOf(target, family).filter((o) => (o.order as { queue?: unknown } | undefined)?.queue === queue);
}

/** Every target with an order of this queue. */
export function targetsWithQueue(family: DeliveryFamily, queue: string): string[] {
  return Array.from(new Set(readOrders()
    .filter((o) => o.family === family && (o.order as { queue?: unknown } | undefined)?.queue === queue)
    .map((o) => o.target))).filter(Boolean);
}

/** 4348: queue times never repeat on this device, so a list keeps its order on every device. */
let lastQueuedMs = 0;
function nextQueuedAt(): string {
  lastQueuedMs = Math.max(Date.now(), lastQueuedMs + 1);
  return new Date(lastQueuedMs).toISOString();
}

/**
 * 4348: lay one queue's whole list towards one target into the pot — for the
 * queues that keep their own entry shape and rewrite their list whole (the
 * circle queues, `circle-pot.ts`). The list as it is now: a slot not in it
 * goes (its deletion note clears it on every device), a fresh one is queued,
 * a known one takes its changes.
 *
 * The pot keeps the two things the three rules stand on, not the entry: the
 * counter (per device, merged with `max` — a count the queue raised is written
 * into THIS device's slot) and the deadline. A deadline the queue lowered is
 * lowered (`Math.min`, as a refusal does); one it raised or took away is a
 * human's „send again" — a new {@link DeliveryOrder.round}, counter at zero,
 * as {@link resendOrder}. A slot read from the pot that is not there any more
 * was cleared meanwhile (a receipt, a sister's clearing) and is not brought back.
 *
 * `false`: nothing stored (1409f).
 */
export function placeQueueOrders(
  target: string,
  family: DeliveryFamily,
  queue: string,
  slots: readonly QueueSlot[],
  /**
   * Does a write the store refused but its shelf holds count as held? Each
   * queue keeps its own answer: the circle areas always said yes (1445), the
   * timeline always said no — a refused invitation lies nowhere for good (1414s).
   */
  shelfHolds = false,
): boolean {
  if (!target) return false;
  const me = myDeviceId();
  const all = readOrders();
  const isMine = (o: DeliveryOrder) => o.target === target && o.family === family && (o.order as { queue?: unknown } | undefined)?.queue === queue;
  const was = new Map(all.filter(isMine).map((o) => [o.receipt, o] as const));
  const kept = new Set<string>();
  const changed = new Map<string, DeliveryOrder>();
  const added: DeliveryOrder[] = [];
  let urgent = false;
  for (const s of slots) {
    if (!s.receipt || kept.has(orderId(target, s.receipt))) continue;
    const before = was.get(s.receipt);
    if (!before) {
      if (!s.fresh) continue;
      const at = nextQueuedAt();
      const entry: DeliveryOrder = {
        id: orderId(target, s.receipt), family, kind: s.kind, target, receipt: s.receipt, order: s.order,
        queuedAt: at, updatedAt: at, createdBy: me,
        ...(s.triesUntil !== undefined ? { triesUntil: s.triesUntil } : {}),
        attemptsBy: s.attempts > 0 && me ? { [me]: s.attempts } : {},
      };
      added.push(entry);
      kept.add(entry.id);
      urgent = true;
      continue;
    }
    kept.add(before.id);
    let next: DeliveryOrder = before;
    if (s.triesUntil !== before.triesUntil) {
      const lowered = s.triesUntil !== undefined && (before.triesUntil === undefined || s.triesUntil < before.triesUntil);
      const { triesUntil: _old, ...rest } = next;
      next = lowered
        ? { ...rest, triesUntil: s.triesUntil }
        : { ...rest, ...(s.triesUntil !== undefined ? { triesUntil: s.triesUntil } : {}), attemptsBy: {}, round: (before.round ?? 0) + 1 };
      urgent = true;
    }
    const have = attemptsOf(next);
    if (s.attempts > have && me) {
      next = { ...next, attemptsBy: { ...next.attemptsBy, [me]: (next.attemptsBy?.[me] ?? 0) + (s.attempts - have) } };
    }
    if (JSON.stringify(s.order) !== JSON.stringify(before.order)) {
      // 4332d: a carried packet is the OLD content — it goes with the change.
      const { carry: _c, ...rest } = next;
      next = { ...rest, order: s.order };
      urgent = true;
    }
    if (next !== before) changed.set(before.id, { ...next, updatedAt: nowIso() });
  }
  const removed = [...was.values()].filter((o) => !kept.has(o.id));
  if (!added.length && !changed.size && !removed.length) return true;
  const gone = new Set(removed.map((o) => o.id));
  const list = all.filter((o) => !gone.has(o.id)).map((o) => changed.get(o.id) ?? o).concat(added);
  const travel = [...changed.values(), ...added];
  if (!urgent && holdingWrites) {
    // Only counters and clearings: with the wait once held, as their twins (4301).
    writeOrdersLater(list, travel.map((o) => o.id));
  } else {
    // A new or changed entry is written at once. Where the queue says so
    // (`shelfHolds`, 1445), a write the store refused but its shelf holds is
    // held: in reach this session and tried further — it travels once stored.
    const placed = placeOrders(list);
    if (placed === "nowhere") return false;
    if (placed === "shelved" && !shelfHolds) {
      // 4348c: „not held" means it lies nowhere — also not on the store's
      // shelf, where the next load would still find it and send it. The pot as
      // it was goes back (the store held it, so it takes it again).
      placeOrders(all);
      return false;
    }
    if (placed === "stored") for (const o of travel) travelOrder(o);
  }
  if (removed.length) syncRemoveMany(POT_DELIVERY_ORDER, removed.filter(orderTravels).map((o) => o.id));
  return true;
}

/** Every waiting order of one queue, over all targets. */
export function loadOrdersOfFamily(family: DeliveryFamily): DeliveryOrder[] {
  return readOrders().filter((o) => o.family === family);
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
  // 4301: a receipt burst clears with the wait once held, not with one write each.
  if (!writeOrdersBurst(all.filter((o) => !ids.has(o.id)))) return [];
  // 4030: all notes of this removal in one write of the deletion-note store.
  syncRemoveMany(POT_DELIVERY_ORDER, removed.filter(orderTravels).map((o) => o.id));
  return removed;
}

// ── Rule 2: the brake ────────────────────────────────────────────────────────

/**
 * Darf DIESES Gerät jetzt an diesem Auftrag anfangen?
 *
 * **KEINE FREMDE UHR** (1817y, **A20**). Die Bremse hing an einem Zeitstempel,
 * den ein anderes Gerät geschrieben hatte — und daran ist sie zweimal repariert
 * worden: erst wurde die Zukunft geklemmt, dann die Zahl ehrlich benannt.
 * Gemessen half beides nicht: eine Zeit in der VERGANGENHEIT ist von einem echt
 * alten Versuch nicht zu unterscheiden, und die zugelassene Uhr-Toleranz im Haus
 * (5 Minuten) ist größer als die Zahl, die sie schützen soll (90 Sekunden). Also
 * wurde nicht ein drittes Mal repariert, sondern die Bauform geändert.
 *
 * Gefragt wird jetzt: **ist der fremde Zähler gestiegen, seit ICH zuletzt
 * hingesehen habe?** Und gewartet wird nach **meiner** Uhr. Damit kommt nur noch
 * eine Uhr vor, und die 90 Sekunden sind wieder eine Zahl statt einer Spanne.
 *
 * **Beim ersten Sehen wird gebremst, nicht gesendet.** Wer einen fremden Versuch
 * zum ersten Mal sieht, weiß nicht, wie alt er ist. Der Preis ist höchstens
 * {@link BRAKE_MS} an etwas, das ohnehin schon hängt; andersherum kostete jeder
 * Erstkontakt auf jedem Gerät die doppelten Bytes. Mit EINEM Gerät ändert sich
 * nichts — dann gibt es keinen fremden Versuch.
 *
 * **Der Name sagt, dass sie schreibt** (1817ai). Sie hieß `mayTryNow`, und das war
 * das Problem: die Funktion SCHREIBT — das erste Hinsehen legt den Merker an und startet damit die 90
 * Sekunden. Ein Name, der wie eine Frage klingt, lädt einen zweiten Aufrufer
 * ein, der nur anzeigen will — und dann läuft die Frist los, ohne dass jemand
 * zustellt. `takeBrakeTurn` sagt, dass hier etwas GENOMMEN wird; wer nur
 * hinsehen will, sieht am Namen, dass er falsch ist. Eine reine Frage daneben
 * wäre die schlechtere Antwort: dann bräuchte es zwei Aufrufe, und der zweite
 * ist der, den der Nächste vergisst (**S12**).
 *
 * Der Merker bleibt auf diesem Gerät (`stays: "transport"`): was ich gesehen
 * habe und wann, ist meine Buchhaltung und geht kein anderes Gerät etwas an.
 */
export function takeBrakeTurn(order: DeliveryOrder, now: number = Date.now()): boolean {
  const me = myDeviceId();
  const alle = order.attemptsBy ?? {};
  const fremd = Object.entries(alle).reduce((a, [dev, n]) => (dev === me ? a : a + (n || 0)), 0);
  if (fremd === 0) return true;              // niemand sonst war dran
  const merker = readBrakeNotes();
  const gesehen = merker[order.id];
  if (!gesehen || gesehen.seen !== fremd) {
    // Neu für mich — aufschreiben und diese Runde aussetzen.
    writeBrakeNote(order.id, { seen: fremd, at: now });
    return false;
  }
  return now - gesehen.at >= BRAKE_MS;
}

/** Was dieses Gerät von den Versuchen der anderen schon gesehen hat. */
interface BrakeNote {
  /** Summe der fremden Versuche zum Zeitpunkt des Hinsehens. */
  seen: number;
  /** Wann ich hingesehen habe — MEINE Uhr, die einzige, die hier vorkommt. */
  at: number;
}

const BRAKE_KEY = localKey("aregoland_delivery_brake", {
  stays: "transport",
  why: "Was DIESES Gerät von den Versuchen der anderen gesehen hat, und wann — nach seiner eigenen Uhr.",
});

/**
 * Gelesen wird über {@link readLocal}, nicht roh am `localStorage` — der Merker
 * sagt nicht, ob jemand etwas DARF, sondern WANN dieses Gerät wieder dran ist.
 * Am vollen Speicher liegt der frisch geschriebene Merker nur auf dem
 * Nachhol-Brett; roh gelesen wäre er dort unsichtbar, `takeBrakeTurn` schriebe
 * ihn jede Runde neu und dieses Gerät stellte einen Auftrag, den ein anderes
 * schon angefasst hat, nie wieder zu — still und dauerhaft (**P16**). Über das
 * Brett bleibt die Aussage ehrlich: was ich gesehen habe und wann.
 */
function readBrakeNotes(): Record<string, BrakeNote> {
  try {
    const roh = JSON.parse(readLocal(BRAKE_KEY) ?? "{}");
    return roh && typeof roh === "object" ? (roh as Record<string, BrakeNote>) : {};
  } catch {
    return {};
  }
}

/**
 * Einen Merker setzen — und dabei wegräumen, was zu keinem Auftrag mehr gehört.
 * Geschrieben wird nur, wenn sich wirklich etwas geändert hat, also selten;
 * darum darf das Aufräumen hier mitlaufen statt in einem eigenen Takt.
 */
function writeBrakeNote(id: string, note: BrakeNote): void {
  const lebend = new Set(readOrders().map((o) => o.id));
  lebend.add(id);
  const alt = readBrakeNotes();
  const neu: Record<string, BrakeNote> = {};
  for (const [k, v] of Object.entries(alt)) if (lebend.has(k)) neu[k] = v;
  neu[id] = note;
  writeLocal(BRAKE_KEY, JSON.stringify(neu));
}

// ── Rule 3: recognition before delivery ──────────────────────────────────────

function readIntros(): DeliveryIntro[] {
  return readParsedList(INTRO_KEY, (i): i is DeliveryIntro => !!i && typeof (i as DeliveryIntro).id === "string");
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
 * 1817: Die Quittungs-Kennungen der Geräte-Liste — und wie man sie zurückliest.
 *
 * **EINE QUITTUNG GILT NUR DA, WO WIR HINGESENDET HABEN** (1817u/1817w).
 * Gemessen konnte Mallory — ein ganz gewöhnlicher Kontakt — die Kennung für BEN
 * auf IHRER Leitung zurückwerfen, und das Tor für Ben ging auf. Anna stellte
 * danach von ihrem Tablet an Ben zu, der Anna nicht zuordnen kann: derselbe
 * Fremde im Verlauf wie in 1817k, nur über einen zweiten Eingang.
 *
 * Drei Riegel, und alle drei rechnen statt zu glauben (**S13**, **S17**):
 *  1. Die Kennung muss zu einer Vorstellung gehören, die WIR geprägt haben.
 *  2. Ihr Ziel muss die Gegenseite DIESER Leitung sein — wer auf seiner eigenen
 *     Leitung antwortet, kann nur über sich selbst etwas sagen.
 *  3. Sie gilt EINMAL. Danach ist sie verbraucht, und die Schwester-Kennung
 *     derselben Vorstellung mit ihr.
 *
 * **Die Kennung ist nicht mehr ableitbar** (1817aa). Sie hieß `roster-intro|a|<Ziel>`
 * und war damit aus der eigenen Geräte-Kennung auszurechnen — Riegel 1 war kein
 * Riegel, sondern ein Zeitfenster: wer die Form kannte, konnte quittieren, ohne
 * je etwas empfangen zu haben. Jetzt trägt sie eine Zufallszahl, und was sie
 * bedeutet, weiß nur dieses Gerät.
 *
 * **Und die Vorstellung wird erst nach dem SENDEN eröffnet**, nicht davor
 * (1817aa). Sonst stand sie auch dann offen, wenn das Senden scheiterte und die
 * Gegenseite nichts bekommen hatte — dieselbe Klasse wie „die Leitung nahm die
 * Bytes", nur eine Ebene tiefer. `mintRosterIntro` prägt, `open()` eröffnet.
 *
 * Die offenen Vorstellungen leben nur in dieser Sitzung: die Quittung kommt
 * unmittelbar auf derselben Leitung zurück. Geht sie verloren, bleibt das Tor
 * zu und die nächste Listen-Zustellung setzt sie neu — die harmlose Richtung.
 */
const ROSTER_ACK = "roster-intro|";
export { ROSTER_ACK };

/** Kennung → wofür sie steht. Nur Laufzeit, nie abgelegt. */
const offeneVorstellungen = new Map<string, { target: string; attested: boolean }>();

function nonce(): string {
  try {
    const c = globalThis.crypto;
    if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
    const b = new Uint8Array(16);
    c.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  } catch {
    // Ohne Zufallsquelle gibt es keine Kennung, die diesen Namen verdient —
    // lieber keine Vorstellung als eine ratbare (P16).
    return "";
  }
}

/** Eine geprägte, noch nicht eröffnete Vorstellung. */
export interface RosterIntro {
  /** Kennung für „als Behauptung abgelegt". */
  claim: string;
  /** Kennung für „beglaubigt abgelegt". */
  attested: string;
  /** Erst nach erfolgreichem Senden rufen — vorher gilt keine der beiden. */
  open(): void;
}

/**
 * Zwei Kennungen prägen. Sie gelten erst, wenn {@link RosterIntro.open} gerufen
 * wurde — und das darf nur, wer das Senden gelingen sah.
 */
export function mintRosterIntro(target: string): RosterIntro {
  const claim = `${ROSTER_ACK}${nonce()}`;
  const attested = `${ROSTER_ACK}${nonce()}`;
  return {
    claim,
    attested,
    open() {
      if (!target || claim === ROSTER_ACK || attested === ROSTER_ACK) return;
      offeneVorstellungen.set(claim, { target, attested: false });
      offeneVorstellungen.set(attested, { target, attested: true });
    },
  };
}

/**
 * Eine zurückgekommene Kennung lesen — `null`, wenn sie keine Vorstellung ist,
 * nicht von DIESER Gegenseite handelt, oder schon verbraucht wurde.
 *
 * `peer` ist die Gegenseite der Leitung, auf der die Quittung ankam. Der
 * Aufrufer leitet sie aus dem Raum ab; dieses Modul kennt keine Räume.
 */
export function readRosterAckId(peer: string, id: string): { target: string; attested: boolean } | null {
  if (!peer || !id.startsWith(ROSTER_ACK)) return null;
  const offen = offeneVorstellungen.get(id);
  if (!offen) return null;                 // Riegel 1: von uns geprägt und eröffnet
  if (offen.target !== peer) return null;  // Riegel 2: nur über sich selbst
  // Riegel 3: einmal — samt der Schwester-Kennung derselben Vorstellung.
  for (const [k, v] of offeneVorstellungen) {
    if (v.target === offen.target) offeneVorstellungen.delete(k);
  }
  return offen;
}

/**
 * Does this order belong to a circle? It does when it carries the circle it was
 * sent in (`order.groupId` — written by `chats.ts` for circle text).
 *
 * Read from the order, not from {@link DeliveryOrder.kind}: an order from a
 * newer version can carry a row this one does not know, and it still names
 * its circle (**P18**).
 */
export function isCircleOrder(order: DeliveryOrder): boolean {
  // 4348: every order of the circle queues stays with the circle (a shared
  // meal names no circle, but its queue was never a contact's either).
  if (order.family === "circle") return true;
  // 4350a: a Haus's booking and absence serve the Haus, not the contact — a
  // removed contact who is still a member keeps getting them.
  if (order.family === "house") return true;
  const groupId = (order.order as { groupId?: unknown } | undefined)?.groupId;
  return typeof groupId === "string" && groupId !== "";
}

/**
 * Take away a target's introduction note — and the orders waiting for it,
 * except those the caller keeps.
 *
 * Called when a person is removed. Two reasons for the note, and the second
 * weighs more: the fact GOES STALE (the far side forgets our list, our note
 * would keep claiming it can place us — the gate would stand open on a fact
 * that no longer exists), and without taking it away a list of every
 * identifier we ever introduced ourselves to would grow, without a deadline,
 * on all our own devices (**R6**).
 *
 * **WHICH ORDERS GO IS THE CALLER'S TO SAY** (1875), and the parameter is
 * required on purpose. The pot holds orders for several relations at once — a
 * 1:1 text and a circle text to the same device lie side by side — and it
 * knows none of them. A queue ends with the relation it serves: removing a
 * contact ends the 1:1 orders, and it does not end a shared circle, which keeps
 * sending to its members. Emptying everything here would silently drop what
 * the circle already accepted (**P16**). A caller that really means all of them
 * says so (`() => false`).
 */
export function forgetTarget(target: string, keep: (order: DeliveryOrder) => boolean): void {
  if (!target) return;
  const all = readIntros();
  const rest = all.filter((i) => i.id !== target);
  if (rest.length !== all.length && writeLocal(INTRO_KEY, JSON.stringify(rest))) {
    syncRemove(POT_DELIVERY_INTRO, target);
  }
  removeOrders(target, loadOrders(target).filter((o) => !keep(o)).map((o) => o.receipt));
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
  syncRemoveMany(POT_DELIVERY_INTRO, weg.map((i) => i.id));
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
export function mayIDeliver(
  order: DeliveryOrder,
  /**
   * Does the order's TARGET acknowledge this kind, as this device knows it from
   * its own line to it? Only read for a row that decides its clearing per
   * target (`ack-if-acknowledged`, 1758h). Missing means no — the entry stays
   * with its creator.
   */
  targetAcknowledges: boolean = false,
): boolean {
  if (!order?.target) return false;
  // 3301 (H4c): an order of a further own identity can be sent only where that
  // identity's key for it lies — on the device it was made on. Never a sister.
  const sender = targetSender(order.target);
  if (sender) return !!ownIdentityForDevice(sender) && sender !== myDeviceId();
  if (order.createdBy && order.createdBy === myDeviceId()) return true;
  // REGEL 1 UND REGEL 2 AN EINER STELLE, beide aus der Tabelle gelesen:
  // `travellingKind` gibt `null` fuer eine Zeile, die diese Fassung nicht kennt
  // (Regel 2) UND fuer eine, die auf den eigenen Sende-Erfolg raeumt oder gar
  // nicht wartet (Regel 1) — seit 1758h je Ziel, nicht je Sorte. Keine Liste
  // von Sorten — eine Liste waere ab der naechsten neuen Zeile falsch.
  const zeile = travellingKind(order.kind, targetAcknowledges);
  if (zeile === null) return false;
  // Nur die BEGLAUBIGTE Ablage öffnet das Tor. Eine Behauptung trägt beim
  // Empfänger keine Berechtigung, und die Kreis-Sorten rechnen ohnehin über den
  // Beleg — ein Tor, das beides gleich behandelt, wäre beim nächsten Umzug in
  // der teuren Richtung falsch (**S17**).
  return readIntros().some((i) => i.id === order.target && i.attested === true);
}

// 4347: here stood `KINDS_NOT_TRAVELLING_YET` — ten kinds whose row allowed
// travelling but whose delivery by a sister device was not measured (circle
// text, task status, list item status, decline, approval report and decision,
// family reward, child's wish, its answer, counter-proposal). Each entry named
// its resolver: a run in which a sister delivers the kind and the recipient
// files it under the author. Those runs are part 18 of
// `tests/delivery-queue.smoke.mjs`, all green, so the list is gone: whether an
// order travels is its row's answer alone ({@link travellingKind}), plus the
// attested introduction above. No kind had to stay.

// ── Registration at the sync engine ──────────────────────────────────────────

/**
 * Register both pots. Idempotent; called once at app start.
 *
 * The orders pot does NOT use {@link registerJsonArrayPot}: that one replaces
 * an entry wholesale by last-write-wins, and the per-device counters have to
 * MERGE instead (see {@link mergeCounters}), and so does the deadline (by round,
 * see {@link DeliveryOrder.round}). Everything else about the entry is plain
 * last-write-wins over `updatedAt`, exactly as elsewhere.
 */
export function initDeliveryQueueSync(): void {
  registerSyncPot<DeliveryOrder>(deliveryOrderPot);
  registerSyncPot<DeliveryIntro>(deliveryIntroPot);
  // 3644 (ceo 3644t): ended orders leave after their keep time (ended-orders.ts;
  // loaded late — it imports this module).
  if (typeof window !== "undefined") void import("@/app/lib/ended-orders").then((m) => m.startEndedOrderSweep()).catch(() => {});
}

/**
 * The orders pot as it registers itself. Named instead of inline so a run can
 * drive the RECEIVING side (`applyUpsert`) directly — the engine does not hand
 * a registered pot back out, and the counter merge is exactly the thing that
 * has to be measured from both directions.
 */
export const deliveryOrderPot: SyncPotSpec<DeliveryOrder> = { // test seam (2943l)
  pot: POT_DELIVERY_ORDER,
  idOf: (o) => o.id,
  updatedAtOf: (o) => o.updatedAt ?? "",
  readState: () => readOrders().filter(orderTravels),
  applyUpsert(incoming) {
    if (!incoming?.id || !incoming.target || !incoming.receipt || !incoming.family) return false;
    if (!orderTravels(incoming)) return false; // 3301 (H4c): never one of an identity
    // EINE LÖSCH-NOTIZ AUF EINEM AUFTRAG IST ENDGÜLTIG (1817p, Fund 4).
    //
    // Die allgemeine Regel des Verteilers ist „jünger als die Notiz heißt keine
    // Wiederbelebung" — richtig für Daten, falsch für eine Zustellung. Ein
    // Auftrag fällt aus genau drei Gründen weg, und alle drei sind endgültig:
    // die Quittung ist da, eine Gegenseite ohne Quittungs-Weg hat ihn auf den
    // eigenen Sende-Erfolg hin geräumt, oder er wurde beim Wieder-Einreihen
    // durch einen neuen ersetzt.
    //
    // HIER STANDEN „der Deckel ist erreicht" UND „die Frist ist um", und seit
    // 1831 stimmt beides nicht mehr: die zwei nehmen den Auftrag NICHT weg, sie
    // beenden nur das Versuchen (`triesUntil`) — der Eintrag bleibt liegen und
    // steht beim Absender als „nicht zugestellt" (**P16**, Card 0.80). An der
    // Härte unten ändert das nichts, im Gegenteil: es gibt jetzt weniger
    // Lösch-Notizen, und jede einzelne meint wirklich „weg". Ein
    // Schwestergerät, das davon noch nichts wusste und gerade seinen Versuch
    // vermerkt hat, hat damit den JÜNGEREN Stand — und holte den Auftrag
    // zurück. Gemessen kam er mit nur SEINEM Zähler wieder, aus 3 + 1 wurde 1:
    // der Deckel, der einen Blockierten davon abhält, endlos gegen sein Opfer
    // zu senden, finge von vorn an. Die Kennung eines Auftrags ist Ziel +
    // Quittung und kommt nie ein zweites Mal vor, also verliert diese Härte
    // nichts — auch beim Wieder-Einreihen nicht: die Tür mintet je Zustellung
    // eine frische Quittungs-Kennung, der neue Auftrag hat damit eine andere
    // Kennung als der gelöschte und läuft nicht in dessen Notiz.
    if (tombstonedAt(POT_DELIVERY_ORDER, incoming.id) > 0) return false;
    const all = readOrders();
    const idx = all.findIndex((o) => o.id === incoming.id);
    if (idx < 0) {
      all.push(ohneAltfelder({
        ...incoming,
        attemptsBy: incoming.attemptsBy ?? {},
      }));
      return writeOrdersBurst(all); // 4301
    }
    const mine = all[idx];
    // Counters merge, the rest is last-write-wins. The merge runs in BOTH
    // directions and in both orders of arrival — that is the whole point: an
    // attempt that a sister device counted must not fall away just because my
    // copy of the entry happens to be the newer one.
    const neuer = Date.parse(incoming.updatedAt ?? "") > Date.parse(mine.updatedAt ?? "");
    // 4332d: `carry` comes with the newer copy only — an edit drops it
    // (updateOrder), and an older copy must not bring the old packet back.
    all[idx] = ohneAltfelder({
      ...(neuer ? incoming : mine),
      ...mergeRound(mine, incoming),
    });
    return writeOrdersBurst(all); // 4301
  },
  applyRemove(id) {
    const all = readOrders();
    const next = all.filter((o) => o.id !== id);
    if (next.length === all.length) return false;
    return writeOrdersBurst(next); // 4301
  },
};

/** Dasselbe für die Vorstell-Notiz. */
const deliveryIntroPot: SyncPotSpec<DeliveryIntro> = {
  pot: POT_DELIVERY_INTRO,
  idOf: (i) => i.id,
  updatedAtOf: (i) => i.updatedAt ?? "",
  readState: () => readIntros(),
  applyUpsert(incoming) {
    if (!incoming?.id) return false;
    const all = readIntros();
    const idx = all.findIndex((i) => i.id === incoming.id);
    // 2943 (I LOW 7): the same "only upwards" as `noteIntroduced` — a sister
    // device's attested note lifts my claim-only one (it never upgraded before),
    // and a claim never lowers an attested one.
    if (idx >= 0) {
      if (all[idx].attested || incoming.attested !== true) return false;
      all[idx] = { ...incoming, attested: true };
      return writeLocal(INTRO_KEY, JSON.stringify(all));
    }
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
