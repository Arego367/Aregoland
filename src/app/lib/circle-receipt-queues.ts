/**
 * The circle queues that wait for a receipt, in one place (1758l: six areas and
 * the moments; 1758m: the timeline; 2950q: the attachments).
 *
 * Two readers need all of them at once and must not miss one: the receipt
 * (`pkt_ack` → {@link removeCirclePendingByAckIds}) and the question before
 * resending (Card 0.69, the ask source below). A list in each of the two would be
 * two lists of the same set; here it is one.
 *
 * THE OPERATIONS ARE BUILT HERE, NOT IN THE STORES. `circle-receipts.ts` reaches
 * the delivery door, and the door's import chain reaches some of these stores
 * (the group event queue, measured: `__name is not a function` at load). A store
 * that built its operations at load time would call into a module that is not
 * evaluated yet. The stores only stamp at call time and hand over their writer.
 *
 * NOR ARE THEY BUILT AT LOAD (3421). This file sits in that same cycle
 * (`circle-receipts` → `delivery-pipeline` → … → `sending-read` → here): loaded
 * before `p2p-manager.ts`, `circle-receipts.ts` is not evaluated yet when this
 * body runs, and calling {@link receiptQueue} then dies the same way. Each queue
 * below is a {@link lazyQueue} — the real one is built on its first use, so any
 * load order works.
 *
 * SINCE 4348 NINE OF THEM LIE IN THE TRAVELLING POT (`circle-pot.ts`): the
 * seven areas, the shared meals and the timeline — their stores load and
 * write through it, and the resend run asks each entry's gate
 * ({@link mayDeliverCircleItem}). The moments and the attachments are still
 * lists on this device.
 *
 * SINCE 4001 THE RULES ARE CARD 11'S IN THE CORE (`core/src/cards/circle/receipts.rs`):
 * which group and which Sendung an entry is (the scan), the start sweep, the
 * reopen. This file names the queues, lists their lines and answers what the
 * core asks for a heart's group (the moments' feed).
 */
import { registerAskSource } from "@/app/lib/delivery-ask";
import {
  announceCirclePending, answeredAndClear, receiptQueue, type CircleQueueName, type CircleReceiptKind, type ReceiptQueueOps, type ReceiptQueueStore, type ReceiptRules,
  type WithReceipt,
} from "@/app/lib/circle-receipts";
import { moveLegacyPinboardPending, listPinboardPendingRooms, loadPinboardPending, writePinboardPending, type PinboardEntry } from "@/app/lib/pinboard";
import { moveLegacyFoodPending, listFoodPendingRooms, loadFoodPending, writeFoodPending, type FoodOffer } from "@/app/lib/food-offers";
import { moveLegacyMealSuggestionPending, listMealSuggestionPendingRooms, loadMealSuggestionPending, writeMealSuggestionPending, type MealSuggestion } from "@/app/lib/meal-suggestions";
import { moveLegacyBringPending, listBringPendingRooms, loadBringPending, writeBringPending, type BringList } from "@/app/lib/bring-list";
import { moveLegacyPollPending, listPollPendingRooms, loadPollPending, writePollPending, type Poll } from "@/app/lib/poll";
import { moveLegacyTimetablePending, listTimetablePendingRooms, loadTimetablePending, writeTimetablePending, type TimetablePlan } from "@/app/lib/group-timetable";
import { moveLegacyCostPending, listCostPendingRooms, loadCostPending, writeCostPending, type PendingCostItem } from "@/app/lib/cost-split";
import { moveLegacyBudgetPending, listBudgetPendingRooms, loadBudgetPending, writeBudgetPending, type PendingBudgetItem } from "@/app/lib/group-budget";
import { listAttachmentPendingRooms, loadAttachmentPending, writeAttachmentPending, type PendingAttachment } from "@/app/lib/group-attachments";
import { listMomentPendingRooms, loadMomentPending, loadMoments, moveLegacyMomentPending, writeMomentPending, type PendingMomentItem } from "@/app/lib/moments";
import {
  listGroupEventPendingRooms, loadGroupEventPending, moveLegacyGroupEventPending, writeGroupEventPending, type PendingGroupEvent,
} from "@/app/lib/group-event-pending";
import {
  listGroupAreasPendingRooms, loadGroupAreasPending, moveLegacyGroupAreasPending, writeGroupAreasPending, type GroupAreaConfig,
} from "@/app/lib/group-areas";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { mayDeliverCircleItem } from "@/app/lib/circle-pot";
import { CoreCard, cardsReady, queryCardOr } from "@/app/lib/core/app-core";

