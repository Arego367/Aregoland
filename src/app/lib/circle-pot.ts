/**
 * 4348: the circle queues in the travelling pot (`delivery_order`, family
 * `circle`) — so a waiting circle entry is no longer stuck on the device that
 * wrote it: every own device may deliver it, as the text, task and calendar
 * orders since 1817 (card 0.79/0.80; Aras 4220cr: the send box holds for every
 * content kind but calls).
 *
 * WHAT CHANGES FOR A QUEUE: only where its list lies. Each queue keeps its own
 * entry shape, its own notion of „the same entry" and its receipt marks
 * (`_receipt`, `circle-receipts.ts` — the core's card 11 rules); it still loads
 * and writes its list per pair room. Here the room becomes the TARGET device
 * ({@link targetOfRoom} — a room carries my own device id and cannot travel),
 * and each entry becomes one order:
 *
 *  - `receipt` — the entry's identity in the pot, minted once when the entry
 *    is first written and kept in its marks as `_receipt.order` (never on the
 *    wire: {@link withoutReceipt} drops the whole marks member);
 *  - `order` — `{ queue, groupId?, item }`, the entry without its counter and
 *    deadline;
 *  - the COUNTER and the DEADLINE are the pot's (`attemptsBy`, `triesUntil`):
 *    read back into the marks on every load, written from them on every
 *    write ({@link placeQueueOrders}). So the cap is one per account, a
 *    refusal (`setOrderDeadlines`) ends a circle entry as it ends a text, and
 *    the brake sees a sister's runs.
 *
 * THE THREE RULES, as for every family of the pot:
 *  1. The receipt id travels: `_receipt.ackId` is part of the entry, the
 *     sister sends with the same `_ob` the author minted.
 *  2. The brake and 3. recognition before delivery: {@link mayDeliverCircleItem},
 *     asked by the resend run (`flushReceiptQueue`) before each entry.
 *
 * Media of these kinds go as references; their bytes are part 4's (4332j).
 *
 * 4349: the chat signals lie the same way, under their own family `chat`
 * (queues `edit`, `delete`, `clear`, `chat-signals.ts`) — the same entry
 * shape with its marks, the same three rules; only the family differs, so
 * nothing that reads the circle's orders ({@link isCircleOrder}) takes them.
 *
 * 4350a: a Haus's booking and absence sync lie the same way under the family
 * `house` (queues `booking`, `absence`).
 */
import {
  loadOrdersOfFamily, loadQueueOrders, loadQueueOrdersMany, mayIDeliver, removeOrders, placeQueueOrderSlots, placeQueueOrderSlotsMany,
  roomOfTarget, takeBrakeTurn, targetOfRoom, targetsWithQueue, type DeliveryFamily, type QueuePlace,
} from "@/app/lib/delivery-queue";
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import type { DeliveryKind } from "@/app/lib/delivery-pipeline";
import { dropLocal, listLocalKeys, readLocalList, type LocalKey } from "@/app/lib/local-store";
import { legacyMerge, orderOfMark } from "@/app/lib/circle-receipt-rules";

/** The circle queues that lie in the pot, by the core's names (`receipts.rs` `Queue`). */
export type CirclePotQueue = "pinboard" | "bring" | "food" | "meal" | "poll" | "timetable" | "cost" | "budget" | "points" | "timeline" | "areas" | "moment"
  // 4349: the chat signals (family `chat`).
  | ChatPotQueue
  // 4350a: the Haus syncs (family `house`).
  | HousePotQueue;

/** 4349: the chat signals' queues — their orders are of the family `chat`. */
export type ChatPotQueue = "edit" | "delete" | "clear" | "restore-ask" | "restore-grant" | "resync";

/** 4350a: the Haus syncs' queues — their orders are of the family `house`. */
export type HousePotQueue = "booking" | "absence" | "room-task" | "shopping" | "pocket-money" | "family-round"
  // 5737: the Nest invitation and its answer.
  | "nest-invite" | "nest-invite-answer"
  // 6791g: a house's points.
  | "house-points"
  // 7197: a post of a house chat.
  | "house-chat";

