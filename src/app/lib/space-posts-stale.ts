/**
 * 4009bc: a member's post reaches the founder although the founder's house
 * version runs ahead.
 *
 * The house version is one counter for the whole house, and the founder
 * changes the house most (roles, announcements, his own posts) — so his
 * counter is usually the highest. A member who then writes a post stands
 * behind him: her probe loses, the founder never asks her, and the state she
 * pushes to him herself (2957dd, „her last change is her own") arrives as a
 * NOT-NEWER sync. That path took channels and rooms this device never held
 * (2957cx) and reports (2961at), never posts: the member's post stood at her
 * device only, for good (dev, 28.11.2026, 6:P51 — an Admin's „Post-B2" never
 * reached the founder, his own posts reached her within seconds).
 *
 * What a not-newer sync may bring is add-only, like the reports beside it:
 * posts this device never held and did not delete, and likes and comments
 * that join a post it holds (`mergeSpacePosts` takes their union). A held
 * post's own fields stay as they are here — a stale copy must never revert an
 * edit. Visibility is filtered by the caller as on the newer path
 * (`keepPostsForMe`).
 *
 * The rules run in the core (`core/src/cards/house/sync/merges.rs`,
 * `postsGainedFromStaleSync` / `ownPostsMissingIn`); this file hands them over.
 */

import type { SpacePost } from "@/app/lib/spaces-domain";
import { houseSyncValue, houseText } from "@/app/lib/core/house-core";

export interface StalePostsGain {
  /** The house's posts after the gain (the local list when nothing came). */
  posts: SpacePost[];
  /** Ids of posts this device did not hold before. */
  added: string[];
  /** Whether anything came at all: a post, a like or a comment. */
  grew: boolean;
}

/**
 * What a not-newer sync's posts add to the held ones. `deletedRecord` is the
 * house's `listDeletedIds` (a post this device deleted never comes back).
 */
export function postsGainedFromStaleSync(
  local: readonly SpacePost[] | undefined,
  incoming: unknown,
  deletedRecord: unknown,
): StalePostsGain {
  return houseSyncValue<StalePostsGain>("postsGainedFromStaleSync", { local: houseText(local), incoming: houseText(incoming), deleted: houseText(deletedRecord) });
}

/**
 * The other half: the ids of posts this device WROTE that a newer sync lacks.
 *
 * A member's push of her own state (2957dd) runs only while her last change
 * is her own. If that one push did not arrive (no 1:1 session yet, a refused
 * token right after a start), she takes the founder's newer state next — and
 * her last change is his from then on: nobody would ever ask her for the post
 * again, and it stood at her device only. A newer sync that lacks a post of
 * mine (and that I did not delete) says the sender has never seen it; the
 * caller shows the sender my state, as 2957dd does. A post a sync carries as a
 * stub counts as held. Ends by itself once the sender holds it.
 */
export function ownPostsMissingIn(
  local: readonly SpacePost[] | undefined,
  incoming: unknown,
  me: string | undefined,
  deletedRecord: unknown,
): string[] {
  return houseSyncValue<string[]>("ownPostsMissingIn", { local: houseText(local), incoming: houseText(incoming), me: houseText(me), deleted: houseText(deletedRecord) });
}