/** A queue whose operations are built on first use — never at load (see the head). */
function lazyQueue<T extends object>(name: CircleQueueName, kind: CircleReceiptKind, store: ReceiptQueueStore<T>): ReceiptQueueOps<T> {
  let ops: ReceiptQueueOps<T> | null = null;
  const real = (): ReceiptQueueOps<T> => (ops ??= receiptQueue(kind, store, name));
  const lazy: ReceiptQueueOps<T> = {
    kind,
    ...(store.mayDeliver ? { mayDeliver: (roomId: string, item: WithReceipt<T>, ack: boolean) => store.mayDeliver!(roomId, item, ack) } : {}),
    removeByAckIds: (roomId, ackIds) => real().removeByAckIds(roomId, ackIds),
    bumpAttempts: (roomId, ackId) => real().bumpAttempts(roomId, ackId),
    endTrying: (roomId, ackId, until) => real().endTrying(roomId, ackId, until),
    ensureDeadlines: (roomId, now) => real().ensureDeadlines(roomId, now),
    ensureReceiptIds: (roomId) => real().ensureReceiptIds(roomId),
    load: (roomId) => real().load(roomId),
    askIds: (roomId) => real().askIds(roomId),
    reopenEnded: (roomId, pick, now) => real().reopenEnded(roomId, pick, now),
    reopenPicked: (roomId, pick, rules, now) => real().reopenPicked(roomId, pick, rules, now),
    scan: (items, rules) => real().scan(items, rules),
    sweep: (roomId, target, rules, now) => real().sweep(roomId, target, rules, now),
    sendingsAnsweredBy: (roomId, ackIds) => real().sendingsAnsweredBy(roomId, ackIds),
  };
  STORES.set(lazy as unknown as ReceiptQueueOps<object>, store as unknown as ReceiptQueueStore<object>);
  return lazy;
}

/** 6491: each queue's store, for the receipt's one walk ({@link clearCircleAnswered}). */
const STORES = new Map<ReceiptQueueOps<object>, ReceiptQueueStore<object>>();

export const pinboardReceipts = lazyQueue<PinboardEntry>("pinboard", "group-area", {
  load: (roomId) => loadPinboardPending(roomId) as WithReceipt<PinboardEntry>[],
  write: writePinboardPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "pinboard"),
});
export const bringReceipts = lazyQueue<BringList>("bring", "group-area", {
  load: (roomId) => loadBringPending(roomId) as WithReceipt<BringList>[],
  write: writeBringPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "bring"),
});
export const foodReceipts = lazyQueue<FoodOffer>("food", "group-area", {
  load: (roomId) => loadFoodPending(roomId) as WithReceipt<FoodOffer>[],
  write: writeFoodPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "food"),
});
/** „Mahlzeiten teilen" (0.1.106) — no circle object, but the same receipt run. */
export const mealSuggestionReceipts = lazyQueue<MealSuggestion>("meal", "meal-suggestion", {
  load: (roomId) => loadMealSuggestionPending(roomId) as WithReceipt<MealSuggestion>[],
  write: writeMealSuggestionPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "meal"),
});
export const pollReceipts = lazyQueue<Poll>("poll", "group-area", {
  load: (roomId) => loadPollPending(roomId) as WithReceipt<Poll>[],
  write: writePollPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "poll"),
});
export const timetableReceipts = lazyQueue<TimetablePlan>("timetable", "group-area", {
  load: (roomId) => loadTimetablePending(roomId) as WithReceipt<TimetablePlan>[],
  write: writeTimetablePending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "timetable"),
});
export const costReceipts = lazyQueue<PendingCostItem>("cost", "group-area", {
  load: (roomId) => loadCostPending(roomId) as WithReceipt<PendingCostItem>[],
  write: writeCostPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "cost"),
});
export const budgetReceipts = lazyQueue<PendingBudgetItem>("budget", "group-area", {
  load: (roomId) => loadBudgetPending(roomId) as WithReceipt<PendingBudgetItem>[],
  write: writeBudgetPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "budget"),
});
/**
 * 4000b: the moments' queues live in the core's cards module — while it loads
 * they read as empty (nothing found, nothing written: every operation writes
 * only what it changed), the next run after it stands sees them.
 */
