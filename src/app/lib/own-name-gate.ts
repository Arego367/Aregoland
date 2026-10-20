/**
 * 3005e (card 4, Aras 2943t #2): my name on a packet I send — the same rule
 * wherever it travels. It reaches a recipient only if he may see my
 * „Persönliche Daten" ({@link memberListMayCarryMyName}); a packet that goes
 * to a fixed list unchanged follows the strictest of them. Otherwise the field
 * carries {@link NO_NAME} and the receiver resolves me himself (contact,
 * shared profile, AL-ID).
 *
 * A further own identity (a profile, 3301) speaks under the nickname the
 * person gave that profile — that name exists to be shown with it and is not
 * the page's name, so it is not held back here (as `sendOwnKeyToGuests`).
 *
 * The task and list helpers blank MY rows inside a member list / call-off
 * that rides along — the wire copy only; what is stored here stays.
 */
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import { memberListMayCarryMyName, ownRosterDeviceIds } from "@/app/lib/shared-contact-profiles";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import type { Task, TaskList } from "@/app/types";
import type { TaskInviteMessage, TaskListInviteMessage } from "@/app/lib/p2p-manager";

/** May my name (sent as `speakerDeviceId`) reach every one of `recipientIds`? */
export function ownNameMayReach(recipientIds: readonly string[], speakerDeviceId?: string | null): boolean {
  if (furtherIdentityOfDevice(speakerDeviceId)) return true;
  return memberListMayCarryMyName(recipientIds);
}

/** `name` if it may reach all of `recipientIds`, else {@link NO_NAME}. */
export function ownNameTo(
  name: ShareableName,
  recipientIds: readonly string[],
  speakerDeviceId?: string | null,
): ShareableName {
  return name && ownNameMayReach(recipientIds, speakerDeviceId) ? name : NO_NAME;
}

/** A packet whose own name sits in `field`, gated for `recipientIds`. */
export function withOwnNameField<T, K extends keyof T>(
  msg: T,
  field: K,
  recipientIds: readonly string[],
  speakerDeviceId?: string | null,
): T {
  const name = msg[field] as unknown as ShareableName;
  if (!name || ownNameMayReach(recipientIds, speakerDeviceId)) return msg;
  return { ...msg, [field]: NO_NAME };
}

function mineSet(speakerDeviceId?: string | null): Set<string> {
  const own = ownRosterDeviceIds();
  if (speakerDeviceId) own.add(speakerDeviceId);
  return own;
}

/** Everyone a task names — its members and its originator. */
function taskPeople(task: Task): string[] {
  return [...(task.invitedMembers ?? []).map((m) => m.deviceId), ...(task.invitedBy ? [task.invitedBy] : [])];
}

/** My member rows and my call-offs in `task` without a name. */
function blankMineInTask(task: Task, mine: Set<string>): Task {
  const rows = task.invitedMembers;
  const marks = task.cancelMarks;
  const rowsHit = rows?.some((m) => mine.has(m.deviceId) && m.name);
  const marksHit = marks && Object.values(marks).some((m) => mine.has(m.by) && m.name);
  if (!rowsHit && !marksHit) return task;
  return {
    ...task,
    ...(rowsHit ? { invitedMembers: rows!.map((m) => (mine.has(m.deviceId) ? { ...m, name: NO_NAME } : m)) } : {}),
    ...(marksHit ? {
      cancelMarks: Object.fromEntries(Object.entries(marks!).map(([k, m]) => [k, mine.has(m.by) ? { ...m, name: NO_NAME } : m])),
    } : {}),
  };
}

/**
 * `task_invite`: the task (its member list, its call-offs) reaches every
 * member, so the whole-list rule over recipients, members and originator
 * decides — for `senderName`, my rows in `task` and in `members`.
 */
export function taskInviteWithOwnNameGated(msg: TaskInviteMessage, recipientIds: readonly string[]): TaskInviteMessage {
  const speaker = msg.senderDeviceId;
  const people = [...recipientIds, ...taskPeople(msg.task), ...msg.members.map((m) => m.deviceId)];
  if (ownNameMayReach(people, speaker)) return msg;
  const mine = mineSet(speaker);
  return {
    ...msg,
    senderName: NO_NAME,
    task: blankMineInTask(msg.task, mine),
    members: msg.members.map((m) => (mine.has(m.deviceId) && m.name ? { ...m, name: NO_NAME } : m)),
  };
}

/** `task_list_invite`: the list, its members and its items reach every list member. */
export function taskListInviteWithOwnNameGated(msg: TaskListInviteMessage, recipientIds: readonly string[]): TaskListInviteMessage {
  const speaker = msg.senderDeviceId;
  const list: TaskList = msg.list;
  const people = [
    ...recipientIds,
    ...(list.invitedMembers ?? []).map((m) => m.deviceId),
    ...(list.invitedBy ? [list.invitedBy] : []),
    ...(list.items ?? []).flatMap(taskPeople),
  ];
  if (ownNameMayReach(people, speaker)) return msg;
  const mine = mineSet(speaker);
  return {
    ...msg,
    senderName: NO_NAME,
    list: {
      ...list,
      ...(list.invitedMembers ? {
        invitedMembers: list.invitedMembers.map((m) => (mine.has(m.deviceId) && m.name ? { ...m, name: NO_NAME } : m)),
      } : {}),
      ...(list.items ? { items: list.items.map((t) => blankMineInTask(t, mine)) } : {}),
    },
  };
}
