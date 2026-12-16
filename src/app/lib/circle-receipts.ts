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
 *
 * SINCE 4001 THE RULES ARE CARD 11'S IN THE CORE (`core/src/cards/circle/receipts.rs`,
 * part `receipts`, START module). This file is their adapter: each store
 * still loads and writes its own list; a question hands the core the list as
 * its loader gave it and writes what the core answers changed — nothing when
 * it answers `null`. What the core asks while it runs (a fresh receipt id, the
 * caller's pick, …) is answered here ({@link receiptsAsk}).
 */
import { makeAckId, type AckId, type DeliveryKind } from "@/app/lib/delivery-pipeline";
import { flushAfter, flushEnds, flushEntry, flushWaits } from "@/app/lib/circle-receipt-rules";
import { noteSendingParked } from "@/app/lib/sending-ledger";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { CoreCard, CoreRefused, queryCard } from "@/app/lib/core/app-core";

/** The rows whose queues carry these marks (1758l: areas and moments, 1758m: the timeline). */
/** The rows these receipt queues serve — the circle's, and „Mahlzeiten teilen" (0.1.106), which travels the same way. */
/** 4349: and the three chat signals (`chat-signals.ts`), which wait for their receipt the same way. */
export type CircleReceiptKind = Extract<DeliveryKind, "group-area" | "group-moment" | "group-timeline" | "meal-suggestion" | "group-area-switch" | "message-edit" | "message-delete" | "chat-clear" | "history-restore-ask" | "history-restore-grant" | "calendar-resync" | "booking" | "absence" | "room-task" | "room-task-revoke" | "shopping-list" | "pocket-money" | "family-round" | "nest-invite" | "nest-invite-answer">;

/** What an entry knows about its receipt. */
export interface PendingReceipt {
  /** The door's receipt id — the packet carries it as `_ob`. Missing: cleared by the own send success. */
  ackId?: string;
  /** Successful runs without a receipt. The cap of the row ends the trying, it removes nothing. */
  attempts?: number;
  /** Until when the entry is tried (the deadline column). Written once. */
  triesUntil?: number;
  /**
   * 2754 (0.1.68): the ledger record this entry belongs to — set only where the
   * object has a place of its own that shows its state (a moment, an area
   * object). The receipt handler reads it to note the fact.
   */
  sending?: string;
}

/** A queue entry with its receipt marks. */
export type WithReceipt<T> = T & { _receipt?: PendingReceipt };

/**
 * Stamp an entry at parking time. `ack` is the id the door minted for THIS target —
 * `null` when the target does not acknowledge.
 */
export function stampReceipt<T extends object>(item: T, kind: CircleReceiptKind, ack: AckId, sending?: string): WithReceipt<T> {
  return JSON.parse(receiptsAsk<string>({
    q: "stamp", item: JSON.stringify(item), kind, ack: JSON.stringify(ack) ?? null, sending: JSON.stringify(sending) ?? null, now: Date.now(),
  })) as WithReceipt<T>;
}

/**
 * The answers the core asks for while a question runs: `{need}` names them,
 * they are given here and it is asked again. `rules` adds the caller's own
 * (its pick, a history, …); `ackId` (a fresh receipt id) and `dateParse` are
 * always there.
 */
export type ReceiptRules = Record<string, (...args: unknown[]) => unknown>;

const BASE_RULES: ReceiptRules = {
  ackId: () => makeAckId(),
  // NaN does not cross as JSON: `null`.
  dateParse: (s) => {
    const ms = Date.parse(s as string);
    return Number.isNaN(ms) ? null : ms;
  },
};

/** A question of the core's part `receipts`, asked again until every answer is there. */
export function receiptsAsk<T>(question: Record<string, unknown>, rules: ReceiptRules = {}): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    let done: T | { need: Array<{ key: string; fn: string; args: (string | null)[] }> };
    try {
      done = queryCard(CoreCard.Circle, { receipts: { ...question, answers } });
    } catch (err) {
      // A member of `null` read where the web code threw.
      if (err instanceof CoreRefused && err.rule === "cooking-type-error") throw new TypeError("Cannot read properties of null (a circle queue entry)");
      throw err;
    }
    if (!done || typeof done !== "object" || !("need" in done)) return done as T;
    for (const n of done.need) {
      const rule = rules[n.fn] ?? BASE_RULES[n.fn];
      answers[n.key] = rule(...n.args.map((a) => (a === null ? undefined : JSON.parse(a))));
    }
  }
}

/**
 * 2754 (0.1.68): a circle queue changed — an entry parked, cleared, ended or
 * reopened. The state lines re-read on it (`use-sending-state.ts`); the group
 * timeline has its own (`GROUP_EVENT_PENDING_EVENT`).
 */
