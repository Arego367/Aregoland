/**
 * Approving a house join request from the device's own store — without the
 * house screen (1301e/2945, extracted in 3329az).
 *
 * Until 3329az this lived inline in the „Annehmen" button of the join request
 * toast (`use-inbox-listener.ts`). It is the founder's approval exactly as that
 * button did it: the signed answer to the server (`respondJoinRequest` — only a
 * request the server holds as pending for this founder gets through), the
 * requester's pre-key bundle checked against HIS id, the requester written into
 * the roster once (a second run only resends the house state), the version
 * bumped, the full house state and the folder keys sent to him, and the new
 * roster to every other member (5949).
 *
 * 3329az — THE GUARDIAN'S OWN CHILD GOES IN BY ITSELF (Aras 3329ar: „das Kind
 * hat es sofort, wenn Eltern was machen"). A request the server marks
 * `guardian_path` — said only to a founder who IS the requester's guardian, and
 * only when the request came over the guardian path (his consent, or since
 * 3329au his own invite code) — from one of MY linked children is approved
 * without a tap: the guardian already said yes, asking him again as founder was
 * the second confirmation Aras rejected. Run when the request's wake-up frame
 * arrives and when the inbox connects (a request that came while the founder
 * was offline).
 */
import type { UserIdentity } from "@/app/auth/identity";
import { getSigningKey } from "@/app/auth/identity";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { houseRoles, houseRolesAct, houseText } from "@/app/lib/core/house-core";
import { fetchJoinRequests, joinRequestRole, respondJoinRequest, type JoinRequest } from "@/app/lib/spaces-api";
import { learnPeerBundleOffer } from "@/app/lib/space-bundle-exchange";
import { SpaceVersionStore } from "@/app/lib/gossip";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import { sendAdmissionToRoster, sendSpaceSyncTo } from "@/app/lib/space-sync-send";
import { redistributeFolderKeysToMember } from "@/app/lib/space-cloud-folder-key-sync";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { isMyChild } from "@/app/lib/guardian-children";
import { ownShareableNameAs } from "@/app/lib/app-helpers";
import { ownNameTo } from "@/app/lib/own-name-gate";

/** 4012b: what the core asks for „any device of the founder" (3510ab). */
const OWN_RULES = { siblings: () => loadOwnLinkedDeviceIds() };


/**
 * Am I the founder of this house in my own store? (1301e: the only source a
 * stranger cannot write.) 3510ab: any device of the founder — the second phone
 * answers a request asked of the first (`isFounderDevice`).
 */
export function isOwnHouseAsFounder(spaceId: unknown, myId: string | undefined): boolean {
  // 4012b: read in the core from the house store (`core/src/cards/house/join_approve.rs`);
  // this account's other devices are asked here.
  return houseRoles<boolean>("isOwnHouseAsFounder", { spaceId: houseText(spaceId), myId: houseText(myId) }, OWN_RULES);
}

/**
 * 4012b: what the founder's answer carries of the house — its name, template
 * and description as this device's store holds them (none = `""`,
 * `community`, `""`).
 */
export function joinAnswerHouse(spaceId: unknown): { space_name: string; space_template: string; space_description: string } {
  return houseRoles("joinAnswerHouse", { spaceId: houseText(spaceId) });
}

/**
 * Approve one join request. `false` = the server did not take the approval
 * (unknown, expired, foreign, banned) — nobody was put on the roster.
 * `frameBundle` is the bundle the wake-up frame carried, used only when the
 * server row has none.
 */
