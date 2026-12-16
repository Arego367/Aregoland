/**
 * 5987e (card 0 §0.134.8): the rules of the circle receipt queues that were
 * still the web's — asked of the core. The give-up of one line and the
 * resend loop's decisions are card 11's part `receipts`
 * (`core/src/cards/circle/receipts.rs`, START module); the pot's gate lookup
 * and the move of an old device-local list are card 0's part `delivery`
 * (`core/src/cards/app/delivery_circle.rs`, START module).
 *
 * What stays with the callers: the loads and writes of each queue, the
 * sending itself, the order of the two side-effecting gate calls
 * (recognition before delivery, and only then the brake).
 */
import { receiptsAsk, type CircleQueueName, type CircleReceiptKind, type PendingReceipt, type ReceiptRules } from "@/app/lib/circle-receipts";
import { deliveryAsk } from "@/app/lib/core/delivery-core";

/**
 * The give-up of one line („Nicht mehr senden", 4219): every entry whose
 * trying ended at `now` and that `pick` names goes. `items`: the list that
 * stays (`null` when nothing goes); `touched`: the `circle:` ledger records
 * the dropped entries waited under.
 */
export function dropEndedLine<T>(
  queue: CircleQueueName,
  items: readonly T[],
  now: number,
  pick: (groupId: string | null, key: string, item: T) => boolean,
  rules: ReceiptRules,
): { items: T[] | null; touched: string[] } {
  const d = receiptsAsk<{ items: string | null; n: number; touched: string[] }>(
    { q: "drop", queue, items: JSON.stringify(items), now },
    { ...rules, pickDrop: (groupId, key, i) => pick((groupId as string | null | undefined) ?? null, key as string, items[Number(i)]) },
  );
  return { items: d.items === null ? null : (JSON.parse(d.items) as T[]), touched: d.touched };
}

/** Does the resend loop wait for receipts on this line (the row clears by receipt)? */
export function flushWaits(kind: CircleReceiptKind, acknowledges: boolean): boolean {
  return receiptsAsk<boolean>({ q: "flushWaits", kind, acknowledges });
}

/**
 * One entry of the resend loop at `now`: `null` when its trying ended, else
 * the receipt id it goes with (`null`: its own send success clears it), its
 * marks and the entry as it goes on the wire.
 */
export function flushEntry<T>(waits: boolean, item: unknown, now: number): { ob: string | null; marks: PendingReceipt; wire: T } | null {
  const d = receiptsAsk<{ go: false } | { go: true; ob: string | null; marks: string; wire: string }>(
    { q: "flushEntry", waits, item: JSON.stringify(item), now },
  );
  if (!d.go) return null;
  return { ob: d.ob, marks: JSON.parse(d.marks) as PendingReceipt, wire: JSON.parse(d.wire) as T };
}

/** What the line's answer to one sent entry means for the loop. */
export type FlushStep = "next" | "stop" | "bump" | "clear";

export function flushAfter(sent: boolean | "skip" | "not-due", ob: string | null): FlushStep {
  return receiptsAsk<FlushStep>({ q: "flushAfter", sent: sent ?? null, ob });
}

/** A run count at the row's cap: the trying ends. */
export function flushEnds(kind: CircleReceiptKind, attempts: number): boolean {
  return receiptsAsk<boolean>({ q: "flushEnds", kind, attempts: attempts ?? null });
}

/** Which of a queue's orders an entry is, by its receipt mark (`-1`: none). */
export function orderOfMark(mark: string, orders: readonly unknown[]): number {
  return deliveryAsk<number>({ q: "circleOrderOf", mark, orders: JSON.stringify(orders) });
}

/**
 * An old device-local list moved into the pot: what the pot then holds
 * (`null`: nothing to move — no entry of the old list is an object) and how
 * many entries moved.
 */
export function legacyMerge(now: readonly unknown[], old: readonly unknown[]): { items: unknown[] | null; moved: number } {
  const d = deliveryAsk<{ items: string | null; moved: number }>({ q: "circleLegacy", now: JSON.stringify(now), old: JSON.stringify(old) });
  return { items: d.items === null ? null : (JSON.parse(d.items) as unknown[]), moved: d.moved };
}
