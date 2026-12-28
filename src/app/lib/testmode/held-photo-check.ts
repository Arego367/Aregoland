/**
 * 7128 (card 4 4.81, card 11 11.20): what arrives while a shared task still
 * waits for „Annehmen" is here right after it — its photo and the answers of
 * other members — and the photo goes with a no.
 *
 * A made-up sharer; the packets are fed to the same doors the line uses,
 * nothing is sent, and the tasks, photos and notes go again. A child under 12
 * is never asked, so there is nothing to wait there.
 */
import '@/app/hooks/use-p2p-handlers';
import { whenCards } from '@/app/lib/core/app-core';
import { deleteAttachmentsForGroup, deleteTaskAttachments, fileReceivedAttachment, hasAttachment, isAttachmentSenderAdmitted, newAttachmentId, putAttachment } from '@/app/lib/group-attachments';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { NO_NAME } from '@/app/lib/shareable-name';
import { acceptPendingShareResult, DECLINED_SHARES_KEY, declinePendingShare, gateIncomingShare, keepBehindShare, removePendingShare, shareIdOf, withdrawHeldShare, type GateResult, type ShareKind } from '@/app/lib/share-consent';
import { handleTaskStatusUpdate } from '@/app/lib/task-invitations';
import { loadTaskLists, loadTasks, removeTask, removeTaskList, updateTask, updateTaskList } from '@/app/lib/tasks';
import { loadIdentity } from '@/app/auth/identity';
import type { Task, TaskList } from '@/app/types';

const AT = '2026-11-10T08:00:00.000Z';
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

export class HeldPhotoCheck {
  private readonly from: string;
  private readonly other: string;
  private readonly tasks: string[] = [];
  private readonly lists: string[] = [];
  private readonly shares: string[] = [];
  private readonly containers: { id: string; scope: 'group' | 'task' }[] = [];

  constructor(private readonly nonce: string) {
    this.from = `tm-held-from-${nonce}`;
    this.other = `tm-held-other-${nonce}`;
  }

  private task(name: string, photo?: string, listId?: string, id = `tm-held-${name}-${this.nonce}`): Task {
    this.tasks.push(id);
    const me = loadIdentity()?.deviceId ?? 'tm-held-me';
    return {
      id, title: 'Testlauf: Regal', status: 'open', createdAt: AT, updatedAt: AT, invitedBy: this.from,
      invitedMembers: [me, this.other].map((deviceId) => ({ deviceId, name: NO_NAME, status: 'open' as const, updatedAt: AT })),
      ...(photo ? { photos: [{ attachmentId: photo, mime: 'image/gif' }] } : {}),
      ...(listId ? { listId } : {}),
    } as Task;
  }

  private gate(kind: ShareKind, objectId: string, msg: unknown): GateResult {
    this.shares.push(shareIdOf(kind, objectId));
    return gateIncomingShare({ kind, objectId, fromDeviceId: this.from, peerId: this.from, title: 'Testlauf', payload: { msg, peerId: this.from, asDeviceId: loadIdentity()?.deviceId } });
  }

  private appointment(eventId: string): GateResult {
    this.shares.push(shareIdOf('calendar', eventId));
    return gateIncomingShare({ kind: 'calendar', objectId: eventId, fromDeviceId: this.from, peerId: this.from, title: 'Testlauf', payload: { invite: { eventId, title: 'Testlauf' } } });
  }

  private share(task: Task): void {
    const got = this.gate('task', task.id, { _t: 'task_invite', taskId: task.id, senderDeviceId: this.from, senderName: NO_NAME, task, members: task.invitedMembers });
    if (got !== 'held') throw new Error(`the first share of a contact is „${got}", not held`);
  }

  private admitted(task: string, attachmentId: string, by = this.from): boolean {
    const head = { attachmentId, senderDeviceId: by, groupId: task, scope: 'task' as const };
    return isAttachmentSenderAdmitted(head, by);
  }

