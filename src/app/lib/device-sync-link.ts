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
 * `meshPieces` / `meshTake` / `meshDrop` — a long frame's pieces `{__dsc, i, n,
 * d}`, what a received text gives up on its pair room, and the room's half
 * frames gone.
 *
 * The rules are the core's (account card part `sync` over
 * `transport::sync::mesh`, which its own `Mesh` follows too); this file only
 * asks. It is the ONLY way `device-sync-mesh.ts` reaches the core: the browser
 * extension runs the mesh without a core and stands in for this file
 * (`extension/src/stand-ins/device-sync-link.ts`), so a function added here
 * fails the extension's build until it is there too (6785: before, the mesh
 * asked the core by itself, and four new questions broke every extension built
 * since 5985f without a red build).
 */

import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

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

/** A frame's pieces, or `null` when it goes whole. */
export function meshPieces(raw: string, id: string): string[] | null {
  return syncAsk<string[] | null>({ q: "pieces", raw, id });
}

/** What a received text gives up: `null` = no piece; without `frame` a piece was held or refused. */
export function meshTake(room: string, data: string): { frame?: string } | null {
  return actCard<{ frame?: string } | null>(CoreCard.Account, { sync: { op: "piece", room, data } });
}

/** The pair room's half frames go. */
export function meshDrop(room: string): void {
  actCard(CoreCard.Account, { sync: { op: "dropPieces", room } });
}
