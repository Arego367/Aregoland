/**
 * Who of the own siblings is woken now, and when the rest (5985b, card 0
 * §0.134.8): the rules of `DeviceSyncManager.wakeOwnDevices` and its kept
 * heal counts (634a, 2943, 3491, 5308), cut out of `device-sync.ts`.
 *
 * * Each sibling is woken at most every 30 s (634a).
 * * The whole schedule stays inside 30 wake-ups per 61 s (2943, under the
 *   server's pots on `/push/sync-wakeup`); the sibling waiting longest goes
 *   first, the rest on one timer once the window frees up.
 * * On the heal tick a sibling not reached since waits a doubling pause
 *   (30 s, 1, 2 … up to 30 min) and is woken at most ten times per absence
 *   (3491); the count and the last heal wake-up are kept on the device (5308)
 *   and forgotten 7 days after their first wake-up; a meeting drops them.
 *
 * Since 5985b the rules are the core's (account card part `sync`, questions
 * `wakePlan` / `healDrop` over `transport::sync::wake`, the same function the
 * core's own sync engine follows); this file only asks.
 *
 * The kept counts travel as the stored TEXT (`aregoland_device_sync_heal_wakes`),
 * so their member order stays the web's. The manager keeps the state between
 * calls (the window, the last wake-up per sibling, the kept text), sends the
 * wake-ups and writes the text when told to.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

export interface WakeAsk {
  /** The known own devices, in the manager's order. */
  known: string[];
  own: string;
  now: number;
  /** Send times of the wake-ups in the current window. */
  sentAt: number[];
  /** The last wake-up per sibling. */
  wakeAt: Record<string, number>;
  /** The heal tick asks (doubling pause, kept counts). */
  heal: boolean;
  /** The kept heal counts as text ('' = none); read only when `heal`. */
  healText: string | null;
  /** The identity's signing key is there (no key: nothing is sent). */
  key: boolean;
  /** A timer for the rest is armed already. */
  timer: boolean;
}

export interface WakeAnswer {
  sentAt: number[];
  wakeAt: Record<string, number>;
  /** Who is woken now, in this order. */
  send: string[];
  /** The kept heal counts after this call (as handed in when not `heal`). */
  healText: string | null;
  /** The kept text changed: write it. */
  save: boolean;
  /** Arm the timer for the rest in this many ms. */
  timerMs: number | null;
}

function syncAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sync: question });
}

/** One call of `wakeOwnDevices`. */
export function wakePlan(a: WakeAsk): WakeAnswer {
  const r = syncAsk<WakeAnswer>({ q: "wakePlan", ...a });
  return { sentAt: r.sentAt, wakeAt: r.wakeAt, send: r.send, healText: r.healText, save: r.save, timerMs: r.timerMs };
}

/** A meeting: the sibling's kept count is dropped (`dropHealCount`). */
export function healDrop(text: string, peer: string, now: number): { healText: string; save: boolean } {
  const r = syncAsk<{ healText: string; save: boolean }>({ q: "healDrop", text, peer, now });
  return { healText: r.healText, save: r.save };
}
