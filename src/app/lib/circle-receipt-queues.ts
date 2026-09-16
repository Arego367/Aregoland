/**
 * The seven circle queues that wait for a receipt, in one place (1758l).
 *
 * Two readers need all of them at once and must not miss one: the receipt
 * (`pkt_ack` → {@link removeCirclePendingByAckIds}) and the question before
 * resending (Card 0.69, the ask source below). A list in each of the two would be
 * two lists of the same set; here it is one.
 *
 * Kept apart from `circle-receipts.ts` on purpose: that file is imported BY the
 * stores, this one imports them.
 */
import { registerAskSource } from "@/app/lib/delivery-ask";
import type { ReceiptQueueOps } from "@/app/lib/circle-receipts";
import { pinboardReceipts } from "@/app/lib/pinboard";
import { bringReceipts } from "@/app/lib/bring-list";
import { pollReceipts } from "@/app/lib/poll";
import { timetableReceipts } from "@/app/lib/group-timetable";
import { costReceipts } from "@/app/lib/cost-split";
import { budgetReceipts } from "@/app/lib/group-budget";
import { momentReceipts } from "@/app/lib/moments";

export const CIRCLE_RECEIPT_QUEUES: readonly ReceiptQueueOps<object>[] = [
  pinboardReceipts,
  bringReceipts,
  pollReceipts,
  timetableReceipts,
  costReceipts,
  budgetReceipts,
  momentReceipts,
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