export const momentReceipts = lazyQueue<PendingMomentItem>("moment", "group-moment", {
  load: (roomId) => (cardsReady() ? loadMomentPending(roomId) : []) as WithReceipt<PendingMomentItem>[],
  write: writeMomentPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "moment"),
});
/**
 * 2950q: the attachment bytes of a pinboard entry, a receipt or a task proof.
 * Acknowledged only once they lie in the recipient's store — the entry that
 * points at them travels and is acknowledged on its own.
 */
export const attachmentReceipts = lazyQueue<PendingAttachment>("attachment", "group-area", {
  load: loadAttachmentPending,
  write: writeAttachmentPending,
});
/** 4348d: the area switch of a group (11.17) — which areas it offers, one record per group. */
export const areaSwitchReceipts = lazyQueue<GroupAreaConfig>("areas", "group-area-switch", {
  load: (roomId) => loadGroupAreasPending(roomId),
  write: writeGroupAreasPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "areas"),
});
/** 1758m: the circle timeline (membership changes, meta, invitations). */
export const groupEventReceipts = lazyQueue<PendingGroupEvent>("timeline", "group-timeline", {
  load: (roomId) => loadGroupEventPending(roomId) as WithReceipt<PendingGroupEvent>[],
  write: writeGroupEventPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "timeline"),
});

export const CIRCLE_RECEIPT_QUEUES: readonly ReceiptQueueOps<object>[] = [
  pinboardReceipts,
  bringReceipts,
  foodReceipts,
  mealSuggestionReceipts,
  pollReceipts,
  timetableReceipts,
  costReceipts,
  budgetReceipts,
  momentReceipts,
  attachmentReceipts,
  groupEventReceipts,
  areaSwitchReceipts,
] as unknown as ReceiptQueueOps<object>[];

/**
 * 4348: the nine queues that moved into the travelling pot (`circle-pot.ts`)
 * — the seven areas, the shared meals, the timeline — take their old device-local lists along — once, at start. Returns how many
 * entries moved.
 */
export function migrateLegacyCircleQueues(): number {
  return moveLegacyPinboardPending() + moveLegacyBringPending() + moveLegacyFoodPending() + moveLegacyMealSuggestionPending()
    + moveLegacyPollPending() + moveLegacyTimetablePending() + moveLegacyCostPending() + moveLegacyBudgetPending()
    + moveLegacyGroupEventPending() + moveLegacyGroupAreasPending() + moveLegacyMomentPending();
}

/** A receipt came back on this line — clear whatever waited for it. */
export function removeCirclePendingByAckIds(roomId: string, ackIds: readonly string[]): number {
  let n = 0;
  for (const q of CIRCLE_RECEIPT_QUEUES) n += q.removeByAckIds(roomId, ackIds);
  return n;
}

/**
 * 6491: a receipt came back on this line — ONE walk over the queues: each
 * line loaded once, the ledger records it answers handed to `reached` (all of
 * them, before anything is cleared — the order {@link circleSendingsAnsweredBy}
 * then {@link removeCirclePendingByAckIds} kept), then the answered entries
 * cleared. Returns how many went.
 */
