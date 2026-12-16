/**
 * 5987f (card 0 §0.134.8): the door's and the wake-back's rules that were
 * still the web's, asked of the core (card 0 part `delivery`, START module:
 * `core/src/cards/app/delivery_door.rs`, `delivery_wake.rs`).
 *
 * What stays with the callers: issuing and revoking the Ausweise, card 4's
 * „one account?" answer for each pair, the token check over the candidate
 * rooms, the in-flight resolutions and the wake-up sends.
 */
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import type { DeliveryKind } from "@/app/lib/delivery-pipeline";

/** Before any Ausweis: whether the kind does not go through the door, and whether it fans out live without it. */
export function doorKind(kind: DeliveryKind): { serverRelay: boolean; directFanout: boolean } {
  return deliveryAsk({ q: "doorKind", kind });
}

/**
 * The pairs of one person the spread hold waits on (1818): asked only where
 * the row holds at all; every anchor with every other target that `same`
 * (card 4's answer) says is its account.
 */
export function doorSamePairs(
  kind: DeliveryKind,
  has: { awaitSpread: boolean; unpark: boolean },
  targets: ReadonlyArray<{ deviceId: string; isAnchor: boolean }>,
  same: () => (a: string, b: string) => boolean,
): Array<[string, string]> {
  const pairs = deliveryAsk<Array<[string, string]>>({
    q: "doorPairs", kind, awaitSpread: has.awaitSpread, unpark: has.unpark,
    targets: targets.map((t) => ({ deviceId: t.deviceId, isAnchor: t.isAnchor })),
  });
  if (pairs.length === 0) return [];
  const one = same();
  return pairs.filter(([a, t]) => one(a, t));
}

/** How a wake-up names its pair room. */
export function wakeWay(routing: { room?: unknown; rn?: unknown; rt?: unknown }): "named" | "token" | "none" {
  return deliveryAsk({ q: "wakeWay", room: routing.room ?? null, rn: routing.rn ?? null, rt: routing.rt ?? null });
}

/**
 * One copy of a wake-up at the door: `seen` (its nonce handled already),
 * `running` (its nonce being resolved). After waiting, `waited` is what the
 * resolving copy found.
 */
export function wakeNonceStep(
  nonce: string | undefined, seen: boolean, running: boolean, waited?: string,
): "handled" | "wait" | "plain" | "fresh" | "again" {
  return deliveryAsk({ q: "wakeNonceStep", nonce: nonce ?? null, seen, running, waited: waited ?? null });
}

/** The peer a wake-back about this room goes to — a pair room only, never myself. */
export function wakeBackPeer(room: string, me: string): string | null {
  return deliveryAsk<string | null>({ q: "wakeBackPeer", room, me });
}

/** The peer of a candidate room (`null`: no pair room). */
export function wakeRoomPeer(room: string, me: string): string | null {
  return deliveryAsk<string | null>({ q: "wakePeerOf", room, me });
}
