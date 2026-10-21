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
 * session, and a replayed older one costs nothing: the signed pre-key it names
 * is never deleted (`SignalStore.removeSignedPreKey` has no caller), so a
 * session off an old bundle still opens. The rule that matters is the one in
 * `establishSession`: an OPEN session is reused and no bundle is consulted at
 * all — a replay cannot tear down a running ratchet.
 *
 * WHAT DOES NOT TRAVEL: this device's own entry. Its bundle is put in at send
 * time from the live mirror (`buildSyncPayload`), not carried in the stored
 * roster — otherwise every rotation (7 days) would have to be written into every
 * house, and a stale copy would go out instead of the current one.
 */

import { isPeerBundleOffer, learnPeerBundleOffer, type PeerBundleOffer } from "@/app/lib/space-bundle-exchange";
import { MAX_DEVICE_BUNDLES, SPACES_KEY, type Space, type SpaceMember, type SpaceMemberDevices } from "@/app/lib/spaces-domain";
import { writeLocal } from "@/app/lib/local-store";

/** What a roster entry carries. The same pair as everywhere else (**A22**). */
export type SpaceMemberBundle = PeerBundleOffer;

/**
 * Verifies every bundle in a roster exchange and learns what survives.
 *
 * Runs BEFORE `mergeSpaceRoster` (asynchronous, crypto) and returns the map
 * {@link applyMemberBundles} writes back afterwards. The local side is walked
 * too — not to learn it again (it is already in the store), but so that a member
 * whose entry the incoming side does not carry keeps its bundle instead of
 * silently losing it.
 */
export async function computeBestMemberBundles(
  localMembers: readonly Pick<SpaceMember, "deviceId" | "signalBundle">[] | undefined,
  incomingMembers: readonly { deviceId: string; signalBundle?: SpaceMemberBundle }[] | undefined,
): Promise<Map<string, SpaceMemberBundle>> {
  const best = new Map<string, SpaceMemberBundle>();
  // Local first: it is already verified (it only ever got here through this
  // function or through the join path), so it is the floor the incoming side
  // has to beat by being genuine.
  for (const m of localMembers ?? []) {
    if (m?.deviceId && m.signalBundle) best.set(m.deviceId, m.signalBundle);
  }
  for (const m of incomingMembers ?? []) {
    const id = m?.deviceId;
    const offer = m?.signalBundle;
    if (!id || !offer) continue;
    const known = best.get(id);
    // Nothing to gain and crypto to pay: the very same bundle we already hold.
    if (known && known.bundle?.accountSig === offer.bundle?.accountSig) continue;
    const res = await learnPeerBundleOffer(id, offer);
    if (res.ok) best.set(id, offer);
  }
  return best;
}

/** The other devices a member's VERIFIED proof lists (capped). */
function listedOtherDevices(memberId: string, proof: SpaceMemberDevices | undefined): string[] {
  return (proof?.devices ?? [])
    .map((d) => d?.deviceId)
    .filter((id): id is string => typeof id === "string" && !!id && id !== memberId)
    .slice(0, MAX_DEVICE_BUNDLES);
}

/**
 * 3510bh — the bundles of a member's OTHER devices (`SpaceMember.deviceBundles`),
 * verified and learned the same way as {@link computeBestMemberBundles}, with
 * one more fence: only for a device the member's VERIFIED device proof lists
 * (`verifiedDevices`, the result of `computeBestMemberDevices` in the same
 * pass). A bundle is self-certifying, so the fence does not decide what is
 * genuine — it keeps a sync partner from making this device check bundles of
 * devices nobody vouched for. After this pass a fellow member can open the
 * first message from any device of the founder (or of any member), not only
 * from the entry's own one.
 */
