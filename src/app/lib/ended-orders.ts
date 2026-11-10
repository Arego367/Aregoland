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
 * NOT HERE: the file queue (IndexedDB, not the key store; its bytes are the
 * message's own media) and the circle queues — neither was the cost. 4349:
 * the chat signals (family `chat`) leave like a text — a correction or a
 * deletion that ended for a week is no Sendung anyone still waits on. 4350a:
 * the Haus booking and absence (family `house`) leave the same way — the next
 * view of the moderator or founder replaces whatever ended.
 */

import { loadOrdersOfFamily, removeOrders, type DeliveryFamily } from "@/app/lib/delivery-queue";
import { heldTriesUntil, knownKind, tryingEnded } from "@/app/lib/delivery-pipeline";
import { noteSendingEnded } from "@/app/lib/sending-ledger";
import { isPlaygroundHost } from "@/app/lib/playground-host";

/** How long an ended order stays, for people. */
export const ENDED_ORDER_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** …and on the test devices (the test world, `dev.`). */
export const ENDED_ORDER_KEEP_TEST_MS = 24 * 60 * 60 * 1000;
/** How often the sweep looks again while the page runs. */
export const ENDED_ORDER_SWEEP_EVERY_MS = 60 * 60 * 1000;
/** The first look after start — not inside the busy start itself. */
const FIRST_SWEEP_AFTER_MS = 60_000;

const FAMILIES: readonly DeliveryFamily[] = ["text", "task", "calendar", "chat", "house"];

export function endedOrderKeepMs(testWorld: boolean = isPlaygroundHost()): number {
  return testWorld ? ENDED_ORDER_KEEP_TEST_MS : ENDED_ORDER_KEEP_MS;
}

/** Removes every order that ended at least `keepMs` ago; returns how many left. */
export function sweepEndedOrders(now: number = Date.now(), keepMs: number = endedOrderKeepMs()): number {
  const leaving = new Map<string, string[]>();
  for (const family of FAMILIES) {
    for (const o of loadOrdersOfFamily(family)) {
      const attempts = Object.values(o.attemptsBy ?? {}).reduce((a, b) => a + (b || 0), 0);
      const until = heldTriesUntil(knownKind(o.kind), o.target, o.triesUntil, attempts);
      if (typeof until !== "number" || !tryingEnded(until, now) || now < until + keepMs) continue;
      const list = leaving.get(o.target);
      if (list) list.push(o.receipt); else leaving.set(o.target, [o.receipt]);
    }
  }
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
