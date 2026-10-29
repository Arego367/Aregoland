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
 */
import { registerAskSource } from "@/app/lib/delivery-ask";
import {
  announceCirclePending, receiptOf, receiptQueue, type CircleReceiptKind, type ReceiptQueueOps, type ReceiptQueueStore, type WithReceipt,
} from "@/app/lib/circle-receipts";
import { listPinboardPendingRooms, loadPinboardPending, writePinboardPending, type PinboardEntry } from "@/app/lib/pinboard";
import { listFoodPendingRooms, loadFoodPending, writeFoodPending, type FoodOffer } from "@/app/lib/food-offers";
import { listMealSuggestionPendingRooms, loadMealSuggestionPending, writeMealSuggestionPending, type MealSuggestion } from "@/app/lib/meal-suggestions";
import { listBringPendingRooms, loadBringPending, writeBringPending, type BringList } from "@/app/lib/bring-list";
import { listPollPendingRooms, loadPollPending, writePollPending, type Poll } from "@/app/lib/poll";
import { listTimetablePendingRooms, loadTimetablePending, writeTimetablePending, type TimetablePlan } from "@/app/lib/group-timetable";
import { listCostPendingRooms, loadCostPending, writeCostPending, type PendingCostItem } from "@/app/lib/cost-split";
import { budgetSendingKey, listBudgetPendingRooms, loadBudgetPending, writeBudgetPending, type PendingBudgetItem } from "@/app/lib/group-budget";
import { listAttachmentPendingRooms, loadAttachmentPending, writeAttachmentPending, type PendingAttachment } from "@/app/lib/group-attachments";
import { listMomentPendingRooms, loadMomentPending, loadMoments, writeMomentPending, type PendingMomentItem } from "@/app/lib/moments";
import {
  GROUP_EVENT_PENDING_PREFIX, loadGroupEventPending, writeGroupEventPending, type PendingGroupEvent,
} from "@/app/lib/group-event-pending";
import { circleSending } from "@/app/lib/sending-ledger";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { listLocalKeys } from "@/app/lib/local-store";
import { CoreCard, cardsReady, queryCardOr } from "@/app/lib/core/app-core";

/** A queue whose operations are built on first use — never at load (see the head). */
function lazyQueue<T extends object>(kind: CircleReceiptKind, store: ReceiptQueueStore<T>): ReceiptQueueOps<T> {
  let ops: ReceiptQueueOps<T> | null = null;
  const real = (): ReceiptQueueOps<T> => (ops ??= receiptQueue(kind, store));
  return {
    kind,
    removeByAckIds: (roomId, ackIds) => real().removeByAckIds(roomId, ackIds),
    bumpAttempts: (roomId, ackId) => real().bumpAttempts(roomId, ackId),
    endTrying: (roomId, ackId, until) => real().endTrying(roomId, ackId, until),
    ensureDeadlines: (roomId, now) => real().ensureDeadlines(roomId, now),
    ensureReceiptIds: (roomId) => real().ensureReceiptIds(roomId),
    load: (roomId) => real().load(roomId),
    askIds: (roomId) => real().askIds(roomId),
    reopenEnded: (roomId, pick, now) => real().reopenEnded(roomId, pick, now),
    sweep: (roomId, keep, parkedAt, now) => real().sweep(roomId, keep, parkedAt, now),
    sendingsAnsweredBy: (roomId, ackIds) => real().sendingsAnsweredBy(roomId, ackIds),
  };
}

export const pinboardReceipts = lazyQueue<PinboardEntry>("group-area", {
  load: (roomId) => loadPinboardPending(roomId) as WithReceipt<PinboardEntry>[],
  write: writePinboardPending,
});
export const bringReceipts = lazyQueue<BringList>("group-area", {
  load: (roomId) => loadBringPending(roomId) as WithReceipt<BringList>[],
  write: writeBringPending,
});
export const foodReceipts = lazyQueue<FoodOffer>("group-area", {
  load: (roomId) => loadFoodPending(roomId) as WithReceipt<FoodOffer>[],
  write: writeFoodPending,
});
/** „Mahlzeiten teilen" (0.1.106) — no circle object, but the same receipt run. */
export const mealSuggestionReceipts = lazyQueue<MealSuggestion>("meal-suggestion", {
  load: (roomId) => loadMealSuggestionPending(roomId) as WithReceipt<MealSuggestion>[],
  write: writeMealSuggestionPending,
});
export const pollReceipts = lazyQueue<Poll>("group-area", {
  load: (roomId) => loadPollPending(roomId) as WithReceipt<Poll>[],
  write: writePollPending,
});
export const timetableReceipts = lazyQueue<TimetablePlan>("group-area", {
  load: (roomId) => loadTimetablePending(roomId) as WithReceipt<TimetablePlan>[],
  write: writeTimetablePending,
});
export const costReceipts = lazyQueue<PendingCostItem>("group-area", {
  load: (roomId) => loadCostPending(roomId) as WithReceipt<PendingCostItem>[],
  write: writeCostPending,
});
export const budgetReceipts = lazyQueue<PendingBudgetItem>("group-area", {
  load: (roomId) => loadBudgetPending(roomId) as WithReceipt<PendingBudgetItem>[],
  write: writeBudgetPending,
});
/**
 * 4000b: the moments' queues live in the core's cards module — while it loads
 * they read as empty (nothing found, nothing written: every operation writes
 * only what it changed), the next run after it stands sees them.
 */