export async function computeBestDeviceBundles(
  localMembers: readonly Pick<SpaceMember, "deviceId" | "deviceBundles">[] | undefined,
  incomingMembers: readonly { deviceId: string; deviceBundles?: unknown }[] | undefined,
  verifiedDevices: ReadonlyMap<string, SpaceMemberDevices>,
): Promise<Map<string, Record<string, SpaceMemberBundle>>> {
  const best = new Map<string, Record<string, SpaceMemberBundle>>();
  for (const m of localMembers ?? []) {
    if (!m?.deviceId || !m.deviceBundles) continue;
    const kept: Record<string, SpaceMemberBundle> = {};
    for (const id of listedOtherDevices(m.deviceId, verifiedDevices.get(m.deviceId))) {
      if (m.deviceBundles[id]) kept[id] = m.deviceBundles[id];
    }
    best.set(m.deviceId, kept);
  }
  for (const m of incomingMembers ?? []) {
    const offers = m?.deviceBundles;
    if (!m?.deviceId || !offers || typeof offers !== "object") continue;
    const cur = { ...(best.get(m.deviceId) ?? {}) };
    for (const id of listedOtherDevices(m.deviceId, verifiedDevices.get(m.deviceId))) {
      const offer = (offers as Record<string, unknown>)[id];
      if (!isPeerBundleOffer(offer)) continue;
      if (cur[id] && cur[id].bundle?.accountSig === offer.bundle?.accountSig) continue;
      if ((await learnPeerBundleOffer(id, offer)).ok) cur[id] = offer;
    }
    best.set(m.deviceId, cur);
  }
  return best;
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
  return mergedMembers.map((m) => {
    const offer = best.get(m.deviceId);
    let next: M = offer
      ? (m.signalBundle === offer ? m : { ...m, signalBundle: offer })
      : (m.signalBundle ? { ...m, signalBundle: undefined } : m);
    if (deviceBundles) {
      const rec = deviceBundles.get(m.deviceId) ?? {};
      const kept: Record<string, SpaceMemberBundle> = {};
      for (const id of listedOtherDevices(m.deviceId, next.memberDevices)) if (rec[id]) kept[id] = rec[id];
      next = Object.keys(kept).length
        ? { ...next, deviceBundles: kept }
        : (next.deviceBundles ? { ...next, deviceBundles: undefined } : next);
    }
    return next;
  });
}

function readRawSpaces(): Space[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Writes a bundle into ONE member's roster entry — the way in for everything
 * that does not come through a roster exchange: the join answer at the founder,
 * and the meta line, where a bundle of a member that joined before 1291 is
 * learned.
 *
 * The offer MUST already be verified (`learnPeerBundleOffer` said `ok`) —
 * this function stores, it does not judge. That is why it is not exported as a
 * convenience wrapper around both: a caller that could store without verifying
 * is exactly the hole the merge strip closes.
 *
 * Touches nothing else about the house — no `versionMeta` bump, no `updatedAt`.
 * A bundle is not a roster CHANGE anybody has to be told about; it is the means
 * of telling. Bumping here would make every learned bundle look like a role
 * change to every other device (same reasoning as the device proof, 1221).
 *
 * Returns `true` when something was written.
 */
export function rememberMemberBundle(
  spaceId: string,
  memberId: string,
  offer: SpaceMemberBundle,
): boolean {
  if (!spaceId || !memberId || !offer) return false;
  const spaces = readRawSpaces();
  const idx = spaces.findIndex(s => s?.id === spaceId);
  if (idx < 0) return false;
  const members: SpaceMember[] = spaces[idx].members ?? [];
  const mIdx = members.findIndex(m => m?.deviceId === memberId);
  if (mIdx < 0) return false;
  if (members[mIdx].signalBundle?.bundle?.accountSig === offer.bundle?.accountSig) return false;
  const nextMembers = members.slice();
  nextMembers[mIdx] = { ...nextMembers[mIdx], signalBundle: offer };
  const next = spaces.slice();
  next[idx] = { ...next[idx], members: nextMembers };
  return writeLocal(SPACES_KEY, JSON.stringify(next));
}

