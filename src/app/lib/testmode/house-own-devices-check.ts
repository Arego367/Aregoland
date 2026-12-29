/**
 * 7167 (cards 6.9, 6.68, 6.100) — in a house a right is the person's, not the
 * one device's; run by `house.own-devices`. This device is a further device of
 * a member. `rooms` draws the real „Meine Räume" tab off-screen: the rooms the
 * member made or moderates on whichever of their devices, nobody else's.
 * `access` asks who may enter a closed room and what the org chart and the
 * house sync show of it. `tasks` puts a task for the member into a made-up
 * house and looks for it among this device's own house tasks (Alltag).
 * `sent`: a house task goes to every device of every other member, a hidden one
 * whole only to every device of its people, and never as a member's packet to
 * my own devices. `linked`: what this device holds of the house's tasks and
 * comments, taken by a device that has none of it, stands there complete; once
 * deleted it stays away. `photos`: a task's photo that is not here is found
 * missing, the own device that holds it (this one) answers the ask, an ask for
 * another device or a group's photo is left alone, and the bytes land in the
 * task's container — but not once the task is gone.
 * No server knows the house; nothing is sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import MyRoomsTab from '@/app/components/spaces/MyRoomsTab';
import { houseRolesAct, houseText } from '@/app/lib/core/house-core';
import { buildOrgTree } from '@/app/lib/org-tree';
import { canAccessRoom } from '@/app/lib/room-membership';
import { dropHouseTaskItem, ownHouseTaskItems, roomTaskTargets, takeHouseTaskItem } from '@/app/lib/room-task-devices';
import { deleteAttachment, getAttachment, newAttachmentId, putAttachment } from '@/app/lib/group-attachments';
import { answerTaskPhotoAsk, missingTaskPhotos, takeTaskPhoto } from '@/app/lib/task-photo-devices';
import {
  addRoomTask, addRoomTaskComment, getRoomTask, loadRoomMemberIds, loadRoomTaskComments, loadRoomTasks, removeRoomTask, roomTaskFullRecipients,
  roomTaskPhotoContainer, saveRoomTasks,
} from '@/app/lib/room-tasks';
import { loadMyAssignedRoomTasks } from '@/app/lib/room-tasks-aggregator';
import { filterRoomsForRecipient, type Room, type Space } from '@/app/lib/spaces-domain';
import { dropMadeUpHouse, layMadeUpHouse, NOBODY } from '@/app/lib/testmode/made-up-house';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const HOUSE = 'testlauf-eigene-geraete';
const MEMBER = 'testlauf-mitglied';
const THIRD = 'testlauf-drittgeraet';
const OTHER = 'testlauf-andere';
const OTHER_2 = 'testlauf-andere-zwei';
const THIRD_PERSON = 'testlauf-dritte';

export type OwnDevicesStep = 'rooms' | 'access' | 'tasks' | 'sent' | 'linked' | 'photos';

function house(me: string): Space {
  const at = new Date(0).toISOString();
  const room = (id: string, more: Partial<Room>) => ({
    id, spaceId: HOUSE, name: id, memberIds: [], channels: [], createdAt: at, orgVisibility: 'room_members', ...more,
  });
  return {
    id: HOUSE, name: 'Prüf-Haus', founderId: 'testlauf-gruender', createdAt: at,
    members: [
      { deviceId: MEMBER, displayName: 'Testlauf', role: 'member', joinedAt: at, memberDevices: { devices: [{ deviceId: me }, { deviceId: THIRD }], issuedAt: at } },
      { deviceId: OTHER, displayName: 'Testlauf Andere', role: 'member', joinedAt: at },
    ],
    rooms: [
      room('raum-mitglied', { creatorId: MEMBER }), room('raum-hier', { creatorId: me }), room('raum-drittgeraet', { creatorId: THIRD }),
      room('raum-moderiert', { creatorId: OTHER, moderatorId: MEMBER }), room('raum-dabei', { creatorId: OTHER, memberIds: [MEMBER] }),
      room('raum-fremd', { creatorId: OTHER }),
    ],
  } as unknown as Space;
}

const LED = ['raum-mitglied', 'raum-hier', 'raum-drittgeraet', 'raum-moderiert'];
const SEEN = [...LED, 'raum-dabei'];

function same(what: string, got: string[], want: string[]): void {
  if ([...got].sort().join() !== [...want].sort().join()) throw new Error(`${what}: ${got.join(', ') || 'nichts'} statt ${want.join(', ')}`);
}

export async function checkOwnDevices(step: OwnDevicesStep, me: string, signal: AbortSignal): Promise<void> {
  if (step === 'photos') return photos(me);
  if (step === 'rooms') return rooms(me, signal);
  if (step === 'access') return access(me);
  if (step === 'tasks') return tasks(me);
  return delivery(step, me);
}

function rooms(me: string, signal: AbortSignal): void {
  const space = house(me);
  const nothing = () => {};
  for (const device of [me, MEMBER, THIRD]) {
    const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden');
    try {
      flushSync(() => root.render(createElement(MyRoomsTab, {
        selectedSpace: space, myDeviceId: device, setActiveTab: nothing, setOpenRoom: nothing, openRoomMembers: nothing,
      })));
      const names = new Set((space.rooms ?? []).map((r) => r.name));
      same(`„Meine Räume“ auf ${device === me ? 'diesem' : 'einem anderen eigenen'} Gerät`,
        [...host.querySelectorAll('span')].map((s) => s.textContent ?? '').filter((s) => names.has(s)), LED);
    } finally { done(); }
  }
}

function access(me: string): void {
  const space = house(me);
  const all = space.rooms ?? [];
  for (const device of [me, MEMBER, THIRD]) {
    same('betreten darf', all.filter((r) => canAccessRoom(all, r, device, space.members)).map((r) => r.id), SEEN);
    same('das Organigramm zeigt', buildOrgTree(all, { viewerDeviceId: device, spaceMembers: space.members, founderId: space.founderId }).map((n) => n.room.id), SEEN);
    same('der Haus-Abgleich bringt', filterRoomsForRecipient(all, device, space.members, space.founderId).map((r) => r.id), SEEN);
  }
  same('eine andere Person betritt', all.filter((r) => canAccessRoom(all, r, OTHER, space.members)).map((r) => r.id), ['raum-moderiert', 'raum-dabei', 'raum-fremd']);
}

function tasks(me: string): void {
  dropMadeUpHouse(HOUSE);
  layMadeUpHouse({ id: HOUSE, me, owner: MEMBER, role: 'member', others: [OTHER] });
  const laid: string[] = [];
  try {
    const lay = (title: string, to: string) => {
      const task = addRoomTask(HOUSE, { title, assignedTo: [to], proofRequired: false, proofVisibility: 'requester_and_assignee', tags: [], createdBy: OTHER });
      laid.push(task.id);
      return task.id;
    };
    const mine = [lay('Testlauf für mich', MEMBER), lay('Testlauf für dieses Gerät', me)];
    lay('Testlauf für andere', OTHER);
    same('eigene Haus-Aufgaben', loadMyAssignedRoomTasks(me).filter((e) => e.space.id === HOUSE).map((e) => e.task.id), mine);
  } finally {
    for (const id of laid) removeRoomTask(HOUSE, id);
    dropMadeUpHouse(HOUSE);
  }
}

function delivery(step: 'sent' | 'linked', me: string): void {
  dropMadeUpHouse(HOUSE);
  layMadeUpHouse({ id: HOUSE, me, owner: MEMBER, role: 'member', others: [{ deviceId: OTHER, devices: [OTHER_2] }, THIRD_PERSON] });
  const laid: string[] = [];
  const lay = (title: string, more: { visibleToAll?: boolean } = {}) => {
    const task = addRoomTask(HOUSE, { title, assignedTo: [OTHER], proofRequired: false, proofVisibility: 'requester_and_assignee', tags: [], createdBy: MEMBER, ...more });
    laid.push(task.id);
    return task;
  };
  try {
    if (step === 'sent') sent(me, lay); else linked(lay);
  } finally {
    for (const id of laid) removeRoomTask(HOUSE, id);
    dropMadeUpHouse(HOUSE);
  }
}

type Lay = (title: string, more?: { visibleToAll?: boolean }) => ReturnType<typeof addRoomTask>;

function sent(me: string, lay: Lay): void {
  const to = (ids: string[]) => roomTaskTargets(HOUSE, ids, me).filter((id) => id !== NOBODY);
  same('eine Haus-Aufgabe geht an', to(roomTaskFullRecipients(HOUSE, lay('Testlauf für alle'))), [OTHER, OTHER_2, THIRD_PERSON]);
  same('Kommentar und Löschung gehen an', to(loadRoomMemberIds(HOUSE)), [OTHER, OTHER_2, THIRD_PERSON]);
  same('eine nicht für alle sichtbare Aufgabe geht ganz an', to(roomTaskFullRecipients(HOUSE, lay('Testlauf nur für eine', { visibleToAll: false }))), [OTHER, OTHER_2]);
}

/** One grey pixel. */
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAICAgAAAACwAAAAAAQABAAACAkQBADs=';

