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
  attemptsOf, loadOrdersOfFamily, loadQueueOrders, mayIDeliver, removeOrders, placeQueueOrders, roomOfTarget, takeBrakeTurn, targetOfRoom,
  targetsWithQueue, type DeliveryFamily, type DeliveryOrder, type QueueSlot,
} from "@/app/lib/delivery-queue";
import type { DeliveryKind } from "@/app/lib/delivery-pipeline";
import { dropLocal, listLocalKeys, readLocalList, type LocalKey } from "@/app/lib/local-store";

/** The circle queues that lie in the pot, by the core's names (`receipts.rs` `Queue`). */
export type CirclePotQueue = "pinboard" | "bring" | "food" | "meal" | "poll" | "timetable" | "cost" | "budget" | "timeline" | "areas" | "moment"
  // 4349: the chat signals (family `chat`).
  | ChatPotQueue
  // 4350a: the Haus syncs (family `house`).
  | HousePotQueue;

/** 4349: the chat signals' queues — their orders are of the family `chat`. */
export type ChatPotQueue = "edit" | "delete" | "clear" | "restore-ask" | "restore-grant" | "resync";
const CHAT_QUEUES: ReadonlySet<CirclePotQueue> = new Set<CirclePotQueue>(["edit", "delete", "clear", "restore-ask", "restore-grant", "resync"]);

/** 4350a: the Haus syncs' queues — their orders are of the family `house`. */
export type HousePotQueue = "booking" | "absence" | "room-task" | "shopping" | "pocket-money" | "family-round";
const HOUSE_QUEUES: ReadonlySet<CirclePotQueue> = new Set<CirclePotQueue>(["booking", "absence", "room-task", "shopping", "pocket-money", "family-round"]);

/** The family a queue's orders lie under. */
function familyOf(queue: CirclePotQueue): DeliveryFamily {
  return CHAT_QUEUES.has(queue) ? "chat" : HOUSE_QUEUES.has(queue) ? "house" : "circle";
}

/**
 * The queues for which a write the full store refused is NOT held, even when
 * the store's shelf caught it: the timeline — a refused invitation „lies
 * nowhere", and the sender learns it (1414s, 1846). The areas count the shelf
 * as held, as they always did (1445).
 */
const SHELF_IS_NOT_HELD: ReadonlySet<CirclePotQueue> = new Set<CirclePotQueue>(["timeline", "moment"]);

/** The member of the marks that names the entry's order in the pot. */
const ORDER_MARK = "order";

type Marks = Record<string, unknown>;

function marksOf(item: unknown): Marks {
  const r = (item as { _receipt?: unknown } | null)?._receipt;
  return r && typeof r === "object" && !Array.isArray(r) ? (r as Marks) : {};
}