export const CIRCLE_PENDING_CHANGED = "aregoland-circle-pending-changed";

export function announceCirclePending(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(CIRCLE_PENDING_CHANGED)); } catch { /* no window */ }
}

/**
 * 2754 (0.1.68): the park grip of the circle queues towards the ledger. Called
 * by a store right AFTER its entry really landed (nothing stored ⇒ nothing
 * noted, 1409f), and only for an entry that names its record. Every target is
 * noted, the one that does not acknowledge too — so the set is complete, and a
 * member whose entry the own send success clears holds the Haken back instead
 * of letting a false one through.
 */
export function noteCircleParked(roomId: string, item: unknown): void {
  announceCirclePending();
  const r = receiptOf(item);
  if (!r.sending) return;
  const target = targetOfRoom(roomId);
  if (target) noteSendingParked(r.sending, target, r.ackId ?? NO_RECEIPT);
}

/**
 * The receipt a member that does not acknowledge is parked under — no receipt
 * ever comes back with it, so that member stays „unknown" in the fold and
 * holds the Haken back once its entry is gone (the same as a chat target whose
 * order the own send success removed).
 */
export const NO_RECEIPT = "no-receipt";

/** The marks of an entry — empty for an entry from before 1758l. */
export function receiptOf(item: unknown): PendingReceipt {
  return JSON.parse(receiptsAsk<string>({ q: "marks", item: JSON.stringify(item) ?? null })) as PendingReceipt;
}

/**
 * The entry as it goes on the wire — without the marks. A counter and a deadline
 * are this device's business, not the recipient's.
 */
export function withoutReceipt<T extends object>(item: WithReceipt<T>): T {
  return JSON.parse(receiptsAsk<string>({ q: "wire", item: JSON.stringify(item) })) as T;
}

/** How one queue is read and written — each store keeps its own key and shape. */
export interface ReceiptQueueStore<T extends object> {
  load(roomId: string): WithReceipt<T>[];
  write(roomId: string, items: WithReceipt<T>[]): boolean;
  /**
   * 4348: for a queue in the travelling pot (`circle-pot.ts`) — may THIS
   * device send this entry now (recognition before delivery, the brake)?
   * Missing: the queue lies on this device only, its own entries are its own.
   */
  mayDeliver?(roomId: string, item: WithReceipt<T>, peerAcknowledges: boolean): boolean;
}

/** The operations every circle queue has, built once. */
export interface ReceiptQueueOps<T extends object> {
  kind: CircleReceiptKind;
  /** 4348: the store's {@link ReceiptQueueStore.mayDeliver} — missing for a queue on this device only. */
  mayDeliver?(roomId: string, item: WithReceipt<T>, peerAcknowledges: boolean): boolean;
  /** Remove the entries a receipt came back for. Returns how many went. */
  removeByAckIds(roomId: string, ackIds: readonly string[]): number;
  /** Count one successful run without a receipt; returns the new count (0 if not found). */
  bumpAttempts(roomId: string, ackId: string): number;
  /** End the trying of one entry — it stays in the queue (**P16**). */
  endTrying(roomId: string, ackId: string, until?: number): void;
  /** Give entries without a deadline theirs (**S15**). */
  ensureDeadlines(roomId: string, now?: number): void;
  /**
   * Give entries without a receipt id one — only called when the member on this
   * line acknowledges. An entry parked while the line was down got none (the
   * door could not know whether that member acknowledges), and without one its
   * own send success cleared it: the object went over and its line never got
   * the Haken (0.1.68). The ledger record learns the new receipt. Returns
   * whether anything changed.
   */
  ensureReceiptIds(roomId: string): boolean;
  /** The entries of this line as they lie now. */
  load(roomId: string): WithReceipt<T>[];
  /** The ids a question before resending may ask for (Card 0.69). */
  askIds(roomId: string): string[];
  /**
   * 2754 (0.1.68): „Erneut senden" — a fresh deadline and a fresh count for every
   * entry `pick` names whose trying ENDED. An entry that still tries is left
   * alone. Returns how many were reopened.
   */
  reopenEnded(roomId: string, pick: (item: WithReceipt<T>) => boolean, now?: number): number;
  /**
   * 3460/3911: the start sweep of one line towards `target` — the core's rule
   * over the queue's scan: an entry towards a device that is no member any
   * more goes, so does an invitation the member answered by writing in the
   * group; an entry without a deadline gets its deadline counted from its
   * newest stamp (never later than `now`). The flush gives that deadline only
   * to a line that comes up; a line that never comes up again kept its entry
   * „in Zustellung" for good. `rules` answer the members' accounts and the
   * group's history (`circle-pending-sweep.ts`). Returns what changed.
   */
  sweep(roomId: string, target: string, rules: ReceiptRules, now?: number): { removed: number; stamped: number };
  /**
   * 2754: „Erneut senden" over the scan — `pick` gets the group and the
   * Sendung of every entry whose trying ENDED (see {@link reopenEnded}).
   */
  reopenPicked(roomId: string, pick: (groupId: string | null, key: string) => boolean, rules: ReceiptRules, now?: number): number;
  /** The scan of a list of this queue: per entry its group (`null`: cannot tell), its Sendung, its deadline. */
  scan(items: WithReceipt<T>[], rules: ReceiptRules): Array<{ groupId: string | null; key: string; triesUntil?: number }>;
  /**
   * 2754: the ledger records a receipt on this line answers — read BEFORE the
   * queue is cleared, so the receipt handler can note them reached. Only
   * entries that name a record; the target is the other side of the line.
   */
  sendingsAnsweredBy(roomId: string, ackIds: readonly string[]): Array<{ sending: string; target: string; receipt: string }>;
}

