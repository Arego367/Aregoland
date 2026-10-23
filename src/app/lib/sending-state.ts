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

import { tryingEnded } from "@/app/lib/delivery-pipeline";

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

type PersonState = "reached" | "ended" | "waiting" | "unknown";

/** Fold the orders and receipts of one sending into its one state. */
export function foldSendingState(input: SendingFoldInput): SendingFold {
  if (input.done) return { state: "delivered", nextChangeAt: null };

  const recorded = input.recipients.length > 0;
  // Persons: groups of device ids. From the recipients if the sending was
  // recorded; otherwise from the orders that lie here — then there is no
  // complete set, and nothing may come out as „delivered".
  const persons: string[][] = [];
  const place = (device: string) => {
    for (const group of persons) {
      if (group.some((d) => d === device || input.samePerson(d, device))) {
        if (!group.includes(device)) group.push(device);
        return;
      }
    }
    persons.push([device]);
  };
  for (const r of input.recipients) if (r) place(r);
  if (!recorded) for (const o of input.orders) if (o.target) place(o.target);

  const belongs = (group: string[], device: string) =>
    group.some((d) => d === device || input.samePerson(d, device));

  let nextChangeAt: number | null = null;
  const states: PersonState[] = persons.map((group) => {
    // A receipt counts only for the order that is on its way now: same target,
    // same receipt. An unrecorded sending has no parked receipt to compare.
    const reached = recorded && Object.entries(input.reached).some(
      ([device, receipt]) => input.parked[device] === receipt && belongs(group, device),
    );
    if (reached) return "reached";
    const mine = input.orders.filter((o) => belongs(group, o.target));
    if (mine.length === 0) {
      // 3644: the order ended and left the queue — its mark stands in the ledger.
      const left = recorded && Object.entries(input.ended ?? {}).some(
        ([device, receipt]) => input.parked[device] === receipt && belongs(group, device),
      );
      return left ? "ended" : "unknown";
    }
    const open = mine.filter((o) => !tryingEnded(o.triesUntil, input.now));
    if (open.length === 0) return "ended";
    for (const o of open) {
      if (typeof o.triesUntil === "number" && Number.isFinite(o.triesUntil)) {
        nextChangeAt = nextChangeAt === null ? o.triesUntil : Math.min(nextChangeAt, o.triesUntil);
      }
    }
    return "waiting";
  });

  if (states.length === 0) return { state: null, nextChangeAt: null };
  if (states.includes("ended")) return { state: "not-delivered", nextChangeAt };
  if (states.includes("waiting")) return { state: "in-delivery", nextChangeAt };
  if (states.includes("unknown")) return { state: null, nextChangeAt: null };
  return { state: recorded ? "delivered" : null, nextChangeAt: null };
}
