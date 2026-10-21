/**
 * 3510cd — the founder records outside the house state, re-signed after the
 * founder account's key turned over (see founder-record-currency.ts): room
 * rights, folder share policies and download seals. The records in the house
 * state itself (FSK and AL-ID grant, role matrix, role grants and delegations,
 * node grants) are kept current by the founder duties of the house screen and
 * node-grant-duty.ts, which ask the same question.
 *
 * Runs on the device acting for the founder only; touch-free — without an
 * account-key certificate nothing is signed and the next round tries again.
 */
import type { UserIdentity } from "@/app/auth/identity";
import { actsForFounder } from "@/app/lib/founder-acting";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { isSpaceDead } from "@/app/lib/space-death";
import { backfillRoomRightsGrants } from "@/app/lib/space-room-rights-sync";
import { resignRetiredFolderSharePolicies } from "@/app/lib/space-cloud-folder-share-policy";
import { resealRetiredDownloads } from "@/app/lib/space-downloads";

export async function resignFounderRecordsElsewhere(
  spaceId: string,
  identity: Pick<UserIdentity, "deviceId" | "isMainDevice">,
): Promise<{ roomRights: number; folderPolicies: number; downloads: number }> {
  const none = { roomRights: 0, folderPolicies: 0, downloads: 0 };
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space || isSpaceDead(spaceId) || !actsForFounder(space, identity)) return none;
  const roomRights = await backfillRoomRightsGrants(spaceId).catch(() => 0);
  const folderPolicies = await resignRetiredFolderSharePolicies(spaceId).catch(() => 0);
  const downloads = await resealRetiredDownloads(spaceId).catch(() => 0);
  return { roomRights, folderPolicies, downloads };
}
