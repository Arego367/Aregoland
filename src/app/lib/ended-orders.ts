/**
 * An order whose trying ENDED leaves the delivery queue after a while
 * (ceo decision 3644t, Card 0.79/0.80).
 *
 * WHY. Until 3644 an ended order — deadline over or cap reached — stayed in the
 * queue for good, its whole packet with it, so the sender kept seeing „nicht
 * zugestellt“ (**P16**). On a device that sends a lot to people who are often
 * away the queue grew without bound: 2.2 million characters on the elternteil
 * test iPhone, read ~1,900 and written ~800 times in the first minute after a
 * start, every write sealing the whole key again; the page was busy for minutes
 * after each start.
 *
 * WHAT HAPPENS NOW. {@link ENDED_ORDER_KEEP_MS} after its end (the held end —
 * an absence that holds the clock holds this too) the order goes: first the
 * sending ledger notes, for exactly that target and receipt, that its order
 * ended (`noteSendingEnded`) — the „nicht zugestellt“ of the message stands
 * there from then on — and then the order is removed like a delivered one (its
 * deletion note travels, the sister devices drop it too). Within the keep time
 * nothing changes. „Erneut senden“ after it starts a new order from the message
 * or the object itself (`sending-resend.ts`).
 *
 * ONE PARAMETER. The test world keeps ended orders 24 h instead of 7 days
 * ({@link endedOrderKeepMs}) — the same code path, only the time differs: its
 * devices send all day to partners that come and go.
 *
 * 5743: the file queue (family `file`, in the pot since 4352b) leaves the same
 * way. It stayed for good until then and grew without bound — 433 of 783
 * orders on kind2, the oldest 32 days past its end. Only the ORDER leaves: the
 * bytes stay in the media store with the message, and „Erneut senden“ parks
 * the file anew from there (`sending-resend.ts`).
 *
 * NOT HERE: the circle queues — they were not the cost. 4349:
 * the chat signals (family `chat`) leave like a text — a correction or a
 * deletion that ended for a week is no Sendung anyone still waits on. 4350a:
 * the Haus booking and absence (family `house`) leave the same way — the next
 * view of the moderator or founder replaces whatever ended.
 */

import { loadOrdersOfFamily, removeOrders, type DeliveryFamily } from "@/app/lib/delivery-queue";
import { noteSendingEnded } from "@/app/lib/sending-ledger";
import { isPlaygroundHost } from "@/app/lib/playground-host";
import { absenceHoldUntil } from "@/app/lib/contact-absence";
import { absencesOfPerson } from "@/app/lib/contact-absence-store";
import { loadSharedContactProfiles } from "@/app/lib/shared-contact-profiles";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { deliveryAsk, deliveryNum } from "@/app/lib/core/delivery-core";

/** How long an ended order stays, for people — the core's numbers, named here for callers ({@link endedOrderKeepMs} asks the core). */
export const ENDED_ORDER_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** …and on the test devices (the test world, `dev.`). */
export const ENDED_ORDER_KEEP_TEST_MS = 24 * 60 * 60 * 1000;
/** How often the sweep looks again while the page runs. */
export const ENDED_ORDER_SWEEP_EVERY_MS = 60 * 60 * 1000;
/** The first look after start — not inside the busy start itself. */
const FIRST_SWEEP_AFTER_MS = 60_000;

/*
 * 4454s: which orders leave, and which families are swept, is the core's
 * (card 0 part `delivery`, `transport::delivery::ended`): the held end of the
 * row (an absence holds it, the cap ends the hold) plus the keep time. Here
 * the queue is read and the leaving orders are marked and removed through
 * the same doors as before; what a contact's absence holds a deadline to is
 * the contact card's answer and comes along with each order.
 */

export function endedOrderKeepMs(testWorld: boolean = isPlaygroundHost()): number {
  return deliveryAsk<number>({ q: "endedKeepMs", testWorld });
}

/** Removes every order that ended at least `keepMs` ago; returns how many left. */
export function sweepEndedOrders(now: number = Date.now(), keepMs: number = endedOrderKeepMs()): number {
  const families = deliveryAsk<DeliveryFamily[]>({ q: "endedFamilies" });
  let ctx: Parameters<typeof absencesOfPerson>[1] | null = null;
  const orders: Array<{ order: string; hold: number | string | null }> = [];
  for (const family of families) {
    for (const o of loadOrdersOfFamily(family)) {
      let hold: number | null = null;
      if (o.target && typeof o.triesUntil === "number" && Number.isFinite(o.triesUntil)) {
        // The store and the index read once; no index yet means the device alone (as `absencesOfPerson` does).
        ctx ??= (() => {
          let index: ReturnType<typeof buildDeliveryIndex> | null = null;
          try { index = buildDeliveryIndex(); } catch { /* the device alone */ }
          return { all: loadSharedContactProfiles(), devicesOf: (id: string) => (index ? index.devicesOf(id) : [id]) };
        })();
        hold = absenceHoldUntil(absencesOfPerson(o.target, ctx), o.triesUntil);
      }
      orders.push({ order: JSON.stringify(o), hold: hold === null ? null : deliveryNum(hold) });
    }
  }
  const leaving = deliveryAsk<Array<[string, string[]]>>({ q: "endedDue", orders, now, keepMs });
  let left = 0;
  for (const [target, receipts] of leaving) {
    // The mark first: an order gone without it would turn „nicht zugestellt“ into no state.
    for (const receipt of receipts) noteSendingEnded(target, receipt);
    left += removeOrders(target, receipts).length;
  }
  return left;
}

let started = false;

/** Once a minute after start, then every hour — once per page. */
export function startEndedOrderSweep(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const run = () => { try { sweepEndedOrders(); } catch { /* next hour */ } };
  // A timer that keeps nothing alive where that exists (node runs of this code).
  const loose = (t: unknown) => { (t as { unref?: () => void } | null)?.unref?.(); };
  loose(setTimeout(run, FIRST_SWEEP_AFTER_MS));
  loose(setInterval(run, ENDED_ORDER_SWEEP_EVERY_MS));
}
