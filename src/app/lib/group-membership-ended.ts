/**
 * „Du bist nicht mehr Mitglied in dieser Gruppe" — the state behind card
 * `0 App Module.md` 0.1.78.
 *
 * WHAT THE STATE IS. Somebody with the right to do so took me out of a group.
 * The group stays on my devices — in the list, openable, readable — and
 * everything that would leave the device is gone. Without this the person
 * wrote into a group that looked intact, the device sent, the remaining
 * members refused a sender who is not a member, and nothing ever said why
 * (**P14**).
 *
 * TWO FACTS, BOTH NEEDED. The state holds while
 *   1. the group carries the mark `membershipEndedAt` (set where an authorised
 *      `member_removed` naming me arrives, `use-p2p-handlers.ts`), and
 *   2. I do not stand in its member list.
 * Missing from the list alone is not enough: an old-kind group whose entry for
 * me names a device that left my account looks the same, and there nobody
 * removed anybody (`group-ownership.ts`, `device-gone`). The mark alone is not
 * enough either: being taken back in puts me into the list before anything
 * else, and from that moment the state is over.
 *
 * WHERE IT LIVES. On the group meta, so it travels to my other devices with
 * the group (pot `group`) — the `member_removed` reaches only one of them
 * (`buildGroupRecipients` picks one device per person). No second store next
 * to it: two stores for one fact drift apart (**A22**).
 *
 * HOW IT ENDS. Being taken back in (`member_added` for me, or a fresh
 * invitation) puts me into the list; {@link initGroupMembershipEndedWatch}
 * then drops the mark, so a later `device-gone` is never read as a removal.
 */
import { loadIdentity } from "@/app/auth/identity";
import { kreisDeviceId } from "@/app/lib/identities/kreis-identity";
import {
  loadGroupMembers,
  loadGroupMeta,
  removeGroupMember,
  setGroupMembershipEnded,
  subscribeGroupMembersChanged,
} from "@/app/lib/menschen-group-members";
import { isSenderProvenByActorProof } from "@/app/lib/task-invitations";
import { clearGroupAdmission } from "@/app/lib/group-guardian-admission";
import { houseRoles, houseText } from "@/app/lib/core/house-core";

// 4011h: whose entry, whether my membership ended, whether the mark settles
// and the order of being taken out are the core's
// (`core/src/cards/house/group_end.rs`); the actor-proof rule (`proven`), the
// group store, the identity and the watch stay here.
const T = houseText;
const RULES = { proven: (entry: string, me: string) => isSenderProvenByActorProof(entry, me) };

/** The facts the core reads: the identity the group knows, its meta and members. */
function facts(groupId: string, myDeviceId?: string): Record<string, string | undefined> {
  // 3301 (H5c): by default the identity the group knows (a profile's group: the profile).
  const me = myDeviceId ?? kreisDeviceId(groupId) ?? loadIdentity()?.deviceId;
  return { groupId: T(groupId), myDeviceId: T(me), meta: T(loadGroupMeta(groupId)), members: T(loadGroupMembers(groupId)) };
}

/**
 * Does this member entry stand for me? Exact, or one of my own account's
 * devices — the same strict reading `group-ownership.ts` uses for „am I in
 * this list" (no person index, nothing a peer can set from outside).
 */
export function isMyGroupEntry(entryDeviceId: string, myDeviceId: string): boolean {
  return houseRoles<boolean>("isMyGroupEntry", { entryDeviceId: T(entryDeviceId), myDeviceId: T(myDeviceId) }, RULES);
}

/** Am I no longer a member of this group? `myDeviceId` defaults to this device. */
export function groupMembershipEnded(groupId: string, myDeviceId?: string): boolean {
  if (!groupId) return false;
  return houseRoles<boolean>("groupMembershipEnded", facts(groupId, myDeviceId), RULES);
}

/** Note that I was taken out of this group. Call BEFORE removing my entry. */
export function noteGroupMembershipEnded(groupId: string): void {
  setGroupMembershipEnded(groupId, true);
}

/** Groups whose end is being written right now — the watch keeps out (2786e). */
const ending = new Set<string>();

/**
 * I was taken out: the mark goes on, then my entry goes — as ONE step.
 *
 * Why one step (2786e): setting the mark saves the meta, the save fires the
 * change event, and the browser runs its listeners synchronously. The watch
 * below would then see me still in the list and drop the mark again before my
 * entry is gone — the state would never stand. While the step runs, the watch
 * leaves this group alone; afterwards I am missing from the list and the mark
 * stays.
 */
export function endMyGroupMembership(groupId: string, entryDeviceId: string): void {
  ending.add(groupId);
  try {
    // The mark, my entry, and (2950e) the guardian's yes: being taken back in
    // is a new join, and below 12 that is the guardian's question again.
    const steps = houseRoles<string[]>("groupTeardownPlan", { groupId: T(groupId), way: T("end") });
    for (const step of steps) {
      if (step === "noteEnded") noteGroupMembershipEnded(groupId);
      else if (step === "removeEntry") removeGroupMember(groupId, entryDeviceId);
      else if (step === "clearAdmission") clearGroupAdmission(groupId);
    }
  } finally {
    ending.delete(groupId);
  }
}

/**
 * The mark stays only while I am missing from the list. Returns true when it
 * was dropped here, i.e. I was taken back in.
 */
export function settleGroupMembershipEnded(groupId: string, myDeviceId?: string): boolean {
  if (!groupId) return false;
  if (!houseRoles<boolean>("settleGroupMembershipEnded", facts(groupId, myDeviceId), RULES)) return false;
  return setGroupMembershipEnded(groupId, false);
}

let watching = false;

/**
 * Drop the mark wherever I stand in the list again — whichever way I got
 * there (an event on this device, or the state of another of my devices).
 * App start, next to `initGroupSync()`.
 */
export function initGroupMembershipEndedWatch(): void {
  if (watching) return;
  watching = true;
  subscribeGroupMembersChanged((groupId) => {
    if (groupId && !ending.has(groupId)) settleGroupMembershipEnded(groupId);
  });
}

/**
 * The one sentence, the same at every place (0.1.78). Built from two keys so
 * that the locked „Erneut senden" can carry its first half VERBATIM — two
 * wordings for one fact drift apart at the first change (**A22**).
 */
export function membershipEndedSentence(t: (key: string) => string): string {
  return `${t("kreis.membershipEnded")} ${t("kreis.membershipEndedWayBack")}`;
}