export async function approveJoinRequestFromStore(identity: UserIdentity, row: JoinRequest, frameBundle?: unknown): Promise<boolean> {
  const reqSpaceId = row.space_id;
  const reqUserId = row.user_id;
  // Read only for the sealed names; the store is read AGAIN after the awaits
  // below — a snapshot taken here and written back later reverted every space
  // change made in between.
  const house = joinAnswerHouse(reqSpaceId);
  // 185e: owner proof — signed through respondJoinRequest. The answer decides:
  // only a request the server registered as approved puts anyone on the roster
  // or gets the house state and folder keys.
  const approved = await respondJoinRequest({
    user_id: reqUserId, space_id: reqSpaceId,
    gruender_id: identity.deviceId, action: "approve",
    space_name: house.space_name, space_template: house.space_template,
    space_description: house.space_description,
    // 3005ai: sealed for the applicant, a stranger until now — the send cascade
    // (a profile's nickname, never the raw blob name) behind the rule.
    gruender_name: ownNameTo(ownShareableNameAs(identity.deviceId), [reqUserId], identity.deviceId),
  }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
  if (!approved) return false;
  // 1291: the requester's pre-key bundle, checked against the id being taken
  // in here — BEFORE the sync below, which would otherwise stop at `no_session`.
  const bundle = row.user_bundle ?? frameBundle;
  const joinBundleOk = (await learnPeerBundleOffer(reqUserId, bundle)).ok;
  const done = applyApprovedJoin(row, bundle, joinBundleOk, identity.deviceId);
  if (done.kind === "member") {
    void sendSpaceSyncTo(reqUserId, done.space);
    return true;
  }
  if (done.kind === "none") return true;
  const sp = done.space;
  const approverRole = done.approverRole;
  // Version bump like the members tab's approve (the roster changed).
  SpaceVersionStore.increment(sp.id, identity.deviceId, approverRole);
  notifySpacesChanged();
  // 185c: the full house state to the new member, 418n: the folder keys.
  void sendSpaceSyncTo(reqUserId, sp);
  // 5949: and the new roster to every other member.
  sendAdmissionToRoster(sp, identity.deviceId, reqUserId);
  redistributeFolderKeysToMember({
    spaceId: reqSpaceId,
    newMemberDeviceId: reqUserId,
    founderDeviceId: identity.deviceId,
  }).catch(() => {});
  return true;
}

/**
 * 4012b: the one synchronous read-modify-write after the server took the
 * approval — read fresh after the awaits. An existing member (a second run, a
 * repeated request) is not added again (`member`: only the house state goes
 * out again); a house no longer here writes nothing (`none`); else the
 * requester joins the roster once with his real name only (1101a), the role
 * his invite gave (3382af), his AL-ID and his checked bundle, his tombstone
 * goes, and the store is written (`added`, with the approver's role for the
 * version bump).
 */
export function applyApprovedJoin(row: JoinRequest, bundle: unknown, bundleOk: boolean, myId: string):
  | { kind: "none" }
  | { kind: "member"; space: any }
  | { kind: "added"; space: any; approverRole: string } {
  return houseRolesAct("applyApprovedJoin", { row: houseText(row), bundle: houseText(bundle), bundleOk: houseText(bundleOk), myId: houseText(myId) });
}

/**
 * 3329az: may this request be approved without a tap? Pending, marked
 * `guardian_path` by the server (it says so only to the requester's own
 * guardian), the requester one of MY linked children, and the house mine as
 * founder in my own store.
 */
export function mayAutoApproveOwnChild(row: JoinRequest, myId: string | undefined): boolean {
  // Each question only when the ones before it said yes — the core asks in that order.
  return houseRoles<boolean>("mayAutoApproveOwnChild", { row: houseText(row), myId: houseText(myId) }, {
    ...OWN_RULES,
    myChild: (id: string) => isMyChild(id),
  });
}

let sweeping = false;

/**
 * 3329az: approve every pending request of my own children that came over the
 * guardian path — run when the inbox connects. Returns the requesters taken in.
 */
export async function approveOwnChildrenJoinRequests(identity: UserIdentity): Promise<string[]> {
  if (sweeping) return [];
  sweeping = true;
  try {
    const rows = await fetchJoinRequests(identity.deviceId, getSigningKey(identity), identity.publicKeyJwk, getOpeningKey(identity) ?? undefined);
    const taken: string[] = [];
    for (const row of rows ?? []) {
      if (!mayAutoApproveOwnChild(row, identity.deviceId)) continue;
      if (await approveJoinRequestFromStore(identity, row)) taken.push(row.user_id);
    }
    return taken;
  } catch {
    return [];
  } finally {
    sweeping = false;
  }
}