/** The circle queues by the core's names (its scan of each, `receipts.rs` `Queue`). */
export type CircleQueueName =
  "pinboard" | "bring" | "food" | "meal" | "poll" | "timetable" | "cost" | "budget" | "moment" | "attachment" | "timeline" | "areas";

/**
 * The operations of one queue over its store. `queue` names its scan — needed
 * by the scan, the sweep and the reopen by group (the queues of
 * `circle-receipt-queues.ts` name it).
 */
export function receiptQueue<T extends object>(kind: CircleReceiptKind, store: ReceiptQueueStore<T>, queue?: CircleQueueName): ReceiptQueueOps<T> {
  const list = (roomId: string): string => JSON.stringify(store.load(roomId));
  const named = (): CircleQueueName => {
    if (!queue) throw new Error(`receiptQueue(${kind}): no queue name for its scan`);
    return queue;
  };
  return {
    kind,
    ...(store.mayDeliver ? { mayDeliver: (roomId: string, item: WithReceipt<T>, ack: boolean) => store.mayDeliver!(roomId, item, ack) } : {}),
    removeByAckIds(roomId, ackIds) {
      if (ackIds.length === 0) return 0;
      const d = receiptsAsk<{ items: string | null; n: number }>({ q: "remove", items: list(roomId), ackIds: JSON.stringify(ackIds) });
      if (d.items === null) return 0;
      store.write(roomId, JSON.parse(d.items) as WithReceipt<T>[]);
      return d.n;
    },
    bumpAttempts(roomId, ackId) {
      const d = receiptsAsk<{ items: string | null; attempts: number }>({ q: "bump", items: list(roomId), ackId, kind });
      if (d.items !== null) store.write(roomId, JSON.parse(d.items) as WithReceipt<T>[]);
      return d.attempts;
    },
    endTrying(roomId, ackId, until = Date.now()) {
      const d = receiptsAsk<{ items: string | null }>({ q: "end", items: list(roomId), ackId, until });
      if (d.items !== null) store.write(roomId, JSON.parse(d.items) as WithReceipt<T>[]);
    },
    ensureDeadlines(roomId, now = Date.now()) {
      const d = receiptsAsk<{ items: string | null }>({ q: "deadlines", items: list(roomId), kind, now });
      if (d.items !== null) store.write(roomId, JSON.parse(d.items) as WithReceipt<T>[]);
    },
    ensureReceiptIds(roomId) {
      const d = receiptsAsk<{ items: string | null; minted: number[] }>({ q: "mint", items: list(roomId) });
      if (d.items === null) return false;
      const next = JSON.parse(d.items) as WithReceipt<T>[];
      if (!store.write(roomId, next)) return false;
      for (const i of d.minted) noteCircleParked(roomId, next[i]);
      return true;
    },
    load(roomId) {
      return store.load(roomId);
    },
    askIds(roomId) {
      return receiptsAsk<string[]>({ q: "askIds", items: list(roomId) });
    },
    reopenEnded(roomId, pick, now = Date.now()) {
      const items = store.load(roomId);
      const d = receiptsAsk<{ items: string | null; n: number }>(
        { q: "reopen", items: JSON.stringify(items), kind, now },
        { pickItem: (i) => pick(items[i as number]) },
      );
      if (d.n > 0 && !store.write(roomId, JSON.parse(d.items!) as WithReceipt<T>[])) return 0;
      return d.n;
    },
    reopenPicked(roomId, pick, rules, now = Date.now()) {
      const d = receiptsAsk<{ items: string | null; n: number }>(
        { q: "reopen", items: list(roomId), kind, by: named(), now },
        { ...rules, pick: (groupId, key) => pick((groupId as string | null | undefined) ?? null, key as string) },
      );
      if (d.n > 0 && !store.write(roomId, JSON.parse(d.items!) as WithReceipt<T>[])) return 0;
      return d.n;
    },
    scan(items, rules) {
      return receiptsAsk({ q: "scan", queue: named(), items: JSON.stringify(items) }, rules);
    },
    sweep(roomId, target, rules, now = Date.now()) {
      const d = receiptsAsk<{ items: string | null; removed: number; stamped: number }>(
        { q: "sweep", queue: named(), items: list(roomId), target, now },
        rules,
      );
      if (d.items === null || !store.write(roomId, JSON.parse(d.items) as WithReceipt<T>[])) return { removed: 0, stamped: 0 };
      return { removed: d.removed, stamped: d.stamped };
    },
    sendingsAnsweredBy(roomId, ackIds) {
      if (ackIds.length === 0) return [];
      const target = targetOfRoom(roomId);
      if (!target) return [];
      return receiptsAsk<Array<{ sending: string; receipt: string }>>({ q: "answered", items: list(roomId), ackIds: JSON.stringify(ackIds) })
        .map((a) => ({ sending: a.sending, target, receipt: a.receipt }));
    },
  };
}

