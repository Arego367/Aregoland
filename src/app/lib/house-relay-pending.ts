/**
 * 4350a: a Haus's booking (6.12) and absence (6.11) sync in the travelling pot.
 *
 * BEFORE. Each waited on the device that wrote it, in a queue of its own per
 * pair room (`aregoland_booking_pending_<room>`, `aregoland_absence_pending_<room>`),
 * without a receipt and without a deadline; the send success cleared it. A
 * member's booking, written on the phone and the phone then off, reached the
 * moderator only once that phone met the moderator's device again — and never
 * the moderator's Nest.
 *
 * NOW each entry is an order of the pot (family `house`, `circle-pot.ts`,
 * rows `booking` / `absence`): every own device may deliver it (the three
 * rules of the pot — the receipt id travels, the brake, recognition before
 * delivery), and without a line it goes to the recipient's Nest. The message
 * still names the member or moderator / founder it speaks for; the receiver
 * binds that one to the account of the line it came over
 * (`houseRelaySpeaksFor`, `use-p2p-handlers.ts`). Towards a device that
 * acknowledges Haus syncs (`houseRelayAckCapable`) only its receipt
 * (`_ob` → `pkt_ack`) clears the entry; towards an older one the send success
 * clears it, as before.
 *
 * WHAT STAYS THE SAME. One entry per action (the core's `pendingKey`, part
 * `bookings` / `absence`): a newer message with the same key replaces the
 * older one, and clearing a sent message keeps a newer one queued meanwhile.
 * Since 4460cu both rules are the core's too (`pendingRest`, `pendingDrop`,
 * `core/src/cards/day/relay_queue.rs`).
 *
 * Booking and absence are twins: one queue shape, two instances
 * (`booking-pending.ts`, `absence-pending.ts`).
 */
import { houseResend } from "@/app/lib/house-closed";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { registerAskSource } from "@/app/lib/delivery-ask";
import {
  announceCirclePending, flushReceiptQueue, receiptQueue, stampReceipt, type ReceiptQueueOps, type WithReceipt,
} from "@/app/lib/circle-receipts";
import {
  circleQueueRooms, loadCircleQueue, mayDeliverCircleItem, moveLegacyCircleQueue, writeCircleQueue, type HousePotQueue,
} from "@/app/lib/circle-pot";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { resendFromQueue } from "@/app/lib/delivery-resend";
import type { SendRoom } from "@/app/lib/send-room";
import type { LocalKey } from "@/app/lib/local-store";
import { askDay } from "@/app/lib/day-core";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { houseRoles, houseText } from "@/app/lib/core/house-core";

/** One waiting Haus message: its key (one place per action) and the message itself. */
export interface PendingHouseRelayItem<M> {
  /** Stable dedupe/remove key, derived from the message (the core's `pendingKey`). */
  key: string;
  msg: M;
}

/** What a flush needs of the P2P manager. */
export interface HouseRelaySender<M> {
  send(room: SendRoom, msg: M & { _ob?: string }): Promise<boolean>;
  /** Does the device on this line acknowledge Haus syncs (`houseRelayAckCapable`)? */
  acknowledges(roomId: string): boolean;
}

export interface HouseRelayQueue<M> {
  kind: "booking" | "absence";
  keyOf(msg: M): string;
  load(roomId: string): WithReceipt<PendingHouseRelayItem<M>>[];
  /** Queue a message. `ack`: the receipt id the door minted for this target. `false`: nothing stored (P16). */
  add(roomId: string, msg: M, ack?: AckId): boolean;
  /** Take an entry off. With `msg`, only if the queued entry is exactly that message. */
  remove(roomId: string, key: string, msg?: M): void;
  rooms(): string[];
  receipts: ReceiptQueueOps<PendingHouseRelayItem<M>>;
  /** Resend this line's entries, in order; one run per line at a time. */
  flush(sender: HouseRelaySender<M>, roomId: string): Promise<void>;
  /** The old device-local queue into the pot, once at start. Returns how many moved. */
  migrate(): number;
}