  /** As the line does it: the head is asked, then the whole photo is filed. */
  private async bring(task: string, photo: string): Promise<void> {
    if (!this.admitted(task, photo)) throw new Error('the photo of a task that waits for „Annehmen" is refused');
    await fileReceivedAttachment(photo, { dataUrl: PIXEL, mime: 'image/gif', groupId: task, scope: 'task' });
    if (!(await hasAttachment(photo))) throw new Error('the photo was not stored');
  }

  private accept(kind: ShareKind, objectId: string): void {
    const said = acceptPendingShareResult(shareIdOf(kind, objectId));
    if (said !== 'accepted') throw new Error(`„Annehmen" came to „${said}"`);
  }

  /** The photo comes before the yes; after it the task stands there with it. */
  async photo(): Promise<void> {
    const photo = newAttachmentId();
    const task = this.task('photo', photo);
    if (this.admitted(task.id, photo)) throw new Error('a photo for a task nobody shared is taken');
    this.share(task);
    if (this.admitted(task.id, newAttachmentId())) throw new Error('a photo the waiting task does not name is taken');
    if (this.admitted(task.id, photo, `tm-held-stranger-${this.nonce}`)) throw new Error("a stranger's photo for the waiting task is taken");
    await this.bring(task.id, photo);
    this.accept('task', task.id);
    const here = loadTasks().find((t) => t.id === task.id);
    if (here?.photos?.[0]?.attachmentId !== photo) throw new Error('the accepted task does not name its photo');
    if (!(await hasAttachment(photo))) throw new Error('the photo is gone after „Annehmen"');
  }

  /** The same for a photo on an entry of a waiting list. */
  async list(): Promise<void> {
    const listId = `tm-held-list-${this.nonce}`;
    this.lists.push(listId);
    const photo = newAttachmentId();
    const entry = this.task('entry', photo, listId);
    const list = { id: listId, title: 'Testlauf: Liste', items: [entry], createdAt: AT, updatedAt: AT, invitedBy: this.from, invitedMembers: entry.invitedMembers } as unknown as TaskList;
    const got = this.gate('task_list', listId, { _t: 'task_list_invite', listId, senderDeviceId: this.from, senderName: NO_NAME, list });
    if (got !== 'held') throw new Error(`the first list of a contact is „${got}", not held`);
    await this.bring(entry.id, photo);
    this.accept('task_list', listId);
    if (!loadTasks().some((t) => t.id === entry.id) || !(await hasAttachment(photo))) throw new Error('the entry of the accepted list has no photo');
  }

  /** What another member did meanwhile stands there right after the yes. */
  async answers(): Promise<void> {
    const task = this.task('answers');
    this.share(task);
    const msg = { _t: 'task_status_update' as const, taskId: task.id, deviceId: this.other, name: NO_NAME, status: 'done' as const, updatedAt: '2026-11-10T09:00:00.000Z' };
    if (!keepBehindShare(task.id, undefined, 'answer', () => { handleTaskStatusUpdate(msg, this.other); })) throw new Error('the answer does not wait behind the share');
    if (keepBehindShare(`tm-held-none-${this.nonce}`, undefined, 'answer', () => {})) throw new Error('an answer to nothing waits');
    this.accept('task', task.id);
    const state = loadTasks().find((t) => t.id === task.id)?.invitedMembers?.find((m) => m.deviceId === this.other)?.status;
    if (state !== 'done') throw new Error(`the other member's „done" reads „${state}" after „Annehmen"`);
  }

  /** With a no the photo goes too. */
  async declined(): Promise<void> {
    const photo = newAttachmentId();
    const task = this.task('declined', photo);
    this.share(task);
    await this.bring(task.id, photo);
    if (!declinePendingShare(shareIdOf('task', task.id))) throw new Error('the share could not be declined');
    if (!(await this.gone(photo))) throw new Error('the photo of the declined task stays');
    if (this.admitted(task.id, photo)) throw new Error('the photo of the declined task is taken again');
  }

