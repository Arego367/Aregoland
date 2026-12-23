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
 *     off for `BRAKE_MS` (the core's), measured by ITS OWN clock — no decision between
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
import { localKey, readLocal } from "@/app/lib/local-store";
import { deliveryAct, deliveryActText, deliveryAsk } from "@/app/lib/core/delivery-core";
import { deliveryNumbers } from "@/app/lib/delivery-rest-rules";
import { coreEpoch } from "@/app/lib/core/app-core";
import { loadIdentity } from "@/app/auth/identity";
import type { OrderCarry } from "@/app/lib/nest/nest-carry-send";
import { ownIdentityForDevice, ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import type { DeliveryKind } from "@/app/lib/delivery-pipeline";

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
/** The introductions' key — the core reads and writes it through the store door (4454u). */
export const INTRO_KEY = localKey("aregoland_delivery_intro", {
  travels: "pot",
  pot: "delivery_intro",
});

const POT_DELIVERY_ORDER = definePot<DeliveryOrder>("delivery_order");
const POT_DELIVERY_INTRO = definePot<DeliveryIntro>("delivery_intro");

/** Fires after every change — local or arrived over the sync. */
export const DELIVERY_QUEUE_CHANGED = "aregoland-delivery-queue-changed";

// 5987i: `BRAKE_MS` is the core's (`transport::delivery::order`; `deliveryNumbers()`).

/**
 * Welche Warteschlange einen Auftrag fuehrt. 4348: `circle` — the circle queues
 * that wait for a receipt (`circle-pot.ts`); each of its orders names its queue
 * in `order.queue`. 4349: `chat` — the chat signals (correction, deletion of a
 * message, deletion of a chat for both, `chat-signals.ts`), laid the same way.
 * 4350a: `house` — a Haus's booking and absence sync (`booking-pending.ts`,
 * `absence-pending.ts`), laid the same way. 4352b: `file` — the waiting
 * files and circle files (`chats.ts`); the order names the medium, never the bytes.
 */
/** 4354m: `relay` = an order that only stands so my Nest can carry what another outbox holds (the MLS welcome). */
export type DeliveryFamily = "text" | "task" | "calendar" | "circle" | "chat" | "house" | "file" | "relay";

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

function myDeviceId(): string {
  return loadIdentity()?.deviceId ?? "";
}

/*
 * 4454u — the queue is the core's (card 0 part `delivery`,
 * `transport::delivery::order`, card 0 0.134.8): every writer, the reads
 * with the attempts' write-behind (3672) and the held writes (4301), the
 * deadlines, „send again", the brake, the introductions, the carried packet
 * (4332d), a queue's whole list (4348), the pots' receiving side, the roster
 * introductions. This file keeps the declarations, the change event, the
 * flush timer and the page events that flush early, the device sync's calls
 * the core asks for, and the answers of other cards: which of my identities
 * speaks in a room, whether a device is mine, whether an id carries a
 * deletion note.
 */

// 5987i: `ATTEMPT_SAVE_DELAY_MS` is the core's (`transport::delivery::order`; `deliveryNumbers()`).

let attemptSaveTimer: ReturnType<typeof setTimeout> | null = null;

interface QueueDone<T> {
  ret: T;
  /** How many writes happened — the change event fires once each, as before. */
  changed: number;
  schedule: boolean;
  sync: Array<{ op: "upsert"; pot: string; value: unknown } | { op: "remove"; pot: string; id: string }>;
}

/**
 * 3644: a read's answer is parsed once per text the core answered — an
 * unchanged queue is not parsed again (each list a fresh array of the same
 * orders, as `readParsedList` handed them out).
 */
const READS = new Set(["qAll", "qLoad", "qLoadOf", "qOfFamily", "qQueueOrders", "qQueueOrdersMany", "qPotState", "qIntros", "qTargets", "qRoomsOf", "qTargetsWithQueue"]);
const readCache = new Map<string, { text: string; done: QueueDone<unknown>; base: string | null }>();

/**
 * 6435: what the read cache's answers were read against — the stored queue
 * text (the vault hands out the same string while nobody wrote it, so the
 * check is a pointer compare), the count of actions that changed the order
 * list and the core. While all three stand, a read takes its cached answer
 * without asking the core. kind (Android) asked the core ~10 times a second
 * for minutes after each page start: every receipt walks every circle queue
 * twice (`circleSendingsAnsweredBy`, `removeCirclePendingByAckIds`) and the
 * other receipt queues besides — one `qQueueOrders` per queue and receipt,
 * each a crossing into the core with its stamp read, its query and its JSON
 * answer.
 *
 * 6491: the count is of the actions whose answer says the order list changed
 * (`changed > 0`: the core counts every write and every held write of the
 * list, `order.rs` `place` / `held_written`), not of every `q…` action. The
 * hold before each incoming message (`qHold`), the gate and the brake before
 * each resent entry (`qMayDeliver`, `qBrakeTurn`), an introduction or a
 * receipt that cleared nothing leave the list as it was — counted, they threw
 * the cache away between any two receipts, and kind was back at 1,300–2,400
 * `qQueueOrders` in five minutes (16.12 06:39–07:38Z).
 */
let listChanges = 0;

/**
 * 6491w: what moved for everybody — the core (`coreEpoch`), a write of the
 * stored queue no action of this page made (a sister device's orders through
 * the sync) and a change whose answer named no target. Kept as one count.
 */
let wideChanges = 0;
let wideEpoch: number | null = null;
/** The stored text as this page's own last action left it; another one is a foreign write. */
let ownStored: string | null | undefined;
/** 6491w: per target, how many of this page's actions changed its orders. */
const targetChanges = new Map<string, number>();

/**
 * 6491: the reads that answer from the order list (and the device). The
 * introductions (`qIntros`) lie under a key of their own, which the base does
 * not watch: that read always asks the core (its answer is still parsed once
 * per text).
 */
const LIST_READS = new Set(["qAll", "qLoad", "qLoadOf", "qOfFamily", "qQueueOrders", "qQueueOrdersMany", "qPotState", "qTargets", "qRoomsOf", "qTargetsWithQueue"]);

/**
 * 6491w: the reads that answer from ONE target's orders (several, for
 * `qQueueOrdersMany`). Their base is that target's count, not the whole
 * list's: kind still asked the core 842 times in the five minutes after a
 * page start (18.12 08:15Z) — every room's circle queues (`loadCircleQueue`,
 * one read per queue and room) were read again after each change of any
 * room's orders, though only that room's answer could differ.
 */
const TARGET_READS = new Set(["qQueueOrders", "qQueueOrdersMany", "qLoad", "qLoadOf"]);

/** The base everything stands on; a foreign write or a new core moves it. */
function wideBase(): string {
  const stored = readLocal(DELIVERY_QUEUE_STORAGE_KEY);
  const epoch = coreEpoch();
  if (stored !== ownStored || epoch !== wideEpoch) {
    wideChanges += 1;
    ownStored = stored;
    wideEpoch = epoch;
  }
  return String(wideChanges);
}

/** The base a read stands on: the whole list's count, or its targets' counts. */
function readBaseOf(action: Record<string, unknown>): string {
  const wide = wideBase();
  if (!TARGET_READS.has(String(action.op))) return `${wide}:${listChanges}`;
  const targets = Array.isArray(action.targets) ? (action.targets as unknown[]) : [action.target];
  return `${wide}:t${targets.map((t) => targetChanges.get(String(t)) ?? 0).join(",")}`;
}

/** The targets an action's answer says it changed; `null` when it does not say (count it for all). */
function changedTargets(sync: QueueDone<unknown>["sync"]): Set<string> | null {
  const targets = new Set<string>();
  for (const o of sync) {
    if (o.pot !== "delivery_order") continue;
    if (o.op === "upsert") {
      const t = (o.value as Partial<DeliveryOrder> | null)?.target;
      if (typeof t !== "string") return null;
      targets.add(t);
    } else {
      // The id is `<target>|<receipt>`.
      const cut = o.id.lastIndexOf("|");
      if (cut <= 0) return null;
      targets.add(o.id.slice(0, cut));
    }
  }
  return targets.size > 0 ? targets : null;
}

/** One action on the core's queue, and what it asks of the platform. */
function queueAct<T>(action: Record<string, unknown>): T {
  const sent = { ...action, me: myDeviceId() };
  let done: QueueDone<T>;
  if (READS.has(String(action.op))) {
    const key = JSON.stringify(sent);
    const base = LIST_READS.has(String(action.op)) ? readBaseOf(action) : null;
    const known = readCache.get(key);
    // Read on this base already: the core would answer the same text.
    const text = known && base !== null && known.base === base ? known.text : deliveryActText(sent);
    if (known && known.text === text) {
      done = known.done as QueueDone<T>;
      known.base = base;
    } else {
      done = JSON.parse(text) as QueueDone<T>;
      readCache.set(key, { text, done: done as QueueDone<unknown>, base });
    }
    const ret = done.ret;
    done = { ...done, ret: (Array.isArray(ret) ? ret.slice() : ret) as T };
  } else {
    // 6491w: a foreign write before this action still counts for everybody.
    wideBase();
    done = deliveryAct<QueueDone<T>>(sent);
    if (done.changed > 0) {
      listChanges += 1;
      const targets = changedTargets(done.sync);
      if (targets) for (const t of targets) targetChanges.set(t, (targetChanges.get(t) ?? 0) + 1);
      else wideChanges += 1;
    }
    // What this action left stored is the page's own.
    ownStored = readLocal(DELIVERY_QUEUE_STORAGE_KEY);
  }
  if (done.schedule) {
    // The core arranges a wait exactly when none ran — the web's timer was gone then.
    if (attemptSaveTimer) clearTimeout(attemptSaveTimer);
    attemptSaveTimer = setTimeout(flushDeliveryAttempts, deliveryNumbers().attemptSaveDelayMs);
    (attemptSaveTimer as { unref?: () => void }).unref?.();
  }
  for (let n = 0; n < done.changed; n++) emitChanged();
  const removes = new Map<string, string[]>();
  for (const o of done.sync) {
    if (o.op === "upsert") {
      if (o.pot === "delivery_order") syncUpsert(POT_DELIVERY_ORDER, o.value as DeliveryOrder);
      else syncUpsert(POT_DELIVERY_INTRO, o.value as DeliveryIntro);
    } else {
      const list = removes.get(o.pot) ?? [];
      list.push(o.id);
      removes.set(o.pot, list);
    }
  }
  for (const [pot, ids] of removes) {
    if (pot === "delivery_order") syncRemoveMany(POT_DELIVERY_ORDER, ids);
    else if (ids.length === 1) syncRemove(POT_DELIVERY_INTRO, ids[0]);
    else syncRemoveMany(POT_DELIVERY_INTRO, ids);
  }
  return done.ret;
}

/**
 * Das Ziel-GERAET eines Paar-Raums — die Adresse, unter der der Topf fuehrt.
 * A pair room of a further own identity names `<peer>@<identity>` (3301 H5).
 */
export function targetOfRoom(roomId: string): string | null {
  return deliveryAsk<string | null>({ q: "targetOfRoom", me: myDeviceId(), room: roomId, identity: ownIdentityForRoom(roomId)?.deviceId ?? null });
}

/** The device of a target (without a further identity's mark). */
export function targetDevice(target: string): string {
  return deliveryAsk<string>({ q: "targetDevice", target });
}

/** The further own identity a target speaks for, or `null`. */
export function targetSender(target: string): string | null {
  return deliveryAsk<string | null>({ q: "targetSender", target });
}

/** 3301 (H5): a profile's put-away orders become that identity's, each target `<peer>@<identity>`. */
export function adoptIdentityOrders(orders: ReadonlyArray<Record<string, unknown>>, identityDeviceId: string): boolean {
  return queueAct<boolean>({ op: "qAdopt", orders: JSON.stringify(orders), identity: identityDeviceId });
}

/** The pair room of a target. */
export function roomOfTarget(target: string): string | null {
  return deliveryAsk<string | null>({ q: "roomOfTarget", me: myDeviceId(), target });
}

export function orderId(target: string, receipt: string): string { // test seam (2943l)
  return deliveryAsk<string>({ q: "orderId", target, receipt });
}

/** Hold the bursts of counters and clearings with the attempts (4301). */
export function holdDeliveryWrites(): void {
  queueAct<null>({ op: "qHold" });
}

/** Write the waiting attempts now (page hidden or gone; `ATTEMPT_SAVE_DELAY_MS` passed). */
export function flushDeliveryAttempts(): void {
  if (attemptSaveTimer) { clearTimeout(attemptSaveTimer); attemptSaveTimer = null; }
  queueAct<null>({ op: "qFlush" });
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", flushDeliveryAttempts);
  window.addEventListener("visibilitychange", () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flushDeliveryAttempts();
  });
}

/** The account-wide runs without a receipt. */
export function attemptsOf(order: DeliveryOrder): number { // test seam (2943l)
  return deliveryAsk<number>({ q: "attemptsOf", order: JSON.stringify(order) });
}

export function loadOrdersOf(target: string, family: DeliveryFamily): DeliveryOrder[] {
  return queueAct<DeliveryOrder[]>({ op: "qLoadOf", target, family });
}

/** The pair rooms with orders of a family. */
export function roomsWithOrdersOf(family: DeliveryFamily): string[] {
  return queueAct<string[]>({ op: "qRoomsOf", family });
}

/** The orders of one target, oldest first. */
export function loadOrders(target: string): DeliveryOrder[] {
  return queueAct<DeliveryOrder[]>({ op: "qLoad", target });
}

/** Every target with an order. */
export function targetsWithOrders(): string[] {
  return queueAct<string[]>({ op: "qTargets" });
}

/**
 * Park an order (idempotent per id; the deadline is stamped here, 1831).
 * `false` means exactly „nothing was parked".
 */
export function enqueueOrder(
  family: DeliveryFamily,
  kind: DeliveryKind | null,
  target: string,
  receipt: string,
  order: Record<string, unknown>,
  schonVersucht = 0,
): boolean {
  return queueAct<boolean>({ op: "qEnqueue", now: Date.now(), family, kind, target, receipt, order: JSON.stringify(order ?? null), tried: schonVersucht });
}

/** Change the payload of a waiting order. */
export function updateOrder(
  target: string,
  receipt: string,
  patch: (order: Record<string, unknown>) => Record<string, unknown>,
): void {
  const id = orderId(target, receipt);
  const before = loadOrders(target).find((o) => o.id === id);
  if (!before) return;
  queueAct<null>({ op: "qUpdate", now: Date.now(), target, receipt, payload: JSON.stringify(patch(before.order) ?? null) });
}

/**
 * 4332d: the sealed packet rides with the parked order it answers to; an
 * order that carries one keeps it; not parked yet → it waits a minute for it.
 * `true` when it hangs on an order now.
 */
export function attachCarry(target: string, ids: readonly string[], carry: OrderCarry): boolean {
  return queueAct<boolean>({ op: "qCarry", now: Date.now(), target, ids: [...ids], carry: JSON.stringify(carry ?? null) });
}

/** Note one send run of THIS device; returns the account-wide total (written a moment later, 3672). */
export function noteAttempt(target: string, receipt: string): number {
  return queueAct<number>({ op: "qAttempt", now: Date.now(), target, receipt });
}

/**
 * Without `until` only orders without a deadline get one from their row; with
 * `until` every order of the target (or the one `receipt`) is pulled DOWN to it.
 */
export function setOrderDeadlines(target: string, until?: number, receipt?: string): void {
  queueAct<null>({ op: "qDeadlines", now: Date.now(), target, until: until ?? null, receipt: receipt ?? null });
}

/** „Send again" for ONE ended order — a new deadline, the counter to zero, the round up. */
export function resendOrder(target: string, receipt: string, now: number = Date.now()): boolean {
  return queueAct<boolean>({ op: "qResend", now, target, receipt });
}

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
  // 6491b: most lines wait for nothing, yet every sweep asked the core once per
  // line and queue (kind: ~500 crossings in the first minute of a page,
  // 22.12). A target without any order has none in this queue either
  // (`order.rs` `targets_with_orders`): one read of the targets answers them all.
  if (!targetsWithOrders().includes(target)) return [];
  return queueAct<DeliveryOrder[]>({ op: "qQueueOrders", target, family, queue });
}

