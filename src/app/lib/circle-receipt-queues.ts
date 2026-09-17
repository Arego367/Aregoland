/**
 * The circle queues that wait for a receipt, in one place (1758l: six areas and
 * the moments; 1758m: the timeline).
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
 */
import { registerAskSource } from "@/app/lib/delivery-ask";
import { receiptQueue, type ReceiptQueueOps, type WithReceipt } from "@/app/lib/circle-receipts";
import { loadPinboardPending, writePinboardPending, type PinboardEntry } from "@/app/lib/pinboard";
import { loadBringPending, writeBringPending, type BringList } from "@/app/lib/bring-list";
import { loadPollPending, writePollPending, type Poll } from "@/app/lib/poll";
import { loadTimetablePending, writeTimetablePending, type TimetablePlan } from "@/app/lib/group-timetable";
import { loadCostPending, writeCostPending, type PendingCostItem } from "@/app/lib/cost-split";
import { loadBudgetPending, writeBudgetPending, type PendingBudgetItem } from "@/app/lib/group-budget";
import { loadMomentPending, writeMomentPending, type PendingMomentItem } from "@/app/lib/moments";
import { loadGroupEventPending, writeGroupEventPending, type PendingGroupEvent } from "@/app/lib/group-event-pending";

export const pinboardReceipts = receiptQueue<PinboardEntry>("group-area", {
  load: (roomId) => loadPinboardPending(roomId) as WithReceipt<PinboardEntry>[],
  write: writePinboardPending,
});
export const bringReceipts = receiptQueue<BringList>("group-area", {
  load: (roomId) => loadBringPending(roomId) as WithReceipt<BringList>[],
  write: writeBringPending,
});
export const pollReceipts = receiptQueue<Poll>("group-area", {
  load: (roomId) => loadPollPending(roomId) as WithReceipt<Poll>[],
  write: writePollPending,
});
export const timetableReceipts = receiptQueue<TimetablePlan>("group-area", {
  load: (roomId) => loadTimetablePending(roomId) as WithReceipt<TimetablePlan>[],
  write: writeTimetablePending,
});
export const costReceipts = receiptQueue<PendingCostItem>("group-area", {
  load: (roomId) => loadCostPending(roomId) as WithReceipt<PendingCostItem>[],
  write: writeCostPending,
});
export const budgetReceipts = receiptQueue<PendingBudgetItem>("group-area", {
  load: (roomId) => loadBudgetPending(roomId) as WithReceipt<PendingBudgetItem>[],
  write: writeBudgetPending,
});
export const momentReceipts = receiptQueue<PendingMomentItem>("group-moment", {
  load: (roomId) => loadMomentPending(roomId) as WithReceipt<PendingMomentItem>[],
  write: writeMomentPending,
});
/** 1758m: the circle timeline (membership changes, meta, invitations). */
export const groupEventReceipts = receiptQueue<PendingGroupEvent>("group-timeline", {
  load: (roomId) => loadGroupEventPending(roomId) as WithReceipt<PendingGroupEvent>[],
  write: writeGroupEventPending,
});

export const CIRCLE_RECEIPT_QUEUES: readonly ReceiptQueueOps<object>[] = [
  pinboardReceipts,
  bringReceipts,
  pollReceipts,
  timetableReceipts,
  costReceipts,
  budgetReceipts,
  momentReceipts,
  groupEventReceipts,
] as unknown as ReceiptQueueOps<object>[];

/** A receipt came back on this line — clear whatever waited for it. */
export function removeCirclePendingByAckIds(roomId: string, ackIds: readonly string[]): number {
  let n = 0;
  for (const q of CIRCLE_RECEIPT_QUEUES) n += q.removeByAckIds(roomId, ackIds);
  return n;
}

// Only entries WITH a receipt id can be asked for — the answer clears through
// the same path as `pkt_ack`.
registerAskSource("circle", (roomId) =>
  CIRCLE_RECEIPT_QUEUES.flatMap((q) => q.askIds(roomId).map((id) => ({ kind: q.kind, id }))),
);
