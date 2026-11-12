import type { Task, TaskPhoto } from "@/app/types";
import { announceAttachment, getAttachment, putAttachment } from "@/app/lib/group-attachments";

/**
 * „Fotos (optional)" of a task (card 0.1.119, 4698). The editor hands back
 * every photo the task keeps — a new one with its picture, a kept one by its
 * reference. The bytes lie in the attachment store and go as chunks to the
 * task's people, exactly as the report's proof photo does (5.60); on the task
 * only the reference travels.
 */
export interface EditorTaskPhoto {
  attachmentId: string;
  mime: string;
  /** Only on a photo picked in this editor; a kept one is read from the store. */
  dataUrl?: string;
}

/** The references the task keeps; `undefined` without a photo. */
export function taskPhotoRefs(photos: readonly EditorTaskPhoto[] | undefined): TaskPhoto[] | undefined {
  if (!photos?.length) return undefined;
  return photos.map((p) => ({ attachmentId: p.attachmentId, mime: p.mime }));
}

/**
 * Store the new photos here and send every photo of the task to its people
 * (after the task itself, so their device knows the task the photo belongs
 * to). A kept photo goes again: someone added since needs it as well.
 */
export function storeAndSendTaskPhotos(
  task: Task,
  photos: readonly EditorTaskPhoto[] | undefined,
  recipientDeviceIds: readonly string[],
  speakerDeviceId: string | null,
): void {
  if (!photos?.length) return;
  const to = [...new Set(recipientDeviceIds)];
  for (const p of photos) {
    void (async () => {
      const blob = p.dataUrl
        ? { dataUrl: p.dataUrl, mime: p.mime, groupId: task.id, scope: "task" as const }
        : await getAttachment(p.attachmentId);
      if (!blob) return;
      if (p.dataUrl) await putAttachment(p.attachmentId, blob);
      if (to.length > 0 && speakerDeviceId) announceAttachment(p.attachmentId, { ...blob, groupId: task.id, scope: "task" }, to, speakerDeviceId);
    })();
  }
}
