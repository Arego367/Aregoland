/**
 * The own-device sync's start caps (5985d, card 0 §0.134.8): the rules of
 * `DeviceSyncManager` for a freshly paired device, cut out of
 * `device-sync.ts` (607g).
 *
 * * The first-snapshot marker (`aregoland_device_sync_needs_initial`): set by
 *   the pairing flow before its reload, cleared by the first snapshot; it is
 *   set when its stored text is exactly the mark.
 * * The first snapshot is asked without a throttle, but at most 40 times per
 *   meeting phase (a sibling that is reachable but never answers).
 * * The start retry: when the account anchor was not stored yet at boot, the
 *   start is tried again every 2 s, at most 12 times — only while the device
 *   is being paired, and only one timer at a time.
 *
 * The manager keeps the store reads and writes, the counters and the timer.
 *
 * Since 5985d the rules are the core's (account card part `sync`, questions
 * `initialMayAsk` / `startRetry` / `initialMarked` / `initialMark` over
 * `transport::sync::initial`, the rules the core's own sync engine follows
 * too); this file only asks.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

function syncAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sync: question });
}

/** May the first snapshot be asked again (`asks` so far in this phase)? */
export function initialMayAsk(asks: number): boolean {
  return syncAsk<boolean>({ q: "initialMayAsk", asks });
}

/** The start retry: arm it in this many ms, or not (`null`). */
export function startRetryDelay(pairing: boolean, armed: boolean, count: number): number | null {
  return syncAsk<number | null>({ q: "startRetry", pairing, armed, count });
}

/** Is the first-snapshot marker set (its stored text, `null` when none)? */
export function initialMarked(text: string | null): boolean {
  return syncAsk<boolean>({ q: "initialMarked", text });
}

/** The marker's text as the pairing flow stores it. */
export function initialMark(): string {
  return syncAsk<string>({ q: "initialMark" });
}
