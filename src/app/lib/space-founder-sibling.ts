/**
 * 3278e — THE FOUNDER'S SECOND DEVICE IS NOT A SECOND FOUNDER, NOR A MEMBER.
 *
 * Since 3510ab any device of the founder runs the house: the second phone
 * issues invite codes and answers join requests while the first is off. An
 * invite code names the device that issued it, so the joiner asks that device
 * and its copy of the house pins the founder to it (1157/863: the founder is
 * the device this device asked, never the `founderId` a body names). With the
 * second phone as issuer, the joiner's copy named it founder and kept an entry
 * for it, which later syncs demoted to „Gast" — Prüf-A stood twice, and the
 * roster carried that entry on to every member, the founder's first phone too
 * (tester, 3278e).
 *
 * The house's founder device says which devices are its own: its member entry
 * carries the account-signed device list (`memberDevices`, 1221k). When the
 * device this copy pinned stands in that list, it IS the founder's — the copy
 * moves its founder to the founder device ({@link founderBehindPinnedSibling}),
 * and no member entry stands for a device of the founder's list
 * ({@link dropFounderSiblingEntries}). Nobody can claim this for a device of
 * another account: the list is signed with the founder's account key and each
 * device in it proves itself (`verifyMemberDevices`).
 */
import type { SpaceMemberDevices } from "@/app/lib/spaces-domain";
import { verifyMemberDevices } from "@/app/lib/space-member-devices";

interface MemberLike {
  deviceId: string;
  memberDevices?: SpaceMemberDevices;
}

/**
 * The founder device behind the device this copy pinned as founder — when the
 * incoming `founderId` differs from the pin and its verified device list names
 * the pinned device. `null` otherwise (nothing to move).
 */
export async function founderBehindPinnedSibling(input: {
  spaceId: string;
  pinnedFounderId: string | undefined;
  incomingFounderId: unknown;
  incomingMembers: unknown;
  now?: number;
}): Promise<string | null> {
  const pinned = input.pinnedFounderId;
  const founder = input.incomingFounderId;
  if (!pinned || typeof founder !== "string" || !founder || founder === pinned) return null;
  if (!Array.isArray(input.incomingMembers)) return null;
  const entry = (input.incomingMembers as MemberLike[]).find((m) => m?.deviceId === founder);
  const proof = entry?.memberDevices;
  if (!proof || !Array.isArray(proof.devices) || !proof.devices.some((d) => d?.deviceId === pinned)) return null;
  return (await verifyMemberDevices(input.spaceId, founder, proof, input.now)) ? founder : null;
}

/**
 * Drops the member entries that stand for a device of the founder's own list.
 * `members` must carry verified device lists only (after `applyMemberDevices`).
 */
export function dropFounderSiblingEntries<T extends MemberLike>(members: T[], founderId: string | undefined): T[] {
  if (!founderId) return members;
  const siblings = new Set(
    (members.find((m) => m.deviceId === founderId)?.memberDevices?.devices ?? [])
      .map((d) => d?.deviceId)
      .filter((id): id is string => !!id && id !== founderId),
  );
  return siblings.size ? members.filter((m) => !siblings.has(m.deviceId)) : members;
}
