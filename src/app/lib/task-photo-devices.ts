/**
 * 7167 (cards 6.34, 10.14a): the photos of a house's tasks on every own device
 * of a member.
 *
 * A task carries only a reference; the bytes go out once, when the photo is
 * added, to the devices known then. A device linked later got the task (pot
 * `house_task`) and never the picture. Now a device looks which photos its
 * tasks name and it does not hold, and asks an own device that is here and
 * reports to hold them (`media-holders.ts`), without anybody tapping.
 *
 * Both the ask and the bytes travel live only: never in the outbox, the full
 * state or the Nest. Nothing is noted either — what is missing follows from
 * the tasks themselves, so an ask that got no answer is made again the next
 * time an own device comes. A few at a time, so a house full of photos does
 * not fill the line. Bytes nobody here asked for are not taken.
 */
import { getDeviceSync, OWN_DEVICES_PRESENT_EVENT } from "@/app/lib/device-sync";
import { loadIdentity } from "@/app/auth/identity";
import { getAttachment, listAttachmentIds, putReceivedAttachment } from "@/app/lib/group-attachments";
import { MEDIA_HOLDERS_CHANGED_EVENT, mediaHoldersOf } from "@/app/lib/media-holders";
import { loadRoomTasks, roomTaskPhotoContainer } from "@/app/lib/room-tasks";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { SPACES_CHANGED_EVENT } from "@/app/lib/spaces-events";
import { definePot, registerSyncPot, syncResend } from "@/app/lib/sync-engine";

export interface TaskPhotoAsk {
  /** The photo (`att-…`). */
  id: string;
  /** The own device that is to answer. */
  to: string;
  updatedAt: string;
}

export interface TaskPhotoBytes {
  id: string;
  dataUrl: string;
  updatedAt: string;
}

const POT_ASK = definePot<TaskPhotoAsk>("task_photo_ask");
const POT_BYTES = definePot<TaskPhotoBytes>("task_photo");

/** Asks on their way at the same time. */
const AT_ONCE = 3;
/** Without an answer after this long the next photo has its turn. */
const ANSWER_MS = 20_000;
/** Events come in bursts (a first state, a presence change): one look for all of them. */
const GATHER_MS = 1_000;

/** Every photo the house tasks here name, with the container it belongs to. */
function namedPhotos(): Map<string, string> {
  const named = new Map<string, string>();
  for (const space of loadSpaces()) {
    for (const task of loadRoomTasks(space.id)) {
      for (const p of task.photos ?? []) named.set(p.attachmentId, roomTaskPhotoContainer(space.id, task.id));
    }
  }
  return named;
}

/** The photos a task here names and this device does not hold. A store that cannot be read misses nothing. */
export async function missingTaskPhotos(): Promise<string[]> {
  const named = namedPhotos();
  if (named.size === 0) return [];
  try {
    const held = new Set(await listAttachmentIds());
    return [...named.keys()].filter((id) => !held.has(id));
  } catch {
    return [];
  }
}

/** What this device answers to an ask; `null` when it was not meant or holds nothing. */
export async function answerTaskPhotoAsk(ask: TaskPhotoAsk, me: string | null): Promise<TaskPhotoBytes | null> {
  if (!me || ask?.to !== me || typeof ask.id !== "string") return null;
  const blob = await getAttachment(ask.id);
  // Only a task's photo: what else lies in this store has its own way (10.14a).
  if (blob?.scope !== "task" || !blob.dataUrl) return null;
  return { id: ask.id, dataUrl: blob.dataUrl, updatedAt: new Date().toISOString() };
}

const PICTURE = /^data:(image\/[a-z0-9.+-]+);base64,/i;

/** Bytes from an own device: kept only while a task here names the photo — it may be gone by now. */
export async function takeTaskPhoto(bytes: TaskPhotoBytes): Promise<boolean> {
  const groupId = namedPhotos().get(bytes?.id);
  const mime = PICTURE.exec(typeof bytes?.dataUrl === "string" ? bytes.dataUrl.slice(0, 100) : "")?.[1];
  if (!groupId || !mime) return false;
  return putReceivedAttachment(bytes.id, { dataUrl: bytes.dataUrl, mime, groupId, scope: "task" });
}

/** The photos asked for, with the timer that gives an ask up. */
const asked = new Map<string, ReturnType<typeof setTimeout>>();
let waiting: string[] = [];
/** Asked in vain: again only when an own device comes or reports what it holds, not at every save of a house. */
const inVain = new Set<string>();

function askNext(): void {
  const present = new Set(getDeviceSync().presentOwnDeviceIds());
  while (asked.size < AT_ONCE && waiting.length > 0) {
    const id = waiting.shift()!;
    if (asked.has(id) || inVain.has(id)) continue;
    const to = mediaHoldersOf(id).find((device) => present.has(device));
    if (!to) continue;
    asked.set(id, setTimeout(() => settled(id, false), ANSWER_MS));
    syncResend(POT_ASK, { id, to, updatedAt: new Date().toISOString() });
  }
}

function settled(id: string, here: boolean): void {
  if (!here) inVain.add(id);
  clearTimeout(asked.get(id));
  asked.delete(id);
  askNext();
}

let look: ReturnType<typeof setTimeout> | null = null;
/** Something changed that may bring a missing photo closer. */
export function lookForTaskPhotos(): void {
  look ??= setTimeout(() => {
    look = null;
    if (getDeviceSync().presentOwnDeviceIds().length === 0) return;
    void missingTaskPhotos().then((ids) => { waiting = ids; askNext(); });
  }, GATHER_MS);
}

let wired = false;
/** Once, at start, after the pots of the house tasks and the holders. */
export function initTaskPhotoDevices(): void {
  if (wired) return;
  wired = true;
  const live = { applyRemove: () => false, readState: () => [], volatileItem: () => true };
  registerSyncPot<TaskPhotoAsk>({
    ...live,
    pot: POT_ASK,
    idOf: (a) => String(a?.id ?? ""),
    updatedAtOf: (a) => String(a?.updatedAt ?? ""),
    // Nothing is learnt from an ask, so nothing is noted either.
    applyUpsert: (a) => {
      void answerTaskPhotoAsk(a, loadIdentity()?.deviceId ?? null).then((b) => { if (b) syncResend(POT_BYTES, b); });
      return false;
    },
  });
  registerSyncPot<TaskPhotoBytes>({
    ...live,
    pot: POT_BYTES,
    idOf: (b) => String(b?.id ?? ""),
    updatedAtOf: (b) => String(b?.updatedAt ?? ""),
    applyUpsert: async (b) => {
      if (!asked.has(b?.id)) return false;
      settled(b.id, await takeTaskPhoto(b));
      return false;
    },
  });
  for (const event of [OWN_DEVICES_PRESENT_EVENT, MEDIA_HOLDERS_CHANGED_EVENT]) {
    window.addEventListener(event, () => { inVain.clear(); lookForTaskPhotos(); });
  }
  // On a device just linked the tasks can stand before their house: the house's own arrival counts too.
  for (const event of [SPACES_CHANGED_EVENT, "aregoland:room-tasks-changed"]) window.addEventListener(event, lookForTaskPhotos);
  lookForTaskPhotos();
}
