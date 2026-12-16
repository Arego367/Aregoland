/**
 * 5987g (card 0 §0.134.8): the ask-before-resend's rules (1816, card 0.69)
 * that were still the web's — asked of the core (card 0 part `delivery`,
 * `core/src/cards/app/delivery_contact.rs`, START module). The ask's memory
 * was the core's already (4454ah); what stays with the callers is the open
 * ask's promise and timer, the sources, the line and the clearing sinks.
 */
import { deliveryAsk } from "@/app/lib/core/delivery-core";

/** The ask's numbers: its deadline, its most items, its repeat, the delta's batch. */
export function askNames(): { timeoutMs: number; maxItems: number; repeatMs: number; batchMax: number } {
  return deliveryAsk({ q: "askNames" });
}

/** Is a source's entry one at all (a kind, a non-empty text id)? */
export function askCandidate(c: unknown): boolean {
  const e = (c ?? null) as { kind?: unknown; id?: unknown } | null;
  return deliveryAsk<boolean>({ q: "askCandidate", kind: e?.kind ?? null, id: e?.id ?? null });
}

/** Do the candidates so far fill one ask (the later sources are not opened)? */
export function askEnough(candidates: ReadonlyArray<{ kind: string | null; id: string; recent: boolean }>): boolean {
  return deliveryAsk<boolean>({ q: "askEnough", candidates });
}

/**
 * Is this room asked: `open` (its open ask answers), `ask` now, `await` the
 * peer's introduction first (then ask again with `awaited`), or `none`.
 */
export function askRoute(room: string, open: boolean, supports: boolean, canAwait: boolean, awaited?: boolean): "open" | "ask" | "await" | "none" {
  return deliveryAsk({ q: "askRoute", room, open, supports, canAwait, awaited: awaited ?? null });
}

/** The peer of a pair room seen from `me` (for the probe). */
export function askPeer(room: string, me: string | undefined): string | null {
  return deliveryAsk<string | null>({ q: "askPeer", room, me: me ?? null });
}

/** Does an answer or a settle belong to the open ask of the room? */
export function askPidMatch(open: string | undefined, pid: unknown): boolean {
  return deliveryAsk<boolean>({ q: "askPidMatch", open: open ?? null, pid: pid ?? null });
}

/** An outcome whose ids are given back to be asked again (the ask never went out). */
export function askNotSent(outcome: { answered: boolean; why?: string }): boolean {
  return deliveryAsk<boolean>({ q: "askNotSent", answered: outcome.answered, why: outcome.why ?? null });
}

/** The order an answer clears in, and how many it had. */
export function askClear(messageIds: readonly string[], packetIds: readonly string[]): { steps: Array<["messages" | "packets", string[]]>; have: number } {
  return deliveryAsk({ q: "askClear", messageIds, packetIds });
}
