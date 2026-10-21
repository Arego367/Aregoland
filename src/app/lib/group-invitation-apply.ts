/**
 * The receiving side of a group invitation that may not be taken in yet (1730).
 *
 * Two moments, both on the invited person's own device:
 *
 *  1. **Parking** ({@link parkGroupInvitation}) — an invitation or the first
 *     group message passed every check of its path and stopped only at the
 *     level. It is held here, and whoever may decide about it is asked.
 *  2. **Applying** ({@link applyHeldGroupInvitation}) — after the guardian's
 *     signed yes (`handleChildGroupJoinApproved`), or once the person decides
 *     itself ({@link drainHeldGroupInvitations}). It writes what the invitation
 *     path in `use-p2p-handlers.ts` writes: meta, member mirror, chat card.
 *
 * **Parking happens for every verdict that is not `self`, and asking only for
 * the one where somebody can answer** (1950). Before that, a `none` verdict
 * ended the invitation right there: nothing held, nobody asked, no trace on
 * either side — the invited person saw nothing and the guardian was shown
 * nothing (**P16**). Nothing about the verdict itself changed: `none` still
 * takes nobody into a group, {@link drainHeldGroupInvitations} still asks
 * `mayJoinGroup` before it writes anything. What changed is that the invitation
 * now stands somewhere and says whose move it is (**P14**, **P17**) instead of
 * vanishing.
 *
 * What is not believed at apply time: the founder verdict. The proof travels
 * with the held invitation and is checked again against the anchor in the group
 * identifier (`evaluateGroupFounderBinding`).
 */

import { acceptGroupAvatar } from "./group-avatar";
import { clockStamp } from "@/app/lib/clock-format";
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import {
  retireHeldGroupInvitation,
  groupAdmission,
  markGroupAdmittedByGuardian,
  heldGroupInvitation,
  heldInvitationRosterDigest,
  holdGroupInvitation,
  isGroupInvitationDismissed,
  loadHeldGroupInvitations,
  mayJoinGroup,
  clearGroupAdmission,
  undismissGroupInvitation,
  type HeldGroupInvitation,
} from "@/app/lib/group-guardian-admission";
import { evaluateGroupFounderBinding } from "@/app/lib/group-founder-binding";
import {
  addGroupMember,
  groupArrival,
  loadGroupMembers,
  loadGroupMeta,
  saveGroupMeta,
  upsertGroupMirror,
} from "@/app/lib/menschen-group-members";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { isUnknownSender } from "@/app/lib/menschen-unknown";
import { localWriteRejections } from "@/app/lib/local-store";
import { isSenderAccountProven, isSenderProvenByActorProof } from "@/app/lib/task-invitations";
import { groupRemovedByMe, readmitGroup } from "@/app/lib/group-removal";
import { loadPersistedChats, savePersistedChat } from "@/app/lib/chats";
import { requestGroupJoinApproval } from "@/app/lib/parent-inbox";
import { isSenderMyGuardian } from "@/app/lib/share-consent";
import { applyGroupAreasFromWire } from "@/app/lib/group-area-gate";

/**
 * 3329ar — THE GUARDIAN'S OWN INVITATION IS HIS YES (Aras: „wenn ich als
 * Elternteil das mache, wieso muss ich es nochmal zustimmen? Das sollte sofort
 * klappen … das Kind hat es sofort, wenn Eltern was machen").
 *
 * May this device take the group in now? Yes when it may anyway
 * (`mayJoinGroup`), and also when the invitation comes from one of its own
 * guardians: then the question „does my guardian agree?" is answered by the
 * invitation itself, and asking him again was the double confirmation Aras
 * found unbearable. The yes is stored like a signed one
 * (`markGroupAdmittedByGuardian`, it travels to the child's other devices) so
 * every later way — group message, device sync, a second invitation — finds it.
 *
 * WHO COUNTS as the guardian: `isSenderMyGuardian` — an anchored guardian whose
 * account the sender is PROVEN to belong to (the transport peer, or for a held
 * invitation the sender that was bound to the transport when it was parked),
 * any of his devices, any of the child's guardians. The same bar as the
 * guardian's shares that go in without asking (4.105). Only for the `guardian`
 * verdict: a child without a confirmed guardian (`none`) is not let in by
 * anybody's invitation, and from 12 the child decides itself anyway.
 */
export function admitIfInvitedByGuardian(groupId: string, senderDeviceId: string, transportPeer: string | null): boolean {
  if (mayJoinGroup(groupId)) return true;
  if (groupAdmission() !== "guardian" || !senderDeviceId) return false;
  if (!isSenderMyGuardian(senderDeviceId, transportPeer)) return false;
  return markGroupAdmittedByGuardian(groupId);
}

