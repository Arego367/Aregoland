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

import { houseAsk, houseText } from "@/app/lib/core/house-core";
import { readLocal } from "@/app/lib/local-store";
import { loadPendingRequests } from "@/app/lib/spaces-api";
import { isSameSpacePerson, type MemberDeviceRef } from "@/app/lib/spaces-domain";

/** The rule runs in the core (`coMember` in `core/src/cards/house/store.rs`). */
export function isHouseCoMember(peerId: string | null | undefined, myId: string | null | undefined): boolean {
  try {
    return houseAsk<boolean>("store", { q: "coMember", peer: houseText(peerId ?? null), me: houseText(myId ?? null) });
  } catch {
    // The core not up yet: no exception — the filter stays as it was.
    return false;
  }
}

/**
 * 5530ff: does the pair line to this device stand because of a house? True for
 * a fellow member, for the founder of a house held here (the join answer's stump
 * may name the founder only there), and for the founder this device asked to let
 * it in. Such a line opens for house matters (the encryption welcome, folder
 * keys, bookings) — its id handshake is no contact attempt.
 */
export function isHouseLinePeer(peerId: string | null | undefined, myId: string | null | undefined): boolean {
  if (!peerId || !myId || peerId === myId) return false;
  if (isHouseCoMember(peerId, myId)) return true;
  try {
    const all = JSON.parse(readLocal("aregoland_spaces") ?? "[]") as { founderId?: string }[];
    return all.some((s) => s?.founderId === peerId) || loadPendingRequests().some((r) => r.gruender_id === peerId);
  } catch {
    return false;
  }
}

/**
 * 7170: are both devices of ONE member of this house? The roster lists a
 * member's devices only with their own proof (card 6.100). So a member's or
 * the maker's second device may speak for the member, also to somebody who has
 * them in no contact list.
 */
export function isSameHouseMember(spaceId: string, a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  try {
    const all = JSON.parse(readLocal("aregoland_spaces") ?? "[]") as { id?: string; members?: MemberDeviceRef[] }[];
    return isSameSpacePerson(all.find((s) => s.id === spaceId)?.members ?? [], a, b);
  } catch {
    return false;
  }
}
