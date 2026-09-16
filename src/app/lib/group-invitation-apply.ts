/**
 * The child side of a group invitation that waits for the guardian (1730).
 *
 * Two moments, both on the child's own device:
 *
 *  1. **Asking** ({@link askGuardianAboutGroup}) — an invitation or the first
 *     group message passed every check of its path and stopped only at the
 *     level. It is held here and the guardians are asked.
 *  2. **Applying** ({@link applyHeldGroupInvitation}) — after the guardian's
 *     signed yes (`handleChildGroupJoinApproved`), or once the child decides
 *     itself ({@link drainHeldGroupInvitations}). It writes what the invitation
 *     path in `use-p2p-handlers.ts` writes: meta, member mirror, chat card.
 *
 * What is not believed at apply time: the founder verdict. The proof travels
 * with the held invitation and is checked again against the anchor in the group
 * identifier (`evaluateGroupFounderBinding`).
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import {
  dropHeldGroupInvitation,
  holdGroupInvitation,
  loadHeldGroupInvitations,
  mayJoinGroup,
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
 * Hold the invitation and ask the guardians. A second invitation to the same
 * group replaces the held one and asks again (the relay outbox keeps one
 * request per group).
 */
export function askGuardianAboutGroup(
  inv: HeldGroupInvitation,
  opts: { me: string; inviterName: ShareableName },
): void {
  holdGroupInvitation(inv);
  // Asked even when holding failed (full storage): the guardian's yes then
  // lets the next invitation or group message through
  // (`isGroupAdmittedByGuardian`). Not asking would leave the child outside
  // without anybody knowing.
  requestGroupJoinApproval({
    groupId: inv.groupId,
    groupName: inv.name,
    inviterId: inv.senderDeviceId,
    inviterName: opts.inviterName,
    members: inv.members.filter((m) => m.deviceId !== opts.me),
  });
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
 * Apply every held invitation this device may now take in itself — the child
 * reached 12, or a yes arrived whose apply did not finish. Asked when the level
 * changes and once per start; a held invitation that still needs the guardian
 * stays where it is.
 */
export async function drainHeldGroupInvitations(
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation[]> {
  const applied: AppliedGroupInvitation[] = [];
  for (const inv of loadHeldGroupInvitations()) {
    if (!mayJoinGroup(inv.groupId)) continue;
    const result = await applyHeldGroupInvitation(inv, me);
    // Dropped either way: applied, or its proof no longer holds — the same
    // bytes would fail the same way next time.
    dropHeldGroupInvitation(inv.groupId);
    if (result) applied.push(result);
  }
  return applied;
}
