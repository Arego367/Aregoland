/**
 * 7167 (cards 6.34, 6.100): a house's tasks on every own device of a member.
 *
 * Before, a house task went to the one device each member joined with, and
 * nothing brought it to their other devices: there „Aufgaben" read 0. Now
 *  - a change goes to every device of every OTHER member (`roomTaskTargets`;
 *    whom it goes to is the core's `roomTaskFanOut`), and
 *  - what this device holds goes to MY other devices over the pot
 *    `house_task`: one entry per task and one per comment, encrypted between
 *    own devices like every pot. A device linked later gets all of it with the
 *    first state, also from the Nest.
 *
 * An entry of an own device is taken without asking who may change what (that
 * device asked it already); shape, deletion marks, last writer wins and who may
 * see a hidden task are the core's (`take_own`, `room_tasks.rs`). A deletion is
 * final. A task that was shut to me leaves my devices with an entry without
 * the task (`gone`) and no deletion mark: made visible again, it comes back.
 */
import type { RoomTask, RoomTaskComment } from "@/app/types";
import { actsForOwnDevices, devicesOf, houseSide } from "@/app/lib/booking-devices";
import { houseRolesAct, houseText as T } from "@/app/lib/core/house-core";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { localKey, readLocal, readLocalList, writeLocal } from "@/app/lib/local-store";
import { getRoomTask, loadRoomTaskComments, loadRoomTasks, removeRoomTask } from "@/app/lib/room-tasks";
import { isSpaceDead } from "@/app/lib/space-death";
import { DELETED_SPACES_KEY } from "@/app/lib/space-purge";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { definePot, registerSyncPot, syncRemoveMany, syncUpsert } from "@/app/lib/sync-engine";

export interface HouseTaskItem {
  /** `t~<house>~<task>` or `c~<house>~<task>~<comment>`. */
  id: string;
  spaceId: string;
  updatedAt: string;
  task?: RoomTask;
  comment?: RoomTaskComment;
  /** The task that was shut to me. */
  gone?: string;
}

const POT_HOUSE_TASK = definePot<HouseTaskItem>("house_task");

const OFFERED_KEY = localKey("aregoland_house_tasks_offered", {
  stays: "marker",
  why: "7167: Haus-Aufgaben von vor dem Topf `house_task` wurden den eigenen Geräten einmal angeboten. Reine Buchführung dieses Geräts.",
});

const taskEntry = (spaceId: string, taskId: string) => `t~${spaceId}~${taskId}`;
const itemOfTask = (spaceId: string, task: RoomTask): HouseTaskItem => ({
  id: taskEntry(spaceId, task.id), spaceId, updatedAt: task.updatedAt, task,
});
const itemOfComment = (spaceId: string, comment: RoomTaskComment): HouseTaskItem => ({
  id: `c~${spaceId}~${comment.roomTaskId}~${comment.id}`, spaceId, updatedAt: comment.createdAt, comment,
});

/** The devices a change of mine goes to: everybody's but my own — those get it over the pot. */
export function roomTaskTargets(spaceId: string, recipients: readonly string[], device: string): string[] {
  const side = houseSide(spaceId);
  const mine = new Set([device, ...(side ? devicesOf(side, side.me) : [])]);
  return recipients.filter((id) => !mine.has(id));
}

/** A task changed on this device: to my other devices. */
export function mirrorRoomTask(spaceId: string, task: RoomTask): void {
  syncUpsert(POT_HOUSE_TASK, itemOfTask(spaceId, task));
}

export function mirrorRoomTaskComment(spaceId: string, comment: RoomTaskComment): void {
  syncUpsert(POT_HOUSE_TASK, itemOfComment(spaceId, comment));
}

/** A task was deleted; its comments' entries go with it (the Nest holds each on its own). */
export function mirrorRoomTaskRemoval(spaceId: string, taskId: string, commentIds: readonly string[] = []): void {
  syncRemoveMany(POT_HOUSE_TASK, [taskEntry(spaceId, taskId), ...commentIds.map((c) => `c~${spaceId}~${taskId}~${c}`)]);
}

/** What another member (or the house's node) changed and this device took. */
export type TakenTaskChange =
  | { kind: "upsert"; taskId: string; updatedAt: string }
  | { kind: "remove"; taskId: string; commentIds: readonly string[] }
  | { kind: "comment"; commentId: string };

/**
 * The sender reaches my other devices itself — an app before 7167 does not,
 * and the Nest only hears of it from me. One of my devices that are there
 * passes it on (`actsForOwnDevices`).
 */