  private async gone(photo: string): Promise<boolean> {
    for (let i = 0; i < 40 && (await hasAttachment(photo)); i++) await new Promise((r) => setTimeout(r, 50));
    return !(await hasAttachment(photo));
  }

  /**
   * The sharer chooses the task's id and the photo ids it names: a share under
   * the id of a group, or of a house task's photos, takes nothing of theirs
   * with it, neither withdrawn nor declined — and its own photo still goes.
   */
  async foreign(): Promise<void> {
    for (const end of ['withdrawn', 'declined'] as const) {
      for (const scope of ['group', 'task'] as const) {
        const id = scope === 'group' ? `tm-held-group-${end}-${this.nonce}` : `room~tm-held-house-${end}-${this.nonce}~t1`;
        const what = scope === 'group' ? "the group's" : "the house task's";
        this.containers.push({ id, scope });
        const [theirs, unnamed, own] = [newAttachmentId(), newAttachmentId(), newAttachmentId()];
        for (const a of [theirs, unnamed]) {
          if (!(await putAttachment(a, { dataUrl: PIXEL, mime: 'image/gif', groupId: id, scope }))) throw new Error('the photo to keep was not stored');
        }
        const task = this.task('foreign', theirs, undefined, id);
        task.photos?.push({ attachmentId: own, mime: 'image/gif' });
        this.share(task);
        if (scope === 'group') await this.bring(id, own);
        const ended = end === 'declined' ? declinePendingShare(shareIdOf('task', id)) : withdrawHeldShare('task', id, this.from);
        if (!ended) throw new Error(`the share could not be ${end}`);
        // The own photo of the share going says the deletion ran; a house's container takes no run at all.
        if (scope === 'group' && !(await this.gone(own))) throw new Error(`the photo of the ${end} task stays`);
        if (scope === 'task') await new Promise((r) => setTimeout(r, 300));
        if (!(await hasAttachment(theirs)) || !(await hasAttachment(unnamed))) throw new Error(`${what} photo went with a ${end} share`);
      }
    }
  }

  /** The eleventh share of one person is not lost: its sender keeps it, and it comes in once there is room. */
  async full(): Promise<void> {
    const all = Array.from({ length: 11 }, (_, i) => `tm-held-full-${i}-${this.nonce}`);
    const got = all.map((id) => this.appointment(id));
    if (got.slice(0, 10).some((g) => g !== 'held')) throw new Error(`the first ten read ${got.join()}`);
    if (got[10] !== 'full') throw new Error(`the eleventh is „${got[10]}", not „full"`);
    removePendingShare(shareIdOf('calendar', all[0]));
    const again = this.appointment(all[10]);
    if (again !== 'held') throw new Error(`with room again it is „${again}"`);
  }

  async clean(): Promise<void> {
    await whenCards();
    for (const id of this.shares) removePendingShare(id);
    for (const id of this.lists) {
      if (!loadTaskLists().some((l) => l.id === id)) continue;
      // Unshared first, so nothing leaves this device.
      updateTaskList(id, { invitedMembers: undefined, invitedBy: undefined } as Parameters<typeof updateTaskList>[1]);
      removeTaskList(id);
    }
    for (const id of this.tasks) {
      if (loadTasks().some((t) => t.id === id)) {
        updateTask(id, { invitedMembers: undefined, invitedBy: undefined });
        removeTask(id);
      }
      await deleteTaskAttachments(id);
    }
    for (const c of this.containers) await deleteAttachmentsForGroup(c.id, c.scope);
    const notes = JSON.parse(readLocal(DECLINED_SHARES_KEY) ?? '[]') as unknown[];
    const kept = notes.filter((n) => !(typeof n === 'string' && n.includes(this.nonce)));
    if (kept.length === 0) dropLocal(DECLINED_SHARES_KEY);
    else if (kept.length !== notes.length) writeLocal(DECLINED_SHARES_KEY, JSON.stringify(kept));
  }
}
