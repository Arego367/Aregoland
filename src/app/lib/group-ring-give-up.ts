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

export interface RingGiveUp {
  /** One device was rung over a verified line — the ring never fails now. */
  rang(): void;
  /** A device's retries ran out; `security` is its line at that moment. */
  gaveUp(security: CallTransport): void;
}

export function createRingGiveUp(targets: number, onAllFailed: () => void): RingGiveUp {
  let rang = false;
  let failed = 0;
  let done = false;
  return {
    rang() { rang = true; },
    gaveUp(security) {
      if (security !== "ecdh") return;
      failed += 1;
      if (rang || done || failed < targets) return;
      done = true;
      onAllFailed();
    },
  };
}
