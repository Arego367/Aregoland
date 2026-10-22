/**
 * 3510ef — THE HOUSE'S TASKS AND THE HOUSE'S NODE (card 6.73).
 *
 * A task change (room-tasks.ts) travels P2P to every member's device; a member
 * who was away got it only when the changing device met it again. Now:
 *  - the device that makes the change also hands it to the house's nodes with
 *    an active grant over their Olm line (`handRoomTaskToNodes`, kind
 *    `room_task`: `upsert` with the full task from `fanOutRoomTaskUpsert`,
 *    `remove` and `comment` from the send queue); the node keeps it under the
 *    same sender rules (daemon/node-room-tasks.js);
 *  - when this device asks for the house and no founder device is there, the
 *    node sends what it holds (kind `room_tasks`, `applyNodeRoomTasks`): taken
 *    only from the house's node with an active grant (node-member-line.ts),
 *    only while this device is in the house, through the very receive rules of
 *    a P2P change — with the node standing for the founder (it checked the
 *    change's own sender), a comment for its author.
 */
import { houseNodeReadersOf, sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import {
  applyIncomingRoomTask, applyIncomingRoomTaskComment, applyIncomingRoomTaskRemove, isRoomMember,
} from "@/app/lib/room-tasks";

export type RoomTaskToNode =
  | { op: "upsert"; task: unknown }
  | { op: "remove"; taskId: string; removedAt?: string }
  | { op: "comment"; comment: unknown };

/** Hands one task change to the house's nodes. Returns the nodes that took it on their line. */
export async function handRoomTaskToNodes(spaceId: string, change: RoomTaskToNode): Promise<number> {
  const me = hausIdentity(spaceId);
  if (!me?.deviceId) return 0;
  let n = 0;
  for (const nodeId of houseNodeReadersOf(spaceId)) {
    if (await sendToNodeOverOlm({ myDeviceId: me.deviceId, spaceId, nodeId, message: { kind: "room_task", spaceId, ...change } })) n++;
  }
  return n;
}

/** Kind `room_tasks` from the house's node: what it kept while this device was away. Returns how many changes were taken. */
export function applyNodeRoomTasks(msg: Record<string, unknown>, ctx: { spaceId: string; myDeviceId: string }): number {
  const space = loadSpaces().find((s) => s.id === ctx.spaceId);
  if (!space?.founderId || !isRoomMember(ctx.spaceId, ctx.myDeviceId)) return 0;
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]).slice(0, 100) : []);
  let n = 0;
  for (const r of list(msg.removed)) {
    if (typeof r?.id === "string" && applyIncomingRoomTaskRemove(ctx.spaceId, r.id, r.removedAt, space.founderId)) n++;
  }
  for (const t of list(msg.tasks)) if (applyIncomingRoomTask(ctx.spaceId, t, space.founderId)) n++;
  for (const c of list(msg.comments)) {
    if (typeof c?.authorId === "string" && applyIncomingRoomTaskComment(ctx.spaceId, c, c.authorId)) n++;
  }
  if (n) {
    try { window.dispatchEvent(new CustomEvent("aregoland:room-tasks-changed", { detail: { spaceId: ctx.spaceId, kind: "node" } })); } catch { /* SSR */ }
  }
  return n;
}
