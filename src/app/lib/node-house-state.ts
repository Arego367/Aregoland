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
 * node gets the latest state once, {@link NODE_STATE_COALESCE_MS} later. The
 * state is whole each time, so a later send makes up for a skipped one.
 *
 * 3400fp: but „the next one" may never come. A node that did not take the
 * send (offline, no bundle yet, the line down) kept the old house until the
 * founder changed something again — a chat made just then reached neither the
 * node's lists nor, with the founder's devices closed, any member the node
 * serves. So the house stays OWED while a node reader did not take it: tried
 * again after {@link nodeStateTiming} `retryMs`, doubling up to `retryMaxMs`,
 * while the app is open; and once per app start ({@link houseStateToNodesOnStart}),
 * for a send that was owed when the app closed.
 */
import { actsForFounder } from "@/app/lib/founder-acting";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { houseNodeReaders, sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { buildSyncPayload, loadSpaces, type Space } from "@/app/lib/spaces-domain";
import { isSpaceDead } from "@/app/lib/space-death";

export const NODE_STATE_COALESCE_MS = 1500;

/** The waits; a smoke shortens them. */
export const nodeStateTiming = { coalesceMs: NODE_STATE_COALESCE_MS, retryMs: 30_000, retryMaxMs: 10 * 60_000 };

const pending = new Map<string, ReturnType<typeof setTimeout>>();
/** 3400fp: houses whose state a node reader has not taken yet — the next try and its wait. */
const owed = new Map<string, { timer: ReturnType<typeof setTimeout>; waitMs: number }>();
/** 3400fp: houses sent once since this app start. */
const sentSinceStart = new Set<string>();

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
  return (await sendHouseState(spaceId)).took;
}

/** The send; `missed` = node readers that did not take it. */
async function sendHouseState(spaceId: string): Promise<{ took: string[]; missed: number }> {
  const none = { took: [], missed: 0 };
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return none;
  const me = hausIdentity(spaceId);
  if (!me || !actsForFounder(space, me)) return none;
  const nodes = houseNodeReaders(space);
  if (!nodes.length) return none;
  const message = houseStateForNode(space);
  if (!message) return none;
  const took: string[] = [];
  for (const nodeId of nodes) {
    let ok = false;
    try { ok = await sendToNodeOverOlm({ myDeviceId: me.deviceId, spaceId, nodeId, message }); } catch { ok = false; }
    if (ok) took.push(nodeId);
  }
  // 3510de: with it the house cloud's folder keys the node does not have yet.
  if (took.length) {
    void import("@/app/lib/node-folder-keys").then((m) => m.shareFolderKeysToNodes(spaceId, me.deviceId)).catch(() => {});
  }
  return { took, missed: nodes.length - took.length };
}

/** One send; a miss keeps the house owed and tries again later, waiting longer each time. */
async function sendOrOwe(spaceId: string): Promise<void> {
  const prev = owed.get(spaceId);
  if (prev) { clearTimeout(prev.timer); owed.delete(spaceId); }
  sentSinceStart.add(spaceId);
  const { missed } = await sendHouseState(spaceId).catch(() => ({ took: [], missed: 1 }));
  if (!missed || owed.has(spaceId) || pending.has(spaceId)) return;
  const waitMs = prev ? Math.min(prev.waitMs * 2, nodeStateTiming.retryMaxMs) : nodeStateTiming.retryMs;
  owed.set(spaceId, {
    waitMs,
    timer: setTimeout(() => { if (owed.get(spaceId)?.waitMs === waitMs) void sendOrOwe(spaceId); }, waitMs),
  });
}

/** After a send to members: the node gets the house once, a moment later. */
export function scheduleHouseStateToNodes(spaceId: string): void {
  if (!spaceId || pending.has(spaceId)) return;
  pending.set(spaceId, setTimeout(() => {
    pending.delete(spaceId);
    void sendOrOwe(spaceId);
  }, nodeStateTiming.coalesceMs));
}

/**
 * 3400fp: once per app start and house — a send that was owed when the app
 * closed is made up. Further calls do nothing; changes go on through
 * {@link scheduleHouseStateToNodes}.
 */
export function houseStateToNodesOnStart(spaceId: string): void {
  if (!spaceId || sentSinceStart.has(spaceId)) return;
  sentSinceStart.add(spaceId);
  scheduleHouseStateToNodes(spaceId);
}

/** 3400fp: whether a node reader still owes this house's state (for the smoke). */
export function houseStateOwed(spaceId: string): boolean {
  return owed.has(spaceId);
}