export function clearCircleAnswered(
  roomId: string,
  ackIds: readonly string[],
  reached: (weg: { sending: string; target: string; receipt: string }) => void,
): number {
  if (ackIds.length === 0) return 0;
  const walks = CIRCLE_RECEIPT_QUEUES.map((q) => answeredAndClear(STORES.get(q)!, roomId, ackIds));
  for (const w of walks) for (const weg of w.answered) reached(weg);
  let n = 0;
  for (const w of walks) n += w.clear();
  return n;
}

/**
 * 2754 (0.1.68): the ledger records a receipt on this line answers — read
 * BEFORE {@link removeCirclePendingByAckIds} clears them, so the receipt
 * handler can note exactly those reached.
 */
export function circleSendingsAnsweredBy(roomId: string, ackIds: readonly string[]): Array<{ sending: string; target: string; receipt: string }> {
  return CIRCLE_RECEIPT_QUEUES.flatMap((q) => q.sendingsAnsweredBy(roomId, ackIds));
}

/**
 * One waiting entry of a circle queue, as the state reads it (2754, 0.1.68):
 * which group, which Sendung, towards which device, until when.
 */
export interface CirclePendingEntry {
  /** The group the Sendung went into. Missing: this device cannot tell — the entry joins no row. */
  groupId: string | null;
  /**
   * The Sendung across its targets. For an object with a place of its own it is
   * its ledger record (`circleSending`); otherwise a key of the queue.
   */
  key: string;
  roomId: string;
  target: string;
  triesUntil?: number;
}

/** Where each queue's lines lie — the scan's half of the table above. */
interface CircleScan<T extends object> {
  /** 4393: which queue — what the row above the group list names. */
  queue: CircleQueueName;
  ops: ReceiptQueueOps<T>;
  rooms(): string[];
  load(roomId: string): WithReceipt<T>[];
  /** 4219: the queue's own writer — only „Nicht mehr senden" writes through it. */
  write(roomId: string, items: WithReceipt<T>[]): boolean;
}

function scan<T extends object>(s: CircleScan<T>): CircleScan<object> {
  return s as unknown as CircleScan<object>;
}

// Which group and which Sendung an entry is, per queue, is the core's
// (`receipts.rs` `group_of` / `key_of`): meals shared with people and a task
// proof (`scope: 'task'`) belong to no circle and join no group row.
const CIRCLE_SCANS: readonly CircleScan<object>[] = [
  scan<PinboardEntry>({ queue: "pinboard", ops: pinboardReceipts, rooms: listPinboardPendingRooms, load: loadPinboardPending, write: writePinboardPending }),
  scan<BringList>({ queue: "bring", ops: bringReceipts, rooms: listBringPendingRooms, load: loadBringPending, write: writeBringPending }),
  scan<FoodOffer>({ queue: "food", ops: foodReceipts, rooms: listFoodPendingRooms, load: loadFoodPending, write: writeFoodPending }),
  scan<MealSuggestion>({ queue: "meal", ops: mealSuggestionReceipts, rooms: listMealSuggestionPendingRooms, load: loadMealSuggestionPending, write: writeMealSuggestionPending }),
  scan<Poll>({ queue: "poll", ops: pollReceipts, rooms: listPollPendingRooms, load: loadPollPending, write: writePollPending }),
  scan<TimetablePlan>({ queue: "timetable", ops: timetableReceipts, rooms: listTimetablePendingRooms, load: loadTimetablePending, write: writeTimetablePending }),
  scan<PendingCostItem>({ queue: "cost", ops: costReceipts, rooms: listCostPendingRooms, load: loadCostPending, write: writeCostPending }),
  scan<PendingBudgetItem>({ queue: "budget", ops: budgetReceipts, rooms: listBudgetPendingRooms, load: loadBudgetPending, write: writeBudgetPending }),
  scan<PendingMomentItem>({ queue: "moment", ops: momentReceipts, rooms: () => (cardsReady() ? listMomentPendingRooms() : []), load: loadMomentPending, write: writeMomentPending }),
  scan<PendingAttachment>({ queue: "attachment", ops: attachmentReceipts, rooms: listAttachmentPendingRooms, load: loadAttachmentPending, write: writeAttachmentPending }),
  scan<PendingGroupEvent>({ queue: "timeline", ops: groupEventReceipts, rooms: listGroupEventPendingRooms, load: loadGroupEventPending, write: writeGroupEventPending }),
  scan<GroupAreaConfig>({ queue: "areas", ops: areaSwitchReceipts, rooms: listGroupAreasPendingRooms, load: loadGroupAreasPending, write: writeGroupAreasPending }),
];

