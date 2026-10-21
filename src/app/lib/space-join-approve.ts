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
 * bumped, the full house state and the folder keys sent to him.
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
import { isFounderDevice } from "@/app/lib/founder-acting";
import { fetchJoinRequests, joinRequestRole, respondJoinRequest, type JoinRequest } from "@/app/lib/spaces-api";
import { learnPeerBundleOffer } from "@/app/lib/space-bundle-exchange";
import { clearRemovedMember, isSpaceMemberDevice, SPACES_KEY } from "@/app/lib/spaces-domain";
import { SpaceVersionStore } from "@/app/lib/gossip";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";
import { redistributeFolderKeysToMember } from "@/app/lib/space-cloud-folder-key-sync";
import { readLocal, writeLocal } from "@/app/lib/local-store";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { isMyChild } from "@/app/lib/guardian-children";
import { ownShareableNameAs } from "@/app/lib/app-helpers";
import { ownNameTo } from "@/app/lib/own-name-gate";


function readSpaces(): any[] {
  try {
    const all: unknown = JSON.parse(readLocal(SPACES_KEY) ?? "[]");
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

/**
 * Am I the founder of this house in my own store? (1301e: the only source a
 * stranger cannot write.) 3510ab: any device of the founder — the second phone
 * answers a request asked of the first (`isFounderDevice`).
 */
export function isOwnHouseAsFounder(spaceId: unknown, myId: string | undefined): boolean {
  if (typeof spaceId !== "string" || !spaceId || !myId) return false;
  return readSpaces().some((sp: any) => sp?.id === spaceId && isFounderDevice(sp, { deviceId: myId }));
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
  const spBefore = readSpaces().find((s: any) => s?.id === reqSpaceId);
  // 185e: owner proof — signed through respondJoinRequest. The answer decides:
  // only a request the server registered as approved puts anyone on the roster
  // or gets the house state and folder keys.
  const approved = await respondJoinRequest({
    user_id: reqUserId, space_id: reqSpaceId,
    gruender_id: identity.deviceId, action: "approve",
    space_name: spBefore?.name ?? "", space_template: spBefore?.template ?? "community",
    space_description: spBefore?.description ?? "",
    // 3005ai: sealed for the applicant, a stranger until now — the send cascade
    // (a profile's nickname, never the raw blob name) behind the rule.
    gruender_name: ownNameTo(ownShareableNameAs(identity.deviceId), [reqUserId], identity.deviceId),
  }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
  if (!approved) return false;
  // 1291: the requester's pre-key bundle, checked against the id being taken
  // in here — BEFORE the sync below, which would otherwise stop at `no_session`.
  const bundle = row.user_bundle ?? frameBundle;
  const joinBundleOk = (await learnPeerBundleOffer(reqUserId, bundle)).ok;
  // Fresh read after the awaits, then one synchronous read-modify-write.
  const spaces = readSpaces();
  const sp = spaces.find((s: any) => s?.id === reqSpaceId);
  // A second run or a repeated request must not add a second entry: an
  // existing member only gets the house state again.
  if (sp && isSpaceMemberDevice(sp.members, reqUserId)) {
    void sendSpaceSyncTo(reqUserId, sp);
    return true;
  }
  if (!sp) return true;
  const joinStamp = new Date().toISOString();
  const reqUserName = typeof row.user_name === "string" ? row.user_name : "";
  const reqAlId = typeof (row as any).al_id === "string" ? (row as any).al_id : "";
  // 1101a: only a REAL name goes into the roster (Support #89); the AL-ID has
  // its own field and comes from the request's sealed blob.
  sp.members = [...(sp.members ?? []), {
    // 3382af: an „Einladen als: Admin" code makes the joiner admin; else guest.
    deviceId: reqUserId, displayName: reqUserName, role: joinRequestRole(row), joinedAt: joinStamp, updatedAt: joinStamp,
    ...(reqAlId ? { alId: reqAlId, alIdAt: joinStamp } : {}),
    ...(joinBundleOk ? { signalBundle: bundle } : {}),
  }];
  sp.removedMembers = clearRemovedMember(sp.removedMembers, reqUserId);
  writeLocal(SPACES_KEY, JSON.stringify(spaces));
  // Version bump like the members tab's approve (the roster changed).
  const approverRole = (sp.members as any[]).find((m: any) => m.deviceId === identity.deviceId)?.role ?? "founder";
  SpaceVersionStore.increment(sp.id, identity.deviceId, approverRole);
  notifySpacesChanged();
  // 185c: the full house state to the new member, 418n: the folder keys.
  void sendSpaceSyncTo(reqUserId, sp);
  redistributeFolderKeysToMember({
    spaceId: reqSpaceId,
    newMemberDeviceId: reqUserId,
    founderDeviceId: identity.deviceId,
  }).catch(() => {});
  return true;
}

/**
 * 3329az: may this request be approved without a tap? Pending, marked
 * `guardian_path` by the server (it says so only to the requester's own
 * guardian), the requester one of MY linked children, and the house mine as
 * founder in my own store.
 */
export function mayAutoApproveOwnChild(row: JoinRequest, myId: string | undefined): boolean {
  return row.status === "pending"
    && row.guardian_path === true
    && isMyChild(row.user_id)
    && isOwnHouseAsFounder(row.space_id, myId);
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
