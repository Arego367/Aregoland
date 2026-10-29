/**
 * 3510z — WHICH OF THE FOUNDER'S DEVICES ACTS FOR A HOUSE.
 *
 * Aras (3510p): „mein Haus soll über alle meine Geräte gleich sein, egal von
 * wem ich es bediene." Until now every founder duty hung on ONE device: the
 * house names a single `founderId`, and the app ran a duty only where
 * `founderId === identity.deviceId`, mostly also `isMainDevice` — the oldest
 * device, which is never re-elected while it is merely offline. With that
 * phone off, nobody published the lists, admitted a member or committed MLS.
 *
 * Two questions, one answer each:
 *
 *  - {@link isFounderDevice}: is this device one of the founder's — the
 *    founder device itself or one of its account siblings? Such a device sees
 *    and may do what the founder may.
 *  - {@link actsForFounder}: is it THE one that does the automatic duties right
 *    now? Exactly one at a time, or two devices publish over each other and
 *    commit two MLS epochs. It is the oldest device of the account's election
 *    order (`ownDeviceOrder`, the main-device rule) that is there — this device
 *    or a sibling present in the device-sync mesh. The main device acts while
 *    it is there; when it goes, the next one takes over by itself, and gives
 *    the duty back when it returns. Every founder device computes the same
 *    from the same order and the same presence.
 *
 * A short overlap is possible (a sibling not yet seen in the mesh): both then
 * act once. The server keeps the newest list (`/space-channel-acl` versions),
 * and two MLS commits meet the existing resync path — no damage, one extra
 * round.
 */
import { loadIdentity, getOwnDeviceOrder, MAIN_DEVICE_CHANGED_EVENT, type UserIdentity } from "@/app/auth/identity";
import { loadOwnLinkedDeviceIds, getDeviceSync, OWN_DEVICES_PRESENT_EVENT } from "@/app/lib/device-sync";
import { type MemberDeviceRef } from "@/app/lib/spaces-domain";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3995b: the rules live in the core's account card (part `founder`, start
// module, `core/src/cards/account/founder.rs`); here stay where the inputs
// come from — the identity, the own device order and presence — and the
// event list.

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { founder: question });
}

/** A value as JSON text across the border; `undefined` stays absent. */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}

/** The part of a house these questions read. */
export interface FounderSpaceRef {
  founderId?: string | null;
  members?: readonly MemberDeviceRef[];
}

/**
 * 3510ab: every device of the founder the house knows — the founder device
 * first, then its siblings from the member entry. For the few paths that
 * address „the founder" over a line of their own instead of `sendSpaceSync`
 * (which fans out to siblings itself, 1221): they address each of these, so
 * the one that is on gets it.
 */
export function founderDeviceIds(space: FounderSpaceRef | null | undefined): string[] {
  return JSON.parse(ask<string>({ q: "deviceIds", space: wire(space) })) as string[];
}

/**
 * 3510ab — the receiving side: did this come from the founder? The founder
 * device itself or one of the siblings in the founder's member entry
 * (`memberDevices`, the account-signed device proof checked on the way in,
 * 1221). Every check that accepted only `founderId` reads this now, so a
 * founder duty done on the second device counts for the members.
 */
export function isFounderSender(space: FounderSpaceRef | null | undefined, senderId: string | null | undefined): boolean {
  return ask<boolean>({ q: "isSender", space: wire(space), sender: wire(senderId) });
}

/** Fires when the acting device may have changed (presence or election). */
export const FOUNDER_ACTING_EVENTS = [OWN_DEVICES_PRESENT_EVENT, MAIN_DEVICE_CHANGED_EVENT] as const;

/**
 * Pure: which device of `order` acts, given who is there. `null` when the
 * order does not know this device (no registry yet, a single device) — the
 * caller then falls back to the main-device flag.
 */
export function actingDeviceOf(order: readonly string[], me: string, present: ReadonlySet<string>): string | null {
  return JSON.parse(ask<string>({ q: "acting", order: wire([...order]), me: wire(me), present: wire([...present]) })) as string | null;
}

/** Is this device one of the founder's (the founder device or an account sibling)? */
export function isFounderDevice(
  space: FounderSpaceRef | null | undefined,
  identity: Pick<UserIdentity, "deviceId"> | null = loadIdentity(),
  siblings: readonly string[] = loadOwnLinkedDeviceIds(),
): boolean {
  // 3510ab: or this device stands in the founder's member entry — the house's
  // own word, there before this device's registry list is fetched.
  return ask<boolean>({ q: "isDevice", space: wire(space), me: wire(identity?.deviceId), siblings: wire([...siblings]) });
}

/** Does this device do the founder's automatic duties for this house right now? */
export function actsForFounder(
  space: FounderSpaceRef | null | undefined,
  identity: Pick<UserIdentity, "deviceId" | "isMainDevice"> | null = loadIdentity(),
  opts: { siblings?: readonly string[]; order?: readonly string[]; present?: readonly string[] } = {},
): boolean {
  if (!identity?.deviceId) return false;
  if (!isFounderDevice(space, identity, opts.siblings ?? loadOwnLinkedDeviceIds())) return false;
  const order = opts.order ?? getOwnDeviceOrder();
  const present = new Set(opts.present ?? getDeviceSync().presentOwnDeviceIds());
  const acting = actingDeviceOf(order, identity.deviceId, present);
  return acting === null ? identity.isMainDevice !== false : acting === identity.deviceId;
}