/**
 * A heart or a comment names its moment, not its group — the core asks
 * (`momentGroup`), the feed is read once per scan.
 */
function momentGroupLookup(): ReceiptRules {
  let moments: Map<string, string> | null = null;
  return {
    momentGroup: (momentId) => {
      if (!moments) {
        moments = new Map();
        for (const m of loadMoments()) if (m.groupId) moments.set(m.id, m.groupId);
      }
      return moments.get(momentId as string) ?? null;
    },
  };
}

/**
 * 2754 (0.1.68): every circle entry that still lies on this device — the
 * Sendungen of mine into a group that have not come back acknowledged. An
 * empty list is „nothing lies here", never „it arrived" (the ledger knows
 * that).
 */
export function readCirclePending(): CirclePendingEntry[] {
  const rules = momentGroupLookup();
  const out: CirclePendingEntry[] = [];
  for (const s of CIRCLE_SCANS) {
    for (const roomId of s.rooms()) {
      const target = targetOfRoom(roomId);
      if (!target) continue;
      for (const e of s.ops.scan(s.load(roomId), rules)) {
        out.push({ groupId: e.groupId, key: e.key, roomId, target, triesUntil: e.triesUntil });
      }
    }
  }
  return out;
}

/** 4393: one waiting entry with its queue and the object it carries — what the row names. */
export interface CirclePendingItem extends CirclePendingEntry {
  queue: CircleQueueName;
  item: object;
}

/**
 * 4393 (0.1.68 „It says what did not arrive and to whom"): the same entries as
 * {@link readCirclePending}, each with its queue and the object it carries, so
 * the row can say „Umfrage „Grillen?“ · an Karin". One row per entry in its
 * order — the scan's answer is matched by index; a scan that is not one row
 * per entry gives nothing for that line (as the give-up does).
 */
export function readCirclePendingItems(): CirclePendingItem[] {
  const rules = momentGroupLookup();
  const out: CirclePendingItem[] = [];
  for (const s of CIRCLE_SCANS) {
    for (const roomId of s.rooms()) {
      const target = targetOfRoom(roomId);
      if (!target) continue;
      const items = s.load(roomId);
      const rows = s.ops.scan(items, rules);
      if (rows.length !== items.length) continue;
      rows.forEach((e, i) => {
        out.push({ groupId: e.groupId, key: e.key, roomId, target, triesUntil: e.triesUntil, queue: s.queue, item: items[i] });
      });
    }
  }
  return out;
}

/**
 * 3460/3911: the start sweep over every circle queue — the core's rule
 * (`receipts.rs`, see `circle-pending-sweep.ts`); `rules` answer the
 * members' accounts and the groups' histories. A line whose target this
 * device cannot name is left alone: nothing reads it.
 */
export function sweepCirclePending(args: { rules: ReceiptRules; now?: number }): { removed: number; stamped: number } {
  const rules = { ...momentGroupLookup(), ...args.rules };
  let removed = 0;
  let stamped = 0;
  for (const s of CIRCLE_SCANS) {
    for (const roomId of s.rooms()) {
      const target = targetOfRoom(roomId);
      if (!target) continue;
      const n = s.ops.sweep(roomId, target, rules, args.now);
      removed += n.removed;
      stamped += n.stamped;
    }
  }
  if (removed + stamped > 0) announceCirclePending();
  return { removed, stamped };
}

/**
 * 2754 (0.1.68): „Erneut senden" for circle Sendungen — a fresh deadline for
 * every entry `pick` names whose trying ENDED, nothing else. Returns the pair
 * rooms that got something; the caller asks for their flush.
 */
