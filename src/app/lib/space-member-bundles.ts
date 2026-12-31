/**
 * 1291 (step F) — the pre-key bundle of a member rides in the roster.
 *
 * WHY THIS EXISTS. The meta line (`space-bundle-exchange.ts`) gets two members a
 * session, but only while both have the house OPEN at the same time. The join
 * path closes that for the pair founder↔joiner without any simultaneity: the
 * joiner's bundle rides in the join request, the founder's in the answer, and
 * both rows lie at the server until they are collected (1220). From that moment
 * the founder holds a bundle of every member — and it can seal to every member,
 * so it passes them on in the roster it already signs. Member-to-member needs no
 * coincidence either after that.
 *
 * THE SAME SHAPE AS THE DEVICE PROOF (1221), deliberately (**A13**):
 *
 *  1. The roster merge STRIPS every incoming bundle (`sanitizeIncomingMember`).
 *     Verifying is crypto, so asynchronous, and the merge is synchronous — an
 *     unverified bundle must never reach the stored roster, or any sync partner
 *     could write key material for a stranger into a house (**S17**).
 *  2. {@link computeBestMemberBundles} runs BEFORE the merge, verifies, and —
 *     this is the part the device proof has no counterpart for — LEARNS what
 *     survives into the peer bundle store. That is the whole purpose: after this
 *     pass `sendSpaceSync` can seal to that member.
 *  3. {@link applyMemberBundles} runs AFTER the merge and writes the verified
 *     bundles back onto the roster, so this device forwards them in turn.
 *
 * THE EXPECTED ID ALWAYS COMES FROM THE ROSTER ENTRY, never from the offer
 * beside it — `learnPeerBundleOffer` is the one gate, and it is given
 * `member.deviceId` (**S17**).
 *
 * WHICH OF TWO BUNDLES WINS. A bundle has no timestamp of its own, so there is
 * nothing to compare by date — and a date in the packet would be the sender's
 * word anyway. The rule is therefore: **the local one stays unless the incoming
 * one is genuine and different.** Both are equally valid, both build a working
 * session, and a replayed older one costs little: vodozemac keeps the
 * previous fallback key, so a session off last week's bundle still opens (an
 * older one gets `OlmStaleKeyError` and a fresh bundle). The rule that matters
 * is the one in `olmEncrypt`: an OPEN session is reused, and only a bundle
 * with another Olm identity key re-anchors — a replay of the same identity
 * cannot tear down a running ratchet.
 *
 * WHAT DOES NOT TRAVEL: this device's own entry. Its bundle is put in at send
 * time from the live mirror (`buildSyncPayload`), not carried in the stored
 * roster — otherwise every rotation (7 days) would have to be written into every
 * house, and a stale copy would go out instead of the current one.
 */

