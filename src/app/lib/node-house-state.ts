/**
 * 3510cu — THE HOUSE STATE GOES TO THE HOUSE'S NODE (card 6.73).
 *
 * A main node for the whole house reads the house (Aras Q355) and is to keep
 * it running without a founder device (3510ap, 3510ca). For that it needs the
 * house state a member device has: roster, roles, the founder's signed
 * records. It gets it the way a member does — the full house sync, sealed
 * 1:1 — over its own Olm line (`sendToNodeOverOlm`, kind `house_state`), from
 * the device acting for the founder (`actsForFounder`), whenever that device
 * sends the house to members (`sendSpaceSyncTo` calls {@link scheduleHouseStateToNodes}).
 *
 * What goes is the state as the FOUNDER's own sibling gets it
 * (`buildSyncPayload(space, founderId)`): the node works for the founder in
 * this house and reads everything in it. It checks every record itself
 * (daemon/house-state.js) and takes the state only from the founder's side.
 *
 * One send per house per burst: a change goes to every member in a loop, the
 * node gets the latest state once, {@link NODE_STATE_COALESCE_MS} later. A
 * node that did not get it (offline, no bundle yet) gets the next one — the
 * state is whole each time, nothing is lost by a skipped send.
 */
import { actsForFounder } from "@/app/lib/founder-acting";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { houseNodeReaders, sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { buildSyncPayload, loadSpaces, type Space } from "@/app/lib/spaces-domain";
import { isSpaceDead } from "@/app/lib/space-death";

export const NODE_STATE_COALESCE_MS = 1500;

const pending = new Map<string, ReturnType<typeof setTimeout>>();

type WireChannel = Pick<Space["channels"][number], "id" | "spaceId" | "name" | "isGlobal" | "readRoles" | "writeRoles" | "public" | "excludedMemberIds" | "lastMessageTime" | "createdAt">;
const wireChannel = (ch: WireChannel) => ({ id: ch.id, spaceId: ch.spaceId, name: ch.name, isGlobal: ch.isGlobal, readRoles: ch.readRoles, writeRoles: ch.writeRoles, public: ch.public, excludedMemberIds: ch.excludedMemberIds, lastMessageTime: ch.lastMessageTime, createdAt: ch.createdAt });

/**
 * The message the node takes, or null when this device does not send it.
 *
 * 3510db: with ALL channels and rooms of the house — `buildSyncPayload` filters
 * them by the recipient's own read rights, and channel visibility has no
 * founder bypass (`canSeeChannel`), so the founder's own copy lacks a channel
 * only some role reads. The node reads everything in the house (Q355) and
 * publishes the lists of every channel (3510db); the same wire form as there.
 */
export function houseStateForNode(space: Space): { kind: "house_state"; spaceId: string; state: unknown } | null {
  if (!space?.id || !space.founderId || isSpaceDead(space.id)) return null;
  const base = buildSyncPayload(space, space.founderId);
  if (!base) return null;
  const state = {
    ...base,
    channels: (space.channels ?? []).map(wireChannel),
    rooms: (space.rooms ?? []).map((sr) => ({
      id: sr.id, spaceId: sr.spaceId, name: sr.name, creatorId: sr.creatorId, moderatorId: sr.moderatorId, memberIds: sr.memberIds,
      parentRoomId: sr.parentRoomId, orgVisibility: sr.orgVisibility, visibleRoles: sr.visibleRoles, cloudFolderId: sr.cloudFolderId,
      cloudFolderSetAt: sr.cloudFolderSetAt, channels: (sr.channels ?? []).map(wireChannel), createdAt: sr.createdAt,
    })),
  };
  return { kind: "house_state", spaceId: space.id, state };
}

/**
 * Sends the house's current state to each node that reads it now. Only on the
 * device acting for the founder; returns the nodes that took it.
 */
export async function sendHouseStateToNodes(spaceId: string): Promise<string[]> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return [];
  const me = hausIdentity(spaceId);
  if (!me || !actsForFounder(space, me)) return [];
  const nodes = houseNodeReaders(space);
  if (!nodes.length) return [];
  const message = houseStateForNode(space);
  if (!message) return [];
  const took: string[] = [];
  for (const nodeId of nodes) {
    if (await sendToNodeOverOlm({ myDeviceId: me.deviceId, spaceId, nodeId, message })) took.push(nodeId);
  }
  // 3510de: with it the house cloud's folder keys the node does not have yet.
  if (took.length) {
    void import("@/app/lib/node-folder-keys").then((m) => m.shareFolderKeysToNodes(spaceId, me.deviceId)).catch(() => {});
  }
  return took;
}

/** After a send to members: the node gets the house once, a moment later. */
export function scheduleHouseStateToNodes(spaceId: string): void {
  if (!spaceId || pending.has(spaceId)) return;
  pending.set(spaceId, setTimeout(() => {
    pending.delete(spaceId);
    void sendHouseStateToNodes(spaceId).catch(() => {});
  }, NODE_STATE_COALESCE_MS));
}