/**
 * 3005x: the group-MESSAGE side of 3329ar. A message is not an invitation —
 * the guardian writing in a group says nothing about who else is let in. Before
 * this, ANY message of the guardian admitted the group: X owns a group where the
 * guardian is an ordinary member, X adds the child (held, guardian asked), the
 * guardian writes anything there, and the child's device took that as his yes
 * for X's invitation. So the guardian's message counts only when he is the one
 * who invited: the inviter of the held invitation (`senderDeviceId`, bound to
 * the transport when parked), or — nothing held yet — the owner of the roster
 * the message brings. Matched by account (`isSenderAccountProven`, his second
 * device counts) against the transport peer, never the claimed sender.
 */
export function admitIfGroupMessageFromInvitingGuardian(
  groupId: string,
  senderDeviceId: string,
  transportPeer: string | null,
  broughtMembers: ReadonlyArray<{ deviceId?: unknown; role?: unknown }> | undefined,
): boolean {
  if (mayJoinGroup(groupId)) return true;
  const held = heldGroupInvitation(groupId);
  const owner = Array.isArray(broughtMembers)
    ? broughtMembers.find((m) => m?.role === "owner" && typeof m.deviceId === "string")
    : undefined;
  const inviter = held ? held.senderDeviceId : (owner?.deviceId as string | undefined);
  if (!inviter || !transportPeer || !isSenderAccountProven(inviter, transportPeer)) return false;
  return admitIfInvitedByGuardian(groupId, senderDeviceId, transportPeer);
}

/**
 * Hold the invitation, and ask the guardians if there are any who may answer.
 * A second invitation to the same group replaces the held one and asks again
 * (the relay outbox keeps one request per group).
 *
 * **On `none` it is held and nobody is asked** — deliberately, and it is not
 * the same as throwing it away. There is nobody who could say yes today: an
 * account without a guardian, one whose anchored guardian is not confirmed
 * (1346), or one that went through neither door (441i). All three become
 * answerable later — a guardian is linked or confirmed, the person goes through
 * a door, the account reaches 12 — and {@link drainHeldGroupInvitations} picks
 * the invitation up again at exactly that moment. Until then it stands in the
 * Kreis and says whose move it is (**P14**).
 *
 * **And it stands until the person clears it away** (1950o). Whoever did that
 * gets no row back from somebody merely TALKING in the group — a removal that
 * does not hold is not a removal (**P16**). A real new invitation does bring it
 * back and lifts the dismissal, otherwise the clearing away would have turned
 * into a permanent block that nobody chose and nobody can see. That is exactly
 * the line 1599 drew for a group I removed myself, and it is read off the same
 * field (`fromInvitation`) — the one place where both cases meet (**A13**).
 */
export function parkGroupInvitation(
  inv: HeldGroupInvitation,
  opts: { me: string; inviterName: ShareableName },
): void {
  if (inv.fromInvitation) undismissGroupInvitation(inv.groupId);
  else if (isGroupInvitationDismissed(inv.groupId)) return;
  const asks = groupAdmission() === "guardian";
  // Asked BEFORE the holding, and asked even when holding fails (full storage):
  // the guardian's yes then lets the next invitation or group message through
  // (`isGroupAdmittedByGuardian`). Not asking would leave the child outside
  // without anybody knowing.
  //
  // **And `guardianAsked` now records the FACT, not the intention** (2025).
  // It used to be written from `asks` — from the verdict that a guardian OUGHT
  // to be asked — and the sending below could fail afterwards without anybody
  // noticing: a queue the storage refused, an envelope the request did not fit
  // into. The mark was set, so {@link drainHeldGroupInvitations} left the
  // invitation alone from then on, and it waited for a question nobody had
  // asked. That is exactly the shape of Support #128: the child says „waiting
  // for the guardian", the guardian is never asked, and neither of them can see
  // it (**P16**, **P14**). Written from the answer, an invitation that did not
  // get out is picked up again at the next start — and until then the Kreis
  // says so rather than claiming somebody is deciding.
  const asked = asks && requestGroupJoinApproval({
    groupId: inv.groupId,
    groupName: inv.name,
    inviterId: inv.senderDeviceId,
    inviterName: opts.inviterName,
    members: inv.members.filter((m) => m.deviceId !== opts.me),
    // 2950e: the guardian's yes is bound to exactly this roster (card 11.34).
    rosterDigest: heldInvitationRosterDigest(inv, opts.me),
  });
  holdGroupInvitation({ ...inv, guardianAsked: asked });
}

