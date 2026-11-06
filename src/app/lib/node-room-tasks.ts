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
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
/*
 * 4017e: the `room_task` message and what the node's `room_tasks` carries are the core's (`core/src/cards/house/node_state.rs`, card 6
 * 6.141 part 10d, start module); the timers, stores, Olm and the sending stay here.
 */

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
    if (await sendToNodeOverOlm({ myDeviceId: me.deviceId, spaceId, nodeId, message: nodeRoomTaskMessage(spaceId, change) })) n++;
  }
  return n;
}

/** The `room_task` message for the house's nodes. */
export function nodeRoomTaskMessage(spaceId: string, change: RoomTaskToNode): Record<string, unknown> & { kind: string } {
  return houseRoles("nodeRoomTaskMessage", { spaceId: T(spaceId), change: T(change) });
}

/**
 * What the node's `room_tasks` message carries, each list cut to 100: the
 * removals with a text id, the tasks, the comments with a text author.
 */
export function nodeRoomTaskLists(msg: Record<string, unknown>): {
  removed: { id: string; removedAt: unknown }[];
  tasks: unknown[];
  comments: { comment: Record<string, unknown>; authorId: string }[];
} {
  // The core reads at most the first 100 of each list; only those cross.
  const cut = (v: unknown) => (Array.isArray(v) ? v.slice(0, 100) : v);
  return houseRoles("nodeRoomTaskLists", { msg: T({ removed: cut(msg.removed), tasks: cut(msg.tasks), comments: cut(msg.comments) }) });
}

/** Kind `room_tasks` from the house's node: what it kept while this device was away. Returns how many changes were taken. */
export function applyNodeRoomTasks(msg: Record<string, unknown>, ctx: { spaceId: string; myDeviceId: string }): number {
  const space = loadSpaces().find((s) => s.id === ctx.spaceId);
  if (!space?.founderId || !isRoomMember(ctx.spaceId, ctx.myDeviceId)) return 0;
  const lists = nodeRoomTaskLists(msg);
  let n = 0;
  for (const r of lists.removed) if (applyIncomingRoomTaskRemove(ctx.spaceId, r.id, r.removedAt as never, space.founderId)) n++;
  for (const t of lists.tasks) if (applyIncomingRoomTask(ctx.spaceId, t, space.founderId)) n++;
  for (const c of lists.comments) if (applyIncomingRoomTaskComment(ctx.spaceId, c.comment, c.authorId)) n++;
  if (n) {
    try { window.dispatchEvent(new CustomEvent("aregoland:room-tasks-changed", { detail: { spaceId: ctx.spaceId, kind: "node" } })); } catch { /* SSR */ }
  }
  return n;
}