import { learnPeerBundleOffer, type PeerBundleOffer } from "@/app/lib/space-bundle-exchange";
import { getLearnedIdentityKey, learnIdentityKeyFromPresence } from "@/app/lib/learned-identity-keys";
import { loadSpaces, type SpaceMember, type SpaceMemberDevices } from "@/app/lib/spaces-domain";
import { houseRoles, houseRolesAct, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";

// 4010e: the choice runs on the core (`core/src/cards/house/member_records.rs`,
// card 6 6.141 part 3e); the one gate that verifies and stores a bundle
// (`learnPeerBundleOffer`, the signal store) is asked of this side. The maps
// cross as their entries.

/** What a roster entry carries. The same pair as everywhere else (**A22**). */
export type SpaceMemberBundle = PeerBundleOffer;

/** The gate the core asks, one device at a time. */
const LEARN = { learn: (id: string, offer: unknown) => learnPeerBundleOffer(id, offer) };

/**
 * The identity key of a fellow member as the member list of a house carries it
 * (7197). A key was taken only from a line or a presence answer, so for a member
 * never met online nothing could be sealed, and nothing waited on the relay for
 * them. Taken only when it hashes to `deviceId`.
 */
export async function learnKeyFromRoster(deviceId: string): Promise<JsonWebKey | null> {
  for (const { members } of loadSpaces()) {
    for (const m of members ?? []) {
      const key = m.deviceId === deviceId ? m.signalBundle?.publicKeyJwk ?? m.memberDevices?.identityPublicKeyJwk
        : m.deviceBundles?.[deviceId]?.publicKeyJwk ?? m.memberDevices?.devices?.find((d) => d.deviceId === deviceId)?.publicKeyJwk;
      if (key && await learnIdentityKeyFromPresence(deviceId, key)) return getLearnedIdentityKey(deviceId);
    }
  }
  return null;
}

/**
 * Verifies every bundle in a roster exchange and learns what survives.
 *
 * Runs BEFORE `mergeSpaceRoster` (asynchronous, crypto) and returns the map
 * {@link applyMemberBundles} writes back afterwards. The local side is walked
 * too — not to learn it again (it is already in the store), but so that a member
 * whose entry the incoming side does not carry keeps its bundle instead of
 * silently losing it. The very same bundle we already hold costs no check.
 */
export async function computeBestMemberBundles(
  localMembers: readonly Pick<SpaceMember, "deviceId" | "signalBundle">[] | undefined,
  incomingMembers: readonly { deviceId: string; signalBundle?: SpaceMemberBundle }[] | undefined,
): Promise<Map<string, SpaceMemberBundle>> {
  const entries = await houseRolesAsync<Array<[string, SpaceMemberBundle]>>("computeBestMemberBundles", { localMembers: T(localMembers), incomingMembers: T(incomingMembers) }, LEARN);
  return new Map(entries);
}

/**
 * 3510bh — the bundles of a member's OTHER devices (`SpaceMember.deviceBundles`),
 * verified and learned the same way as {@link computeBestMemberBundles}, with
 * one more fence: only for a device the member's VERIFIED device proof lists
 * (`verifiedDevices`, the result of `computeBestMemberDevices` in the same
 * pass, at most `MAX_DEVICE_BUNDLES`). A bundle is self-certifying, so the
 * fence does not decide what is genuine — it keeps a sync partner from making
 * this device check bundles of devices nobody vouched for.
 */
export async function computeBestDeviceBundles(
  localMembers: readonly Pick<SpaceMember, "deviceId" | "deviceBundles">[] | undefined,
  incomingMembers: readonly { deviceId: string; deviceBundles?: unknown }[] | undefined,
  verifiedDevices: ReadonlyMap<string, SpaceMemberDevices>,
): Promise<Map<string, Record<string, SpaceMemberBundle>>> {
  const entries = await houseRolesAsync<Array<[string, Record<string, SpaceMemberBundle>]>>("computeBestDeviceBundles",
    { localMembers: T(localMembers), incomingMembers: T(incomingMembers), verifiedDevices: T([...verifiedDevices]) }, LEARN);
  return new Map(entries);
}

/**
 * POST-MERGE application of the verified bundles (runs AFTER `mergeSpaceRoster`,
 * mirror of `applyMemberDevices`). A member without a valid bundle keeps none —
 * fail-closed; delivery to it then waits on the meta line as before.
 *
 * 3510bh: with `deviceBundles` (from {@link computeBestDeviceBundles}) the
 * other-device bundles too — narrowed to the devices the merged entry's proof
 * still lists, so a removed device's bundle is not passed on.
 */
export function applyMemberBundles<M extends SpaceMember>(
  mergedMembers: M[],
  best: Map<string, SpaceMemberBundle>,
  deviceBundles?: ReadonlyMap<string, Record<string, SpaceMemberBundle>>,
): M[] {
  return houseRoles("applyMemberBundles", { mergedMembers: T(mergedMembers), best: T([...best]), deviceBundles: deviceBundles ? T([...deviceBundles]) : undefined });
}

/**
 * Writes a bundle into ONE member's roster entry — the way in for everything
 * that does not come through a roster exchange: the join answer at the founder,
 * and the meta line, where a bundle of a member that joined before 1291 is
 * learned.
 *
 * The offer MUST already be verified (`learnPeerBundleOffer` said `ok`) —
 * this function stores, it does not judge.
 *
 * Touches nothing else about the house — no `versionMeta` bump, no `updatedAt`.
 * A bundle is not a roster CHANGE anybody has to be told about; it is the means
 * of telling (same reasoning as the device proof, 1221).
 *
 * Returns `true` when something was written.
 */
export function rememberMemberBundle(
  spaceId: string,
  memberId: string,
  offer: SpaceMemberBundle,
): boolean {
  return houseRolesAct<boolean>("rememberMemberBundle", { spaceId: T(spaceId), memberId: T(memberId), offer: T(offer) });
}
