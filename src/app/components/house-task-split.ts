import type { TaskEditorPatch } from "./TaskEditorModal";
import { taskPhotoRefs } from "./task-photos";
import type { RoomTaskOwn } from "@/app/lib/room-tasks";

/**
 * 4894 (card 0.1.119): what a house task holds besides the house's own fields
 * — the visibility switch, the reminder rows, the priority and the colour.
 * Each one written as it stands, so clearing one clears it on the task.
 */
export function houseTaskFields(patch: TaskEditorPatch) {
  return {
    visibleToAll: patch.visibleToAll !== false,
    reminders: patch.reminders,
    priority: patch.priority,
    color: patch.color,
    requiresApproval: patch.requiresApproval,
    photos: taskPhotoRefs(patch.photos),
  };
}

/** 4894u: this device's own choices on a house task — never on the RoomTask. */
export function houseTaskOwn(patch: TaskEditorPatch): RoomTaskOwn {
  return { listId: patch.listId, timeBlockId: patch.timeBlockId, dependsOn: patch.dependsOn ?? undefined };
}