/**
 * 6491: one receipt over one queue with ONE load of its line — the ledger
 * records the receipt answers (as {@link ReceiptQueueOps.sendingsAnsweredBy})
 * and the clearing (as {@link ReceiptQueueOps.removeByAckIds}), the clearing
 * handed back to run once the caller noted the records reached. Until 6491
 * each receipt loaded every circle queue twice, each load a pair-room lookup,
 * a queue read and a crossing into the core; kind (Android) made 1,300–2,400
 * queue reads in five minutes of receipts after a page start. An empty line
 * asks nothing more.
 */
export function answeredAndClear<T extends object>(
  store: ReceiptQueueStore<T>,
  roomId: string,
  ackIds: readonly string[],
): { answered: Array<{ sending: string; target: string; receipt: string }>; clear: () => number } {
  const none = { answered: [], clear: () => 0 };
  if (ackIds.length === 0) return none;
  const items = store.load(roomId);
  if (items.length === 0) return none;
  const list = JSON.stringify(items);
  const acks = JSON.stringify(ackIds);
  const target = targetOfRoom(roomId);
  const answered = target
    ? receiptsAsk<Array<{ sending: string; receipt: string }>>({ q: "answered", items: list, ackIds: acks }).map((a) => ({ sending: a.sending, target, receipt: a.receipt }))
    : [];
  return {
    answered,
    clear: () => {
      const d = receiptsAsk<{ items: string | null; n: number }>({ q: "remove", items: list, ackIds: acks });
      if (d.items === null) return 0;
      store.write(roomId, JSON.parse(d.items) as WithReceipt<T>[]);
      return d.n;
    },
  };
}

/**
 * RESEND ONE CIRCLE QUEUE — the one loop all seven queues run.
 *
 * Per entry, in order: an entry whose trying ended is left lying and skipped
 * (**P16**); so is one of the travelling pot that this device may not send
 * now (4348, {@link ReceiptQueueOps.mayDeliver}); otherwise it goes out again with its own receipt id. What happens
 * after the line took the bytes is decided per target by the row
 * ({@link clearedByFor}): towards a member that acknowledges, only the receipt
 * clears — here the counter goes up, and at the cap of the row the trying ends;
 * an entry without a receipt id, or towards a member that does not acknowledge,
 * is removed right away. The first entry the line does not take stops the run —
 * order is kept, the next trigger continues.
 *
 * 5987e: each of those decisions is the core's (card 11 part `receipts`,
 * `circle-receipt-rules.ts`); the loop here only loads, sends and writes.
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
  const waitsForReceipt = flushWaits(ops.kind, args.peerAcknowledges);
  // An entry parked while the line was down carries no receipt id; towards a
  // member that acknowledges it gets one now, before it goes out.
  const items = waitsForReceipt && ops.ensureReceiptIds(roomId) ? ops.load(roomId) : args.items;
  for (const item of items) {
    const entry = flushEntry<T>(waitsForReceipt, item, Date.now());
    if (!entry) continue;
    // 4348: an entry in the travelling pot goes out here only where the
    // recipient can place THIS device and no other own device just tried —
    // skipped is not lost: its author, or the next run, takes it.
    if (ops.mayDeliver && !ops.mayDeliver(roomId, item, args.peerAcknowledges)) continue;
    const { ob, marks } = entry;
    const step = flushAfter(await args.send(entry.wire, ob, marks), ob);
    // Not yet due: it went out a moment ago and waits for its receipt, so
    // nothing behind it overtakes it (2148b).
    if (step === "next") continue;
    if (step === "stop") break;
    if (step === "bump") {
      if (flushEnds(ops.kind, ops.bumpAttempts(roomId, ob!))) ops.endTrying(roomId, ob!);
    } else {
      args.clearOnSendOk(item);
    }
  }
}
