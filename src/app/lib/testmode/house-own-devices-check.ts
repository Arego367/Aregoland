/**
 * 7167 (cards 6.9, 6.68, 6.100) — in a house a right is the person's, not the
 * one device's; run by `house.own-devices`. This device is a further device of
 * a member. `rooms` draws the real „Meine Räume" tab off-screen: the rooms the
 * member made or moderates on whichever of their devices, nobody else's.
 * `access` asks who may enter a closed room and what the org chart and the
 * house sync show of it. `tasks` puts a task for the member into a made-up
 * house and looks for it among this device's own house tasks (Alltag).
 * No server knows the house; nothing is sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import MyRoomsTab from '@/app/components/spaces/MyRoomsTab';
import { buildOrgTree } from '@/app/lib/org-tree';
import { canAccessRoom } from '@/app/lib/room-membership';
import { addRoomTask, removeRoomTask } from '@/app/lib/room-tasks';
import { loadMyAssignedRoomTasks } from '@/app/lib/room-tasks-aggregator';
import { filterRoomsForRecipient, type Room, type Space } from '@/app/lib/spaces-domain';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const HOUSE = 'testlauf-eigene-geraete';
const MEMBER = 'testlauf-mitglied';
const THIRD = 'testlauf-drittgeraet';
const OTHER = 'testlauf-andere';

export type OwnDevicesStep = 'rooms' | 'access' | 'tasks';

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

export function checkOwnDevices(step: OwnDevicesStep, me: string, signal: AbortSignal): void {
  if (step === 'rooms') return rooms(me, signal);
  if (step === 'access') return access(me);
  return tasks(me);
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
