/**
 * 3901u — the answer to a member's `space_sync_request` (the ask a member's
 * app sends when it opens a house it holds, 3510gg, or while it waits for the
 * founder, 2957cl): the house state for that member, built by the SAME
 * function as every other house sync (`buildSyncPayload` through
 * `sendSpaceSyncTo`).
 *
 * Before, `use-inbox-listener.ts` built this answer by hand, and the copy had
 * drifted: its roster rows carried no `roleGrant` (the founder-signed role
 * proof, 863), nor `displayNameAt`, and the house no `roleDelegations`. A role
 * given to a member while that member was offline therefore never arrived —
 * the live send right after the change was lost (the server buffers no house
 * frame), the ask on opening brought the roles without their proof, and the
 * receiver kept the old role (it takes no unsigned role change). Measured by
 * the tester on dev (3764t → 3901u): the member stayed „Gast · lesen" for
 * minutes until the founder gave the role again while it was online.
 *
 * Returns what was sent (`null` = nothing: no such house here, or the asker
 * may get nothing — `buildSyncPayload` decides, S10), so the smoke can read it.
 */
import { buildSyncPayload, loadSpaces, type Space } from "@/app/lib/spaces-domain";
import type { SpaceSyncPayload } from "@/app/lib/spaces-api";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";

export function answerSpaceSyncRequest(
  requesterId: string,
  spaceId: string,
  send: (requesterId: string, space: Space) => Promise<void> = sendSpaceSyncTo,
): SpaceSyncPayload | null {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return null;
  const payload = buildSyncPayload(space, requesterId);
  if (payload) void send(requesterId, space);
  return payload;
}
