/**
 * The receipt of a circle area or moment in the sender's queue (1758l, Card 0.57).
 *
 * `group-area` (pinboard, bring list, poll, timetable, costs, budget) and
 * `group-moment` (post, revoke, heart, comment) wait for a receipt from every
 * member that acknowledges them (`clearedBy: "ack-if-acknowledged"`). Their seven
 * queues are local lists, each with its own shape and its own notion of „the
 * same entry". What they did not have is the three facts a receipt needs:
 * which id the receipt comes back on, how many runs went out without one, and
 * until when the entry is tried.
 *
 * THOSE THREE FACTS LIVE HERE, ONCE, AND NOT SEVEN TIMES. Each entry carries them
 * in one reserved field (`_receipt`) next to its payload, and every queue gets the
 * same operations from {@link receiptQueue}. Seven copies of „bump the counter,
 * end at the cap, clear on this id" would drift apart the first time one of them
 * is touched (**A20**).
 *
 * AN ENTRY WITHOUT `_receipt.ackId` IS AN OWN-SEND-OK ENTRY. That covers two
 * cases and they need the same handling: an entry towards a member that does not
 * acknowledge (the door passed `null`), and an entry queued before 1758l. Both
 * are cleared when the line took the bytes — the second one also gets its
 * deadline on the first pass that sees it (**S15**).
 */
import {
  clearedByFor,
  quietAfterFor,
  triesUntilFor,
  tryingEnded,
  type AckId,
  type DeliveryKind,
} from "@/app/lib/delivery-pipeline";

/** The rows whose queues carry these marks (1758l: areas and moments, 1758m: the timeline). */
export type CircleReceiptKind = Extract<DeliveryKind, "group-area" | "group-moment" | "group-timeline">;

/** What an entry knows about its receipt. */
export interface PendingReceipt {
  /** The door's receipt id — the packet carries it as `_ob`. Missing: cleared by the own send success. */
  ackId?: string;
  /** Successful runs without a receipt. The cap of the row ends the trying, it removes nothing. */
  attempts?: number;
  /** Until when the entry is tried (the deadline column). Written once. */
  triesUntil?: number;
}

/** A queue entry with its receipt marks. */
export type WithReceipt<T> = T & { _receipt?: PendingReceipt };

/**
 * Stamp an entry at parking time. `ack` is the id the door minted for THIS target —
 * `null` when the target does not acknowledge.
 */
export function stampReceipt<T extends object>(item: T, kind: CircleReceiptKind, ack: AckId): WithReceipt<T> {
  const receipt: PendingReceipt = {};
  if (typeof ack === "string" && ack) receipt.ackId = ack;
  const until = triesUntilFor(kind);
  if (until !== null) receipt.triesUntil = until;
  return { ...item, _receipt: receipt };
}

/** The marks of an entry — empty for an entry from before 1758l. */
export function receiptOf(item: unknown): PendingReceipt {
  const r = (item as { _receipt?: unknown } | null)?._receipt;
  return r && typeof r === "object" ? (r as PendingReceipt) : {};
}

/**
 * The entry as it goes on the wire — without the marks. A counter and a deadline
 * are this device's business, not the recipient's.
 */
export function withoutReceipt<T extends object>(item: WithReceipt<T>): T {
  const { _receipt: _drop, ...rest } = item as WithReceipt<T> & Record<string, unknown>;
  void _drop;
  return rest as unknown as T;
}

/** How one queue is read and written — each store keeps its own key and shape. */
export interface ReceiptQueueStore<T extends object> {
  load(roomId: string): WithReceipt<T>[];
  write(roomId: string, items: WithReceipt<T>[]): boolean;
}

/** The operations every circle queue has, built once. */
export interface ReceiptQueueOps<T extends object> {
  kind: CircleReceiptKind;
  /** Remove the entries a receipt came back for. Returns how many went. */
  removeByAckIds(roomId: string, ackIds: readonly string[]): number;
  /** Count one successful run without a receipt; returns the new count (0 if not found). */
  bumpAttempts(roomId: string, ackId: string): number;
  /** End the trying of one entry — it stays in the queue (**P16**). */
  endTrying(roomId: string, ackId: string, until?: number): void;
  /** Give entries without a deadline theirs (**S15**). */
  ensureDeadlines(roomId: string, now?: number): void;
  /** The ids a question before resending may ask for (Card 0.69). */
  askIds(roomId: string): string[];
}