/** The family a queue's orders lie under. */
/*
 * 4454ai: THE MAPPING IS THE CORE'S (card 0 part `delivery`, `circle…`
 * questions): which family a queue lives in and whether its shelf holds,
 * which items are entries and which mark each carries, the slot of each item
 * and the item of each order. What stays here: the draw of a fresh slot id,
 * and the queue's own reads and writes (already the core's, `delivery-queue.ts`).
 */
function potOf(queue: CirclePotQueue): { family: DeliveryFamily; shelfHolds: boolean } {
  return deliveryAsk<{ family: DeliveryFamily; shelfHolds: boolean }>({ q: "circlePot", queue });
}


function freshSlot(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return `c-${c.randomUUID().replace(/-/g, "")}`;
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}


/** The entries of one circle queue on one pair room, oldest first. */
export function loadCircleQueue<T>(roomId: string, queue: CirclePotQueue): T[] {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  const orders = loadQueueOrders(target, potOf(queue).family, queue);
  return deliveryAsk<T[]>({ q: "circleItems", orders: JSON.stringify(orders) });
}

/** 5309: {@link loadCircleQueue} for many pair rooms — the pot read once. */
export function loadCircleQueues<T>(roomIds: readonly string[], queue: CirclePotQueue): T[][] {
  const targets = roomIds.map((r) => targetOfRoom(r));
  const found = targets.filter((t): t is string => !!t);
  const lists = found.length ? loadQueueOrdersMany(found, potOf(queue).family, queue) : [];
  let k = 0;
  return targets.map((t) => (t ? deliveryAsk<T[]>({ q: "circleItems", orders: JSON.stringify(lists[k++]) }) : []));
}

/** The slots of one queue's whole list, as the core lays them (fresh slot ids drawn here). */
function slotsOf(queue: CirclePotQueue, kind: DeliveryKind | ((item: unknown) => DeliveryKind), items: readonly unknown[]): string {
  const marks = deliveryAsk<Array<{ skip: true } | { mark: string | null }>>({ q: "circleMarks", items: JSON.stringify(items) });
  const entries = items.filter((_, i) => !("skip" in marks[i]));
  const kept = marks.filter((m): m is { mark: string | null } => !("skip" in m));
  // The fresh slot ids are drawn here, for the items without a mark, in their order.
  const fresh = kept.map((m) => (m.mark === null ? freshSlot() : null));
  const kinds = entries.map((item) => (typeof kind === "function" ? kind(item) : kind));
  return JSON.stringify(deliveryAsk<unknown[]>({ q: "circleSlots", queue, kinds, items: JSON.stringify(entries), fresh }));
}

/**
 * Write one circle queue's whole list on one pair room. `false`: nothing
 * stored — also for a room that is no pair room of this account (1409f).
 * An entry that is no object (a broken stored text of the old key) is no
 * order and is not laid — every writer of these queues writes objects.
 */
export function writeCircleQueue(
  roomId: string,
  queue: CirclePotQueue,
  kind: DeliveryKind | ((item: unknown) => DeliveryKind),
  items: readonly unknown[],
): boolean {
  const target = targetOfRoom(roomId);
  if (!target) {
    console.error(`[4348] ${queue}: "${roomId}" ist kein Paar-Raum dieses Kontos — nichts abgelegt`);
    return false;
  }
  const pot = potOf(queue);
  return placeQueueOrderSlots(target, pot.family, queue, slotsOf(queue, kind, items), pot.shelfHolds);
}

/**
 * 5309: {@link writeCircleQueue} for many pair rooms with ONE write of the pot
 * (one post into a group lays an entry on every offline member's line). The
 * answer per line is the one the writes one by one would give — a room that is
 * no pair room of this account is `false`, as there.
 */
