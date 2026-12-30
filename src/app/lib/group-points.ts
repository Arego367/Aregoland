/**
 * Points of a Circle group (Vision#124, card 11.78): what {@link points.ts}
 * keeps, between the members ({@link shared-points.ts}).
 *
 * WHICH TASKS GAVE POINTS is reconciled, not hooked in: whenever tasks or
 * points change, `settlePoints` compares my finished tasks of the group with
 * what is booked. It does not matter where or by whose yes one became done.
 *
 * THE MANAGER IS GONE: the group's owner follows — every device names the same
 * one, so a receiver can check it.
 *
 * Who I am in a group's points is my ENTRY in the member list, not this
 * device: two devices of mine book the same task under the same id.
 */
import { announceCirclePending, noteCircleParked } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import { whenCards } from "@/app/lib/core/app-core";
import { groupMembershipEnded, isMyGroupEntry } from "@/app/lib/group-membership-ended";
import { kreisDeviceId } from "@/app/lib/identities/kreis-identity";
import { loadGroupMembers, subscribeGroupMembersChanged } from "@/app/lib/menschen-group-members";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { finishedInGroup } from "@/app/lib/task-rewards";
import { loadTasks } from "@/app/lib/tasks";
import { initPointsSync, settlePoints, POINTS_EVENT, type PointsDone, type PointsScope } from "@/app/lib/points";
import { pointsQueue, pointsSendingKey, sharedPoints, type PointsPacket, type Received } from "@/app/lib/shared-points";

export const SEND_POINTS_EVENT = "aregoland-send-points-item";

export interface PendingPointsItem extends PointsPacket {
  groupId: string;
}

export interface SendPoints extends PendingPointsItem {
  recipientDeviceIds: string[];
  /** Delivered without waking anyone. */
  silent?: boolean;
}

/** What waits for a member who is offline. */
const queue = pointsQueue<PendingPointsItem>(
  "points", "group-area",
  (roomId, parked) => (parked ? noteCircleParked(roomId, parked) : announceCirclePending()),
  (p) => circleSending("points", pointsSendingKey(p)),
);
export const loadPointsPending = queue.load;
export const listPointsPendingRooms = queue.rooms;
export const addPointsPending = queue.add;
export const writePointsPending = queue.write;
export const removePointsPending = queue.remove;

const memberIds = (groupId: string): string[] => loadGroupMembers(groupId).map((m) => m.deviceId);
const isDevice = (a: string, b: string): boolean => a === b || isSenderAccountProven(a, b);

/** My entry in the member list; `null` when this device does not speak there. */
export function myPointsId(groupId: string): string | null {
  const me = kreisDeviceId(groupId);
  if (!me) return null;
  const members = memberIds(groupId);
  // The first of mine: a list that names two of my devices still counts me once.
  return members.find((m) => m === me || isMyGroupEntry(m, me)) ?? me;
}

const shared = sharedPoints<PendingPointsItem>({
  prefix: "group:",
  me: myPointsId,
  members: memberIds,
  same: (a, b) => isDevice(a, b) || isMyGroupEntry(a, b),
  over: groupMembershipEnded,
  heirOf: (groupId, manager) => {
    const members = loadGroupMembers(groupId);
    if (members.length === 0 || members.some((m) => isDevice(m.deviceId, manager))) return undefined;
    return (members.find((m) => m.role === "owner") ?? members[0]).deviceId;
  },
  mayCreate: () => true,
  send: (groupId, packet, to, silent) => {
    if (typeof window === "undefined") return;
    const detail: SendPoints = { groupId, ...packet, recipientDeviceIds: to, ...(silent ? { silent } : {}) };
    window.dispatchEvent(new CustomEvent(SEND_POINTS_EVENT, { detail }));
  },
  waitsFor: (p, groupId) => p.groupId === groupId,
  queue,
});

export const groupPoints = (groupId: string): PointsScope => shared.scopeOf(groupId);
/** Do something in a group's points and tell the members. */
export const inGroupPoints = (groupId: string, act: (scope: PointsScope, me: string) => PointsDone): PointsDone => shared.act(groupId, act);
/** A member who joined asks for what is here (`group-catch-up.ts`): answers how many records went. */
export const answerGroupPoints = shared.answer;
/** `news`: the person should hear of it. */
export const receiveGroupPoints = ({ groupId, ...packet }: PendingPointsItem, sender: string): Received => shared.receive(groupId, packet, sender);
export const removeGroupPointsLocal = shared.removeLocal;
export function moveGroupPointsLocal(from: string, to: string): void {
  if (from && to && from !== to) shared.moveLocal(from, to, (p) => ({ ...p, groupId: to }));
}

// ── My finished tasks ───────────────────────────────────────────────────────

function settleAll(): void {
  const groups = shared.withPoints();
  if (groups.length === 0) return;
  const tasks = loadTasks();
  for (const g of groups) inGroupPoints(g, (scope, me) => settlePoints(scope, me, finishedInGroup(tasks, g, me)));
}

let wired = false;
/** App start: the pots, and from here on my points follow my tasks. */
export function initGroupPointsSync(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  initPointsSync();
  void whenCards().then(() => {
    let due: ReturnType<typeof setTimeout> | null = null;
    // A burst of changes (a list synced, my own booking) is one look.
    const soon = () => {
      due ??= setTimeout(() => { due = null; settleAll(); }, 300);
    };
    window.addEventListener("aregoland-tasks-changed", soon);
    window.addEventListener(POINTS_EVENT, soon);
    subscribeGroupMembersChanged((groupId) => { for (const g of groupId ? [groupId] : shared.withPoints()) shared.tend(g); });
    for (const g of shared.withPoints()) shared.tend(g);
    soon();
  });
}