/** 5309: {@link loadQueueOrders} for many targets at once — the pot read once. */
export function loadQueueOrdersMany(targets: readonly string[], family: DeliveryFamily, queue: string): DeliveryOrder[][] {
  return queueAct<DeliveryOrder[][]>({ op: "qQueueOrdersMany", targets: [...targets], family, queue });
}

/** Every target with an order of this queue. */
export function targetsWithQueue(family: DeliveryFamily, queue: string): string[] {
  return queueAct<string[]>({ op: "qTargetsWithQueue", family, queue });
}

/**
 * 4348: lay one queue's whole list towards one target into the pot (the rules
 * stand at `place_queue_orders`). `shelfHolds`: a write the store refused but
 * its shelf holds counts as held (1445). `false`: nothing stored (1409f).
 */
export function placeQueueOrders(
  target: string,
  family: DeliveryFamily,
  queue: string,
  slots: readonly QueueSlot[],
  shelfHolds = false,
): boolean {
  return placeQueueOrderSlots(target, family, queue, JSON.stringify(slots), shelfHolds);
}

/** {@link placeQueueOrders} with the slots as JSON text already (4454ai: the circle queues' slots come from the core). */
export function placeQueueOrderSlots(target: string, family: DeliveryFamily, queue: string, slots: string, shelfHolds = false): boolean {
  return queueAct<boolean>({ op: "qPlace", now: Date.now(), target, family, queue, slots, shelfHolds });
}

