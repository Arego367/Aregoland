/**
 * A pot's own rules in the device sync (5985g, card 0 0.134.8): what
 * `sync-engine.ts` decides about one entry.
 *
 * `potKeepsOwn` — a pot without its own merge (`registerJsonArrayPot`) keeps
 * the entry it holds when that one is as new as the incoming one or newer
 * (the stamps as `Date.parse` reads them, 0 without one): newer wins, a tie
 * keeps what is here.
 *
 * `announceMark` — an own entry (the account device, the Nest placement) is
 * announced to the siblings only when it changed since this device last
 * announced it (5289e): a short change mark of its text (FNV-1a 32-bit over
 * the UTF-16 units, as hex) against the kept one; `send` with the mark to keep.
 *
 * `seenUsable` / `ownIsNewer` — what a Nest at a child's place handed back
 * (5706): a seen stamp counts only as a finite number, and this device pushes
 * its own copy again only when that copy's stamp is strictly newer (the same
 * stamp never loops).
 *
 * The rules are the core's (account card part `sync`, questions
 * `potKeepsOwn` / `announceMark` / `seenUsable` / `ownIsNewer` over
 * `transport::sync::pot`); this file only asks.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

function syncAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sync: question });
}

export function potKeepsOwn(have: number, came: number): boolean {
  return syncAsk<boolean>({ q: "potKeepsOwn", have, came });
}

export function announceMark(text: string, kept: string | null): { send: boolean; mark: string } {
  const r = syncAsk<{ send: boolean; mark: string }>({ q: "announceMark", text, kept });
  return { send: r.send, mark: r.mark };
}

export function seenUsable(at: unknown): boolean {
  return syncAsk<boolean>({ q: "seenUsable", at });
}

export function ownIsNewer(mine: number, at: number): boolean {
  return syncAsk<boolean>({ q: "ownIsNewer", mine, at });
}
