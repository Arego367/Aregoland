/**
 * The sync engine's reconnect gates (5985w, card 0 0.134.8; 869, 1708): what
 * the restore question of a newly connected device says to the device sync.
 *
 * `stateRequest` — what this device asks a sibling it meets: nothing while
 * the question is open (the person chooses first); else since the peer's
 * watermark (`null` when a full state is forced) with the filter the
 * request carries.
 *
 * `changeGate` — a sibling's single change: `hold` while the open question
 * holds its pot, `drop` when the choice in force drops it (`at` is the
 * stamp of the sender's history; the period never speaks for a change),
 * else `take`.
 *
 * The rules are the core's (account card part `restore`, questions
 * `stateRequest` / `changeGate`, beside the restore choice); this file only
 * asks.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import type { RestoreFilter } from "@/app/lib/restore-choice";

function restoreAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { restore: question });
}

export interface StateAsk {
  since: unknown;
  restore: RestoreFilter | null;
}

export function stateRequest(peerId: string, forceFull: boolean): StateAsk | null {
  const r = restoreAsk<{ since: unknown; restore: string | null } | null>({ q: "stateRequest", peer: peerId, forceFull });
  if (r === null) return null;
  return { since: r.since, restore: r.restore === null ? null : (JSON.parse(r.restore) as RestoreFilter) };
}

export type ChangeGate = "hold" | "drop" | "take";

export function changeGate(pot: string, at: number | undefined): ChangeGate {
  return restoreAsk<ChangeGate>(at === undefined || !Number.isFinite(at) ? { q: "changeGate", pot, at: null } : { q: "changeGate", pot, at });
}