/** One line of {@link placeQueueOrderSlotsMany}: a queue's whole list towards one target, its slots as JSON. */
export interface QueuePlace {
  target: string;
  family: DeliveryFamily;
  queue: string;
  /** The slots as JSON text (what {@link placeQueueOrderSlots} takes). */
  slots: string;
  shelfHolds: boolean;
}

/**
 * 5309: {@link placeQueueOrderSlots} for many lines with ONE write of the pot —
 * the pot is one stored text, and one post into a group used to rewrite it
 * whole once per offline member. The answer per line is the one the lines
 * one by one would give (the core lays them one by one when the one write is
 * refused at a full store).
 */
export function placeQueueOrderSlotsMany(places: readonly QueuePlace[]): boolean[] {
  if (!places.length) return [];
  const text = `[${places.map((p) => `{"target":${JSON.stringify(p.target)},"family":${JSON.stringify(p.family)},"queue":${JSON.stringify(p.queue)},"slots":${p.slots},"shelfHolds":${p.shelfHolds}}`).join(",")}]`;
  return queueAct<boolean[]>({ op: "qPlaceMany", now: Date.now(), places: text });
}

/** Every waiting order of a family, over all targets. */
export function loadOrdersOfFamily(family: DeliveryFamily): DeliveryOrder[] {
  return queueAct<DeliveryOrder[]>({ op: "qOfFamily", family });
}

