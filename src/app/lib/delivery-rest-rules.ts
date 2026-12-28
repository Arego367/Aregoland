/**
 * 5987i (card 0 §0.134.8): the delivery files' small rest — asked of the core
 * (card 0 part `delivery`, `core/src/cards/app/delivery_rest.rs`, START module):
 * - `deliveryNumbers` — the delivery's named times and counts (the resend
 *   wake, the ended-order sweep, the pair knock, the queue's brake and save
 *   delay, the ledger's save delay, the stalled outbox); the web's copies are
 *   gone, it reads them here where it arms a timer or names a count;
 * - `stallGrace` — the stalled outbox's session grace (6359);
 * - `giveUpMarks` — the marks a given-up order ends in the ledger;
 * - `bookNeed` — which facts a fan-out's book needs by its way.
 * What stays with the callers: the timers, the stores, the server's answer,
 * the circle entry's marks (asked of the circle card when the core needs them).
 */
import { deliveryAsk } from "@/app/lib/core/delivery-core";

export interface DeliveryNumbers {
  resendWakePerMinute: number;
  resendKnocksPerAbsence: number;
  resendCountKeepMs: number;
  resendBackoffFirstMs: number;
  resendBackoffMaxMs: number;
  resendSweepMs: number;
  endedKeepMs: number;
  endedKeepTestMs: number;
  endedSweepEveryMs: number;
  endedFirstSweepAfterMs: number;
  pairKnockHoldMs: number;
  pairKnockMaxOpen: number;
  brakeMs: number;
  attemptSaveDelayMs: number;
  ledgerSaveDelayMs: number;
  stallAfterMs: number;
  recheckAfterMs: number;
  giveUpSessionGraceMs: number;
  /** 448s: one wake-up per target in this rhythm (`transport::delivery::wake_series`). */
  wakeThrottleMs: number;
  /** 1924: how long a wake series knocks in that rhythm before its pauses begin. */
  wakeFirstWindowMs: number;
  /** 880: the house's share of the wake-ups of one minute. */
  spaceWakeBudget: number;
}

let numbers: DeliveryNumbers | null = null;

/** The delivery's named numbers (the core's; asked once, they never change). */
export function deliveryNumbers(): DeliveryNumbers {
  return (numbers ??= deliveryAsk<DeliveryNumbers>({ q: "deliveryNumbers" }));
}

/**
 * 6359: the peers waiting now (`waiting`), since when each waits in this
 * session (`held`), the peers the plan gives up (`giveUp`): the new `held`,
 * and the peers given up now.
 */
export function stallGrace(
  waiting: readonly string[], held: ReadonlyArray<readonly [string, number]>, giveUp: readonly string[], now: number,
): { held: Array<[string, number]>; giveUp: string[] } {
  return deliveryAsk({ q: "stallGrace", waiting: [...waiting], held: held.map(([p, s]) => [p, s]), giveUp: [...giveUp], now });
}

/** The marks a given-up order ends: `circleMark` reads its circle entry's mark (null: unreadable), asked only when needed. */
export function giveUpMarks(receipt: string, payload: unknown, circleMark: () => string | null): string[] {
  const q = (payload ?? {}) as { queue?: unknown; item?: unknown; ackId?: unknown };
  const ask: Record<string, unknown> = {
    q: "giveUpMarks", receipt, ackId: typeof q.ackId === "string" ? q.ackId : null,
    queue: typeof q.queue === "string", item: !!q.item && typeof q.item === "object",
  };
  let r = deliveryAsk<{ marks?: string[]; need?: "circle" }>(ask);
  if (r.need === "circle") r = deliveryAsk({ ...ask, circle: circleMark() });
  return r.marks ?? [];
}

/** Which facts a fan-out's book needs by its way: the call targets, the person's devices, or none. */
export function bookNeed(how: string): "calls" | "devices" | "none" {
  return deliveryAsk({ q: "bookNeed", how: String(how) });
}
