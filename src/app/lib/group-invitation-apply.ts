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

import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import {
  retireHeldGroupInvitation,
  groupAdmission,
  holdGroupInvitation,
  isGroupInvitationDismissed,
  loadHeldGroupInvitations,
  mayJoinGroup,
  undismissGroupInvitation,
  type HeldGroupInvitation,
} from "@/app/lib/group-guardian-admission";
import { evaluateGroupFounderBinding } from "@/app/lib/group-founder-binding";
import {
  loadGroupMembers,
  loadGroupMeta,
  saveGroupMeta,
  upsertGroupMirror,
} from "@/app/lib/menschen-group-members";
import { groupRemovedByMe, readmitGroup } from "@/app/lib/group-removal";
import { loadPersistedChats, savePersistedChat } from "@/app/lib/chats";
import { requestGroupJoinApproval } from "@/app/lib/parent-inbox";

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
  });
  holdGroupInvitation({ ...inv, guardianAsked: asked });
}

export interface AppliedGroupInvitation {
  name: string;
  avatar: string;
  /** The chat card did not exist before — the caller shows „added to the group". */
  chatWasNew: boolean;
}

/**
 * Write a held invitation into the group stores. `null` = nothing written: the
 * founder proof no longer holds, or I removed this group myself and what is held
 * is only a group message, not an invitation (1599).
 */
export async function applyHeldGroupInvitation(
  inv: HeldGroupInvitation,
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation | null> {
  if (groupRemovedByMe(inv.groupId) && !inv.fromInvitation) return null;
  const verdict = await evaluateGroupFounderBinding({
    groupId: inv.groupId,
    members: inv.members,
    proof: inv.founderProof,
    localProofAt: loadGroupMeta(inv.groupId)?.founderProofAt ?? 0,
  });
  if (verdict.kind === "reject") return null;
  if (inv.fromInvitation) readmitGroup(inv.groupId);
  if (!loadGroupMeta(inv.groupId)) {
    saveGroupMeta({
      id: inv.groupId,
      name: inv.name,
      avatar: inv.avatar,
      createdAt: new Date().toISOString(),
    });
  }
  if (loadGroupMembers(inv.groupId).length === 0) {
    upsertGroupMirror({ groupId: inv.groupId, members: inv.members, verdict, me });
  }
  const meta = loadGroupMeta(inv.groupId);
  const name = meta?.name ?? inv.name;
  const avatar = meta?.avatar ?? inv.avatar ?? "";
  const chatWasNew = !loadPersistedChats().find((c) => c.id === inv.groupId);
  savePersistedChat({
    id: inv.groupId,
    name,
    avatarUrl: avatar,
    isGroup: true,
    lastMessage: "",
    roomId: inv.groupId,
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    sortKey: Date.now(),
    unreadCount: 0,
  });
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
export async function drainHeldGroupInvitations(
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation[]> {
  const applied: AppliedGroupInvitation[] = [];
  for (const inv of loadHeldGroupInvitations()) {
    if (!mayJoinGroup(inv.groupId)) {
      if (groupAdmission() === "guardian" && !inv.guardianAsked) {
        parkGroupInvitation(inv, {
          me: me.deviceId,
          inviterName: inv.members.find((m) => m.deviceId === inv.senderDeviceId)?.displayName ?? NO_NAME,
        });
      }
      continue;
    }
    const result = await applyHeldGroupInvitation(inv, me);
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