/** What was REALLY removed; the removal travels as a deletion note. */
export function removeOrders(target: string, receipts: string[]): DeliveryOrder[] {
  return queueAct<DeliveryOrder[]>({ op: "qRemove", target, receipts: [...receipts] });
}

/**
 * Rule 2, the brake: what THIS device saw of the other devices' attempts, and
 * when — by its own clock. The core reads and writes it (`take_brake_turn`).
 */
export const BRAKE_KEY = localKey("aregoland_delivery_brake", {
  stays: "transport",
  why: "Was DIESES Gerät von den Versuchen der anderen gesehen hat, und wann — nach seiner eigenen Uhr.",
});

/** 6863: an order the brake held — its target, and when the brake lets it go. */
export type BrakeHeldListener = (target: string, dueInMs: number) => void;
const brakeHeldListeners = new Set<BrakeHeldListener>();

/** 6863: hear every order the brake holds; returns the unsubscribe. */
export function onBrakeHeld(listener: BrakeHeldListener): () => void {
  brakeHeldListeners.add(listener);
  return () => { brakeHeldListeners.delete(listener); };
}

/**
 * Rule 2, the brake: may THIS device take its turn on an order other devices
 * tried? 6863: a „no“ names when to look again ({@link onBrakeHeld}) — every
 * queue skips a held order, and on a line that stays up nothing else runs
 * its flush.
 */
