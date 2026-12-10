/**
 * The own-device mesh's link rules (5985f, card 0 0.134.8): what
 * `device-sync-mesh.ts` decides about one sibling's link.
 *
 * `meshAttempt` — a direct try: none while ICE is checking (`connecting`) or
 * while an offer waits for its answer (`new`) shorter than the stall (two
 * retry periods, 20 s, 1667); otherwise the try counts, the smaller device
 * id offers, and after 2 failed tries a link that is not connected may send
 * over the server's live relay (the direct tries go on).
 *
 * `meshWhole` — a frame of at most 48,000 UTF-16 units goes whole, a longer
 * one in pieces. `meshGap` — the pause between two pieces on the relay path
 * (25 ms, 60 ms for a frame of more than 64 pieces). `meshRetryMs` — the
 * direct retry's period (10 s).
 *
 * The rules are the core's (account card part `sync`, questions
 * `meshAttempt` / `meshWhole` / `meshGap` / `meshRetryMs` over
 * `transport::sync::mesh`, which its own `Mesh` follows too); this file only
 * asks.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

export type AttemptPlan =
  | { wait: true }
  | { wait: false; attempts: number; initiator: boolean; relay: boolean };

function syncAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sync: question });
}

export function meshAttempt(cs: string | null, waited: number, attempts: number, connected: boolean, own: string, peer: string): AttemptPlan {
  const r = syncAsk<AttemptPlan>({ q: "meshAttempt", cs, waited, attempts, connected, own, peer });
  if (r.wait) return { wait: true };
  return { wait: false, attempts: r.attempts, initiator: r.initiator, relay: r.relay };
}

export function meshWhole(len: number): boolean {
  return syncAsk<boolean>({ q: "meshWhole", len });
}

export function meshGap(total: number): number {
  return syncAsk<number>({ q: "meshGap", total });
}

let retryMs: number | null = null;

export function meshRetryMs(): number {
  if (retryMs === null) retryMs = syncAsk<number>({ q: "meshRetryMs" });
  return retryMs;
}