async function photos(me: string): Promise<void> {
  dropMadeUpHouse(HOUSE);
  layMadeUpHouse({ id: HOUSE, me, owner: MEMBER, role: 'member', others: [OTHER] });
  const [photo, group] = [newAttachmentId(), newAttachmentId()];
  const task = addRoomTask(HOUSE, {
    title: 'Testlauf mit Foto', assignedTo: [MEMBER], proofRequired: false, proofVisibility: 'requester_and_assignee', tags: [], createdBy: MEMBER,
    photos: [{ attachmentId: photo, mime: 'image/gif' }],
  });
  const container = roomTaskPhotoContainer(HOUSE, task.id);
  const at = new Date().toISOString();
  const missing = async () => (await missingTaskPhotos()).includes(photo);
  try {
    if (!(await missing())) throw new Error('ein fehlendes Foto fällt nicht auf');
    if (!(await putAttachment(photo, { dataUrl: PIXEL, mime: 'image/gif', groupId: container, scope: 'task' }))) throw new Error('das Foto ließ sich nicht ablegen');
    await putAttachment(group, { dataUrl: PIXEL, mime: 'image/gif', groupId: 'testlauf-gruppe' });
    if (await missing()) throw new Error('ein vorhandenes Foto gilt als fehlend');
    const answer = await answerTaskPhotoAsk({ id: photo, to: me, updatedAt: at }, me);
    if (answer?.dataUrl !== PIXEL) throw new Error('das Gerät mit dem Foto antwortet nicht');
    if (await answerTaskPhotoAsk({ id: photo, to: THIRD, updatedAt: at }, me)) throw new Error('eine Frage an ein anderes Gerät wird beantwortet');
    if (await answerTaskPhotoAsk({ id: group, to: me, updatedAt: at }, me)) throw new Error('das Foto einer Gruppe geht auf diesem Weg hinaus');
    // The device that was linked later: the task is here, its photo is not.
    await deleteAttachment(photo);
    await takeTaskPhoto({ ...answer, dataUrl: 'data:text/html;base64,PGI+' });
    if (!(await missing())) throw new Error('etwas anderes als ein Bild wird abgelegt');
    if (!(await takeTaskPhoto(answer))) throw new Error('das Foto ließ sich nicht übernehmen');
    const laid = await getAttachment(photo);
    if (laid?.dataUrl !== PIXEL || laid.groupId !== container || laid.scope !== 'task') throw new Error('das geholte Foto liegt nicht bei seiner Aufgabe');
    await deleteAttachment(photo);
    removeRoomTask(HOUSE, task.id);
    if (await takeTaskPhoto(answer)) throw new Error('das Foto einer gelöschten Aufgabe wird noch abgelegt');
  } finally {
    await deleteAttachment(photo);
    await deleteAttachment(group);
    removeRoomTask(HOUSE, task.id);
    dropMadeUpHouse(HOUSE);
  }
}