export function takeBrakeTurn(order: DeliveryOrder, now: number = Date.now()): boolean {
  const text = JSON.stringify(order);
  if (queueAct<boolean>({ op: "qBrakeTurn", now, order: text })) return true;
  if (brakeHeldListeners.size > 0) {
    const dueInMs = queueAct<number>({ op: "qBrakeDue", now, order: text });
    for (const hear of [...brakeHeldListeners]) {
      try { hear(order.target, dueInMs); } catch (err) { console.warn("[delivery] brake listener failed", err); }
    }
  }
  return false;
}

/** Rule 3: this target holds our device list (attested: with its proof). Only upwards. */
export function noteIntroduced(target: string, attested: boolean): void {
  queueAct<null>({ op: "qIntroduced", now: Date.now(), target, attested });
}

const ROSTER_ACK = "roster-intro|";
export { ROSTER_ACK };

function nonce(): string {
  try {
    const c = globalThis.crypto;
    if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
    const b = new Uint8Array(16);
    c.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

export interface RosterIntro {
  claim: string;
  attested: string;
  open(): void;
}

/** Two receipt ids for one introduction — opened only once the send was seen to succeed. */
export function mintRosterIntro(target: string): RosterIntro {
  const minted = queueAct<{ target: string; claim: string; attested: string }>({ op: "qRosterMint", target, claimNonce: nonce(), attestedNonce: nonce() });
  return {
    claim: minted.claim,
    attested: minted.attested,
    open() {
      queueAct<null>({ op: "qRosterOpen", target: minted.target, claim: minted.claim, attested: minted.attested });
    },
  };
}

/** An introduction's receipt: minted and opened by us, about this line's peer only, once. */
export function readRosterAckId(peer: string, id: string): { target: string; attested: boolean } | null {
  return queueAct<{ target: string; attested: boolean } | null>({ op: "qRosterAck", peer, id });
}

/** A circle's order (its families, or a group id on the order). */
export function isCircleOrder(order: DeliveryOrder): boolean {
  return deliveryAsk<boolean>({ q: "isCircleOrder", order: JSON.stringify(order) });
}

/** Forget a target: its introduction, and its orders the caller does not keep. */
export function forgetTarget(target: string, keep: (order: DeliveryOrder) => boolean): void {
  if (!target) return;
  const kept = loadOrders(target).filter((o) => keep(o)).map((o) => o.receipt);
  queueAct<null>({ op: "qForget", target, keep: kept });
}

/** Drop the introductions of targets no longer connected; how many went. */
export function pruneIntros(stillConnected: (target: string) => boolean): number {
  const intros = queueAct<DeliveryIntro[]>({ op: "qIntros" });
  const connected = intros.map((i) => i.id).filter((id) => stillConnected(id));
  return queueAct<number>({ op: "qPruneIntros", connected });
}

/** May THIS device deliver this order (rules 1–3)? */
export function mayIDeliver(
  order: DeliveryOrder,
  targetAcknowledges: boolean = false,
): boolean {
  if (!order?.target) return false;
  const sender = targetSender(order.target);
  const senderIsMine = sender ? !!ownIdentityForDevice(sender) : false;
  return queueAct<boolean>({ op: "qMayDeliver", order: JSON.stringify(order), acknowledges: targetAcknowledges, senderIsMine });
}

export function initDeliveryQueueSync(): void {
  registerSyncPot<DeliveryOrder>(deliveryOrderPot);
  registerSyncPot<DeliveryIntro>(deliveryIntroPot);
  // 3644 (ceo 3644t): ended orders leave after their keep time (ended-orders.ts;
  // loaded late — it imports this module).
  if (typeof window !== "undefined") void import("@/app/lib/ended-orders").then((m) => m.startEndedOrderSweep()).catch(() => {});
}

/**
 * The orders pot as it registers itself. Named instead of inline so a run can
 * drive the RECEIVING side (`applyUpsert`) directly.
 */
export const deliveryOrderPot: SyncPotSpec<DeliveryOrder> = { // test seam (2943l)
  pot: POT_DELIVERY_ORDER,
  idOf: (o) => o.id,
  updatedAtOf: (o) => o.updatedAt ?? "",
  readState: () => queueAct<DeliveryOrder[]>({ op: "qPotState" }),
  applyUpsert(incoming) {
    if (incoming === null || typeof incoming !== "object") return false;
    const id = (incoming as { id?: unknown }).id;
    const tombstoned = typeof id === "string" && tombstonedAt(POT_DELIVERY_ORDER, id) > 0;
    return queueAct<boolean>({ op: "qPotUpsert", item: JSON.stringify(incoming), tombstoned });
  },
  applyRemove(id) {
    return queueAct<boolean>({ op: "qPotRemove", id });
  },
};

/** Dasselbe für die Vorstell-Notiz. */
const deliveryIntroPot: SyncPotSpec<DeliveryIntro> = {
  pot: POT_DELIVERY_INTRO,
  idOf: (i) => i.id,
  updatedAtOf: (i) => i.updatedAt ?? "",
  readState: () => queueAct<DeliveryIntro[]>({ op: "qIntros" }),
  applyUpsert(incoming) {
    if (incoming === null || typeof incoming !== "object") return false;
    return queueAct<boolean>({ op: "qIntroUpsert", item: JSON.stringify(incoming) });
  },
  applyRemove(id) {
    return queueAct<boolean>({ op: "qIntroRemove", id });
  },
};