export function houseRelayQueue<M extends { spaceId: string }>(spec: {
  kind: "booking" | "absence";
  queue: HousePotQueue;
  /** The core's part that answers `pendingKey`. */
  part: "bookings" | "absence";
  legacyPrefix: string;
  legacyKey: (roomId: string) => LocalKey;
}): HouseRelayQueue<M> {
  const { kind, queue } = spec;
  const keyOf = (msg: M): string => askDay(spec.part, "pendingKey", { msg });
  const load = (roomId: string) => loadCircleQueue<WithReceipt<PendingHouseRelayItem<M>>>(roomId, queue);
  const write = (roomId: string, items: WithReceipt<PendingHouseRelayItem<M>>[]): boolean => {
    const stored = writeCircleQueue(roomId, queue, kind, items);
    announceCirclePending();
    return stored;
  };
  // Built on first use: the receipt rules ask the door's tables, and this
  // module is loaded inside the door's import cycle.
  let ops: ReceiptQueueOps<PendingHouseRelayItem<M>> | null = null;
  const real = () => (ops ??= receiptQueue<PendingHouseRelayItem<M>>(kind, {
    load, write, mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, queue),
  }));
  const receipts: ReceiptQueueOps<PendingHouseRelayItem<M>> = {
    kind,
    mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, queue),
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

  // 4460cu: what a removal leaves is the core's (`pendingDrop`; `null` =
  // nothing went, nothing is written).
  const remove = (roomId: string, key: string, msg?: M): void => {
    const keep = askDay<WithReceipt<PendingHouseRelayItem<M>>[] | null>(spec.part, "pendingDrop", { items: load(roomId), key, msg });
    if (keep) write(roomId, keep);
  };

  const flushing = new Map<string, Promise<void>>();

  return {
    kind,
    keyOf,
    load,
    add(roomId, msg, ack = null) {
      const key = keyOf(msg);
      // 4460cu: one entry per action — what stays is the core's (`pendingRest`).
      const rest = askDay<WithReceipt<PendingHouseRelayItem<M>>[]>(spec.part, "pendingRest", { items: load(roomId), key });
      return write(roomId, [...rest, stampReceipt<PendingHouseRelayItem<M>>({ key, msg }, kind, ack)]);
    },
    remove,
    rooms: () => circleQueueRooms(queue),
    receipts,
    flush(sender, roomId) {
      const running = flushing.get(roomId);
      if (running) return running;
      const run = (async () => {
        if (!load(roomId).length) return;
        receipts.ensureDeadlines(roomId);
        await flushReceiptQueue({
          roomId,
          ops: receipts,
          peerAcknowledges: sender.acknowledges(roomId),
          items: load(roomId),
          send: (item, ob, marks) => houseResend(item.msg.spaceId, roomId, () => remove(roomId, item.key, item.msg), () => resendFromQueue(
            { kind, roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: "queue" },
            (room) => sender.send(room, ob ? { ...item.msg, _ob: ob } : item.msg),
          )),
          clearOnSendOk: (item) => remove(roomId, item.key, item.msg),
        });
      })().finally(() => { flushing.delete(roomId); });
      flushing.set(roomId, run);
      return run;
    },
    migrate: () => moveLegacyCircleQueue(spec.legacyPrefix, spec.legacyKey, queue, kind),
  };
}

// ── Both queues: the receipt, the ask ────────────────────────────────────────

const QUEUES: HouseRelayQueue<object>[] = [];

/** Each instance enrols here, so a receipt and the ask see both. */
export function enrolHouseRelayQueue<M extends object>(q: HouseRelayQueue<M>): HouseRelayQueue<M> {
  QUEUES.push(q as unknown as HouseRelayQueue<object>);
  return q;
}

/** A receipt came back on this line — clear whichever Haus sync waited for it. */
export function removeHouseRelaysByAckIds(roomId: string, ackIds: readonly string[]): number {
  if (!ackIds.length || !targetOfRoom(roomId)) return 0;
  let n = 0;
  for (const q of QUEUES) n += q.receipts.removeByAckIds(roomId, ackIds);
  return n;
}

// Only entries WITH a receipt id can be asked for — the answer clears through
// the same path as `pkt_ack` (Card 0.69).
registerAskSource("house-relays", (roomId) =>
  targetOfRoom(roomId) ? QUEUES.flatMap((q) => q.receipts.askIds(roomId).map((id) => ({ kind: q.kind, id }))) : [],
);

// ── The receiving side ───────────────────────────────────────────────────────

/**
 * 4350a: may the message that speaks for `actor` come over a line with
 * `linePeer`? Yes when the peer IS the actor (3005q, as before), or a proven
 * device of the same account — a sister device delivering the order its
 * author left in the pot. Anything else is refused: a member still cannot
 * book, cancel, report or sync in somebody else's name. 5202av: the rule is
 * the core's (`core/src/cards/house/few_rules.rs`); the person index answers
 * `accountProven`.
 */
export function houseRelaySpeaksFor(actor: unknown, linePeer: string | null | undefined): boolean {
  return houseRoles<boolean>("houseRelaySpeaksFor", { actor: houseText(actor), linePeer: houseText(linePeer) }, {
    accountProven: (claimed: string, peer: string) => isSenderAccountProven(claimed, peer),
  });
}
