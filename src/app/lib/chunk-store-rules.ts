/**
 * 5988c (card 0 §0.134.8): what `file-chunk-store.ts` still decided by itself
 * — asked of the core (card App part `chunkstore`,
 * `core/src/cards/app/file_chunk_store.rs`, START module):
 * - `finishParts` / `finishSize` — a finished transfer counts only with every
 *   stored part and at its announced size;
 * - `sweepTakes` — the sweep takes a started transfer only when nobody wants
 *   it any more, it is not running and it is stale (an unreadable age keeps it);
 * - `evictNext` / `evictDrop` — the eviction under storage pressure: stop once
 *   enough is free, cut parts from the back, drop a transfer left with none.
 * What stays with the callers: IndexedDB, the bytes, the running set.
 */
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

export type EvictMove = "stop" | "cut" | "end";

function ask<T>(q: string, a: unknown): T {
  return queryCard<T>(CoreCard.App, { chunkstore: { q, a: JSON.stringify(a) } });
}

/** A finished transfer counts only when every stored part was read back. */
export function finishParts(have: number, partCount: number): boolean {
  return ask("finishParts", { have, partCount });
}

/** The assembled file counts only at its announced size. */
export function finishSize(blobSize: number, size: number): boolean {
  return ask("finishSize", { blobSize, size });
}

/** Does the sweep take this started transfer? */
export function sweepTakes(wanted: boolean, live: boolean, now: number, updatedAt: unknown): boolean {
  try {
    return ask("sweepTakes", { wanted: !!wanted, live: !!live, now, updatedAt });
  } catch {
    return false;
  }
}

/** The eviction's next move with `parts` parts left of the transfer at hand. */
export function evictNext(toFree: number, freed: number, parts: number): EvictMove {
  return ask("evictNext", { toFree, freed, parts });
}

/** Is a transfer cut down to `parts` dropped whole? */
export function evictDrop(parts: number): boolean {
  return ask("evictDrop", { parts });
}
