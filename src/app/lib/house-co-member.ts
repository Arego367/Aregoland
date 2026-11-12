/**
 * 4713e: is the device on the other end of a pair line a fellow member of a
 * Haus this identity is in?
 *
 * The P2P frame filter drops what a non-contact sends (strangers are off by
 * default since 2943bv). Members of one Haus are mostly no contacts of each
 * other — the founder and a member who joined by invite never paired — and
 * the Haus's own 1:1 packets (the absence and booking sync, 6.11/6.12, and
 * the room tasks) go member ↔ founder over exactly such a line. Dropped, a
 * member's „Abwesenheit melden" never reached the founder's status board
 * (dev, 12.11.2026), and the founder's answer never reached the member.
 *
 * The answer opens nothing by itself: the filter lets only the Haus frames
 * through (`coMemberFramePasses` in p2p-manager.ts), and each of their
 * handlers binds the sender to the line and checks its membership and right
 * in the named Haus. Both sides must be members of the SAME Haus in the
 * roster held here (a removed member is no longer in it).
 */

import { isSpaceMemberDevice, loadSpaces } from "@/app/lib/spaces-domain";

export function isHouseCoMember(peerId: string | null | undefined, myId: string | null | undefined): boolean {
  if (!peerId || !myId || peerId === myId) return false;
  try {
    return loadSpaces().some((s) => isSpaceMemberDevice(s.members, peerId) && isSpaceMemberDevice(s.members, myId));
  } catch {
    // No house store readable (core not up yet): no exception — the filter stays as it was.
    return false;
  }
}