export function reopenEndedCircleEntries(pick: (groupId: string | null, key: string) => boolean, now: number = Date.now()): string[] {
  const rules = momentGroupLookup();
  const rooms = new Set<string>();
  for (const s of CIRCLE_SCANS) {
    for (const roomId of s.rooms()) {
      if (s.ops.reopenPicked(roomId, pick, rules, now) > 0) rooms.add(roomId);
    }
  }
  return [...rooms];
}

/**
 * 4219 (0.1.68 „Nicht mehr senden — giving a stuck Sendung up"): take out of
 * every circle queue the entries whose trying ENDED and that `pick` names —
 * nothing that still tries, and no object: the moment, the entry, the list
 * stay where they lie, only their waiting Sendung to the ones it did not
 * reach goes. Which group and which Sendung an entry is stays the core's
 * (`scan`, one row per entry in its order).
 *
 * Returns how many went and the ledger records (`circle:`) that no entry
 * waits under any more — the caller lets those go too, so the object's own
 * line does not hold an X for a Sendung that was given up.
 */
export function dropEndedCircleEntries(
  pick: (groupId: string | null, key: string, item: object) => boolean,
  now: number = Date.now(),
): { dropped: number; sendings: string[] } {
  const rules = momentGroupLookup();
  const ended = (t: number | undefined) => typeof t === "number" && Number.isFinite(t) && now >= t;
  let dropped = 0;
  const touched = new Set<string>();
  for (const s of CIRCLE_SCANS) {
    for (const roomId of s.rooms()) {
      const items = s.load(roomId);
      if (items.length === 0) continue;
      const rows = s.ops.scan(items, rules);
      if (rows.length !== items.length) continue; // not the one-row-per-entry answer: touch nothing
      const keep = items.filter((item, i) => {
        const row = rows[i];
        if (!ended(row.triesUntil) || !pick(row.groupId, row.key, item)) return true;
        if (row.key.startsWith("circle:")) touched.add(row.key);
        return false;
      });
      if (keep.length === items.length) continue;
      if (s.write(roomId, keep)) dropped += items.length - keep.length;
    }
  }
  if (dropped > 0) announceCirclePending();
  const still = new Set(readCirclePending().map((e) => e.key));
  return { dropped, sendings: [...touched].filter((k) => !still.has(k)) };
}

/**
 * 3642x (CEO 3642au item 5): does this pair room hold a circle entry that is
 * still being tried — the question the resend wake (`resend-wake.ts`, 2076v)
 * asks before it knocks an absent device. Until 3642x it asked only the
 * delivery orders and the pending files, so a group entry for a phone that
 * was off never woke it. The rule is card 11's in the core
 * (`core/src/cards/circle/queues.rs`): every queue above, read as its loader
 * reads it, an entry whose trying has not ended (`tryingEnded`, the test
 * `flushReceiptQueue` skips on). While the cards module loads the answer
 * is `false` — the waker then behaves as before, and its next sweep asks again.
 *
 * 4348: the nine queues in the travelling pot (areas, shared meals, the
 * timeline) are no longer under keys of their own — the waker counts them
 * with every other order of the pot (`loadOrders(target)`,
 * `getRoomsWithPending`); the core reads only the moments and attachments
 * here (`queues.rs`).
 */
export function circleQueueLive(roomId: string, now: number = Date.now()): boolean {
  return queryCardOr<boolean, boolean>(CoreCard.Circle, { queues: { q: "live", roomId, now } }, false);
}

/** 3642x: every pair room with a live circle entry (sorted) — the resend wake's sweep. `[]` while the cards module loads. */
export function circleQueueLiveRooms(now: number = Date.now()): string[] {
  return queryCardOr<string[], string[]>(CoreCard.Circle, { queues: { q: "liveRooms", now } }, []);
}

// Only entries WITH a receipt id can be asked for — the answer clears through
// the same path as `pkt_ack`.
registerAskSource("circle", (roomId) =>
  CIRCLE_RECEIPT_QUEUES.flatMap((q) => q.askIds(roomId).map((id) => ({ kind: q.kind, id }))),
);
