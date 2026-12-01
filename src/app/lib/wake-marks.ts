/**
 * 4892ag (card 4.132): content-free marks of the background fetch path, read
 * by the test-mode scenario `chat.background-fetch` — that a wake-up reached
 * the page's handler, and that it asked the Nest for its mail. In memory only,
 * never stored, never sent; a mark is just the kind and the moment.
 */

export interface WakeMark {
  kind: string;
  at: number;
}

let delivery: WakeMark | null = null;
let nestTake: WakeMark | null = null;
let nestAttention: WakeMark | null = null;

/** `wakeForIncomingDelivery` (use-p2p-handlers) ran for a wake-up of this kind. */
export function noteWakeDelivery(kind: string | undefined): void {
  delivery = { kind: kind ?? '-', at: Date.now() };
}

/** `takeNestMailOnWake` (nest-sync-bridge) was asked — with or without a running bridge. */
export function noteNestWakeTake(): void {
  nestTake = { kind: 'nest', at: Date.now() };
}

/** 5562: `settleNestAttentionOnWake` (nest-sync-bridge) ran for a wake-up of kind `nest`. */
export function noteNestAttentionWake(): void {
  nestAttention = { kind: 'nest', at: Date.now() };
}

export function lastNestAttentionWake(): WakeMark | null {
  return nestAttention;
}

export function lastWakeDelivery(): WakeMark | null {
  return delivery;
}

export function lastNestWakeTake(): WakeMark | null {
  return nestTake;
}