function finiteOrUndefined(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** A counter as a count: a broken one (text, negative, NaN) counts as nothing. */
function count(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** The circle an entry belongs to, where it names one (an area object, a cost/budget item, a timeline event). */
function groupOf(item: unknown): string | null {
  const o = item as { groupId?: unknown; item?: { groupId?: unknown } | null; evt?: { groupId?: unknown } | null } | null;
  const g = o?.groupId ?? o?.item?.groupId ?? o?.evt?.groupId;
  return typeof g === "string" && g !== "" ? g : null;
}

function freshSlot(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return `c-${c.randomUUID().replace(/-/g, "")}`;
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** An order back as the entry its queue reads — the pot's counter and deadline in its marks. */
function asItem<T>(o: DeliveryOrder): T {
  const item = (o.order as { item?: unknown }).item;
  const base = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
  const { attempts: _a, triesUntil: _t, ...marks } = marksOf(base);
  const n = attemptsOf(o);
  return {
    ...base,
    _receipt: {
      ...marks,
      [ORDER_MARK]: o.receipt,
      ...(n > 0 ? { attempts: n } : {}),
      ...(o.triesUntil !== undefined ? { triesUntil: o.triesUntil } : {}),
    },
  } as T;
}

/** The entries of one circle queue on one pair room, oldest first. */
export function loadCircleQueue<T>(roomId: string, queue: CirclePotQueue): T[] {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  return loadQueueOrders(target, familyOf(queue), queue).map((o) => asItem<T>(o));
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
  /** The entries' row — or, for a queue that holds two rows (4350b: a room task and its removal), the row of each entry. */
  kind: DeliveryKind | ((item: unknown) => DeliveryKind),
  items: readonly unknown[],
): boolean {
  const target = targetOfRoom(roomId);
  if (!target) {
    console.error(`[4348] ${queue}: "${roomId}" ist kein Paar-Raum dieses Kontos — nichts abgelegt`);
    return false;
  }
  const entries = items.filter((item) => !!item && typeof item === "object" && !Array.isArray(item));
  return placeQueueOrders(target, familyOf(queue), queue, entries.map((item) => slotOf(item, queue, typeof kind === "function" ? kind(item) : kind)), !SHELF_IS_NOT_HELD.has(queue));
}

function slotOf(item: unknown, queue: CirclePotQueue, kind: DeliveryKind): QueueSlot {
  const { [ORDER_MARK]: mark, attempts, triesUntil, ...marks } = marksOf(item);
  const known = typeof mark === "string" && mark !== "" ? mark : null;
  const group = groupOf(item);
  return {
    receipt: known ?? freshSlot(),
    fresh: known === null,
    kind,
    order: { queue, ...(group ? { groupId: group } : {}), item: { ...(item as object), _receipt: marks } },
    triesUntil: finiteOrUndefined(triesUntil),
    attempts: count(attempts),
  };
}

/** Every pair room — of THIS device — with an entry of this queue. */
export function circleQueueRooms(queue: CirclePotQueue): string[] {
  return targetsWithQueue(familyOf(queue), queue).map(roomOfTarget).filter((r): r is string => !!r);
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
  const mark = marksOf(item)[ORDER_MARK];
  if (!target || typeof mark !== "string") return false;
  const order = loadQueueOrders(target, familyOf(queue), queue).find((o) => o.receipt === mark);
  if (!order) return false;
  return mayIDeliver(order, peerAcknowledges) && takeBrakeTurn(order);
}

/**
 * The old device-local list of one queue (`<prefix><room>`) into the pot —
 * once, at start. Entries keep their marks (receipt id, counter, deadline:
 * a move is no new sending, **S15**); a room this account cannot name stays
 * lying instead of being dropped silently. Returns how many entries moved.
 */
export function moveLegacyCircleQueue(prefix: string, key: (roomId: string) => LocalKey, queue: CirclePotQueue, kind: DeliveryKind | ((item: unknown) => DeliveryKind)): number {
  let moved = 0;
  for (const name of listLocalKeys(prefix)) {
    const roomId = name.slice(prefix.length);
    if (!targetOfRoom(roomId)) continue;
    const old = readLocalList<unknown>(name).filter((x) => !!x && typeof x === "object" && !Array.isArray(x));
    const now = loadCircleQueue<unknown>(roomId, queue);
    if (old.length && !writeCircleQueue(roomId, queue, kind, [...now, ...old])) continue;
    dropLocal(key(roomId));
    moved += old.length;
  }
  return moved;
}

/**
 * 4350b: a Haus cleared from this device (`purgeSpaceData`) takes its waiting
 * Haus orders along — the room tasks, bookings and absences of THAT house
 * (family `house`; the house is the entry's `spaceId`, or its message's). Until
 * 4350b the purge took the room tasks out of their old per-line key entry by
 * entry; the pot has no house in its key, so the entries are read. Every own
 * device sees the removal (the pot travels). Returns how many went.
 */
export function dropHouseOrdersOfSpace(spaceId: string): number {
  if (!spaceId) return 0;
  const byTarget = new Map<string, string[]>();
  for (const o of loadOrdersOfFamily("house")) {
    const item = (o.order as { item?: { spaceId?: unknown; msg?: { spaceId?: unknown } | null } | null }).item;
    const space = item?.spaceId ?? item?.msg?.spaceId;
    if (space !== spaceId) continue;
    byTarget.set(o.target, [...(byTarget.get(o.target) ?? []), o.receipt]);
  }
  let n = 0;
  for (const [target, receipts] of byTarget) n += removeOrders(target, receipts).length;
  return n;
}