export const momentReceipts = lazyQueue<PendingMomentItem>("group-moment", {
  load: (roomId) => (cardsReady() ? loadMomentPending(roomId) : []) as WithReceipt<PendingMomentItem>[],
  write: writeMomentPending,
});
/**
 * 2950q: the attachment bytes of a pinboard entry, a receipt or a task proof.
 * Acknowledged only once they lie in the recipient's store — the entry that
 * points at them travels and is acknowledged on its own.
 */
export const attachmentReceipts = lazyQueue<PendingAttachment>("group-area", {
  load: loadAttachmentPending,
  write: writeAttachmentPending,
});
/** 1758m: the circle timeline (membership changes, meta, invitations). */
export const groupEventReceipts = lazyQueue<PendingGroupEvent>("group-timeline", {
  load: (roomId) => loadGroupEventPending(roomId) as WithReceipt<PendingGroupEvent>[],
  write: writeGroupEventPending,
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
] as unknown as ReceiptQueueOps<object>[];

/** A receipt came back on this line — clear whatever waited for it. */
export function removeCirclePendingByAckIds(roomId: string, ackIds: readonly string[]): number {
  let n = 0;
  for (const q of CIRCLE_RECEIPT_QUEUES) n += q.removeByAckIds(roomId, ackIds);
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
   * its ledger record ({@link circleSending}); otherwise a key of the queue.
   */
  key: string;
  roomId: string;
  target: string;
  triesUntil?: number;
}

/** How each queue names a Sendung's group and key — the scan's half of the table above. */
interface CircleScan<T extends object> {
  ops: ReceiptQueueOps<T>;
  rooms(): string[];
  load(roomId: string): WithReceipt<T>[];
  groupOf(item: T, momentGroup: (momentId: string) => string | null): string | null;
  keyOf(item: T): string;
}

function scan<T extends object>(s: CircleScan<T>): CircleScan<object> {
  return s as unknown as CircleScan<object>;
}

function momentKey(item: PendingMomentItem): string {
  if (item.kind === "post") return circleSending("moment", item.momentId);
  if (item.kind === "react") return `moment-react:${item.momentId}`;
  if (item.kind === "comment") return `moment-comment:${item.msg.comment.id}`;
  return `moment-revoke:${item.momentId}`;
}

const CIRCLE_SCANS: readonly CircleScan<object>[] = [
  scan<PinboardEntry>({ ops: pinboardReceipts, rooms: listPinboardPendingRooms, load: loadPinboardPending,
    groupOf: (e) => e.groupId || null, keyOf: (e) => circleSending("pinboard", e.id) }),
  scan<BringList>({ ops: bringReceipts, rooms: listBringPendingRooms, load: loadBringPending,
    groupOf: (l) => l.groupId || null, keyOf: (l) => circleSending("bring", l.id) }),
  scan<FoodOffer>({ ops: foodReceipts, rooms: listFoodPendingRooms, load: loadFoodPending,
    groupOf: (o) => o.groupId || null, keyOf: (o) => circleSending("food", o.id) }),
  // Meals shared with people belong to no circle — they join no group row.
  scan<MealSuggestion>({ ops: mealSuggestionReceipts, rooms: listMealSuggestionPendingRooms, load: loadMealSuggestionPending,
    groupOf: () => null, keyOf: (m) => `meal-suggestion:${m.id}` }),
  scan<Poll>({ ops: pollReceipts, rooms: listPollPendingRooms, load: loadPollPending,
    groupOf: (p) => p.groupId || null, keyOf: (p) => circleSending("poll", p.id) }),
  scan<TimetablePlan>({ ops: timetableReceipts, rooms: listTimetablePendingRooms, load: loadTimetablePending,
    groupOf: (p) => p.groupId || null, keyOf: (p) => circleSending("timetable", p.id) }),
  scan<PendingCostItem>({ ops: costReceipts, rooms: listCostPendingRooms, load: loadCostPending,
    groupOf: (p) => p.item?.groupId || null, keyOf: (p) => circleSending("cost", p.item?.id ?? "") }),
  scan<PendingBudgetItem>({ ops: budgetReceipts, rooms: listBudgetPendingRooms, load: loadBudgetPending,
    groupOf: (p) => p.item?.groupId || null, keyOf: (p) => circleSending("budget", budgetSendingKey(p)) }),
  scan<PendingMomentItem>({ ops: momentReceipts, rooms: () => (cardsReady() ? listMomentPendingRooms() : []), load: loadMomentPending,
    groupOf: (m, momentGroup) => (m.kind === "post" ? m.moment?.groupId : m.kind === "revoke" ? m.groupId : undefined) || momentGroup(m.momentId),
    keyOf: momentKey }),
  // A task proof (`scope: 'task'`) belongs to no circle — it joins no group row.
  scan<PendingAttachment>({ ops: attachmentReceipts, rooms: listAttachmentPendingRooms, load: loadAttachmentPending,
    groupOf: (a) => (a.scope === "task" ? null : a.groupId || null), keyOf: (a) => `attachment:${a.attachmentId}` }),
  scan<PendingGroupEvent>({ ops: groupEventReceipts,
    rooms: () => listLocalKeys(GROUP_EVENT_PENDING_PREFIX).map((k) => k.slice(GROUP_EVENT_PENDING_PREFIX.length)),
    load: loadGroupEventPending, groupOf: (q) => q.evt?.groupId || null, keyOf: (q) => `timeline:${q.key}` }),
];

/** A heart or a comment names its moment, not its group — looked up once per scan. */
function momentGroupLookup(): (momentId: string) => string | null {
  let moments: Map<string, string> | null = null;
  return (momentId) => {
    if (!moments) {
      moments = new Map();
      for (const m of loadMoments()) if (m.groupId) moments.set(m.id, m.groupId);
    }
    return moments.get(momentId) ?? null;
  };
}

/**
 * 2754 (0.1.68): every circle entry that still lies on this device — the
 * Sendungen of mine into a group that have not come back acknowledged. An
 * empty list is „nothing lies here", never „it arrived" (the ledger knows
 * that).
 */
export function readCirclePending(): CirclePendingEntry[] {
  const momentGroup = momentGroupLookup();
  const out: CirclePendingEntry[] = [];
  for (const s of CIRCLE_SCANS) {
    for (const roomId of s.rooms()) {
      const target = targetOfRoom(roomId);
      if (!target) continue;
      for (const item of s.load(roomId)) {
        out.push({
          groupId: s.groupOf(item, momentGroup),
          key: s.keyOf(item),
          roomId,
          target,
          triesUntil: receiptOf(item).triesUntil,
        });
      }
    }
  }
  return out;
}

/** One entry as the start sweep weighs it (3460). */
export interface CircleSweepEntry {
  kind: CircleReceiptKind;
  /** The group the entry went into; `null` when this device cannot tell. */
  groupId: string | null;
  /** The device the line leads to (`<peer>@<own id>` for a further own identity). */
  target: string;
  item: object;
}

/**
 * 3460: the start sweep over every circle queue — drop what `keep` refuses,
 * give what lies without a deadline its deadline (see `ReceiptQueueOps.sweep`).
 * A line whose target this device cannot name is left alone: nothing reads it.
 */
export function sweepCirclePending(args: {
  keep(entry: CircleSweepEntry): boolean;
  parkedAt(item: object): number | null;
  now?: number;
}): { removed: number; stamped: number } {
  const momentGroup = momentGroupLookup();
  let removed = 0;
  let stamped = 0;
  for (const s of CIRCLE_SCANS) {
    for (const roomId of s.rooms()) {
      const target = targetOfRoom(roomId);
      if (!target) continue;
      const n = s.ops.sweep(
        roomId,
        (item) => args.keep({ kind: s.ops.kind, groupId: s.groupOf(item, momentGroup), target, item }),
        args.parkedAt,
        args.now,
      );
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
  const momentGroup = momentGroupLookup();
  const rooms = new Set<string>();
  for (const s of CIRCLE_SCANS) {
    for (const roomId of s.rooms()) {
      if (s.ops.reopenEnded(roomId, (item) => pick(s.groupOf(item, momentGroup), s.keyOf(item)), now) > 0) rooms.add(roomId);
    }
  }
  return [...rooms];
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
