/**
 * When a group ring (or a house-call guest ring) gives up (3207, 3004z).
 *
 * The ring fails closed on a line that has not converged on Signal (454cn):
 * a device whose line stands only on ECDH cannot be rung, and when every
 * device is in that state the call would ring into nothing — it ends with
 * `groupCall.ringFailed`.
 *
 * A device with NO line at all is a different case: it is asleep or closed,
 * and the call push has already rung it natively; it joins through the push
 * once it wakes, which takes longer than the ring's retry window. Counting it
 * as failed ended the call before the phone could come up, and blamed the
 * protected connection for it. So only a line that stands unverified counts.
 */
import type { CallTransport } from "@/app/lib/p2p-manager";
import { houseRoles, houseText } from "@/app/lib/core/house-core";

export interface RingGiveUp {
  /** One device was rung over a verified line — the ring never fails now. */
  rang(): void;
  /** A device's retries ran out; `security` is its line at that moment. */
  gaveUp(security: CallTransport): void;
}

/**
 * `onAllFailed` — every device's line stood unverified: the ring ends.
 * `onPushOnly` (3004ac) — every device ran out of retries, and at least one had
 * no line: nothing was rung over a line, but the push rang those devices and
 * they may still join. A caller that waits for an answer (the house-call guest
 * sheet) settles here instead of staying busy for good.
 */
export function createRingGiveUp(targets: number, onAllFailed: () => void, onPushOnly?: () => void): RingGiveUp {
  // 4014a (N2, 3642s): the count is the core's (`core/src/cards/house/call_ring.rs`,
  // `ringGiveUpStep`); the state rides here between the events.
  let state: unknown;
  const step = (event: "rang" | "gaveUp", security?: CallTransport) => {
    const out = houseRoles<{ state: unknown; fire: "allFailed" | "pushOnly" | null }>("ringGiveUpStep", {
      state: houseText(state), targets: houseText(targets), event: houseText(event), security: houseText(security),
    });
    state = out.state;
    if (out.fire === "allFailed") onAllFailed();
    else if (out.fire === "pushOnly") onPushOnly?.();
  };
  return {
    rang() { step("rang"); },
    gaveUp(security) { step("gaveUp", security); },
  };
}
