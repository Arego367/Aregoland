/**
 * 4713e: a Haus post (news, announcement, Termin) deleted on one device
 * leaves the others.
 *
 * Posts merge as a union by id (`mergeSpacePosts`, 213b) — a partial or old
 * payload must never remove one. So a deletion never left the deleting
 * device: the founder removed a Termin (double confirm), his list showed 2,
 * the member kept 3 — in Haus › Termine, in Neuigkeiten and in her Alltag
 * month — through every later sync and reload (dev, 12.11.2026).
 *
 * The deleting device records the post's id in the Haus's deleted record
 * (`listDeletedIds`, `space-list-deleted.ts`, the same record as the deleted
 * channels and rooms of 4012ax; ids are random, they never clash). The record
 * travels to members in the house sync. A receiver drops a held post named
 * there only when the sender may delete THAT post — the rule of the screen
 * (`canManageSpaceEvent`, the trash button of a post): its author, the
 * founder or an admin, a device of my own account, and for a Termin a role
 * with „Termine erstellen". A removed post is recorded here too, so neither a
 * stale copy nor a member's later sync brings it back.
 */

import type { SpacePost, SpaceMember, SpaceSyncSenderAuthority } from "@/app/lib/spaces-domain";
import { houseAsk, houseText, houseValue } from "@/app/lib/core/house-core";

/**
 * The ids of held posts this sync deletes: named in the sender's deleted
 * record (`incoming`, its `listDeletedIds`) and deletable by that sender.
 * The rule runs in the core (`postsDeletedBySender` in
 * `core/src/cards/house/lists.rs`).
 */
export function postsDeletedBySender(
  localPosts: readonly SpacePost[] | undefined,
  incoming: unknown,
  auth: Pick<SpaceSyncSenderAuthority, "founder" | "admin" | "self" | "perms">,
  senderDeviceId: string | undefined,
  members: readonly SpaceMember[] | undefined,
): string[] {
  return houseValue(houseAsk("lists", {
    q: "postsDeletedBySender",
    localPosts: houseText(localPosts),
    incoming: houseText(incoming),
    auth: JSON.stringify({ founder: auth.founder, admin: auth.admin, self: auth.self, perms: [...auth.perms] }),
    sender: houseText(senderDeviceId ?? null),
    members: houseText(members),
  }));
}