function linked(lay: Lay): void {
  const task = lay('Testlauf von früher');
  addRoomTaskComment(HOUSE, { roomTaskId: task.id, authorId: OTHER, text: 'Testlauf Kommentar' });
  const offered = ownHouseTaskItems().filter((i) => i.spaceId === HOUSE);
  same('angeboten werden', offered.map((i) => i.id.slice(0, 1)), ['t', 'c']);
  // The device that was linked later: it has the house and none of its tasks.
  saveRoomTasks(HOUSE, []);
  houseRolesAct('saveRoomTaskComments', { spaceId: houseText(HOUSE), comments: houseText([]) });
  for (const i of [...offered].reverse()) takeHouseTaskItem(i);
  same('auf dem neuen Gerät stehen Aufgaben', loadRoomTasks(HOUSE).map((t) => t.title), [task.title]);
  same('auf dem neuen Gerät stehen Kommentare', loadRoomTaskComments(HOUSE).map((c) => c.text), ['Testlauf Kommentar']);
  if (offered.some((i) => takeHouseTaskItem(i) && !i.comment)) throw new Error('derselbe Stand gilt noch einmal als neu');
  takeHouseTaskItem({ ...offered[0], updatedAt: task.updatedAt, task: undefined, gone: task.id });
  if (getRoomTask(HOUSE, task.id)) throw new Error('eine mir entzogene Aufgabe bleibt auf dem anderen Gerät');
  if (!takeHouseTaskItem(offered[0])) throw new Error('eine wieder sichtbare Aufgabe kommt nicht zurück');
  dropHouseTaskItem(offered[0].id, Date.now());
  for (const i of offered) takeHouseTaskItem(i);
  same('nach dem Löschen stehen da', [...loadRoomTasks(HOUSE), ...loadRoomTaskComments(HOUSE)].map((x) => x.id), []);
}