export function receiptQueue<T extends object>(kind: CircleReceiptKind, store: ReceiptQueueStore<T>): ReceiptQueueOps<T> {
  const map = (roomId: string, ackId: string, f: (r: PendingReceipt) => PendingReceipt): number | null => {
    const items = store.load(roomId);
    let hit: PendingReceipt | null = null;
    const next = items.map((item) => {
      const r = receiptOf(item);
      if (r.ackId !== ackId) return item;
      hit = f(r);
      return { ...item, _receipt: hit };
    });
    if (!hit) return null;
    store.write(roomId, next);
    return (hit as PendingReceipt).attempts ?? 0;
  };
  return {
    kind,
    removeByAckIds(roomId, ackIds) {
      if (ackIds.length === 0) return 0;
      const set = new Set(ackIds);
      const items = store.load(roomId);
      const keep = items.filter((item) => {
        const id = receiptOf(item).ackId;
        return !(id && set.has(id));
      });
      if (keep.length === items.length) return 0;
      store.write(roomId, keep);
      return items.length - keep.length;
    },
    bumpAttempts(roomId, ackId) {
      return map(roomId, ackId, (r) => ({ ...r, attempts: (r.attempts ?? 0) + 1 })) ?? 0;
    },
    endTrying(roomId, ackId, until = Date.now()) {
      map(roomId, ackId, (r) => ({ ...r, triesUntil: until }));
    },
    ensureDeadlines(roomId, now = Date.now()) {
      const items = store.load(roomId);
      const until = triesUntilFor(kind, now);
      if (until === null) return;
      let changed = false;
      const next = items.map((item) => {
        const r = receiptOf(item);
        if (typeof r.triesUntil === "number" && Number.isFinite(r.triesUntil)) return item;
        changed = true;
        return { ...item, _receipt: { ...r, triesUntil: until } };
      });
      if (changed) store.write(roomId, next);
    },
    askIds(roomId) {
      return store.load(roomId).map((item) => receiptOf(item).ackId).filter((id): id is string => !!id);
    },
  };
}

/**
 * RESEND ONE CIRCLE QUEUE — the one loop all seven queues run.
 *
 * Per entry, in order: an entry whose trying ended is left lying and skipped
 * (**P16**); otherwise it goes out again with its own receipt id. What happens
 * after the line took the bytes is decided per target by the row
 * ({@link clearedByFor}): towards a member that acknowledges, only the receipt
 * clears — here the counter goes up, and at the cap of the row the trying ends;
 * an entry without a receipt id, or towards a member that does not acknowledge,
 * is removed right away. The first entry the line does not take stops the run —
 * order is kept, the next trigger continues.
 */
export async function flushReceiptQueue<T extends object>(args: {
  roomId: string;
  ops: ReceiptQueueOps<T>;
  /** Does the member on this line acknowledge circle areas and moments? */
  peerAcknowledges: boolean;
  items: WithReceipt<T>[];
  /**
   * Send one entry. `ob` is its receipt id when the receipt clears it. Returns
   * `true` when the line took the bytes, `false` when not, `"skip"` when the entry
   * cannot go out at all and was handled by the caller, `"not-due"` when the
   * resend door held it back because its last send is too recent (2148b).
   */
  send(item: T, ob: string | null, marks: PendingReceipt): Promise<boolean | "skip" | "not-due">;
  /** Remove one entry the own send success clears. */
  clearOnSendOk(item: WithReceipt<T>): void;
}): Promise<void> {
  const { roomId, ops } = args;
  const waitsForReceipt = clearedByFor(ops.kind, args.peerAcknowledges) === "ack";
  for (const item of args.items) {
    const marks = receiptOf(item);
    if (tryingEnded(marks.triesUntil)) continue;
    const ob = waitsForReceipt && marks.ackId ? marks.ackId : null;
    const ok = await args.send(withoutReceipt(item), ob, marks);
    // Not yet due: it went out a moment ago and waits for its receipt, so
    // nothing behind it overtakes it (2148b).
    if (ok === "skip" || ok === "not-due") continue;
    if (!ok) break;
    if (ob) {
      const n = ops.bumpAttempts(roomId, ob);
      const cap = quietAfterFor(ops.kind);
      if (cap !== null && n >= cap) ops.endTrying(roomId, ob);
    } else {
      args.clearOnSendOk(item);
    }
  }
}
