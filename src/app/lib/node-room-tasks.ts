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
  applyIncomingRoomTask, applyIncomingRoomTaskComment, applyIncomingRoomTaskRemove, isRoomMember, loadRoomTasks,
} from "@/app/lib/room-tasks";
import { mirrorTakenRoomTask, roomTaskCommentIds } from "@/app/lib/room-task-devices";
import { logDiag } from "@/app/lib/diagnostics";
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

/**
 * 5043x (P185): the node sends removals, tasks and comments as messages of
 * their own, and node frames are opened side by side (two ways in, each with
 * its own waits) — a comments message can be applied before the tasks message
 * it belongs to, and a comment for a task not held yet was dropped for good.
 * Such a comment waits here (per house, in memory, at most
 * `WAITING_COMMENT_MAX` and `WAITING_COMMENT_MS`) and is taken once its task
 * has come.
 */
const WAITING_COMMENT_MS = 2 * 60 * 1000;
const WAITING_COMMENT_MAX = 300;
const waitingComments = new Map<string, { comment: Record<string, unknown>; authorId: string; at: number }[]>();

function taskIdOf(comment: Record<string, unknown>): string | null {
  return typeof comment.roomTaskId === "string" ? comment.roomTaskId : null;
}

/**
 * 6525f (P185): the ids of the tasks and comments the house's node handed this
 * device in this page's life (per house, in memory, the last
 * `HEARD_FROM_NODE_MAX` of each) — the member-away check reads from it that a
 * task reached a member over the node, not another way. Ids only.
 */
const HEARD_FROM_NODE_MAX = 200;
const heardFromNode = new Map<string, { tasks: string[]; comments: string[] }>();

function noteHeard(spaceId: string, tasks: unknown[], comments: { comment: Record<string, unknown> }[]): void {
  const held = heardFromNode.get(spaceId) ?? { tasks: [], comments: [] };
  const idOf = (x: unknown) => (x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string" ? (x as { id: string }).id : null);
  held.tasks = [...held.tasks, ...tasks.map(idOf).filter((x): x is string => !!x)].slice(-HEARD_FROM_NODE_MAX);
  held.comments = [...held.comments, ...comments.map((c) => idOf(c.comment)).filter((x): x is string => !!x)].slice(-HEARD_FROM_NODE_MAX);
  heardFromNode.set(spaceId, held);
}

/** 6525f: the task and comment ids the house's node handed this device (see above). */
export function heardFromHouseNode(spaceId: string): { tasks: readonly string[]; comments: readonly string[] } {
  return heardFromNode.get(spaceId) ?? { tasks: [], comments: [] };
}

/** Kind `room_tasks` from the house's node: what it kept while this device was away. Returns how many changes were taken. */
export function applyNodeRoomTasks(msg: Record<string, unknown>, ctx: { spaceId: string; myDeviceId: string }): number {
  const space = loadSpaces().find((s) => s.id === ctx.spaceId);
  if (!space?.founderId || !isRoomMember(ctx.spaceId, ctx.myDeviceId)) return 0;
  const lists = nodeRoomTaskLists(msg);
  noteHeard(ctx.spaceId, lists.tasks, lists.comments);
  let n = 0;
  // 7167: what was taken goes on to my own other devices (one of us that is there does it).
  for (const r of lists.removed) {
    const commentIds = roomTaskCommentIds(ctx.spaceId, r.id);
    if (!applyIncomingRoomTaskRemove(ctx.spaceId, r.id, r.removedAt as never, space.founderId)) continue;
    n++;
    mirrorTakenRoomTask(ctx.spaceId, { kind: "remove", taskId: r.id, commentIds });
  }
  for (const t of lists.tasks) {
    if (!applyIncomingRoomTask(ctx.spaceId, t, space.founderId)) continue;
    n++;
    const { id, updatedAt } = t as { id: string; updatedAt: string };
    mirrorTakenRoomTask(ctx.spaceId, { kind: "upsert", taskId: id, updatedAt });
  }
  const now = Date.now();
  const held = new Set(loadRoomTasks(ctx.spaceId).map((t) => t.id));
  const before = (waitingComments.get(ctx.spaceId) ?? []).filter((w) => now - w.at < WAITING_COMMENT_MS);
  const stillWaiting: typeof before = [];
  let taken = 0;
  for (const c of [...before, ...lists.comments.map((x) => ({ ...x, at: now }))]) {
    const taskId = taskIdOf(c.comment);
    if (taskId && !held.has(taskId)) { stillWaiting.push(c); continue; }
    if (!applyIncomingRoomTaskComment(ctx.spaceId, c.comment, c.authorId)) continue;
    n++; taken++;
    mirrorTakenRoomTask(ctx.spaceId, { kind: "comment", commentId: String(c.comment.id) });
  }
  if (stillWaiting.length) waitingComments.set(ctx.spaceId, stillWaiting.slice(-WAITING_COMMENT_MAX));
  else waitingComments.delete(ctx.spaceId);
  if (lists.comments.length || taken) {
    logDiag("sync", `node tasks: ${lists.tasks.length} tasks, ${lists.comments.length} comments in, ${taken} comments taken, ${stillWaiting.length} wait for their task`);
  }
  if (n) {
    try { window.dispatchEvent(new CustomEvent("aregoland:room-tasks-changed", { detail: { spaceId: ctx.spaceId, kind: "node" } })); } catch { /* SSR */ }
  }
  return n;
}