export function writeCircleQueues(
  queue: CirclePotQueue,
  kind: DeliveryKind | ((item: unknown) => DeliveryKind),
  lines: ReadonlyArray<{ roomId: string; items: readonly unknown[] }>,
): boolean[] {
  const pot = potOf(queue);
  const places: QueuePlace[] = [];
  const at: number[] = [];
  const out = lines.map((line, i) => {
    const target = targetOfRoom(line.roomId);
    if (!target) {
      console.error(`[4348] ${queue}: "${line.roomId}" ist kein Paar-Raum dieses Kontos — nichts abgelegt`);
      return false;
    }
    at.push(i);
    places.push({ target, family: pot.family, queue, slots: slotsOf(queue, kind, line.items), shelfHolds: pot.shelfHolds });
    return true;
  });
  const held = placeQueueOrderSlotsMany(places);
  at.forEach((i, k) => { out[i] = held[k] === true; });
  return out;
}


/** Every pair room — of THIS device — with an entry of this queue. */
export function circleQueueRooms(queue: CirclePotQueue): string[] {
  return targetsWithQueue(potOf(queue).family, queue).map(roomOfTarget).filter((r): r is string => !!r);
}

/**
 * Rules 2 and 3 for one entry the resend run is about to send: recognition
 * before delivery ({@link mayIDeliver} — a sister device delivers only to a
 * target that can place it; „no" leaves the entry for its author) and the
 * brake ({@link takeBrakeTurn} — another own device just tried: sit this
 * round out). An entry no longer in the pot was cleared meanwhile: not sent.
 */
export function mayDeliverCircleItem(roomId: string, item: unknown, peerAcknowledges: boolean, queue: CirclePotQueue): boolean {
  const target = targetOfRoom(roomId);
  const mark = deliveryAsk<string | null>({ q: "circleMark", item: JSON.stringify(item ?? null) });
  if (!target || typeof mark !== "string") return false;
  // 5987e: which order the entry is, is the core's (`circleOrderOf`).
  const orders = loadQueueOrders(target, potOf(queue).family, queue);
  const at = orderOfMark(mark, orders);
  if (at < 0) return false;
  return mayIDeliver(orders[at], peerAcknowledges) && takeBrakeTurn(orders[at]);
}

/**
 * The old device-local list of one queue (`<prefix><room>`) into the pot —
 * once, at start. Entries keep their marks (receipt id, counter, deadline:
 * a move is no new sending, **S15**); a room this account cannot name stays
 * lying instead of being dropped silently. Returns how many entries moved.
 * 5987e: which entries move and where they go is the core's (`circleLegacy`).
 */
export function moveLegacyCircleQueue(prefix: string, key: (roomId: string) => LocalKey, queue: CirclePotQueue, kind: DeliveryKind | ((item: unknown) => DeliveryKind)): number {
  let moved = 0;
  for (const name of listLocalKeys(prefix)) {
    const roomId = name.slice(prefix.length);
    if (!targetOfRoom(roomId)) continue;
    const merged = legacyMerge(loadCircleQueue<unknown>(roomId, queue), readLocalList<unknown>(name));
    if (merged.items && !writeCircleQueue(roomId, queue, kind, merged.items)) continue;
    dropLocal(key(roomId));
    moved += merged.moved;
  }
  return moved;
}

/**
 * 4350b: a Haus cleared from this device (`purgeSpaceData`) takes its waiting
 * Haus orders along — the room tasks, bookings and absences of THAT house
 * (family `house`; the house is the entry's `spaceId`, or its message's). Until
 * 4350b the purge took the room tasks out of their old per-line key entry by
 * entry; the pot has no house in its key, so the entries are read. Every own
 * device sees the removal (the pot travels). Returns how many went. 7197x: with
 * `only`, just those for the devices it names (whom the house has shut out).
 */
export function dropHouseOrdersOfSpace(spaceId: string, only: (target: string) => boolean = () => true): number {
  if (!spaceId) return 0;
  const leaving = deliveryAsk<Array<[string, string[]]>>({ q: "circleSpace", orders: JSON.stringify(loadOrdersOfFamily("house")), spaceId });
  let n = 0;
  for (const [target, receipts] of leaving) if (only(target)) n += removeOrders(target, receipts).length;
  return n;
}
