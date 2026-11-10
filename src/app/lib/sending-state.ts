/**
 * The state of a sending — the fold from device orders to ONE sign
 * (Card 0.89, surfaces in 0.1.68).
 *
 * THREE STATES, AND NOTHING ELSE. In delivery, delivered, not delivered — plus
 * `null` where this device does not know, and there the surface shows only the
 * time. No fourth state (a „refused", a „blocked"), and no reason beside the
 * state: both would hand the sender something about the other person
 * (**P9**). The result is a bare string on purpose; an object with room for a
 * second field is the first step towards a reason.
 *
 * THE THRESHOLD (1834ad, derived from **P16** and **P9**, not chosen by Aras):
 *
 *  1. devices → person, over `samePerson`: reached as soon as ONE device
 *     acknowledged · ended when EVERY order ended without a receipt · waiting
 *     while one still tries · unknown when nothing of this is known here.
 *  2. persons → sending: any ended → not delivered · else any waiting → in
 *     delivery · else any unknown → no state · else all reached → delivered.
 *
 * Reached stays reached: a reached person never falls back to ended, even if
 * the order for their drawer tablet ends on the seventh day. The fold decides
 * the sign only; it ends nothing.
 *
 * Pure: no storage, no clock of its own. That is what lets the run hold every
 * combination.
 */

import { deliveryAsk, deliveryNum } from "@/app/lib/core/delivery-core";

/** The three states. There is no fourth — `tests/sending-state.smoke.mjs` reads this union. */
export type SendingState = "in-delivery" | "delivered" | "not-delivered";

/** An order as the fold needs it — the target device and its deadline. */
export interface SendingOrder {
  target: string;
  triesUntil?: number;
}

export interface SendingFoldInput {
  /**
   * Who the sending is for. For a chat sending the parked targets; for an
   * invitation the invitees' devices (one per person is enough — the fold
   * groups). Empty means: this device never recorded the sending, and then no
   * receipt can make it „delivered".
   */
  recipients: readonly string[];
  /** Target device → receipt of its parked order (the ledger). */
  parked: Readonly<Record<string, string>>;
  /** Target device → receipt that came back (the ledger). */
  reached: Readonly<Record<string, string>>;
  /**
   * 3644: target device → receipt of its order that ENDED and has left the
   * queue (the ledger, `SendingRecord.ended`). Counts only while it names the
   * parked receipt — then that person stays „ended“ without an order here.
   */
  ended?: Readonly<Record<string, string>>;
  /** A chat sending that reached every person — final. */
  done?: boolean;
  /** The orders of this sending that still lie on this device. */
  orders: readonly SendingOrder[];
  /** Do two device ids provably belong to one person? */
  samePerson(a: string, b: string): boolean;
  now: number;
}

export interface SendingFold {
  state: SendingState | null;
  /**
   * The next moment the state can change by the clock alone — an order ends at
   * its deadline without anybody writing anything. `null`: nothing waits.
   */
  nextChangeAt: number | null;
}

/** Fold the orders and receipts of one sending into its one state. */
export function foldSendingState(input: SendingFoldInput): SendingFold {
  // 4454d: the fold is the core's (card 0 part `delivery`, `transport::delivery::state`).
  // Whether two devices are one person is card 4's answer — handed in as the
  // ordered pairs over every device the fold can meet.
  const devices = [...new Set([
    ...input.recipients,
    ...input.orders.map((o) => o.target),
    ...Object.keys(input.parked),
    ...Object.keys(input.reached),
    ...Object.keys(input.ended ?? {}),
  ])].filter(Boolean);
  const same: Array<[string, string]> = [];
  for (const a of devices) for (const b of devices) if (a !== b && input.samePerson(a, b)) same.push([a, b]);
  return deliveryAsk<SendingFold>({
    q: "fold",
    recipients: [...input.recipients],
    parked: Object.entries(input.parked),
    reached: Object.entries(input.reached),
    ended: Object.entries(input.ended ?? {}),
    done: !!input.done,
    orders: input.orders.map((o) => (typeof o.triesUntil === "number" ? { target: o.target, triesUntil: deliveryNum(o.triesUntil) } : { target: o.target })),
    same,
    now: input.now,
  });
}