/**
 * 2950x: a guardian yes came that does not cover the held roster — it names no
 * roster (signed by an app before 2950, or in flight across the update) or
 * another one (a request from before 2950 with more members than the guardian
 * was shown). Dropping it alone would leave the child waiting for good: the
 * guardian's card is answered and gone, and `guardianAsked` keeps the next
 * drain from asking. So the guardian is asked again, about exactly the roster
 * held here — once per roster. `true` = a new question went out.
 */
export function reaskGuardianForHeldInvitation(groupId: string, me: string): boolean {
  const held = heldGroupInvitation(groupId);
  if (!held || groupAdmission() !== "guardian") return false;
  const rosterDigest = heldInvitationRosterDigest(held, me);
  if (held.reaskedFor === rosterDigest) return false;
  const asked = requestGroupJoinApproval({
    groupId: held.groupId,
    groupName: held.name,
    inviterId: held.senderDeviceId,
    inviterName: held.members.find((m) => m.deviceId === held.senderDeviceId)?.displayName ?? NO_NAME,
    members: held.members.filter((m) => m.deviceId !== me),
    rosterDigest,
  });
  if (!asked) return false;
  holdGroupInvitation({ ...held, guardianAsked: true, reaskedFor: rosterDigest });
  return true;
}

export interface AppliedGroupInvitation {
  name: string;
  avatar: string;
  /** The chat card did not exist before — the caller shows „added to the group". */
  chatWasNew: boolean;
}

/**
 * 2950e: the storage did not take what the invitation writes. Not „no group":
 * the held invitation stays and the next attempt (the next drain, or the
 * guardian's outbox delivering his yes again) writes it then. Before, this
 * case answered success and the invitation was used up over a group that
 * was not there.
 */
export const INVITATION_NOT_STORED = "not_stored" as const;

/**
 * Write a held invitation into the group stores. `null` = nothing written: the
 * founder proof no longer holds, or I removed this group myself and what is held
 * is only a group message, not an invitation (1599).
 */