export function mirrorTakenRoomTask(spaceId: string, change: TakenTaskChange): void {
  const device = hausIdentity(spaceId)?.deviceId;
  if (!device || !actsForOwnDevices(device)) return;
  if (change.kind === "remove") return mirrorRoomTaskRemoval(spaceId, change.taskId, change.commentIds);
  if (change.kind === "comment") {
    const comment = loadRoomTaskComments(spaceId).find((c) => c.id === change.commentId);
    if (comment) mirrorRoomTaskComment(spaceId, comment);
    return;
  }
  const task = getRoomTask(spaceId, change.taskId);
  if (task) mirrorRoomTask(spaceId, task);
  // Taken and not here: it was shut to me.
  else syncUpsert(POT_HOUSE_TASK, { id: taskEntry(spaceId, change.taskId), spaceId, updatedAt: change.updatedAt, gone: change.taskId });
}

/** The ids of a task's comments — read before the task goes. */
export function roomTaskCommentIds(spaceId: string, taskId: string): string[] {
  return loadRoomTaskComments(spaceId).filter((c) => c.roomTaskId === taskId).map((c) => c.id);
}

/** Every task and comment of the houses on this device. */
export function ownHouseTaskItems(): HouseTaskItem[] {
  return loadSpaces().flatMap((s) => [
    ...loadRoomTasks(s.id).map((t) => itemOfTask(s.id, t)),
    ...loadRoomTaskComments(s.id).map((c) => itemOfComment(s.id, c)),
  ]);
}

/** One entry of another own device; `true` when this device learnt something. */
export function takeHouseTaskItem(item: HouseTaskItem): boolean {
  const spaceId = T(item.spaceId);
  if (item.task) return houseRolesAct<boolean>("takeOwnRoomTask", { spaceId, raw: T(item.task), me: T(hausIdentity(item.spaceId)?.deviceId ?? null) });
  if (item.comment) return houseRolesAct<boolean>("takeOwnRoomTaskComment", { spaceId, raw: T(item.comment) });
  return !!item.gone && houseRolesAct<boolean>("dropRoomTaskCopy", { spaceId, taskId: T(item.gone), updatedAt: T(item.updatedAt) });
}

/** The entry was deleted on another own device: the task goes here too, with its mark. */
export function dropHouseTaskItem(id: string, deletedAtMs: number): boolean {
  const [kind, spaceId, taskId] = id.split("~");
  if (kind !== "t" || !spaceId || !taskId) return false; // a comment goes with its task
  const held = !!getRoomTask(spaceId, taskId);
  removeRoomTask(spaceId, taskId, new Date(deletedAtMs || Date.now()).toISOString());
  return held;
}

const deleted = (spaceId: string, taskId: string) => tombstonedAt(POT_HOUSE_TASK, taskEntry(spaceId, taskId));

/** A house left or closed here takes no more tasks. */
function houseOver(spaceId: string): boolean {
  return isSpaceDead(spaceId) || (readLocalList<string>(DELETED_SPACES_KEY).includes(spaceId) && !loadSpaces().some((s) => s.id === spaceId));
}

let wired = false;
/** Once, at start, after the pot of the houses themselves. */
export function initHouseTaskMirror(): void {
  if (wired) return;
  wired = true;
  const drop = (id: string) => dropHouseTaskItem(id, tombstonedAt(POT_HOUSE_TASK, id));
  registerSyncPot<HouseTaskItem>({
    pot: POT_HOUSE_TASK,
    idOf: (i) => String(i?.id ?? ""),
    updatedAtOf: (i) => String(i?.updatedAt ?? ""),
    // As between members: deletion wins, whatever another device did to the task meanwhile.
    removalFinal: true,
    accept: (i) => {
      const taskId = i?.task?.id ?? i?.comment?.roomTaskId ?? i?.gone;
      return typeof i?.spaceId === "string" && !!taskId && !houseOver(i.spaceId) && deleted(i.spaceId, taskId) === 0;
    },
    applyUpsert: takeHouseTaskItem,
    applyRemove: drop,
    pruneNoted: () => ownHouseTaskItems().filter((i) => i.task && deleted(i.spaceId, i.task.id) > 0 && drop(i.id)).map((i) => i.id),
    readState: ownHouseTaskItems,
    afterApply: (items, removed) => {
      for (const spaceId of new Set([...items.map((i) => i.spaceId), ...removed.map((id) => id.split("~")[1])])) {
        window.dispatchEvent(new CustomEvent("aregoland:room-tasks-changed", { detail: { spaceId, kind: "own" } }));
      }
    },
  });
  // Devices linked before 7167 only ask for what changed since: what lies here is offered once.
  if (readLocal(OFFERED_KEY)) return;
  for (const item of ownHouseTaskItems()) syncUpsert(POT_HOUSE_TASK, item);
  writeLocal(OFFERED_KEY, "1");
}