export async function applyHeldGroupInvitation(
  inv: HeldGroupInvitation,
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation | null | typeof INVITATION_NOT_STORED> {
  if (groupRemovedByMe(inv.groupId) && !inv.fromInvitation) return null;
  const verdict = await evaluateGroupFounderBinding({
    groupId: inv.groupId,
    members: inv.members,
    proof: inv.founderProof,
    localProofAt: loadGroupMeta(inv.groupId)?.founderProofAt ?? 0,
    knownHandover: loadGroupMeta(inv.groupId)?.founderProof?.owner_handover,
  });
  if (verdict.kind === "reject") return null;
  const rejectionsBefore = localWriteRejections();
  // 2950e: taken out of this group before (0.1.78) — the group still stands
  // here, but I am not in its list. Only an invitation brings me back, and the
  // list it carries passed the same checks as the re-add healing on the
  // receiving path; nobody gets a role from it.
  const rejoin = inv.fromInvitation && groupMembershipEnded(inv.groupId, me.deviceId);
  if (inv.fromInvitation) readmitGroup(inv.groupId);
  if (!loadGroupMeta(inv.groupId)) {
    saveGroupMeta({
      id: inv.groupId,
      name: inv.name,
      // 2950s: only a small inline picture is kept — never a URL (group-avatar.ts).
      avatar: acceptGroupAvatar(inv.avatar) || undefined,
      createdAt: new Date().toISOString(),
      // 3509s: who brought the group here, and whether a contact did — asked
      // now, when it comes into being here, not when it was parked.
      arrival: groupArrival(inv.senderDeviceId, !isUnknownSender(inv.senderDeviceId, me.deviceId)),
    });
  }
  if (loadGroupMembers(inv.groupId).length === 0) {
    upsertGroupMirror({
      groupId: inv.groupId, members: inv.members, verdict, me,
      // 2950e: old kind — only the inviter's own owner claim counts.
      isSenderEntry: (id) => id === inv.senderDeviceId || isSenderProvenByActorProof(id, inv.senderDeviceId),
    });
  } else if (rejoin) {
    for (const m of inv.members) {
      addGroupMember(inv.groupId, { deviceId: m.deviceId, displayName: m.displayName ?? NO_NAME, avatar: m.avatar, role: "member" });
    }
  }
  const meta = loadGroupMeta(inv.groupId);
  if (!meta || loadGroupMembers(inv.groupId).length === 0) return localWriteRejections() !== rejectionsBefore ? INVITATION_NOT_STORED : null;
  const name = meta?.name ?? inv.name;
  const avatar = meta?.avatar ?? acceptGroupAvatar(inv.avatar) ?? "";
  const chatWasNew = !loadPersistedChats().find((c) => c.id === inv.groupId);
  const cardStored = savePersistedChat({
    id: inv.groupId,
    name,
    avatarUrl: avatar,
    isGroup: true,
    lastMessage: "",
    roomId: inv.groupId,
    time: clockStamp(),
    sortKey: Date.now(),
    unreadCount: 0,
  });
  if (!cardStored || localWriteRejections() !== rejectionsBefore) return INVITATION_NOT_STORED;
  // 3382ap: the areas the owner had switched on when he invited — after the
  // mirror stands (the owner check needs a list to ask) and after the store
  // check above: an areas state the store refuses is healed by the next group
  // packet, it must not hold the group itself back.
  applyGroupAreasFromWire(inv.groupId, inv.areas, inv.senderDeviceId);
  return { name, avatar, chatWasNew };
}

/**
 * Pick every held invitation up again — asked when the level changes and once
 * per start. Two things happen here, and which one depends on what this device
 * may do NOW, not on what it could do when the invitation arrived:
 *
 *  - `mayJoinGroup` says yes (the person reached 12, went through a door, or a
 *    guardian's yes arrived whose apply did not finish) → the invitation is
 *    applied and used up.
 *  - it says no, but there is a guardian who may answer and he was never asked
 *    → he is asked now. That is the case a `none` verdict left behind: the
 *    invitation arrived while nobody could decide, and a guardian was linked or
 *    confirmed afterwards. Without this line it would wait for a question
 *    nobody ever asks (**P16**).
 *
 * An invitation that is still answerable by nobody stays where it is, visible
 * in the Kreis.
 */
// 2950e: one drain at a time. Start, the level event and the profile event can
// fire within the same second; two runs applied the same invitation twice
// (two toasts, two writes) and the slower one retired what the other had just
// re-held. A call during a run asks for exactly one more run after it.
let drainRun: Promise<AppliedGroupInvitation[]> | null = null;
let drainAgain = false;

export function drainHeldGroupInvitations(
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation[]> {
  if (drainRun) { drainAgain = true; return drainRun.then(() => []); }
  drainRun = (async () => {
    const all: AppliedGroupInvitation[] = [];
    try {
      do { drainAgain = false; all.push(...await drainOnce(me)); } while (drainAgain);
    } finally {
      drainRun = null;
    }
    return all;
  })();
  return drainRun;
}

async function drainOnce(
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation[]> {
  const applied: AppliedGroupInvitation[] = [];
  for (const inv of loadHeldGroupInvitations()) {
    // 3329ar: a held invitation from my own guardian (one parked before this
    // rule) is his yes as well — it goes in now instead of waiting for a
    // second confirmation. The sender was bound to the transport when parked.
    // 3347q: was the yes already here, or does THIS run store it?
    const admittedBefore = mayJoinGroup(inv.groupId);
    if (!admitIfInvitedByGuardian(inv.groupId, inv.senderDeviceId, inv.senderDeviceId)) {
      if (groupAdmission() === "guardian" && !inv.guardianAsked) {
        parkGroupInvitation(inv, {
          me: me.deviceId,
          inviterName: inv.members.find((m) => m.deviceId === inv.senderDeviceId)?.displayName ?? NO_NAME,
        });
      }
      continue;
    }
    const result = await applyHeldGroupInvitation(inv, me);
    // 3347q: the yes was stored (and sent to my other devices) before the
    // invitation's proof was checked again. If the proof no longer holds, no
    // group comes of it — and the yes must not stay behind, or a later
    // invitation to the same group from anybody would find the door open.
    if (result === null && !admittedBefore) clearGroupAdmission(inv.groupId);
    // 2950e: not written — it stays held, the next drain tries again.
    if (result === INVITATION_NOT_STORED) continue;
    // Dropped either way: applied, or its proof no longer holds — the same
    // bytes would fail the same way next time. Through the funnel (1705s), and
    // the difference between the two cases is exactly what it reads off
    // `result`: a proof that no longer holds produces no group, so the row
    // about the announcement has nothing left to point at.
    // 2170/2198 (card 0.1.87): TRIED, so a `null` leaves the row that says
    // it went through and no group came of it. The opener is read off whether
    // a guardian's yes is held here, never off this road.
    if (!retireHeldGroupInvitation(inv.groupId, result, { attempted: true })) continue;
    // Und der Weggeräumt-Vermerk mit: die Einladung ist durch, es gibt nichts
    // mehr fernzuhalten. Stünde er weiter da, hielte er nur noch Platz.
    undismissGroupInvitation(inv.groupId);
    if (result) applied.push(result);
  }
  return applied;
}
